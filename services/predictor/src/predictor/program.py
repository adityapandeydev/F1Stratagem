"""The pace filter: Python records what happens, the native module does the arithmetic.

Which states exist, when they are added, reset or removed, and which states every
observation touches depend only on the sessions, never on the settings' values. A
`Recorder` walks the sessions once, keeps that bookkeeping (state keys, the current
event) and emits a flat program. `Recorder.replay(hyper)` hands the program to
`predictor_native`, which runs the Kalman filter for those settings and returns the
log-likelihood and the final mean and covariance. A settings fit records once and
replays the same program for every candidate.
"""
from dataclasses import dataclass

import numpy as np

from .rules import REGULATION_CHANGES

try:
    import predictor_native
except ImportError as error:   # pragma: no cover - the build step is part of installing the service
    raise ImportError("predictor_native is not built; run `make predictor-native`") from error

# a car's pace, a driver's, a car's offset in a session type, a car's effect in one weekend,
# a driver's offset in races
KINDS = ("car", "driver", "offset", "weekend", "driver_offset")
REFERENCE_TYPE = "Q"           # the session type read without an offset
WET_SUFFIX = "W"               # a session in wet or mixed conditions: "QW", "FP2W" (own noise, shared offsets)
DAY_SCALE = 14.0               # drift variances are per 14 days

# opcodes; every op is one row of `ops`: (code, a, b, c)
ADVANCE = 0   # a = steps (index into floats), b = ordinary season starts crossed, c = regulation season starts crossed
ADD = 1       # a = kind
RESET = 2     # a = start in ints, b = count, c = kind: state indices returned to that kind's prior
UPDATE = 3    # a = group index
DROP = 4      # a = start in ints, b = count: state indices removed (never read again)


def base_type(session_type):
    """The dry session type a wet one belongs to ("FP2W" -> "FP2")."""
    if session_type.endswith(WET_SUFFIX) and session_type[:-1] in ("Q", "SQ", "FP1", "FP2", "FP3", "T", "R"):
        return session_type[:-1]
    return session_type


@dataclass
class Program:
    ops: np.ndarray            # (n, 4) int64
    floats: np.ndarray         # steps for ADVANCE, estimation covariances
    ints: np.ndarray           # index lists for RESET and DROP
    group_rows: np.ndarray     # per group: first driver row, number of drivers, noise type index,
                               # offset of its estimation covariance in `floats` (-1: none)
    row_starts: np.ndarray     # per driver row: start in `entries` (rows of a group are consecutive), plus the end
    entries: np.ndarray        # state indices of every design row
    values: np.ndarray         # observed log times x 100, one per driver row
    noise_types: tuple

    def arrays(self):
        return (self.ops.ravel(), self.floats, self.ints, self.group_rows.ravel(), self.row_starts, self.entries,
                self.values)


@dataclass
class State:
    """The filter after a replay."""
    keys: list                 # (kind, key) of every state, in index order
    mean: np.ndarray
    cov: np.ndarray
    objective: float           # log-likelihood of every observation

    @property
    def index(self):
        return {key: i for i, key in enumerate(self.keys)}

    @property
    def kind(self):
        return [kind for kind, _ in self.keys]

    def design(self, rows):
        """Design matrix of `Recorder.columns` rows (state indices)."""
        design = np.zeros((len(rows), len(self.keys)))
        for row, entries in enumerate(rows):
            for index in entries:
                design[row, index] += 1.0
        return design


def settings(hyper, noise_types):
    """Settings as the arrays the native filter reads, one value per kind of state."""
    priors = [hyper.car_prior, hyper.driver_prior, hyper.offset_prior, hyper.weekend_prior, hyper.driver_offset_prior]
    drifts = [hyper.car_drift, hyper.driver_drift, hyper.offset_drift, 0.0, hyper.driver_offset_drift]
    winters = [hyper.car_winter, hyper.driver_winter, 0.0, 0.0, 0.0]
    multiplied = [1.0, 0.0, 1.0, 0.0, 0.0]       # whose winter new regulations multiply: the car's
    noise = [hyper.noise.get(t, 0.0) for t in noise_types]
    return (*(np.array(values, dtype=np.float64) for values in (priors, drifts, winters, multiplied)),
            float(hyper.regulation_multiplier), np.array(noise, dtype=np.float64), float(hyper.estimate_scale),
            float(hyper.robust_dof))


