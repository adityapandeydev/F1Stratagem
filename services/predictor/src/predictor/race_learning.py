"""Race day values that move after every race (race_day.py holds each season's starting ones).

After a race, `measure` compares it with its own after-qualifying forecast: the lap time a
new set gave against the gain simulated at half, normal and double tyre wear, and the race
pace errors against the forecast spread. `race_day_for` then sets, from the races before a
forecast only (never the race itself; `available_utc`), the wear that gives the gain of recent races and
the pace spread by the size of recent errors; a race counts half as much every HALF_LIFE
measured races. The passes just after a stop stay as the season's value: learning them did
not predict the next race better.

A race measured again after its result was corrected gets a second row, known from the time it was
made: a forecast reads the latest row known at its cutoff, so making it again later reads the same.

Measurements up to the season pack are in race_learning.csv; later ones are appended to
<forecasts>/learning/<season>.jsonl by `predictor weekend score`."""
import json
from copy import copy
from dataclasses import asdict, dataclass, replace
from pathlib import Path

import numpy as np
import pandas as pd

from .laps import race_pace
from .race import SimulatedRace
from .race_day import RaceDay, race_day
from .race_sim import neutral_periods

HALF_LIFE = 10.0                # measured races
MIN_RACES = 30                  # measured races before a value moves
MIN_STOPS = 3                   # real stops that make a race's tyre gain
MIN_CARS = 6                    # cars with a race pace
WEARS = (0.5, 1.0, 2.0)
MAX_WEAR, SPREAD_LIMITS, MAX_ERROR = 3.5, (0.7, 1.3), 3.0
TRACE_DRAWS, PACE_DRAWS = 300, 4000
SHIPPED = Path(__file__).with_name("race_learning.csv")


@dataclass(frozen=True)
class Measured:
    event_key: str
    stops: int                  # real green stops with clean laps around them
    gain: float                 # seconds a lap a new set gave (NaN: too few stops)
    gain_half: float            # the same in the simulator, at WEARS
    gain_normal: float
    gain_double: float
    cars: int                   # with a race pace
    pace_error: float           # mean squared race pace error in forecast spreads (NaN: too few cars)
    available_utc: str | None = None     # known from: the result's time, or that of a later measurement
    measured_utc: str | None = None
    result_version: str | None = None    # the stored session it was measured on (weekend.snapshot_identity)
    code: str | None = None              # fingerprint of the model code


RECORD = ("available_utc", "measured_utc", "result_version", "code")       # about a measurement, not measured


def learned_path(data_root, season):
    from .weekend import forecasts_root
    return forecasts_root(Path(data_root)) / "learning" / f"{season}.jsonl"


