"""Race behaviour measured in earlier seasons that the lap simulator's fitted parts miss,
put on the simulator's inputs when a race is forecast (never while its settings are fitted)."""
from copy import copy
from dataclasses import dataclass

import numpy as np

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


# Per season, from the races before it only: the wear that gives the measured gain of a new
# set, the passes made on the first flying lap after a green stop, and the race pace spread
# that matches the pace errors. A later season uses the latest row.
RACE_DAY = {
    2021: RaceDay(wear_scale=2.622),
    2022: RaceDay(2.331, 1.4354003320384623, 0.85),
    2023: RaceDay(2.513, 1.8802345185758147),
    2024: RaceDay(2.134, 1.7922815641064127, 0.85),
    2025: RaceDay(2.003, 1.70092117666643, 0.85),
    2026: RaceDay(1.93, 1.70092117666643, 0.85),
}


def race_day(season):
    """The season's values (None before the first season they were measured for)."""
    known = [year for year in RACE_DAY if year <= season]
    return RACE_DAY[max(known)] if known else None


# Retirement by starting slot: (level, slope per ten slots from the middle of the grid) on
# the log-odds of retiring, fitted per season on the races before it.
SLOT_RISK = {
    2020: (-0.2084090908631705, 0.25303027462768585),
    2021: (-0.12269826845551352, 0.3096095981993919),
    2022: (-0.13978310823814022, 0.3597420870447844),
    2023: (-0.09234065293186354, 0.2723781996221773),
    2024: (-0.11140642765983531, 0.2988358258419312),
    2025: (-0.14930904200738676, 0.3836400338480005),
    2026: (-0.15300247326900746, 0.3998236410111126),
}


def slot_risk(season):
    """The season's (level, slope), or the latest before it (None before the first)."""
    known = [year for year in SLOT_RISK if year <= season]
    return SLOT_RISK[max(known)] if known else None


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
