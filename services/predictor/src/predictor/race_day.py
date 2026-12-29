"""Race behaviour measured in earlier seasons that the lap simulator's fitted parts miss,
put on the simulator's inputs when a race is forecast (never while its settings are fitted)."""
from copy import copy
from dataclasses import dataclass

import numpy as np

from .season_values import columns, known
from .targets import OUTCOMES


@dataclass(frozen=True)
class RaceDay:
    wear_scale: float = 1.0    # times the field's tyre wear: the lap time a new set really gains
    exit_shift: float = 0.0    # on the log-odds of a pass on the first flying lap after a green stop
    pace_spread: float = 1.0   # times the spread of each car's race pace draws around its mean

    def __post_init__(self):
        if not (np.isfinite([self.wear_scale, self.exit_shift, self.pace_spread]).all()
                and self.wear_scale >= 0 and self.pace_spread > 0):
            raise ValueError(f"impossible race day values: {self}")

    def apply(self, pace, passes, strategy):
        """(pace draws, PassModel, strategy inputs) of `race_sim.simulate` with these values;
        what is passed in is left as it is."""
        if self.pace_spread != 1.0:
            middle = pace.mean(axis=0)
            pace = middle + self.pace_spread * (pace - middle)
        if self.exit_shift:
            passes = copy(passes)
            passes.coef = np.append(passes.coef, self.exit_shift)     # the kernel's optional 7th
        if strategy and self.wear_scale != 1.0:
            strategy = {**strategy, "wear": strategy["wear"] * self.wear_scale}
        return pace, passes, strategy


# Per season, from the races before it only (season_values.csv): the wear that gives the measured gain of a new
# set, the passes made on the first flying lap after a green stop, and the race pace spread
# that matches the pace errors.
RACE_DAY = {season: RaceDay(*values) for season, values in columns("wear_scale", "exit_shift", "pace_spread").items()}


def race_day(season):
    """The season's values; None before the first season they were measured for. A season after the last is an error."""
    return RACE_DAY[season] if known(RACE_DAY, season, "race day values") else None


# Retirement by starting slot: (level, slope per ten slots from the middle of the grid) on
# the log-odds of retiring, fitted per season on the races before it.
SLOT_RISK = columns("slot_level", "slot_slope")


def slot_risk(season):
    """The season's (level, slope); None before the first. A season after the last is an error."""
    return SLOT_RISK[season] if known(SLOT_RISK, season, "retirement chances by starting place") else None


def outcomes_by_slot(outcomes, slots, level, slope):
    """The outcome table (entrants x targets.OUTCOMES) with each car's retirement chance
    moved by its starting slot. The win chance and the split between the two kinds of
    retirement stay. The places do not move, and points follow the place: the points chance stays too,
    and the change is taken from or given to the finishes outside the points. Only a retirement
    chance that leaves no room for the points chance lowers it."""
    win, points, outside, mechanical, incident = (OUTCOMES.index(o) for o in
                                                  ("win", "other_points", "outside_points", "mechanical",
                                                   "incident_or_other"))
    out = np.array(outcomes, dtype=float)
    before = out[:, mechanical] + out[:, incident]
    odds = np.clip(before, 1e-4, 0.95)
    odds = odds / (1 - odds) * np.exp(level + slope * (np.asarray(slots, dtype=float) - 10.5) / 10)
    after = np.where((before > 0) & (before <= 0.95), odds / (1 + odds), before)
    after = np.minimum(after, 1 - out[:, win])
    for kind in (mechanical, incident):
        out[:, kind] *= np.divide(after, before, out=np.ones_like(after), where=before > 0)
    rest = 1 - out[:, win] - after
    out[:, points] = np.minimum(out[:, points], rest)
    out[:, outside] = rest - out[:, points]
    return out