def every_measurement(data_root=None):
    """Every stored row, in the order written."""
    rows = pd.read_csv(SHIPPED).to_dict("records") if SHIPPED.is_file() else []
    if data_root is not None:
        for path in sorted(learned_path(data_root, 0).parent.glob("*.jsonl")):
            rows += [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    names = list(Measured.__dataclass_fields__)
    frame = pd.DataFrame(rows, columns=names)
    number = [n for n in names if n not in ("event_key", *RECORD)]
    frame[number] = frame[number].astype(float)
    return frame


def _latest(rows):
    return rows.drop_duplicates("event_key", keep="last").sort_values("event_key").reset_index(drop=True)


def measurements(data_root=None):
    """Every measured race, oldest first; a later measurement of a race replaces an earlier one."""
    return _latest(every_measurement(data_root))


def _weights(count):
    return 0.5 ** (np.arange(count)[::-1] / HALF_LIFE)


def wear_scale(rows, recent=True):
    """The wear whose simulated gain equals the measured one (None: too few races). `recent`: recent races count more, as
    during a season; False: every race the same, as in the season's value (yearly.py)."""
    rows = rows.dropna(subset=["gain", "gain_half", "gain_normal", "gain_double"])
    if len(rows) < MIN_RACES:
        return None
    w = _weights(len(rows)) if recent else np.ones(len(rows))
    simulated = np.average(rows[["gain_half", "gain_normal", "gain_double"]].to_numpy(), axis=0, weights=w)
    real = np.average(rows.gain.to_numpy(), weights=w)
    if not (np.diff(simulated) > 0).all():
        return None
    if real <= simulated[2]:
        return float(np.interp(real, simulated, WEARS))
    return float(min(2 + (real - simulated[2]) / (simulated[2] - simulated[1]), MAX_WEAR))


def spread_ratio(rows):
    """Size of recent race pace errors over that of all measured races (None: too few races)."""
    rows = rows.dropna(subset=["pace_error"])
    if len(rows) < MIN_RACES:
        return None
    errors, cars = rows.pace_error.to_numpy(), rows.cars.to_numpy()
    recent = np.average(errors, weights=_weights(len(rows)) * cars)
    return float(np.clip(np.sqrt(recent / np.average(errors, weights=cars)), *SPREAD_LIMITS))


def race_day_for(event_key, cutoff, data_root=None):
    """The RaceDay a forecast of `event_key` at `cutoff` uses: its season's values, moved by the races
    known by then."""
    start = race_day(int(event_key[:4]))
    if start is None:
        return None
    rows = every_measurement(data_root)
    known = pd.to_datetime(rows.available_utc, utc=True, format="ISO8601") <= cutoff
    rows = _latest(rows[known & (rows.event_key != event_key)])
    wear, ratio = wear_scale(rows), spread_ratio(rows)
    return replace(start, wear_scale=start.wear_scale if wear is None else wear,
                   pace_spread=start.pace_spread * (1.0 if ratio is None else ratio))


def stop_gains(times, stops, neutral):
    """Seconds a lap each green stop gained: laps 2-4 after it against laps 4-2 before it,
    both against the cars that ran the whole window. `times`, `stops`: laps x cars;
    `neutral`: per lap."""
    laps, cars = times.shape
    gains = []
    for car in range(cars):
        for lap in np.flatnonzero(stops[:, car]):          # the in-lap
            first, last = lap - 4, lap + 4
            if first < 1 or last >= laps or neutral[first:last + 1].any() or stops[first:last + 1, car].sum() != 1:
                continue
            others = [o for o in range(cars) if o != car and not stops[first - 1:last + 1, o].any()
                      and np.isfinite(times[first:last + 1, o]).all()]
            around = [lap - 4, lap - 3, lap - 2, lap + 2, lap + 3, lap + 4]
            if len(others) < 4 or not np.isfinite(times[around, car]).all():
                continue
            against = times[:, car] - np.median(times[:, others], axis=1)
            gains.append(against[lap - 4:lap - 1].mean() - against[lap + 2:lap + 5].mean())
    return gains


def _real_gains(laps, numbers, count):
    laps = laps[laps.LapNumber <= count].assign(
        seconds=lambda f: f.LapTime.dt.total_seconds(), stop=lambda f: f.PitInTime.notna(),
        DriverNumber=lambda f: f.DriverNumber.astype(str))
    index = pd.RangeIndex(1, count + 1)
    times = laps.pivot_table(index="LapNumber", columns="DriverNumber", values="seconds",
                             aggfunc="first").reindex(index=index, columns=numbers).to_numpy(float)
    stops = laps.pivot_table(index="LapNumber", columns="DriverNumber", values="stop",
                             aggfunc="max").reindex(index=index, columns=numbers).eq(True).to_numpy(bool)
    neutral = np.zeros(count, dtype=bool)
    for start, _, length in neutral_periods(laps) or []:
        neutral[max(start - 2, 0):start + length + 1] = True
    return stop_gains(times, stops, neutral)


def _simulated_gain(trace, count):
    gains = []
    for time, event, age, run in zip(*(np.asarray(trace[k]) for k in ("time", "event", "wear_age", "run"))):
        if int(run) < count:
            continue
        neutral = np.isnan(age).all(axis=1) | np.isin(event, (2, 4)).any(axis=1)
        gains += stop_gains(np.diff(np.vstack([np.zeros(time.shape[1]), time]), axis=0), event == 1, neutral)
    return float(np.mean(gains)) if gains else np.nan


class _Inputs(Exception):
    pass


class _InputsOnly(SimulatedRace):
    """The lap simulator stopped where it would start: what it was given."""

    def order(self, race, grid, setting, context, seed, trace=False):
        raise _Inputs(self, race, grid, setting, context, seed)


def simulator_inputs(mixture, view, example):
    """(lap simulator, race pace draws, grid, setting, context, seed) of the race's forecast after qualifying, without
    the values of the race day. `mixture`: the after-qualifying KnownGridMixture, fitted as for its forecast; `view` at
    that forecast's cutoff."""
    probe = copy(mixture)
    probe.learns = probe.slot_risk = probe.known_grid = False       # as the values so far were measured
    probe.components = list(mixture.components)
    simulator = copy(mixture.components[0])
    simulator.__class__ = _InputsOnly
    probe.components[0] = simulator
    try:
        probe.predict(view, example)
    except _Inputs as taken:
        part = taken.args[0]
        part.__class__, part.race_day = type(mixture.components[0]), None     # the simulator itself again
        return taken.args
    raise RuntimeError("the simulator was not reached")


def measure(mixture, view, example, laps):
    """The Measured of a finished race. `mixture`: the after-qualifying KnownGridMixture,
    fitted as for its forecast; `view` at that forecast's cutoff; `laps` of the race."""
    part, race, grid, setting, context, seed = simulator_inputs(mixture, view, example)
    if race.shape[1] != len(example.driver_ids):
        raise ValueError(f"{example.event_key}: the simulator ran {race.shape[1]} of {len(example.driver_ids)} cars")
    finished = np.array([o in ("win", "other_points", "outside_points") for o in example.outcomes]) & ~example.excluded
    numbers = [str(n) for n in example.driver_numbers]
    pace = race_pace(laps).set_index("driver_number").pace
    real = np.array([pace.get(n, np.nan) if ok else np.nan for n, ok in zip(numbers, finished)], dtype=float)
    known = np.isfinite(real)
    row = Measured(example.event_key, 0, np.nan, np.nan, np.nan, np.nan, int(known.sum()), np.nan)
    if known.sum() < MIN_CARS:
        return row
    drawn = race[:PACE_DRAWS]
    if setting["sigma"] > 0:                               # the noise SimulatedRace.order adds
        drawn = drawn + setting["sigma"] * np.random.default_rng([seed, 8]).standard_normal(drawn.shape)
    drawn = drawn[:, known] - np.median(drawn[:, known], axis=1)[:, None]
    error = (real[known] - np.median(real[known]) - drawn.mean(axis=0)) / drawn.std(axis=0)
    row = replace(row, pace_error=float((error.clip(-MAX_ERROR, MAX_ERROR) ** 2).mean()))
    strategy = context.get("strategy") or {}
    dry = laps.Compound.astype(str).str.upper().isin(["INTERMEDIATE", "WET"]).mean() < 0.05
    if not dry or not strategy.get("pit_loss", 0) > 0 or finished.sum() < 8:
        return row
    count = int(context["laps"])
    gains = _real_gains(laps, numbers, count)
    if len(gains) < MIN_STOPS:
        return replace(row, stops=len(gains))
    simulated = []
    for wear in WEARS:
        part.race_day = RaceDay(wear_scale=wear)
        simulated.append(_simulated_gain(SimulatedRace.order(part, race[:TRACE_DRAWS], grid, setting, context, seed,
                                                             trace=True), count))
    return replace(row, stops=len(gains), gain=float(np.mean(gains)), gain_half=simulated[0],
                   gain_normal=simulated[1], gain_double=simulated[2])


def store(data_root, row):
    """Append the race's row unless the last one stored for it measured the same on the same result; whether it was written.
    A row that replaces another one is known from the time it was measured."""
    path = learned_path(data_root, row.event_key[:4])
    path.parent.mkdir(parents=True, exist_ok=True)
    line = {k: None if isinstance(v, float) and not np.isfinite(v) else v for k, v in asdict(row).items()}
    if path.is_file():
        stored = [json.loads(old) for old in path.read_text(encoding="utf-8").splitlines() if old.strip()]
        before = [old for old in stored if old["event_key"] == row.event_key]
        measured = lambda r: {k: v for k, v in r.items() if k not in RECORD}
        if before and measured(before[-1]) == measured(line) and before[-1].get("result_version") == line["result_version"]:
            return False
        if before:
            line["available_utc"] = line["measured_utc"]
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(line) + "\n")
    return True
