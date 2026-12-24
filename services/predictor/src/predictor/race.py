"""Race forecasts from the pace model.

**The simple race model** (`RaceModel`): each simulated race orders the drivers by a race score,

    score = race pace + kappa x (grid slot - 1) - front x (starts 1-3) + sigma x race-day noise,

lower is better. Race pace is the pace model's forecast for a race (session type "R": the
fuel- and tyre-corrected race pace it learns from every race, with the race observation
noise), and retirements come from the historical rate.

- **Grid.** Once the session that sets the race grid has been classified at the cutoff
  (qualifying; the sprint in 2021-2022), its order is the grid. Before that the grid is
  simulated from the same pace draws through the qualifying knockout
  (`pace.knockout_positions`), so a driver fast in qualifying is fast in the race in the
  same draw. With `published_grid`, the latest FIA starting grid published by the cutoff
  (`published_grid_at`) replaces the qualifying order once it is out: pit-lane starters
  behind it, and the cars it lists as withdrawn classified behind everyone in every draw
  (`withdraw`). With `known_penalties`, until then the grid penalties the stewards have
  published by the cutoff to be served in this race are applied to the qualifying order, or
  to each simulated grid, by the FIA's allocation procedure (`gridrules`).
- **kappa, sigma.** kappa is what a grid slot is worth in pace units (% of a lap): 0 lets the
  race pace alone decide, a large kappa freezes the grid. sigma is race noise beyond the pace
  model's (starts, strategy, incidents). Both are fitted per season and cutoff on the races
  of earlier seasons, by mean ranked probability score, on a fixed grid of values with common
  random numbers.
- **front** (`front_bonus`): what starting in the first three is worth besides its slots,
  fitted after kappa and sigma with those held fixed.
- **rho** (`split_grid`): a car's qualifying slot says how fast it is on the day as well as
  where it starts, and a grid penalty separates the two. With the qualifying order known the
  grid term reads kappa x ((qualifying slot - 1) + rho x (start slot - qualifying slot)), rho
  fitted last with the other settings held fixed (ties to 1, the single grid term).

**The lap simulator** (`SimulatedRace`): the race run lap by lap (`race_sim`).
"""
import copy
import functools
import zlib

import numpy as np
import pandas as pd

from .baselines import RetirementModel, seed_for
from .forecast import Forecast
from .gridrules import GridPenalty, apply_grid_penalties, procedure
from .pace import knockout_positions
from .rules import points_positions
from .targets import OUTCOMES, RETIREMENTS
from . import race_sim, track
from .retirements import DetailedRetirements, history_incidents

KAPPAS = (0.0, 0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5)
SIGMAS = (0.0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.4)
FRONT_BONUSES = (0.0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.4)
RHOS = (1.0, 0.75, 0.5, 0.25, 0.0)
DRAWS = 10000
FIT_DRAWS = 1000
GRID_FROM_SPRINT = frozenset({2021, 2022})   # seasons whose sprint set the race grid


def _slots(order, driver_numbers):
    """Grid slots 1..n of `driver_numbers` by their value in `order` (missing: behind)."""
    values = np.array([order.get(str(n), np.nan) for n in driver_numbers], dtype=float)
    values[np.isnan(values)] = np.inf
    slots = np.empty(len(values))
    slots[np.argsort(values, kind="stable")] = np.arange(1, len(values) + 1)
    return slots


@functools.lru_cache(maxsize=4)
def starting_grids(root):
    """The reference table of FIA race starting grids under data root `root` (empty if
    it has not been built): event_key, grid_position, status (grid, pit_lane,
    withdrawn), driver_number, published_utc, doc_number."""
    path = root / "reference" / "starting_grids.parquet"
    if not path.is_file():
        return pd.DataFrame(columns=["event_key", "grid_position", "status", "driver_number", "published_utc",
                                     "doc_number"])
    grids = pd.read_parquet(path)
    grids["published_utc"] = pd.to_datetime(grids.published_utc, utc=True)
    grids["driver_number"] = grids.driver_number.astype(str)
    if "status" not in grids:
        grids["status"] = "grid"
    return grids


def grid_published(archive, event_key, before):
    """Publication time of the latest starting grid of `event_key`'s race published
    before `before`, or None."""
    grids = starting_grids(archive.root)
    times = grids.published_utc[(grids.event_key == event_key) & (grids.published_utc < before)]
    return times.max() if len(times) else None


def published_grid_at(view, example):
    """(grid slots, withdrawn) of the example's entrants from the latest FIA starting
    grid of its race published by the view's cutoff (provisional or final: grid
    penalties applied), or None if none is out. Pit-lane starters take the slots
    after the grid's, in the order listed; withdrawn: a boolean per entrant, the cars
    the document lists as withdrawn (they get the last slots and take no part). An
    entrant the document does not mention starts behind those it lists."""
    grids = starting_grids(view.archive.root)
    out = grids[(grids.event_key == example.event_key) & (grids.published_utc <= view.cutoff)]
    if out.empty:
        return None
    latest = out[(out.published_utc == out.published_utc.max())]
    latest = latest[latest.doc_number == latest.doc_number.max()]
    starting = latest[latest.status != "withdrawn"]
    gone = set(latest.driver_number[latest.status == "withdrawn"])
    withdrawn = np.array([str(n) in gone for n in example.driver_numbers])
    order = {str(d): 1e5 for d in example.driver_numbers}          # not mentioned: behind those listed
    order.update({d: float(p) for d, p in zip(starting.driver_number, starting.grid_position)})
    order.update({d: 1e6 for d in gone})                             # withdrawn: the last slots
    return _slots(order, example.driver_numbers), withdrawn


