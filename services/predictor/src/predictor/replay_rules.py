"""How the races of a finished season run, for the driver swaps of the analysis service.

A swap runs a season again with the lap by lap simulator (`kernels/race`). It needs from the live
race models everything but the pace: passing, following, tyre wear, pit stops, safety cars, race
length and accident chances. They are taken once per season, as the forecast after qualifying has
them (`build`), and written as plain numbers (`document`, race-settings/1). The fitted parts come from
the seasons before, as in the forecasts; two things use the season's own races, because a replay
looks back: the accident chances, and all of 2018, the first season with lap data (its races run by
the settings of 2019).
"""
import copy
import hashlib
import json
import pickle
from dataclasses import dataclass, field, replace
from pathlib import Path

import numpy as np
import pandas as pd

from f1data import sealed

from . import battles, race_sim
from .championship import FASTEST_LAP_SEASONS, recorded_share
from .gridrules import procedure
from .race import GRID_FROM_SPRINT
from .race_day import SLOT_RISK, race_day, slot_risk
from .race_runner import Prepared, incident_chance, refuse_sealed
from .rules import points_table
from .season import SPRINT_RETIREMENT_SHARE
from .targets import session_target

FIRST_SEASON, FIRST_FITTED = 2018, 2019
LABEL = "last"
# what a race model holds that a run does not read: archives, histories and per-session caches
HEAVY = ("pace", "_archive", "_history", "_view_for", "_draws", "_battles", "_race_shape", "_periods", "_qualifying",
         "_stops", "_practice", "_team_devs", "_gaps", "_runs", "_windows")


@dataclass
class SeasonRules:
    season: int
    races: dict                                   # event key -> Prepared, its settings left empty
    traits: dict                                  # driver -> (attack, defence) at the season's end
    fastest: object                               # chance of the fastest lap by finishing place
    sprints: tuple = ()                           # event keys of the sprint weekends
    disqualified: tuple = ()                      # (event key, "race" or "sprint", driver)
    sources: dict = field(default_factory=dict)


def _light(part):
    """The model without its data; `run` and the retirement chances still work."""
    out = object.__new__(type(part))
    out.__dict__.update({k: v for k, v in part.__dict__.items() if k not in HEAVY})
    out.__dict__["_draws"] = {}
    return out


def starters(archive, season, prepared):
    """The season's Grands Prix with the cars that took the start: the official result's drivers (a
    forecast knows only the entry list), or for a race the archive has no result of, qualifying's."""
    known, out = {e.event_key: e for e in prepared if e.season == season}, []
    events = archive.events[(archive.events.season == season) & ~archive.events.is_testing]
    for event in events.sort_values("round").itertuples():
        if sealed.is_sealed(event.event_key, archive.root):
            continue
        example = known.get(event.event_key)
        if example is not None:
            field_ = session_target(archive, event.event_key, "R", allow_holdout=True)
        else:
            sessions = archive.sessions[(archive.sessions.event_key == event.event_key) & (archive.sessions.session_type == "Q")]
            if sessions.empty:
                continue
            q = sessions.iloc[0]
            field_ = archive.entrants[archive.entrants.session_id == q.session_id]
            example = replace(next(iter(known.values())), event_key=event.event_key, cutoff_time=q.available_at_utc,
                              cutoff_session=q.session_id, target_available_at=None)
        field_ = field_.assign(n=field_.driver_number.astype(int)).sort_values("n")
        size = len(field_)
        out.append(replace(example, driver_numbers=field_.driver_number.astype(str).tolist(),
                           driver_ids=field_.driver_id.tolist(), team_ids=field_.team_id.tolist(),
                           lineage_ids=field_.lineage_id.tolist(), positions=np.full(size, np.nan),
                           outcomes=[None] * size, excluded=np.zeros(size, dtype=bool), band_rank=np.array([])))
    return out


