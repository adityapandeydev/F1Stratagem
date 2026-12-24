"""Pace model: car and driver pace as drifting latent states.

Each car lineage and each driver has a latent pace (log lap time x 100, about
percent; lower is faster). A driver's pace in a session is

    car + driver + car's weekend effect + car's session offset + driver's race offset + noise

Qualifying is the reference (no offset). Every other session type (sprint
qualifying, FP1-FP3, testing, the race) has its own noise level and, per car
lineage, a latent offset with a zero-mean prior that drifts slowly: a team that is
flattered by practice (engine modes, low fuel) is learned as such only as far as the
data supports it. In races each driver has an offset of his own as well. Between
sessions every state drifts as a random walk whose variance grows with the days
elapsed; the start of each season adds further variance to every car and driver,
multiplied for cars in seasons that begin under new technical regulations (2022,
2026).

Weekend effect: each car has an effect shared by every session of one event and reset
to its prior at the next event. Track-specific swings, setup and conditions go there
instead of moving the car's long-run pace. Before the weekend it is unknown (prior
spread, shared by teammates); after practice it carries what that weekend's practice
showed into the same weekend's qualifying.

Sessions run in wet or mixed conditions are types of their own ("QW", "FP2W") with
their own noise and the offsets of the dry type. The noise of every session is
Student-t: an unusual session moves the estimates less.

Observations are relative within a group of laps run under shared conditions: each
qualifying segment, each practice or testing session (every driver's best clean lap) or
a dry race (each driver's corrected race pace, `laps.race_pace`). Laps slower than 107%
of the group's best are discarded. A Kalman filter updates the joint state; teammates
share the car state, which separates car from driver.

Settings are fitted once per season on the sessions of earlier seasons, maximising the
one-step predictive likelihood of every observation. A forecast draws all states jointly
from the posterior and simulates Q1, Q2 and Q3 with the qualifying noise.

The filter itself is `program.Recorder` (bookkeeping, in Python) replayed by the
native module `predictor_native` (the arithmetic, in Rust).
"""

from dataclasses import asdict, dataclass, field, replace

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from .forecast import Forecast
from .baselines import seed_for
from .laps import race_pace, wet_session
from .program import REFERENCE_TYPE, WET_SUFFIX, Recorder, base_type
from .rules import REGULATION_CHANGES

# How much a race pace's estimation variance understates its real error, by the season
# forecast, measured on dry races of earlier seasons only (stintnoise.py, seed 7): the
# estimate assumes independent laps, while a stint shares its fuel and tyre phase,
# management and traffic. Each new season is measured once its predecessor is complete.
STINT_SCALE = {2019: 5.868, 2020: 7.639, 2021: 7.186, 2022: 7.118, 2023: 7.212, 2024: 7.328, 2025: 7.544,
               2026: 7.996}


def stint_scale(season):
    """The estimation-variance scale for forecasts of `season` (earlier seasons' cut stints);
    2018 (no earlier rows) takes 2019's. A later season than the table holds is an error,
    never the last value carried forward: measure it with stintnoise first."""
    season = int(season)
    if season in STINT_SCALE:
        return STINT_SCALE[season]
    if season < min(STINT_SCALE):
        return STINT_SCALE[min(STINT_SCALE)]
    raise ValueError(f"no stint scale for {season}: measure it on the seasons before it (stintnoise.scale_by_season)")


SEGMENTS = ("Q1", "Q2", "Q3")
SEGMENTED = frozenset({"Q", "SQ"})
SLOW_CUTOFF = 1.07
DRAWS = 10000
SESSION_TYPES = ("Q", "SQ", "FP1", "FP2", "FP3", "T", "R")
WET_TYPES = tuple(f"{t}{WET_SUFFIX}" for t in ("Q", "SQ", "FP1", "FP2", "FP3"))
MIN_QUALIFYING_SESSIONS = 5   # fewer before a season: the settings keep their starting values
# The first season of the chain of annual settings fits: each later season's fit starts from
# the one before, so a fresh process forecasting a later season replays the chain from here
CHAIN_FIRST_SEASON = 2019