@functools.lru_cache(maxsize=4)
def grid_penalty_table(root):
    """The reference table of stewards' grid penalties under data root `root` (empty
    if not built): event_key and served (the session it is served in: "S" sprint, "R"
    race), driver_number, places, back_of_grid, pit_lane, published_utc, superseded_utc
    (when a replacing decision was published; NaT while the decision is in force)."""
    path = root / "reference" / "grid_penalties.parquet"
    if not path.is_file():
        return pd.DataFrame(columns=["event_key", "served", "driver_number", "places", "back_of_grid", "pit_lane",
                                     "published_utc", "doc_number", "superseded_utc"])
    table = pd.read_parquet(path)
    table["published_utc"] = pd.to_datetime(table.published_utc, utc=True)
    table["driver_number"] = table.driver_number.astype(str)
    if "served" not in table:
        table["served"] = "R"
    if "pit_lane" not in table:
        table["pit_lane"] = False
    table["superseded_utc"] = (pd.to_datetime(table.superseded_utc, utc=True) if "superseded_utc" in table
                               else pd.Series(pd.NaT, index=table.index, dtype="datetime64[ns, UTC]"))
    return table


def known_penalties(view, event_key, served="R"):
    """{driver number: GridPenalty} from the grid penalties served in `event_key`'s
    race (`served` "R"; "S" its sprint) published by the view's cutoff and not yet
    replaced by then: drops add up, `first` orders the drivers by their earliest
    decision (offence order)."""
    table = grid_penalty_table(view.archive.root)
    rows = table[(table.event_key == event_key) & (table.served == served) & (table.published_utc <= view.cutoff)
                 & ~(table.superseded_utc <= view.cutoff)]
    penalties = {}
    for rank, row in enumerate(rows.sort_values(["published_utc", "doc_number"]).itertuples()):
        old = penalties.get(row.driver_number, GridPenalty(first=rank))
        penalties[row.driver_number] = GridPenalty(
            old.places + (0 if pd.isna(row.places) else int(row.places)), old.back or bool(row.back_of_grid),
            old.pit_lane or bool(row.pit_lane), old.first)
    return penalties


def withdraw(final, outcomes, withdrawn, example):
    """(final positions, outcomes) with the `withdrawn` entrants moved behind everyone,
    the others moved up, and the finishers' outcomes (win, points) read again from
    their new positions; a withdrawn entrant does not start (incident_or_other, unscored)."""
    draws, n = final.shape
    key = final + withdrawn[None, :] * (n + 1)
    order = np.argsort(key, axis=1, kind="stable")
    moved = np.empty_like(final)
    moved[np.arange(draws)[:, None], order] = np.arange(1, n + 1)
    finished = ~np.isin(outcomes, [OUTCOMES.index(o) for o in RETIREMENTS if o in OUTCOMES])
    paying = points_positions(example.season, example.session_type)
    again = np.where(moved == 1, OUTCOMES.index("win"),
                     np.where(moved <= paying, OUTCOMES.index("other_points"), OUTCOMES.index("outside_points")))
    outcomes = np.where(finished, again, outcomes)
    return moved, np.where(withdrawn[None, :], OUTCOMES.index("incident_or_other"), outcomes)


def grid_at(view, example):
    """Grid slots (1 = pole) of the example's entrants from the latest grid-deciding
    session classified at the cutoff; None otherwise. An entrant missing from that
    classification starts behind those in it. On a 2021-22 sprint weekend before the
    sprint is classified this is Friday qualifying, a proxy for the race grid held fixed
    (the sprint's place changes are not drawn); `grid_observed` tells whether the session
    that actually sets the grid is classified."""
    sessions = view.sessions[view.sessions.event_key == example.event_key]
    types = set(sessions.session_type)
    source = "S" if example.season in GRID_FROM_SPRINT and "S" in types else "Q"
    if source not in types:
        return None
    results = view.results(sessions[sessions.session_type == source].session_id.iloc[0])
    order = dict(zip(results.DriverNumber.astype(str), pd.to_numeric(results.Position, errors="coerce")))
    if not any(np.isfinite(v) for v in order.values()):
        return None          # no classified position: no order to read (not the entrants' roster order)
    return _slots(order, example.driver_numbers)


def grid_observed(view, example, front=3):
    """True when the session that sets the race grid by the weekend's schedule (the sprint
    in GRID_FROM_SPRINT seasons when one is scheduled, else qualifying; the format is
    known in advance) is classified at the cutoff with at least `front` positions. A
    sprint weekend before its sprint is classified is not observed, though its
    qualifying is."""
    scheduled = set(view.archive.event_sessions(example.event_key).session_type)
    source = "S" if example.season in GRID_FROM_SPRINT and "S" in scheduled else "Q"
    sessions = view.sessions[(view.sessions.event_key == example.event_key) & (view.sessions.session_type == source)]
    if sessions.empty:
        return False
    positions = pd.to_numeric(view.results(sessions.session_id.iloc[0]).Position, errors="coerce")
    return int(positions.notna().sum()) >= min(front, len(example.driver_numbers))


