"""The qualifying forecast (before the weekend and after practice), corrected by what earlier qualifyings show and the
pace model leaves out: how a driver and a car went at this circuit before, their recent places
and gaps, and the driver's championship place. After practice it also reads what the weekend's
own practice shows besides the pace the pace model takes from it (practice_facts), in the seasons
whose rows have those facts: the ones with two or more seasons to learn from. Which weights it uses
depends on the sessions run so far (`moment`). Once sprint qualifying is in, the practice before it
counts only through the pace model: the weights learned on practice fitted those weekends worse.

`correction` adds one weighted sum of these facts to each entrant's mean pace (% of a lap). The
weights of a season and cutoff are fitted on the misses of this same forecast in the dry
qualifyings of the seasons before it, pulled towards none (ridge); a later season uses the latest
rows of qualifying_form.csv. The settings and saved fits of the pace model are the ones of the model
without the correction."""
from functools import lru_cache
from pathlib import Path
from weakref import WeakKeyDictionary

import numpy as np
import pandas as pd

from .baselines import dense_ranks, rank_championship
from .laps import wet_session
from .pace import PaceModel
from .practice_facts import PRACTICE_FACTS, practice_facts

FIRST_SEASON = 2019             # qualifyings read
SLOWEST = 1.07                  # of a segment's best: slower times are not a pace
LARGEST_GAP = 3.0               # % behind the field's middle a gap counts at most
PULL = 0.3                      # races at the field's middle added to every average
FACTS = ("place_championship", "driver_gap_2", "driver_gap_8", "driver_gap_25", "driver_place", "driver_circuit",
         "car_gap_2", "car_gap_8", "car_gap_25", "car_place", "car_circuit", "teammate_8", "teammate_30",
         "new_driver", "season_start", "forecast")
TABLE = Path(__file__).with_name("qualifying_form.csv")
MOMENTS = (("SQ", "after_SQ"), ("FP3", "last"), ("FP2", "after_FP2"), ("FP1", "after_FP1"))
_READ = WeakKeyDictionary()     # archive -> {session: its rows}, as long as the archive is open


def one_lap_pace(seconds):
    """Each driver's pace in % of a lap from every segment (drivers x segments, NaN without a
    time), against the field's mean; the track's gain between segments taken out."""
    seconds = np.asarray(seconds, dtype=float)
    pace = np.full(len(seconds), np.nan)
    ran = np.isfinite(seconds).any(axis=0)
    seconds = seconds[:, ran]
    if not ran.any():
        return pace
    with np.errstate(invalid="ignore"):
        lap = np.where(seconds <= SLOWEST * np.nanmin(seconds, axis=0), 100 * np.log(seconds), np.nan)
    driver, segment = np.nonzero(np.isfinite(lap))
    if len(set(driver)) < 5:
        return pace
    design = np.zeros((len(driver), sum(lap.shape)))
    design[np.arange(len(driver)), driver] = 1
    design[np.arange(len(driver)), len(lap) + segment] = 1
    fitted = np.linalg.lstsq(design, lap[driver, segment], rcond=None)[0][:len(lap)]
    timed = np.isfinite(lap).any(axis=1)
    pace[timed] = fitted[timed] - fitted[timed].mean()
    return pace


def read_qualifying(view, session_id):
    """One earlier qualifying: driver, car (lineage), `gap` and `mate` (the gap to the field's and
    to the team's mean, % of a lap; NaN if wet) and `place` (0 pole to 1 last, less a half)."""
    read = _READ.setdefault(view.archive, {})
    if session_id not in read:
        results = view.results(session_id)
        ids = view.entrants(session_id).set_index("driver_number")
        numbers = results.DriverNumber.astype(str)
        rows = pd.DataFrame({"driver": numbers.map(ids.driver_id), "car": numbers.map(ids.lineage_id)})
        rows["place"] = pd.to_numeric(results.Position, errors="coerce").to_numpy() / len(results) - 0.5
        segments = [s for s in ("Q1", "Q2", "Q3") if s in results]
        seconds = np.column_stack([pd.to_timedelta(results[s], errors="coerce").dt.total_seconds() for s in segments])
        dry = not wet_session(view.laps(session_id))
        rows["pace"] = one_lap_pace(seconds) if dry else np.nan
        rows["gap"] = rows.pace.clip(upper=LARGEST_GAP)
        rows["mate"] = rows.gap - rows.groupby("car").gap.transform("mean")
        read[session_id] = rows
    return read[session_id]


def _average(past, column, half_life=None):
    """The mean of `column` over earlier qualifyings (`ago`: races back), pulled to the middle."""
    past = past[past[column].notna()]
    if past.empty:
        return np.nan
    weight = np.ones(len(past)) if half_life is None else 0.5 ** (past.ago.to_numpy() / half_life)
    return float((weight * past[column].to_numpy()).sum() / (weight.sum() + PULL))