@dataclass
class Hyper:
    noise: dict = field(default_factory=lambda: {"Q": 0.3, "SQ": 0.35, "FP1": 0.8, "FP2": 0.7, "FP3": 0.6,
                                                 "T": 1.2, "R": 0.5,
                                                 "QW": 0.8, "SQW": 0.8, "FP1W": 1.0, "FP2W": 1.0, "FP3W": 1.0})
    car_drift: float = 0.05     # variances added per 14 days
    driver_drift: float = 0.01
    offset_drift: float = 0.005
    car_prior: float = 1.0      # prior spreads of new states
    driver_prior: float = 0.3
    offset_prior: float = 0.3
    car_winter: float = 0.5     # variances added at each season start
    driver_winter: float = 0.05
    regulation_multiplier: float = 3.0   # car winter variance multiplier at new regulations
    weekend_prior: float = 0.3   # spread of a car's weekend effect
    estimate_scale: float = 0.0  # scales a race's pace estimation covariance into its noise; 0: not used
    robust_dof: float = 5.0      # Student-t degrees of freedom of observation noise; 0: Gaussian.
    # The likelihood is the multivariate t of the whole innovation; the update rescales
    # its noise part (session noise and any estimation covariance) by (nu + q)/(nu + m),
    # which can fall below 1 for a quiet session (a one-step variational approximation).
    driver_offset_prior: float = 0.1     # spread of a driver's race offset
    driver_offset_drift: float = 0.001   # its variance added per 14 days

    SCALARS = ("car_drift", "driver_drift", "offset_drift", "car_prior", "driver_prior", "offset_prior",
               "car_winter", "driver_winter", "regulation_multiplier", "weekend_prior", "estimate_scale",
               "robust_dof", "driver_offset_prior", "driver_offset_drift")

    @staticmethod
    def fitted(types, winter=False, regulation=False):
        """Scalars that affect the likelihood. Offsets exist only for non-qualifying
        sessions; winter terms only if the data crosses a season start; the regulation
        multiplier only if it crosses a season that began under new regulations. The
        estimate scale is measured (`stint_scale`), never fitted."""
        bases = {base_type(t) for t in types}
        offsets = bool(bases - {REFERENCE_TYPE})
        return ("car_drift", "driver_drift", *(("offset_drift",) if offsets else ()), "car_prior", "driver_prior",
                *(("offset_prior",) if offsets else ()), *(("car_winter", "driver_winter") if winter else ()),
                *(("regulation_multiplier",) if winter and regulation else ()), "weekend_prior", "robust_dof",
                *(("driver_offset_prior", "driver_offset_drift") if "R" in bases else ()))

    def vector(self, noise_types, scalars):
        return np.log([self.noise[t] for t in noise_types] + [getattr(self, name) for name in scalars])

    @classmethod
    def from_vector(cls, values, noise_types, scalars, base=None):
        values = np.exp(values)
        base = base or cls()
        noise = {**base.noise, **dict(zip(noise_types, values[:len(noise_types)]))}
        fields = {name: getattr(base, name) for name in cls.SCALARS}
        fields.update(zip(scalars, values[len(noise_types):]))
        return cls(noise=noise, **fields)


LOG_BOUNDS = (-20.0, 4.0)   # settings are fitted as logs: about 2e-9 to 55
MIN_ROBUST_DOF = 2.0         # fewer degrees of freedom: forecast lap noise of infinite variance
MIN_WET_SESSIONS = 3         # a wet noise type is fitted once the data has this many of its sessions
FIT_TOLERANCE = 0.01        # stop once a full round improves the log-likelihood by less than this
FIT_ROUNDS = 10