def results(archive, season, races):
    """(sprint weekends, disqualified cars) of the season's `races`, from the official results; a
    race the archive has no result of is read from Jolpica's table."""
    sprints, disqualified, missing = [], set(), []
    for event in races:
        for kind, name in (("R", "race"), ("S", "sprint")):
            result = session_target(archive, event, kind, allow_holdout=True)
            if result is None or result.empty:
                missing += [event] if kind == "R" else []
                continue
            sprints += [event] if kind == "S" else []
            out = result.status.astype(str).str.startswith("Disqualified")
            disqualified |= {(event, name, driver) for driver in result.driver_id[out]}
    if missing:
        table = pd.read_parquet(archive.root / "external" / "jolpica" / "tables" / "results.parquet",
                                columns=["season", "round", "Driver_driverId", "positionText"])
        table = table[(table.season.astype(int) == season) & table.positionText.isin(["D", "E"])]
        disqualified |= {(event, "race", driver) for event in missing
                         for driver in table.Driver_driverId[table["round"].astype(int) == int(event[5:])]}
    return tuple(sprints), tuple(sorted(disqualified))


def build(archive, season, model, prepare, fastest):
    """The `SeasonRules` of `season`. `model`: a fresh live mixture (after qualifying); `prepare`:
    `evaluation.prepare`; `fastest`: `season.fastest_lap_table` of the seasons before."""
    fitted = max(season, FIRST_FITTED)
    seasons = range(FIRST_SEASON, max(season, fitted - 1) + 1)
    history = [e for e in prepare(archive, "R", LABEL, seasons, allow_holdout=True)
               if not sealed.is_sealed(e.event_key, archive.root)]
    history.sort(key=lambda e: e.target_available_at)
    model.fit(history, lambda e: archive.view(e.cutoff_time))
    key, end = (fitted, LABEL), pd.Timestamp(f"{season + 1}-01-01", tz="UTC")
    for part in model.components:
        part._archive = archive
        part.pace._ensure_hyper(archive.view(pd.Timestamp(f"{fitted}-01-01", tz="UTC")), fitted)
        part.prepare_season(*key)
        part.select(key)
    day = race_day(season)
    races = {}
    for example in starters(archive, season, history):
        refuse_sealed(example.event_key, archive.root)
        view = archive.view(example.cutoff_time if season == fitted else end)
        parts = []
        for part in model.components:
            light = copy.copy(part)
            if hasattr(light, "race_day") and day is not None:
                light.race_day = replace(day, pace_spread=1.0)      # its value belongs to forecast pace, not measured pace
            parts.append((_light(light), key, None, part.start_context(view, example)))
        races[example.event_key] = Prepared(example, parts)
    last = max(e.target_available_at for e in history if e.season == season) + pd.Timedelta(seconds=1)
    traits, record = battles.fit(archive.view(min(last, end)))
    return SeasonRules(season, races, traits, fastest, *results(archive, season, races),
                       {"battles": record, "fitted_for": fitted})


def save(rules, path):
    """Writes `rules`; the SHA-256 of the file names this version of them."""
    data = pickle.dumps(rules, protocol=5)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def load(path):
    data = path.read_bytes()
    rules = pickle.loads(data)
    rules.sources["sha256"] = hashlib.sha256(data).hexdigest()
    return rules