class RaceModel:
    """Model interface: fit(history, view_for) then predict(view, example). Races only.

    Besides the switches of the module docstring: `stable_fit`, the settings are fitted with
    random numbers of their own (never the forecasts' seeds) and chosen after smoothing over
    neighbouring settings (`_choose`), otherwise with the forecasts' seeds and the lowest mean;
    `settings_cutoff`, the cutoff whose settings the model uses at every cutoff (None: each
    cutoff its own); `grid_form`, the simulated grid has the qualifying forecast's correction
    (forecasts only)."""

    detailed_retirements = False

    def __init__(self, pace, name, stable_fit=True, published_grid=False, known_penalties=False,
                 front_bonus=False, split_grid=False, settings_cutoff=None):
        self.pace = pace
        self.name = name
        self.stable_fit = stable_fit
        self.published_grid, self.known_penalties = published_grid, known_penalties
        self.front_bonus, self.split_grid = front_bonus, split_grid
        self.settings_cutoff = settings_cutoff
        self.grid_form = False
        self.retirements = DetailedRetirements() if self.detailed_retirements else RetirementModel()
        self.settings = {}          # (season, cutoff label) -> {"kappa", "sigma", "rps", ...}
        self._history, self._view_for = [], None
        self._draws = {}            # (event, cutoff, season) -> draws(...) at FIT_DRAWS, while fitting

    @property
    def fit_cache(self):
        return self.pace.fit_cache

    @fit_cache.setter
    def fit_cache(self, cache):
        self.pace.fit_cache = cache

    def fit(self, history, view_for):
        self._history = [e for e in history if e.session_type == "R"]
        self._view_for = view_for
        if self.detailed_retirements and history and not self.retirements.circuits:
            archive = view_for(history[0]).archive     # circuits are reference data; older results end in 2017
            self.retirements = DetailedRetirements(dict(zip(archive.events.event_key, archive.events.circuit_id)),
                                                   history_incidents(archive.root))
        self.retirements.fit(self._history)            # race retirements, not sprints
        return self

    def draws(self, view, example, count, seed):
        """(race pace, grid): race pace draws x entrants with the race observation noise,
        and grid slots, either the known grid (one row) or simulated (draws x entrants)."""
        pace = self.pace
        rng = np.random.default_rng(seed)
        state, designs = pace.state_at(view, example, ("Q", "R"))
        design = np.vstack([designs["Q"], designs["R"]])
        size = len(example.driver_numbers)
        mean, cov = design @ state.mean, design @ state.cov @ design.T
        if self.grid_form:
            from .qualifying_form import correction
            mean[:size] += correction(view, example, mean[:size], lambda event: pace.circuit(view, event))
        joint = rng.multivariate_normal(mean, cov + 1e-9 * np.eye(2 * size), size=count, method="cholesky")
        qualifying, race = joint[:, :size], joint[:, size:]
        dof = pace.hyper.robust_dof
        noise = pace.hyper.noise["R"] * np.random.default_rng([seed, 4]).standard_normal((count, size))
        if dof > 0:          # the robust model's race noise: one Student-t scale per race
            noise /= np.sqrt(np.random.default_rng([seed, 5]).chisquare(dof, (count, 1)) / dof)
        race = race + noise
        published = published_grid_at(view, example) if self.published_grid else None
        if published is not None:
            return race, np.atleast_2d(published[0]).astype(float)
        grid = grid_at(view, example)
        if grid is None:
            grid = knockout_positions(qualifying, pace.hyper.noise["Q"], np.random.default_rng([seed, 6]), dof=dof,
                                      scale_rng=np.random.default_rng([seed, 7]))
        if self.known_penalties:
            penalties = known_penalties(view, example.event_key)
            if penalties:
                grid = apply_grid_penalties(grid, example.driver_numbers, penalties,
                                            procedure(example.season, example.cutoff_time))
        return race, np.atleast_2d(grid).astype(float)

    def start_context(self, view, example):
        """`context` plus "withdrawn": the entrants a published starting grid lists as
        withdrawn (None when there are none or the model does not read the grid)."""
        context = self.context(view, example)
        published = published_grid_at(view, example) if self.published_grid else None
        withdrawn = published[1] if published is not None and published[1].any() else None
        if self.split_grid:     # the qualifying slots (None before qualifying: the grid is simulated)
            context["qualified"] = grid_at(view, example)
        return {**context, "withdrawn": withdrawn}

    def candidates(self):
        """Settings tried by the fit, in order (the first best is kept)."""
        for kappa in KAPPAS:
            for sigma in SIGMAS:
                yield {"kappa": kappa, "sigma": sigma}

    def neutral(self):
        """Settings without any earlier race to fit them on."""
        return {"kappa": 0.0, "sigma": 0.0, **({"rho": 1.0} if self.split_grid else {})}

    def prepare_season(self, season, cutoff):
        """Anything fitted per season and cutoff before the settings (nothing here)."""

    def select(self, key):
        """Use what `prepare_season` fitted for `key` (nothing here)."""

    def context(self, view, example):
        """What a forecast needs from the archive besides the draws (nothing here)."""
        return {}

    def order(self, race, grid, setting, context, seed):
        """Finishing order before retirements, draws x entrants (1 = first)."""
        qualified, start = context.get("qualified"), grid
        if "rho" in setting and qualified is not None and grid.shape[0] == 1:
            qualified = np.asarray(qualified, dtype=float)[None, :]
            grid = qualified + setting["rho"] * (grid - qualified)
        score = race + setting["kappa"] * (grid - 1)
        if setting.get("front", 0.0):       # the cars that start 1-3, not those with a blended slot there
            score = score - setting["front"] * (start <= 3)
        if setting["sigma"] > 0:
            score = score + setting["sigma"] * np.random.default_rng([seed, 8]).standard_normal(race.shape)
        order = np.argsort(score, axis=1)
        positions = np.empty_like(order)
        positions[np.arange(len(score))[:, None], order] = np.arange(1, score.shape[1] + 1)
        return positions

    def run(self, race, grid, setting, context, seed):
        """`order` over the cars that start: the entrants context["withdrawn"] marks
        take no part (no passes, blocking or pit traffic) and fill the last places;
        `forecast` then classifies them behind everyone."""
        withdrawn = context.get("withdrawn")
        if withdrawn is None or not withdrawn.any():
            return self.order(race, grid, setting, context, seed)
        active = ~withdrawn
        sub = dict(context)
        strategy = context.get("strategy")
        if strategy and strategy.get("team") is not None:     # the only per-car strategy input
            sub["strategy"] = {**strategy, "team": np.asarray(strategy["team"])[active]}
        if context.get("qualified") is not None:              # split grid: the qualifying slots
            sub["qualified"] = np.asarray(context["qualified"])[active]
        if context.get("battles") is not None:                # driver battles: per entrant
            sub["battles"] = tuple(np.asarray(x)[active] for x in context["battles"])
        positions = self.order(race[:, active], grid[:, active], setting, sub, seed)
        full = np.empty((len(positions), len(withdrawn)), dtype=positions.dtype)
        full[:, active] = positions
        full[:, withdrawn] = np.arange(active.sum() + 1, len(withdrawn) + 1)
        return full

    def forecast(self, example, positions, seed, metadata, withdrawn=None):
        """Forecast from finishing orders before retirements; `withdrawn` (a boolean
        per entrant) are known not to start: classified behind everyone in every draw
        (not scored, but the places they would take go to the others)."""
        final, outcomes = self.retirements.apply(positions, example, np.random.default_rng([seed, 9]))
        if withdrawn is not None and withdrawn.any():
            final, outcomes = withdraw(final, outcomes, withdrawn, example)
        return Forecast.from_draws(
            positions=final, outcomes=outcomes, season=example.season, session_type=example.session_type,
            event_key=example.event_key, cutoff_label=example.cutoff_label, cutoff_time=example.cutoff_time.isoformat(),
            driver_numbers=list(example.driver_numbers), driver_ids=list(example.driver_ids), model=self.name,
            seed=seed, metadata=metadata)

    def _wear_records(self, example, context):
        """The tyre wear records of this forecast's race simulation for the ledger: none
        without one (SimulatedRace keeps its own)."""
        return []

    def forecast_context(self, view, example, context):
        """`context` for the forecast itself (never for fitting): inputs that apply only
        to the race being forecast (SimulatedRace: driver battles)."""
        return context

    def _fit_inputs(self, view, example):
        """(race pace, grid, context) of an earlier race for fitting the settings."""
        return (*self.draws(view, example, FIT_DRAWS, fit_seed(example, self.stable_fit)),
                self.start_context(view, example))

    def _fit_season(self, season, cutoff):
        """The settings for `season` at the cutoff labelled `cutoff`, from the races of
        earlier seasons in the history forecast from the same cutoff."""
        if self.settings_cutoff not in (None, cutoff):
            self.settings[(season, cutoff)] = self._settings_at(self.settings_cutoff, season)
            return
        earlier = [e for e in self._history if e.season < season and e.cutoff_label == cutoff]
        if not earlier:
            self.settings[(season, cutoff)] = {**self.neutral(), "rps": None, "races": 0}
            return
        # the earlier races are scored with the retirement model as fitted at the season's
        # start, whenever the season is first forecast
        current, self.retirements = self.retirements, copy.deepcopy(self.retirements)
        try:
            self.retirements.fit([e for e in self._history if e.season < season])
            self._fit_season_settings(season, cutoff, earlier)
        finally:
            self.retirements = current

    def _settings_at(self, cutoff, season):
        """The settings for `season` as a model forecasting from `cutoff` fits them."""
        from .evaluation import prepare
        start = pd.Timestamp(f"{season}-01-01", tz="UTC")
        seasons = sorted({e.season for e in self._history if e.season < season})
        twin = copy.copy(self)
        twin.settings, twin._draws, twin.retirements = {}, {}, copy.deepcopy(self.retirements)
        twin.fit(sorted((e for e in prepare(self._archive, "R", cutoff, seasons, allow_holdout=True)
                         if e.target_available_at < start), key=lambda e: e.target_available_at), self._view_for)
        twin.prepare_season(season, cutoff)
        twin._fit_season(season, cutoff)
        return twin.settings[(season, cutoff)]

    def _fit_season_settings(self, season, cutoff, earlier):
        from .evaluation import score
        prepared = []
        for example in earlier:
            key = (example.event_key, example.cutoff_label, season)
            if key not in self._draws:
                self._draws[key] = self._fit_inputs(self._view_for(example), example)
            prepared.append((example, *self._draws[key]))

        def mean_rps(setting):
            per_race = []
            for example, race, grid, context in prepared:
                seed = fit_seed(example, self.stable_fit)
                forecast = self.forecast(example, self.run(race, grid, setting, context, seed), seed, {},
                                         context.get("withdrawn"))
                per_race.append(score(forecast, example)["rps"])
            return np.mean(per_race)

        settings = list(self.candidates())
        means = np.array([mean_rps(setting) for setting in settings])
        chosen = self._choose(settings, means)
        best, best_rps = settings[chosen], float(means[chosen])
        # then the bonus alone, then rho alone, what is already chosen held fixed; ties to the first
        for name, values in (("front", FRONT_BONUSES if self.front_bonus else ()),
                             ("rho", RHOS if self.split_grid else ())):
            if values:
                means = [mean_rps({**best, name: value}) for value in values]
                k = int(np.argmin(means))
                best, best_rps = {**best, name: values[k]}, float(means[k])
        self.settings[(season, cutoff)] = {**best, "rps": best_rps, "races": len(prepared)}
        self._draws = {}             # tied to this season's pace settings

    def _choose(self, settings, means):
        """Index of the chosen candidate: the lowest mean RPS, after smoothing over
        neighbouring settings with `stable_fit`."""
        return int((smoothed(settings, means) if self.stable_fit else means).argmin())

    def predict(self, view, example, draws=None):
        draws = DRAWS if draws is None else draws          # read at call time: `evaluate --draws` sets it
        if example.session_type != "R":
            return None
        self.pace._ensure_hyper(view, example.season)
        self._archive = view.archive
        key = (example.season, example.cutoff_label)
        if key not in self.settings:
            self.prepare_season(*key)
            self._fit_season(*key)
        self.select(key)
        chosen = self.settings[key]
        seed = seed_for(example)
        race, grid = self.draws(view, example, draws, seed)
        context = self.forecast_context(view, example, self.start_context(view, example))
        positions = self.run(race, grid, chosen, context, seed)
        known_grid = grid.shape[0] == 1
        withdrawn = context.pop("withdrawn", None)
        context.pop("qualified", None)
        context.pop("battles", None)
        battles = context.pop("battles_record", None)
        return self.forecast(example, positions, seed, {
            "grid": "known" if known_grid else "simulated",
            "wear": self._wear_records(example, context),
            **({"withdrawn": [str(n) for n, w in zip(example.driver_numbers, withdrawn) if w]}
               if withdrawn is not None else {}),
            "context": {k: (v["factor"] if k == "neutral" else
                            {x: (y.tolist() if isinstance(y, np.ndarray) else y) for x, y in v.items() if x != "residuals"}
                            if k == "strategy" else v)
                        for k, v in context.items()},
            "hyper": {"race": chosen, "noise": dict(self.pace.hyper.noise), "fit": self.pace.fit_log.get(example.season)},
            "retire_rate": self.retirements.retire_rate, "mechanical_share": self.retirements.mechanical_share,
            **({"retire_factors": dict(zip(("incident", "mechanical"), map(list, self.retirements.chances(example))))}
               if self.detailed_retirements else {}),
            **({"battles": battles} if battles is not None else {})}, withdrawn)