def _optimise(negative, x0, lower=None):
    """Minimise `negative` thoroughly; fit quality matters more than run time.

    Each round runs Powell, then L-BFGS-B (finite differences) and adaptive
    Nelder-Mead from the best point so far; rounds repeat until one improves the
    objective by less than FIT_TOLERANCE. Methods differ in where they stall, so
    alternating them escapes points that a single method takes for an optimum.
    `negative` returns +inf for candidates it rejects; only finite results are
    adopted. `lower` optionally raises the lower log bound per setting. Returns
    (best point, best value, converged)."""
    lower = np.full(len(x0), LOG_BOUNDS[0]) if lower is None else np.asarray(lower, dtype=float)
    upper = np.full(len(x0), LOG_BOUNDS[1])
    bounds = list(zip(lower, upper))
    x = np.clip(np.asarray(x0, dtype=float), lower, upper)
    value = negative(x)
    for _ in range(FIT_ROUNDS):
        round_start = value
        for method, options in (("Powell", {"xtol": 1e-4, "ftol": 1e-8, "maxfev": 20000}),
                                ("L-BFGS-B", {"eps": 1e-5, "ftol": 1e-12, "gtol": 1e-5, "maxfun": 20000}),
                                ("Nelder-Mead", {"xatol": 1e-4, "fatol": 1e-4, "maxfev": 20000,
                                                 "adaptive": True})):
            result = minimize(negative, x, method=method, bounds=bounds, options=options)
            if np.isfinite(result.fun) and np.all(np.isfinite(result.x)) and result.fun < value:
                x, value = np.clip(result.x, lower, upper), float(result.fun)
        if not np.isfinite(value):
            return x, value, False     # nothing finite found from this start
        if np.isfinite(round_start) and round_start - value < FIT_TOLERANCE:
            return x, value, True
    return x, value, False


def _lap_groups(session_type, results, laps):
    """Groups of (driver number, seconds) run under shared conditions."""
    if session_type in SEGMENTED:
        for segment in SEGMENTS:
            if segment not in results or results[segment].isna().all():
                continue
            frame = pd.DataFrame({"number": results.DriverNumber.astype(str),
                                  "seconds": pd.to_timedelta(results[segment]).dt.total_seconds()}).dropna()
            if len(frame) >= 2:
                yield frame
        return
    clean = laps[laps.LapTime.notna() & laps.PitInTime.isna() & laps.PitOutTime.isna()
                 & ~laps.Deleted.fillna(False).astype(bool)]
    best = clean.groupby(clean.DriverNumber.astype(str)).LapTime.min().dt.total_seconds()
    if len(best) >= 2:
        yield pd.DataFrame({"number": best.index, "seconds": best.to_numpy()})


def _identified(ids, numbers):
    """(cars, drivers, which have both IDs) of driver numbers in an entrants table."""
    cars = [ids.lineage_id.get(n) if "lineage_id" in ids else None for n in numbers]
    drivers = [ids.driver_id.get(n) for n in numbers]
    return cars, drivers, np.array([pd.notna(c) and pd.notna(d) for c, d in zip(cars, drivers)], dtype=bool)


def _chosen(items, keep):
    return [item for item, k in zip(items, keep) if k]


def session_observations(session_type, results, laps, entrants):
    """[(car keys, driver keys, log times x 100)] of one session, one entry per group,
    without laps beyond 107% of the group's best and drivers without IDs; a group with
    fewer than two drivers left is dropped."""
    ids = entrants.set_index("driver_number")
    observations = []
    for frame in _lap_groups(session_type, results, laps):
        cars, drivers, known = _identified(ids, frame.number)
        seconds = frame.seconds.to_numpy(dtype=float)
        keep = known & (seconds <= seconds.min() * SLOW_CUTOFF)
        if keep.sum() >= 2:
            observations.append((_chosen(cars, keep), _chosen(drivers, keep), 100 * np.log(seconds[keep])))
    return observations


def race_observations(laps, entrants, min_laps=None):
    """([(car keys, driver keys, corrected race pace)], [estimation covariance of those
    values]) of a race (`laps.race_pace`: tyres, tyre age and fuel taken out lap by lap,
    the largest group of drivers its laps compare); two empty lists for a wet one."""
    pace = race_pace(laps, partial=True, **({} if min_laps is None else {"min_laps": min_laps}))
    if pace.empty:
        return [], []
    cars, drivers, keep = _identified(entrants.set_index("driver_number"), pace.driver_number)
    if keep.sum() < 2:
        return [], []
    return ([(_chosen(cars, keep), _chosen(drivers, keep), pace.pace.to_numpy(dtype=float)[keep])],
            [np.asarray(pace.attrs["covariance"])[np.ix_(keep, keep)]])


Q3_CARS = 10