def document(rules):
    """`rules` as plain numbers: everything the lap by lap simulator reads besides pace, grid and the
    drivers in the cars, with the values of the race day already in them. Laps of noise and spacing are
    the simulator's constants."""
    season, races, shared = rules.season, [], []
    numbers = lambda x: [] if x is None else np.asarray(x, dtype=float).tolist()  # noqa: E731
    for event, prepared in rules.races.items():
        part, key, _, context = prepared.parts[0]
        example, stops, neutral = prepared.example, context["strategy"], context["neutral"]
        if context.get("withdrawn") is not None and np.any(context["withdrawn"]):
            raise ValueError(f"{event}: a car that did not start is among the starters")
        part.select(key)
        passes = part.passes
        if part.race_day is not None:
            _, passes, stops = part.race_day.apply(np.zeros((1, 1)), passes, stops)
        shared.append({"slow_stops": numbers(stops["residuals"]), "stop_changes": numbers(stops["deviate"]),
                       "follow": numbers(part._follow), "follow_release": float(part._release), "stop_shares": numbers(part._window)})
        team = stops.get("team")
        round_ = int(event[5:])
        races.append({
            "event_key": event, "round": round_, "sprint": event in rules.sprints,
            "points_share": recorded_share(season, round_), "grid_rule": procedure(season, example.cutoff_time),
            "laps": int(context["laps"]), "lap_seconds": float(context["lap_seconds"]),
            "pass_coef": numbers(passes.coef[:6]), "exit_shift": float(passes.coef[6]) if len(passes.coef) > 6 else 0.0,
            "circuit_term": float(context["circuit_term"]), "neutral_hazard": numbers(neutral["hazard"][:int(context["laps"])]),
            "neutral_kinds": numbers(neutral["kinds"]),
            "neutral_laps": {kind: [int(x) for x in neutral["lengths"][kind]] for kind in race_sim.KINDS},
            "red_end": float(neutral["red_end"]), "wear": float(stops["wear"]), "pit_loss": float(stops["pit_loss"]),
            "neutral_stop_ratio": float(stops["sc_ratio"]), "stops": float(stops["stops"]),
            "team_wear_mean": numbers(stops.get("team_mean")), "team_wear_sd": numbers(stops.get("team_sd")),
            "cars": [{"driver_id": d, "accident": float(a), "wear_team": None if team is None else int(team[i])}
                     for i, (d, a) in enumerate(zip(example.driver_ids, incident_chance(part.retirements, example)))]})
    if any(s != shared[0] for s in shared):
        raise ValueError("a season's races have one table of slow stops, stop shares and following gaps")
    level, slope = slot_risk(season) or SLOT_RISK[min(SLOT_RISK)]
    out = {"schema": "race-settings/1", "season": season, "as_of_event": races[-1]["event_key"],
           "points": {"race": list(points_table(season, "R")), "sprint": list(points_table(season, "S")) if rules.sprints else []},
           "fastest_lap_point": season in FASTEST_LAP_SEASONS, "fastest_by_place": numbers(rules.fastest),
           "sprint_sets_grid": season in GRID_FROM_SPRINT, "sprint_accident_share": SPRINT_RETIREMENT_SHARE,
           "accident_by_slot": {"level": level, "slope": slope},
           "start_spacing": race_sim.START_SPACING, "lap_noise_pct": race_sim.LAP_NOISE, "battle_gap": race_sim.BATTLE_GAP,
           "min_follow": race_sim.MIN_FOLLOW, "sc_gap": race_sim.SC_GAP, "stop_window": race_sim.STOP_WINDOW,
           "stop_bands": list(race_sim.STOP_BANDS), **shared[0],
           "drivers": {d: {"attack": float(a), "defence": float(b)} for d, (a, b) in sorted(rules.traits.items())},
           "disqualified": [{"event_key": e, "session": s, "driver_id": d} for e, s, d in rules.disqualified], "races": races}
    return {**out, "fingerprint": hashlib.sha256(json.dumps(out, sort_keys=True).encode()).hexdigest()}


def prepare(archive, season, fit_cache):
    """Fits the race settings of `season`, saves them (data/simulations/rules) and writes them (`write`);
    returns the written file."""
    from .evaluation import prepare as examples
    from .models import model_registry
    from .season import fastest_lap_table
    model = model_registry()["race_mix_partition_v2"]()
    model.fit_cache = fit_cache
    table = pd.read_parquet(archive.root / "external" / "jolpica" / "tables" / "results.parquet")
    table = table.assign(season=table.season.astype(int))
    rules = build(archive, season, model, examples, fastest_lap_table(table, season))
    save(rules, archive.root / "simulations" / "rules" / f"{season}.pkl")
    return write(archive.root, season)


def write(root, season):
    """Writes the saved race settings of `season` as plain numbers (data/simulations/race-settings);
    returns the file."""
    path = Path(root) / "simulations" / "race-settings" / f"{season}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(document(load(Path(root) / "simulations" / "rules" / f"{season}.pkl")))
    path.write_text(text, encoding="utf-8", newline="\n")
    return path