def fit_seed(example, own=True):
    """Random seed of an earlier race when settings are fitted on it: its own, apart
    from the seed of its forecast (`seed_for`), so a fit is not tuned to the draws
    the race is later scored with; shared by every candidate setting (paired).
    own=False: the forecast seed."""
    return zlib.crc32(f"fit|{seed_for(example)}".encode()) if own else seed_for(example)


def smoothed(settings, means):
    """Each candidate's mean RPS averaged with the candidates one step away in one
    setting on the grid of tried values, so a lone lucky candidate on a flat surface
    cannot win."""
    names = list(settings[0])
    levels = {n: sorted({s[n] for s in settings}) for n in names}
    at = np.array([[levels[n].index(s[n]) for n in names] for s in settings])
    near = np.abs(at[:, None, :] - at[None, :, :]).sum(axis=2) <= 1
    return (near * np.asarray(means)[None, :]).sum(axis=1) / near.sum(axis=1)


def scheduled_laps(earlier, layout):
    """Race length in laps: the most laps completed in an earlier race on the same
    layout (a shortened race only ever has fewer; the distance rule is fixed per
    layout), else on any layout of the circuit. `earlier`: (layout, laps
    completed) of earlier races at the circuit. None without any."""
    same = [laps for name, laps in earlier if layout is not None and name == layout]
    pool = same or [laps for _, laps in earlier]
    return max(pool) if pool else None