def facts(view, example, mean, circuit_of):
    """Entrants x FACTS as known at the example's cutoff; NaN where a driver or car has no
    earlier qualifying. `mean`: the forecast's mean pace; `circuit_of`: event -> circuit."""
    earlier = view.sessions[(view.sessions.session_type == "Q") & (view.sessions.event_key != example.event_key)
                            & (view.sessions.season >= FIRST_SEASON)].sort_values("available_at_utc")
    here = circuit_of(example.event_key)
    rows = [read_qualifying(view, s.session_id).assign(ago=len(earlier) - i, same=here is not None
                                                       and circuit_of(s.event_key) == here)
            for i, s in enumerate(earlier.itertuples())]
    rows = pd.concat(rows, ignore_index=True) if rows else pd.DataFrame(
        columns=["driver", "car", "place", "gap", "mate", "ago", "same"])
    drivers = dict(tuple(rows.groupby("driver")))
    cars = dict(tuple(rows.groupby(["car", "ago"], as_index=False)[["place", "gap"]].mean()
                      .merge(rows[["ago", "same"]].drop_duplicates(), on="ago").groupby("car")))
    rank = np.minimum(dense_ranks(rank_championship(view, example)), 22) / 20
    middle = float(np.mean(mean))
    lineages = list(example.lineage_ids) or [None] * len(mean)
    none = rows.iloc[:0]
    out = []
    for i, (driver, car) in enumerate(zip(example.driver_ids, lineages)):
        own, team = drivers.get(driver, none), cars.get(car, none)
        d = [_average(own, "gap", h) for h in (2.0, 8.0, 25.0)]
        c = [_average(team, "gap", h) for h in (2.0, 8.0, 25.0)]
        at = [_average(past[past.same.astype(bool)], "gap") for past in (own, team)]
        at = [long if np.isnan(value) else value for value, long in zip(at, (d[2], c[2]))]
        out.append([rank[i], *d, _average(own, "place", 3.0), at[0], *c, _average(team, "place", 3.0), at[1],
                    _average(own, "mate", 8.0), _average(own, "mate", 30.0), float(np.isnan(d[1])),
                    1 / int(example.event_key[5:7]), mean[i] - middle])
    return np.array(out, dtype=float)


@lru_cache(maxsize=1)
def weights():
    """{cutoff: {season: table of missing (used where a fact is NaN), middle, scale, weight, ordered
    as FACTS, then PRACTICE_FACTS if the season has them}}."""
    table = pd.read_csv(TABLE, float_precision="round_trip")
    out = {}
    for (cutoff, season), rows in table.groupby(["cutoff", "season"]):
        names = FACTS if len(rows) == len(FACTS) else FACTS + PRACTICE_FACTS
        out.setdefault(cutoff, {})[int(season)] = rows.set_index("fact").loc[list(names)]
    return out


def fit(values, misses, names=FACTS):
    """A season's row of the table from the facts and misses (% of a lap) of earlier seasons; a
    fact none of them has gets no weight."""
    seen = np.isfinite(values).any(axis=0)
    missing = np.zeros(len(names))
    missing[seen] = np.nanmedian(values[:, seen], axis=0)
    values = np.where(np.isnan(values), missing, values)
    middle, scale = values.mean(axis=0), values.std(axis=0)
    scale = np.where(scale > 0, scale, 1.0)
    z, miss = (values - middle) / scale, np.clip(misses, -1.5, 1.5)
    weight = np.linalg.solve(z.T @ z + 300.0 * np.eye(len(names)), z.T @ (miss - miss.mean()))
    return pd.DataFrame({"fact": names, "missing": missing, "middle": middle, "scale": scale, "weight": weight})


def moment(view, example):
    """The rows of the table for the example: 'pre_weekend', else by the latest session of its event run so far."""
    if example.cutoff_label == "pre_weekend":
        return "pre_weekend"
    run = set(view.sessions[view.sessions.event_key == example.event_key].session_type)
    return next((rows for session, rows in MOMENTS if session in run), example.cutoff_label)


def correction(view, example, mean, circuit_of):
    """Added to each entrant's mean pace (none before the first season of the table, or at a
    moment it has no rows for)."""
    seasons = weights().get(moment(view, example), {})
    known = [season for season in seasons if season <= example.season]
    if not known:
        return np.zeros(len(mean))
    row = seasons[max(known)]
    values = facts(view, example, mean, circuit_of)
    if len(row) > len(FACTS):
        values = np.hstack([values, practice_facts(view, example)])
    values = np.where(np.isnan(values), row.missing.to_numpy(), values)
    return ((values - row.middle.to_numpy()) / row["scale"].to_numpy()) @ row.weight.to_numpy()


class FormPaceModel(PaceModel):
    """A pace model whose qualifying forecast has the correction."""

    @classmethod
    def over(cls, model):
        out = cls.__new__(cls)
        out.__dict__.update(model.__dict__)
        out.fit_name = getattr(model, "fit_name", None) or model.name       # the same settings and saved fits
        out.name = model.name + "-form"
        return out

    def distribution(self, view, example):
        mean, cov = super().distribution(view, example)
        return mean + correction(view, example, mean, lambda event: self.circuit(view, event)), cov
