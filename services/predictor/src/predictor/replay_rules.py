"""How races of a finished season run, for replays: the live race models' fitted parts, per race.

A replay needs from the live models everything but the pace: passing, following, tyre wear, pit
stops, safety cars, race length and accident chances. They are taken once per season, as the
forecast after qualifying has them, and saved (`save`, `load`), so a replay reads no session data.
The fitted parts come from the seasons before, as in the forecasts; two things use the season's own
races, because a replay looks back: the accident chances, and all of 2018, the first season with lap
data (its races run by the settings of 2019).
"""
import copy
import hashlib
import pickle
from dataclasses import dataclass, field, replace

import numpy as np
import pandas as pd

from f1data.f1db import SEALED

from . import battles
from .race_day import race_day
from .race_runner import Prepared, refuse_sealed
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
        if (season, int(event.round)) in SEALED:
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
               if (e.season, int(e.event_key[5:])) not in SEALED]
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
        refuse_sealed(example.event_key)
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