START_NOISES = (0.0, 0.25, 0.5, 1.0, 2.0)   # s: start noise of a car's time
SIM_SIGMAS = (0.0, 0.15, 0.3, 0.45, 0.6)     # % of a lap: race-day pace noise beyond the pace model's
STINT_NOISES = (0.0, 1.5, 3.0)   # laps: spread of each car's planned stops
BATTLE_DRAWS = 10       # forecast draws per battle pair


class SimulatedRace(RaceModel):
    """The race run lap by lap (`race_sim.simulate`): start, racing laps, passes from the
    battle model. Fitted per season: the battle model on the dry races of earlier seasons;
    then lap-1 noise and race-day noise (and the spread of planned stops) by mean RPS.

    `strategy` adds everything besides racing:
    - tyres and pit stops: wear per circuit, team and weekend (`race_sim.StrategyModel`,
      `TeamWear`, `WeekendWear`), stop counts, pit loss and slow stops;
    - safety cars, virtual safety cars and red flags (`race_sim.NeutralModel`, fitted per
      season on the races before it);
    - retirements by circuit and team (`retirements.DetailedRetirements`);
    - a typical race lap from this weekend's dry qualifying once it has run: its median best
      lap times the race-to-qualifying ratio of earlier races (it predicts the race's green
      lap to 1.0% (median), against 1.5% from the latest earlier race at the circuit, the
      source before qualifying);
    - a battle model that reads, for each pair, the pace difference the model forecast at the
      cutoff (BATTLE_DRAWS draws of its race pace, the input the simulation gives it) instead
      of the race's own measured pace, which is slowed by being held up.
    `following`: a held-up car keeps a gap drawn from the ones measured before the season and
    may leave it to attack, and planned stops come at the measured shares of the race.
    `lap_effect_wear`: tyre wear measured against lap effects instead of a fixed fuel rate.
    `driver_battles`: each driver's attack and defence (`battles`), in forecasts only."""

    race_day = None      # race_day.RaceDay: forecasts only, never the fit (partitioned.py sets it on a copy)

    def __init__(self, pace, name, strategy=False, following=False, lap_effect_wear=False, driver_battles=False,
                 **options):
        self.detailed_retirements = strategy
        super().__init__(pace, name, **options)
        self.strategy, self.following = strategy, following
        self.lap_effect_wear, self.driver_battles = lap_effect_wear, driver_battles
        self._archive = None
        # measured once per race or session
        self._battles, self._race_shape, self._periods, self._qualifying = {}, {}, {}, {}
        self._stops, self._practice, self._team_devs = {}, {}, {}
        self._gaps, self._runs, self._windows = {}, {}, {}
        # fitted per season (the battle model per season and cutoff), and the season in use (`_activate`)
        self._pass_models, self._neutral_models, self._ratios = {}, {}, {}
        self._strategies, self._wear_models, self._team_models = {}, {}, {}
        self._follow_tables, self._window_tables = {}, {}
        self.passes = race_sim.PassModel()
        self._neutral = self._strategy = self._wear = self._team = self._follow = self._window = None
        self._ratio, self._release = race_sim.RACE_TO_QUALIFYING, 0.0

    def fit(self, history, view_for):
        super().fit(history, view_for)
        if history and self._archive is None:
            self._archive = view_for(history[0]).archive
        return self

    def candidates(self):
        for stint in (STINT_NOISES if self.strategy else (None,)):
            for start_noise in START_NOISES:
                for sigma in SIM_SIGMAS:
                    yield {"start_noise": start_noise, "sigma": sigma,
                           **({"stint_noise": stint} if self.strategy else {})}

    def neutral(self):
        return {"start_noise": 1.0, "sigma": 0.0}

    def _race_battles(self, view, race):
        if race.session_id not in self._battles:
            frame = race_sim.battles(view.laps(race.session_id))
            self._battles[race.session_id] = frame.assign(circuit=self.pace.circuit(view, race.event_key),
                                                          season=int(race.season), event_key=race.event_key)
        return self._battles[race.session_id]

    def _battles_in(self, view, exclude=None):
        races = view.sessions[(view.sessions.session_type == "R") & (view.sessions.event_key != exclude)]
        frames = [self._race_battles(view, race) for race in races.itertuples()]
        frames = [f for f in frames if not f.empty]
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(
            columns=["gap", "delta", "passed", "ahead", "behind", "lap", "circuit", "season", "event_key"])

    def select(self, key):
        self.passes = self._pass_models[key]
        self._activate(key[0])

    def _activate(self, season):
        """Make `season`'s fitted models the active ones. Every race forecast while
        they are active uses them, including the earlier seasons' races that fit the
        season's settings, so a season's forecasts do not depend on which seasons
        were evaluated before it."""
        self._neutral = self._neutral_models.get(season)
        self._strategy = self._strategies.get(season)
        self._ratio = self._ratios.get(season, race_sim.RACE_TO_QUALIFYING)
        self._wear, self._team = self._wear_models.get(season), self._team_models.get(season)
        self._follow, self._release = self._follow_tables.get(season) or (None, 0.0)
        self._window = self._window_tables.get(season)

    def _fit_strategy(self, season):
        """Pit loss, stops and wear per circuit from the dry races before `season`."""
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        races, rows = [], view.sessions[view.sessions.session_type == "R"]
        # tyre history from the season's tyre era when it has enough races
        same = rows[rows.season.map(race_sim.tyre_era) == race_sim.tyre_era(season)]
        rows = same if len(same) >= race_sim.MIN_ERA_RACES else rows
        measure = race_sim.lap_effect_wear if self.lap_effect_wear else race_sim.race_wear
        for race in rows.sort_values("scheduled_start_utc").itertuples():
            if race.session_id not in self._stops:
                laps = view.laps(race.session_id)
                record = race_sim.stop_record(laps)
                self._stops[race.session_id] = (record, measure(laps) if record is not None else None)
            races.append((self.pace.circuit(view, race.event_key), *self._stops[race.session_id]))
        self._wear_models[season] = self._fit_weekend_wear(view, rows, races)
        # the spreads and recency weight from the tyre era, or every era while it is young;
        # a team's own pool is always its era's races (`_strategy_inputs`)
        devs = self._era_team_devs(view, season)
        if sum(not d.empty for d in devs) < race_sim.MIN_TEAM_RACES:
            every = view.sessions[view.sessions.session_type == "R"].sort_values("scheduled_start_utc")
            devs = [self._race_team_devs(view, race) for race in every.itertuples()]
        self._team_models[season] = race_sim.TeamWear().fit(devs)
        return race_sim.StrategyModel().fit(races, race_sim.history_stops(self._archive.root, season))

    def _fit_following(self, season):
        """Quantiles of the gaps held-up cars (faster than the car ahead on race
        pace) kept in the dry races before `season`."""
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        gaps = []
        for race in view.sessions[view.sessions.session_type == "R"].itertuples():
            if race.session_id not in self._gaps:
                laps = view.laps(race.session_id)
                pace = race_sim.race_pace(laps)
                pace = dict(zip(pace.driver_number.astype(str), pace.pace)) if not pace.empty else {}
                self._gaps[race.session_id] = race_sim.following_gaps(laps, pace)
                self._runs[race.session_id] = race_sim.held_run_lengths(laps, pace)
            gaps.append(self._gaps[race.session_id])
        table = race_sim.follow_quantiles(np.concatenate(gaps) if gaps else np.zeros(0))
        if table is None:
            return None
        runs = np.concatenate([self._runs[r.session_id] for r in view.sessions[view.sessions.session_type == "R"].itertuples()])
        return table, (1.0 / float(runs.mean()) if len(runs) else 0.0)   # a hold ends on average after its mean length

    def _fit_windows(self, season):
        """Learned pit windows from the dry races before `season`."""
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        races = view.sessions[view.sessions.session_type == "R"]
        for race in races.itertuples():
            if race.session_id not in self._windows:
                self._windows[race.session_id] = race_sim.stop_windows(view.laps(race.session_id))
        return race_sim.pooled_windows([self._windows[r.session_id] for r in races.itertuples()])

    def _race_team_devs(self, view, race):
        """A race's team wear deviations (cached; a dry race's laps are final)."""
        if race.session_id not in self._team_devs:
            entrants = view.entrants(race.session_id)
            lineage_of = dict(zip(entrants.driver_number.astype(str), entrants.lineage_id))
            self._team_devs[race.session_id] = race_sim.team_wear_deviations(view.laps(race.session_id), lineage_of)
        return self._team_devs[race.session_id]

    def _era_team_devs(self, view, season, exclude=None):
        """Team wear deviations of the races readable in `view` in `season`'s tyre
        era, in order (`exclude`: an event key left out)."""
        races = view.sessions[(view.sessions.session_type == "R") & (view.sessions.event_key != exclude)]
        races = races[races.season.map(race_sim.tyre_era) == race_sim.tyre_era(season)]
        return [self._race_team_devs(view, race) for race in races.sort_values("scheduled_start_utc").itertuples()]

    def _practice_wear(self, view, event_key):
        """Field wear of this event's dry practice long runs readable in `view`
        (sessions weighted by their stints)."""
        practice = view.sessions[(view.sessions.event_key == event_key)
                                 & view.sessions.session_type.isin(("FP1", "FP2", "FP3"))]
        values = []
        for session in practice.session_id:
            if session not in self._practice:
                self._practice[session] = race_sim.practice_wear(view.laps(session))
            if self._practice[session] is not None:
                values.append(self._practice[session])
        return float(np.average([w for w, _ in values], weights=[n for _, n in values])) if values else None

    def _fit_weekend_wear(self, view, rows, races):
        """Calibrate race wear on practice wear and the circuit's past wear over the
        earlier races (in order: each race's past is the races before it)."""
        typical = [w for _, r, w in races if r is not None and w is not None and np.isfinite(w)]
        typical = float(np.median(typical)) if typical else race_sim.WEAR
        seen, pairs = {}, []
        for race, (circuit, record, wear) in zip(rows.sort_values("scheduled_start_utc").itertuples(), races):
            if record is not None and wear is not None and np.isfinite(wear):
                past = race_sim.shrunk_mean(seen.get(circuit, []), typical)
                pairs.append((self._practice_wear(view, race.event_key), past, wear))
                seen.setdefault(circuit, []).append(wear)
        return race_sim.WeekendWear().fit(pairs)

    def _race_periods(self, view, race):
        if race.session_id not in self._periods:
            table = view.laps(race.session_id)
            periods = race_sim.neutral_periods(table)
            self._periods[race.session_id] = None if periods is None else (int(table.LapNumber.max()), periods)
        return self._periods[race.session_id]

    def _weekend_qualifying(self, view, event_key):
        """This event's dry qualifying median best lap if classified at the cutoff."""
        q = view.sessions[(view.sessions.event_key == event_key) & (view.sessions.session_type == "Q")]
        if q.empty:
            return None
        session = q.session_id.iloc[0]
        if session not in self._qualifying:
            self._qualifying[session] = race_sim.qualifying_lap(view.laps(session))
        return self._qualifying[session]

    def _fit_ratio(self, season):
        """Median green race lap / median best qualifying lap over the races before
        `season`; RACE_TO_QUALIFYING without any."""
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        ratios = []
        for race in view.sessions[view.sessions.session_type == "R"].itertuples():
            _, green = self._shape(view, race)
            qualifying = self._weekend_qualifying(view, race.event_key)
            if green is not None and qualifying:
                ratios.append(green / qualifying)
        return float(np.median(ratios)) if ratios else race_sim.RACE_TO_QUALIFYING

    def _fit_neutral(self, season):
        """The neutralisation model for `season`, from the races before it."""
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        races = view.sessions[view.sessions.session_type == "R"]
        recent, rows = [], []
        for race in races.itertuples():
            shape = self._race_periods(view, race)
            if shape is None:
                continue
            laps, periods = shape
            recent.append((int(race.season), laps, periods))
            rows.append((int(race.season), self.pace.circuit(view, race.event_key), laps, len(periods)))
        history = pd.concat([race_sim.history_neutralisations(self._archive.root, view.cutoff),
                             pd.DataFrame(rows, columns=["season", "circuit", "laps", "n"])], ignore_index=True)
        return race_sim.NeutralModel().fit(history, recent)

    def _forecast_deltas(self, frame, term, season, cutoff):
        """The battle pairs of races forecast from `cutoff` in earlier seasons, each
        repeated BATTLE_DRAWS times with the pace difference of one forecast draw;
        (frame, term, weights)."""
        parts, terms = [], []
        for example in (e for e in self._history if e.season < season and e.cutoff_label == cutoff):
            rows = np.flatnonzero((frame.event_key == example.event_key).to_numpy())
            if not len(rows):
                continue
            key = (example.event_key, example.cutoff_label, season)
            if key not in self._draws:
                view = self._view_for(example)
                self._draws[key] = self._fit_inputs(view, example)
            race = self._draws[key][0]
            column = {str(n): i for i, n in enumerate(example.driver_numbers)}
            pairs = frame.iloc[rows]
            known = (pairs.ahead.map(column).notna() & pairs.behind.map(column).notna()).to_numpy()
            pairs, rows = pairs[known], rows[known]
            if pairs.empty:
                continue
            ahead = pairs.ahead.map(column).to_numpy(int)
            behind = pairs.behind.map(column).to_numpy(int)
            pick = np.random.default_rng([fit_seed(example, self.stable_fit), 11]).integers(0, len(race), (len(pairs), BATTLE_DRAWS))
            delta = (race[pick, behind[:, None]] - race[pick, ahead[:, None]]) * pairs.lap.to_numpy(float)[:, None] / 100
            parts.append(pd.DataFrame({"gap": np.repeat(pairs.gap.to_numpy(float), BATTLE_DRAWS),
                                       "delta": delta.ravel(),
                                       "passed": np.repeat(pairs.passed.to_numpy(bool), BATTLE_DRAWS)}))
            terms.append(np.repeat(term[rows], BATTLE_DRAWS))
        if not parts:
            return frame.iloc[:0], term[:0], None
        expanded = pd.concat(parts, ignore_index=True)
        return expanded, np.concatenate(terms), np.full(len(expanded), 1.0 / BATTLE_DRAWS)

    def prepare_season(self, season, cutoff):
        """The battle model for `season` at `cutoff`, from the races before the
        season; each pair's circuit term from the other seasons' battles. Also the
        season's other fitted parts."""
        if self.strategy and season not in self._strategies:
            self._neutral_models[season] = self._fit_neutral(season)
            self._ratios[season] = self._fit_ratio(season)
            self._strategies[season] = self._fit_strategy(season)
        if self.following and season not in self._follow_tables:
            self._follow_tables[season] = self._fit_following(season)
            self._window_tables[season] = self._fit_windows(season)
        self._activate(season)
        view = self._archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        frame = self._battles_in(view)
        term = np.zeros(len(frame))
        if not frame.empty:
            for year in frame.season.unique():
                other = frame[frame.season != year]
                if other.empty:
                    continue
                propensity = race_sim.circuit_propensity(other, float(other.passed.mean()))
                rows = (frame.season == year).to_numpy()
                term[rows] = frame[rows].circuit.map(propensity).fillna(0.0).to_numpy(float)
        weights = None
        if self.strategy:
            frame, term, weights = self._forecast_deltas(frame, term, season, cutoff)
        self._pass_models[(season, cutoff)] = self.passes = race_sim.PassModel().fit(frame, term, weights)

    def context(self, view, example):
        """The circuit's pass propensity; the scheduled race length (`scheduled_laps`)
        and a typical green lap from the latest earlier dry race with enough racing
        laps, on the same layout if there is one."""
        frame = self._battles_in(view, exclude=example.event_key)
        circuit = self.pace.circuit(view, example.event_key)
        term = 0.0
        if not frame.empty and circuit is not None:
            term = float(race_sim.circuit_propensity(frame, float(frame.passed.mean())).get(circuit, 0.0))
        laps, lap = race_sim.DEFAULT_LAPS, race_sim.DEFAULT_LAP
        races = view.sessions[(view.sessions.session_type == "R") & (view.sessions.event_key != example.event_key)]
        same = sorted((r for r in races.itertuples() if circuit is not None
                       and self.pace.circuit(view, r.event_key) == circuit), key=lambda r: r.scheduled_start_utc)
        if same:
            layout = track.layout_of(circuit, int(example.season), example.event_key)
            shapes = [(track.layout_of(circuit, int(r.season), r.event_key), *self._shape(view, r)) for r in same]
            laps = scheduled_laps([(name, completed) for name, completed, _ in shapes], layout) or laps
            green = [seconds for name, _, seconds in shapes if seconds is not None]
            green_same = [seconds for name, _, seconds in shapes if seconds is not None and layout is not None
                          and name == layout]
            lap = (green_same or green or [lap])[-1]
        if self.strategy:
            qualifying = self._weekend_qualifying(view, example.event_key)
            if qualifying:
                lap = qualifying * self._ratio
        distance = track.event_distance(circuit, example.season, example.event_key)
        if distance is not None:
            laps = distance[1]
        context = {"circuit_term": term, "laps": laps, "lap_seconds": lap, "event_key": example.event_key}
        if self._neutral is not None:
            context["neutral"] = self._neutral.race(circuit, laps)
        if self._strategy is not None:
            context["strategy"] = self._strategy_inputs(view, example, circuit, lap)
        return context

    def _strategy_inputs(self, view, example, circuit, lap):
        """The active strategy model's inputs for this race, its tyre wear from this
        weekend's practice under the active wear calibration when there is one."""
        strategy = self._strategy.race(circuit, lap)
        past = self._strategy.circuits.get(circuit, {}).get("wear", self._strategy.wear)
        weekend = self._wear.predict(self._practice_wear(view, example.event_key), past)
        if weekend is not None:
            strategy["wear"] = weekend * lap / 100
            strategy["wear_source"] = "blend: this weekend's practice and earlier races (circuit, else field)"
        n = len(example.driver_numbers)
        lineages = list(example.lineage_ids) if len(example.lineage_ids) == n else [None] * n
        teams = self._team.predict(lineages, self._era_team_devs(view, int(example.season), example.event_key))
        if teams is not None:
            index, mean, sd = teams
            strategy.update(team=np.asarray(index), team_mean=mean * lap / 100, team_sd=sd * lap / 100)
        return strategy

    def _wear_records(self, example, context):
        return [self._wear_record(example, context)]

    def _wear_record(self, example, context):
        """The tyre wear this forecast's simulator was given, for the ledger: the field's rate
        and its source, and each team's predicted deviation and spread, in seconds per lap of
        tyre age (the simulator's units; `lap_seconds` converts), or the reason the
        simulator used the field's rate for every team."""
        record = {"model": self.name, "units": "seconds per lap of tyre age",
                  "lap_seconds": float(context["lap_seconds"])}
        strategy = context.get("strategy")
        if strategy is None:
            return {**record, "status": "no wear: the model has no strategy simulation"}
        record["field_wear"] = float(strategy["wear"])
        if self.race_day is not None:
            record["field_wear"] *= self.race_day.wear_scale
            record["field_wear_scale"] = self.race_day.wear_scale
        record["field_wear_source"] = strategy.get("wear_source", "earlier races (this circuit, else the field)")
        if strategy.get("team") is None:
            return {**record, "status": "field-wide",
                    "reason": "the team wear model is not fitted (too few earlier races of the tyre era)"}
        index = [int(i) for i in strategy["team"]]
        lineages = list(example.lineage_ids) if len(example.lineage_ids) == len(index) else [None] * len(index)
        teams = []
        for slot in sorted(set(index)):
            cars = [i for i, k in enumerate(index) if k == slot]
            teams.append({"lineage_id": lineages[cars[0]],
                          "driver_numbers": [str(example.driver_numbers[i]) for i in cars],
                          "deviation": float(strategy["team_mean"][slot]),
                          "deviation_sd": float(strategy["team_sd"][slot])})
        return {**record, "status": "team", "teams": teams,
                "note": "a car's slope: field_wear + its team's deviation (spread deviation_sd), floored at 0; "
                        "lineage_id null: a team without history, the field's spread"}

    def _shape(self, view, race):
        if race.session_id not in self._race_shape:
            self._race_shape[race.session_id] = race_sim.race_shape(view.laps(race.session_id))
        return self._race_shape[race.session_id]

    def order(self, race, grid, setting, context, seed, trace=False):
        if setting["sigma"] > 0:
            race = race + setting["sigma"] * np.random.default_rng([seed, 8]).standard_normal(race.shape)
        passes, strategy = self.passes, context.get("strategy")
        if strategy:
            strategy = {**strategy, "stint_noise": setting.get("stint_noise", race_sim.STINT_NOISE)}
        if self.race_day is not None:
            race, passes, strategy = self.race_day.apply(race, passes, strategy)
        try:
            return race_sim.simulate(race, grid, passes, context["circuit_term"], context["laps"],
                                     context["lap_seconds"], setting["start_noise"], np.random.default_rng([seed, 10]),
                                     context.get("neutral"), strategy, follow=self._follow,
                                     follow_release=self._release, windows=self._window,
                                     battles=context.get("battles"), keyed=self.stable_fit, trace=trace)
        except ValueError as error:          # the input contract (race_sim.check_native_inputs)
            raise ValueError(f"{context.get('event_key', 'race')}: {error}") from error

    def forecast_context(self, view, example, context):
        """With `driver_battles`: each entrant's attack and defence from the races before
        the cutoff (predictor.battles), for the forecast only; the fit runs without them,
        so the fitted settings are those of the model without the flag."""
        if not self.driver_battles:
            return context
        from . import battles
        offsets, record = battles.offsets(view, example)
        return {**context, "battles": offsets, "battles_record": record}