class Recorder:
    """A pace filter run, recorded. Drive it like a filter (advance, start_event,
    update), then `replay(hyper)` for the state under any settings. `columns` adds the
    states a forecast reads."""

    def __init__(self, noise_types, retire=None):
        self.noise_types = list(noise_types)
        # the last group that reads each state ((kind, key) -> group index), as recorded
        self.last_use = {}
        # retire: a previous recording's `last_use` of the same run; each state is then
        # removed after the last group that reads it. Marginalising out a state nothing
        # reads again is exact: the log-likelihood is unchanged, the filter smaller
        # (retired drivers and teams). Only for a likelihood: the final state then lacks
        # those states.
        self._retire_at = {}
        for key, group in (retire or {}).items():
            self._retire_at.setdefault(group, []).append(key)
        self.index, self.kind = {}, []          # which state sits at which index
        self.time, self.event = None, None
        self.ops, self.floats, self.ints = [], [], []
        self.groups, self.row_starts, self.entries, self.values = [], [], [], []
        self._program = None

    def _float(self, value):
        self.floats.append(float(value))
        return len(self.floats) - 1

    def _op(self, code, a, b=0, c=0):
        self.ops.append((code, a, b, c))
        self._program = None

    @staticmethod
    def _seasons(start, end):
        years = range(start.year + 1, end.year + 1)
        regulation = sum(1 for y in years if y in REGULATION_CHANGES)
        return len(years) - regulation, regulation

    def column(self, key, kind):
        self.last_use[(kind, key)] = len(self.groups)
        if (kind, key) not in self.index:
            self._op(ADD, KINDS.index(kind))
            self.index[(kind, key)] = len(self.kind)
            self.kind.append(kind)
        return self.index[(kind, key)]

    def advance(self, time):
        if self.time is not None and time > self.time:
            ordinary, regulation = self._seasons(self.time, time)
            steps = (time - self.time).total_seconds() / 86400 / DAY_SCALE
            self._op(ADVANCE, self._float(steps), ordinary, regulation)
        self.time = time if self.time is None else max(self.time, time)

    def start_event(self, event):
        """A new event: weekend effects return to their prior."""
        self.event = event
        states = [i for i, kind in enumerate(self.kind) if kind == "weekend"]
        if states:
            start = len(self.ints)
            self.ints += states
            self._op(RESET, start, len(states), KINDS.index("weekend"))

    def columns(self, cars, drivers, session_type="Q"):
        """State indices each driver's pace reads, adding states seen for the first time."""
        rows = []
        base = base_type(session_type)
        for car, driver in zip(cars, drivers):
            row = [self.column(car, "car"), self.column(driver, "driver")]
            if base != REFERENCE_TYPE:
                row.append(self.column((car, base), "offset"))
            if base == "R":
                row.append(self.column((driver, base), "driver_offset"))
            row.append(self.column(car, "weekend"))
            rows.append(row)
        return rows

    def update(self, cars, drivers, values, session_type="Q", covariance=None):
        """Relative update: every driver against the first one in the group. `covariance`:
        the estimation covariance of `values` (a pace fitted from laps)."""
        first_row = len(self.row_starts)
        for row in self.columns(cars, drivers, session_type):
            self.row_starts.append(len(self.entries))
            self.entries += row
        self.values += [float(v) for v in values]
        self._op(UPDATE, len(self.groups))
        offset = -1
        if covariance is not None:
            offset = len(self.floats)
            self.floats += [float(v) for v in np.asarray(covariance, dtype=float).ravel()]
        self.groups.append((first_row, len(cars), self.noise_types.index(session_type), offset))
        if len(self.groups) - 1 in self._retire_at:
            self._drop(self._retire_at[len(self.groups) - 1])

    def _drop(self, keys):
        """Remove `keys` (those present) from the state."""
        present = sorted(self.index[key] for key in keys if key in self.index)
        if not present:
            return
        start = len(self.ints)
        self.ints += present
        self._op(DROP, start, len(present))
        removed, ordered = set(present), self.keys
        keep = [i for i in range(len(self.kind)) if i not in removed]
        self.index = {ordered[i]: position for position, i in enumerate(keep)}
        self.kind = [self.kind[i] for i in keep]

    @property
    def keys(self):
        return sorted(self.index, key=self.index.get)

    def program(self):
        if self._program is None:
            self._program = Program(
                ops=np.array(self.ops, dtype=np.int64).reshape(-1, 4), floats=np.array(self.floats, dtype=np.float64),
                ints=np.array(self.ints, dtype=np.int64), group_rows=np.array(self.groups, dtype=np.int64).reshape(-1, 4),
                row_starts=np.array(self.row_starts + [len(self.entries)], dtype=np.int64),
                entries=np.array(self.entries, dtype=np.int64), values=np.array(self.values, dtype=np.float64),
                noise_types=tuple(self.noise_types))
        return self._program

    def objective(self, hyper):
        """Log-likelihood under `hyper` (the settings fit's objective)."""
        p = self.program()
        return predictor_native.log_likelihood(*p.arrays(), *settings(hyper, p.noise_types))

    def replay(self, hyper):
        """The state under `hyper`, with the log-likelihood."""
        p = self.program()
        likelihood, mean, cov = predictor_native.filter_state(*p.arrays(), *settings(hyper, p.noise_types))
        return State(keys=self.keys, mean=mean, cov=cov, objective=float(likelihood))