def knockout_cuts(size):
    """(cars out after Q1, cars out after Q2): ten reach Q3, the rest leave in two
    halves, the first the larger (20 cars: 5 and 5; 22: 6 and 6)."""
    out = max(size - Q3_CARS, 0)
    first = -(-out // 2)
    return first, out - first


def knockout_positions(pace, noise, rng, dof=0.0, scale_rng=None):
    """Positions from Q1, Q2 and Q3: per draw (rows of `pace`) every driver sets a lap
    per segment he takes part in (pace + independent noise); the slowest leave after Q1
    and Q2 and are placed by the lap that eliminated them, Q3 orders the top ten.
    With `dof` > 0 the lap noise of a segment is multivariate Student-t as the robust
    filter fits it: one chi-squared scale per draw and segment shared by every driver
    (from `scale_rng`, apart from the lap noise), times independent normal draws."""
    draws, size = pace.shape
    if dof > 0 and scale_rng is None:
        scale_rng = np.random.default_rng(1)
    first, second = knockout_cuts(size)
    positions = np.zeros((draws, size), dtype=int)
    alive = np.ones((draws, size), dtype=bool)
    rows = np.arange(draws)[:, None]

    def segment_lap():
        draw = rng.standard_normal(pace.shape)
        if dof > 0:
            draw = draw * np.sqrt(dof / scale_rng.chisquare(dof, (pace.shape[0], 1)))
        return np.where(alive, pace + noise * draw, np.inf)

    for out, start in ((first, size - first + 1), (second, size - first - second + 1)):
        if out == 0:
            continue
        order = np.argsort(segment_lap(), axis=1)
        running = alive.sum(axis=1)[0]
        leaving = order[:, running - out:running]                # the slowest `out` of those still running
        positions[rows, leaving] = start + np.arange(out)[None, :]
        alive[rows, leaving] = False
    order = np.argsort(segment_lap(), axis=1)
    finalists = alive.sum(axis=1)[0]
    positions[rows, order[:, :finalists]] = np.arange(1, finalists + 1)[None, :]
    return positions


class PaceModel:
    """Model interface: fit(history, view_for) then predict(view, example). Qualifying only.

    `race_covariance`: a race's estimation covariance, scaled by the measured `stint_scale`,
    enters its noise, so a driver with few clean laps weighs as little as his real error
    says. `min_laps`: clean laps a driver needs for a race pace (`laps.MIN_LAPS`).
    `wet_forecast`: a forecast for a wet qualifying (example.condition "wet") uses the wet
    qualifying noise. `fit_name`: the name the fits are stored under when a model that
    forecasts differently shares them."""

    def __init__(self, name, race_covariance=False, min_laps=None, wet_forecast=False, fit_name=None,
                 session_types=SESSION_TYPES + WET_TYPES):
        self.name = name
        self.fit_name = fit_name
        self.race_covariance, self.min_laps = race_covariance, min_laps
        self.wet_forecast = wet_forecast
        self.session_types = tuple(session_types)
        self.hyper = None
        self.fit_cache = None        # a fitcache.FitCache: reuse fits across cutoffs and runs
        self.fitted_season = None
        self.fit_log = {}
        self._circuits = None
        self._wet, self._observations, self._covariances = {}, {}, {}

    def __getstate__(self):
        return {**self.__dict__, "_circuits": None}

    def __setstate__(self, state):
        self.__dict__.update(state)
        self._circuits = None  # Rebuild from the archive supplied when the season pack is loaded.

    def sessions(self, view):
        """The sessions readable in `view`, in order, those run in the wet as their wet type."""
        sessions = view.sessions[view.sessions.session_type.isin(self.session_types)].copy()
        wet = [f"{t}{WET_SUFFIX}" in self.session_types and self._wet_session(view, s)
               for t, s in zip(sessions.session_type, sessions.session_id)]
        sessions["session_type"] = [f"{t}{WET_SUFFIX}" if w else t for t, w in zip(sessions.session_type, wet)]
        return sessions.sort_values("scheduled_start_utc", kind="stable")

    def observations(self, view, session):
        """Cached per session; the view still decides whether the session may be read."""
        key = session.session_id
        if key not in self._observations:
            kind = base_type(session.session_type)
            if kind == "R":
                self._observations[key], self._covariances[key] = race_observations(
                    view.laps(key), view.entrants(key), self.min_laps)
            else:
                laps = view.laps(key) if kind not in SEGMENTED else None
                self._observations[key] = session_observations(kind, view.results(key), laps, view.entrants(key))
        return self._observations[key]

    def _wet_session(self, view, session_id):
        """Wet or mixed: wet-weather tyres on more than WET_SHARE of the session's timed laps."""
        if session_id not in self._wet:
            self._wet[session_id] = wet_session(view.laps(session_id))
        return self._wet[session_id]

    def circuit(self, view, event):
        """Circuit ID of an event (reference data); None for testing or unknown."""
        if self._circuits is None:
            events = view.archive.events
            self._circuits = {k: (None if pd.isna(c) else c) for k, c in zip(events.event_key, events.circuit_id)} \
                if "circuit_id" in events else {}
        return self._circuits.get(event)

    def record(self, view, sessions, retire=None):
        """The filter run over `sessions`, recorded (see `program.Recorder`)."""
        recorder = Recorder(self.session_types, retire)
        for session in sessions.itertuples():
            recorder.advance(session.scheduled_start_utc)
            if session.event_key != recorder.event:
                recorder.start_event(session.event_key)
            groups = self.observations(view, session)
            covariances = self._covariances.get(session.session_id, []) if self.race_covariance else []
            for index, (cars, drivers, values) in enumerate(groups):
                recorder.update(cars, drivers, values, session.session_type,
                                covariance=covariances[index] if index < len(covariances) else None)
        return recorder

    def run(self, view, hyper, sessions):
        """Filter every session: the final state and the log-likelihood (`state.objective`)."""
        return self.record(view, sessions).replay(hyper)

    def objective_function(self, view, sessions):
        """hyper -> log-likelihood of `sessions`: recorded once, replayed for every candidate.
        The replayed program drops each state after its last use (retired drivers and
        teams), which leaves the likelihood unchanged and the filter smaller."""
        return self.record(view, sessions, retire=self.record(view, sessions).last_use).objective

    def fit_hyper(self, view, sessions, start):
        """Fit the settings that affect the likelihood of `sessions`, from `start` and from
        the default starting values; the better result."""
        types = [t for t in self.session_types if t in set(sessions.session_type)]
        crossed = sorted(set(sessions.scheduled_start_utc.dt.year))[1:]      # season starts inside the sessions
        counts = sessions.session_type.value_counts()
        noise_types = [t for t in types if base_type(t) == t or counts.get(t, 0) >= MIN_WET_SESSIONS]
        scalars = Hyper.fitted(types, bool(crossed), any(s in REGULATION_CHANGES for s in crossed))
        lower = [np.log(MIN_ROBUST_DOF) if name == "robust_dof" else LOG_BOUNDS[0] for name in (*noise_types, *scalars)]
        evaluations, rejected = [0], [0]
        objective = self.objective_function(view, sessions)

        def negative(values):
            """Minus the likelihood; +inf rejects a candidate whose filter fails numerically
            (e.g. noise so small that an innovation covariance is no longer positive definite)."""
            evaluations[0] += 1
            try:
                value = -objective(Hyper.from_vector(values, noise_types, scalars, start))
            except ArithmeticError:
                value = np.inf
            if not np.isfinite(value):
                rejected[0] += 1
                return np.inf
            return value

        best, results = None, {}
        for label, initial in {"given": start, **({"default": Hyper()} if start != Hyper() else {})}.items():
            x, value, converged = _optimise(negative, initial.vector(noise_types, scalars), lower)
            results[label] = -float(value)
            if best is None or value < best[1]:
                best = (x, value, converged, label)
        if not np.isfinite(best[1]):
            raise ArithmeticError("no start reached a finite log-likelihood")
        self.last_fit = {"converged": bool(best[2]), "evaluations": evaluations[0], "rejected": rejected[0],
                         "objective": -float(best[1]), "best_start": best[3], "starts": results,
                         "fitted": [*noise_types, *scalars]}
        return Hyper.from_vector(best[0], noise_types, scalars, start)

    def fit(self, history, view_for):
        return self

    def options(self):
        """Everything besides the name that changes what this model fits."""
        return {"session_types": list(self.session_types), "race_covariance": self.race_covariance,
                "min_laps": self.min_laps}

    def _ensure_hyper(self, view, season):
        if self.fitted_season == season:
            return
        if season > CHAIN_FIRST_SEASON and self.fitted_season != season - 1:
            self._ensure_hyper(view, season - 1)      # the chain of earlier seasons (cache hits once fitted)
        elif season <= CHAIN_FIRST_SEASON and self.fitted_season is not None:
            self.hyper = None                         # a new chain: start from the defaults
        start = self.hyper or Hyper()
        if self.fit_cache is None:
            self._fit_season(view, season, start)
        else:
            key = self.fit_cache.key(self, season, start, view.archive.root)

            def fit():
                self._fit_season(view, season, start)
                return {"hyper": asdict(self.hyper), "fit": self.last_fit}

            entry, cached = self.fit_cache.get_or_fit(
                self.fit_cache.path(self, season, key), fit,
                still_valid=lambda: self.fit_cache.unchanged(view.archive.root, season))
            if cached:
                self.hyper, self.last_fit = Hyper(**entry["hyper"]), entry["fit"]
        self.fit_log[season] = self.last_fit
        self.fitted_season = season

    def _fit_season(self, view, season, start):
        """Fit the settings on data before `season` (sets hyper and last_fit)."""
        earlier = view.archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
        sessions = self.sessions(earlier)
        if self.race_covariance:
            start = replace(start, noise=dict(start.noise), estimate_scale=stint_scale(season))
        if (sessions.session_type.map(base_type) == "Q").sum() < MIN_QUALIFYING_SESSIONS:
            self.hyper = start
            self.last_fit = {"converged": None, "note": "too little data; starting values used"}
        else:
            self.hyper = self.fit_hyper(earlier, sessions, start)

    def distribution(self, view, example):
        """Mean and covariance of the entrants' qualifying pace at the example's cutoff."""
        kind = self.forecast_type(example)
        state, designs = self.state_at(view, example, (kind,))
        design = designs[kind]
        return (design @ state.mean,
                design @ state.cov @ design.T + self.hyper.noise[kind] ** 2 * np.eye(len(design)))

    def state_at(self, view, example, kinds):
        """(filter state at the example's cutoff, {session type: design matrix}): the
        entrants' pace as each session type in `kinds` reads it, before observation noise."""
        recorder = self.record(view, self.sessions(view))
        recorder.advance(example.cutoff_time)
        if recorder.event != example.event_key:
            recorder.start_event(example.event_key)     # before the weekend: its weekend effect is unknown
        drivers = [d if pd.notna(d) else f"unknown:{n}" for d, n in zip(example.driver_ids, example.driver_numbers)]
        cars = [c if pd.notna(c) else f"unknown:{n}" for c, n in zip(example.lineage_ids, example.driver_numbers)]
        rows = {kind: recorder.columns(cars, drivers, kind) for kind in kinds}
        state = recorder.replay(self.hyper)
        return state, {kind: state.design(r) for kind, r in rows.items()}

    def forecast_type(self, example):
        """The session type a forecast is made as: "QW" for a wet qualifying when the
        model forecasts by condition, else "Q"."""
        return f"Q{WET_SUFFIX}" if self.wet_forecast and getattr(example, "condition", None) == "wet" else "Q"

    def predict(self, view, example, draws=DRAWS):
        if example.session_type != "Q":
            return None
        self._ensure_hyper(view, example.season)
        mean, cov = self.distribution(view, example)
        size = len(mean)
        seed = seed_for(example)              # shared by every model: common random numbers
        rng = np.random.default_rng(seed)
        # weekend pace without lap noise, then each segment's laps with their own noise
        noise = self.hyper.noise[self.forecast_type(example)]
        pace = rng.multivariate_normal(mean, cov - noise ** 2 * np.eye(size) + 1e-9 * np.eye(size), size=draws,
                                       method="cholesky")
        positions = knockout_positions(pace, noise, rng, dof=self.hyper.robust_dof,
                                       scale_rng=np.random.default_rng([seed, 2]))
        return Forecast.from_draws(
            positions=positions, season=example.season, session_type=example.session_type,
            event_key=example.event_key, cutoff_label=example.cutoff_label, cutoff_time=example.cutoff_time.isoformat(),
            driver_numbers=list(example.driver_numbers), driver_ids=list(example.driver_ids), model=self.name,
            seed=seed, metadata={"condition": getattr(example, "condition", None),
                                 "hyper": {"noise": dict(self.hyper.noise),
                                           **{k: getattr(self.hyper, k) for k in Hyper.SCALARS},
                                           "fit": self.fit_log.get(example.season)}})
