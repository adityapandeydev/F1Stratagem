"""One race, simulated from given race pace and starting slots.

The calendar and driver swap simulations bring their own pace and grid; the race itself is run
by the live forecast's two models, unchanged: the lap simulator for half of the draws and its
partner, the score model, for the other half, as the live forecasts pool them. The result is every
draw's finishing order and outcomes, not only their chances, so draws can be added up over a
season.

A replay of a finished race keeps the cars that really broke down (`broken`): they are out in
every draw, and only accidents and driver errors are drawn. The simulated race is run with all
cars and the retired ones are classified behind the finishers, as in the forecasts.

Sealed races are refused (`refuse_sealed`)."""
from dataclasses import dataclass

import numpy as np

from f1data.f1db import SEALED

from .race import withdraw
from .race_day import SLOT_RISK, slot_risk
from .rules import points_positions
from .targets import OUTCOMES

WIN, OTHER_POINTS, OUTSIDE = (OUTCOMES.index(o) for o in ("win", "other_points", "outside_points"))
MECHANICAL, INCIDENT = OUTCOMES.index("mechanical"), OUTCOMES.index("incident_or_other")


class SealedRace(PermissionError):
    pass


def refuse_sealed(event_key):
    """`event_key`, unless the race is sealed."""
    season, round_ = str(event_key).split("-")
    if (int(season), int(round_)) in SEALED:
        raise SealedRace(f"{event_key} is sealed: no simulation may read it")
    return event_key


@dataclass
class Prepared:
    """A race's inputs besides pace and grid, per model: (model, settings key, settings, context)."""
    example: object
    parts: list


class RaceRunner:
    def __init__(self, parts):
        """`parts`: the live forecast's models (its mixture's `components`)."""
        self.parts = list(parts)

    def prepare(self, view, example):
        """What a race needs besides pace and grid; made once, used for any number of runs."""
        refuse_sealed(example.event_key)
        key, parts = (example.season, example.cutoff_label), []
        for part in self.parts:
            part.pace._ensure_hyper(view, example.season)
            part._archive = view.archive
            if key not in part.settings:
                part.prepare_season(*key)
                part._fit_season(*key)
            part.select(key)
            context = part.forecast_context(view, example, part.start_context(view, example))
            parts.append((part, key, part.settings[key], context))
        return Prepared(example, parts)

    def run(self, prepared, race, grid, seed, broken=None):
        """(places, outcomes), draws x entrants. `race`: race pace, % of a lap, lower is faster;
        `grid`: starting slots, one row or one per draw; `broken`: the lap on which each car really
        broke down, 0 for none (None: breakdowns are drawn too, as in a forecast). Which draws a
        model runs is drawn from `seed`."""
        race = np.asarray(race, dtype=float)
        grid = np.asarray(np.broadcast_to(grid, race.shape), dtype=float)
        turn = np.random.default_rng([seed, 20]).permutation(len(race))
        places, outcomes = np.empty(race.shape, dtype=int), np.empty(race.shape, dtype=int)
        for rows, part in zip(np.array_split(turn, len(prepared.parts)), prepared.parts):
            if len(rows):
                rows = np.sort(rows)
                places[rows], outcomes[rows] = self.run_part(prepared.example, part, race[rows], grid[rows], seed, broken)
        return places, outcomes

    @staticmethod
    def run_part(example, prepared_part, race, grid, seed, broken=None):
        """`run` with one of the models for every draw."""
        part, key, setting, context = prepared_part
        part.select(key)
        order = part.run(race, grid, setting, context, seed)
        rng = np.random.default_rng([seed, 9])
        if broken is None:
            final, outcomes = part.retirements.apply(order, example, rng)
        else:
            chance = by_slot(incident_chance(part.retirements, example), grid, example.season)
            final, outcomes = keep_breakdowns(order, example, chance, broken, rng)
        withdrawn = context.get("withdrawn")
        if withdrawn is not None and withdrawn.any():
            final, outcomes = withdraw(final, outcomes, withdrawn, example)
        return final, outcomes


def incident_chance(retirements, example):
    """Each car's chance of an accident or driver error, without breakdowns."""
    if hasattr(retirements, "chances"):
        return retirements.chances(example)[0]
    return np.full(len(example.driver_numbers), retirements.retire_rate * (1 - retirements.mechanical_share))


def by_slot(chance, slots, season):
    """Accident chances (draws x entrants) moved by the starting slot, as the live forecast after
    qualifying does; seasons before the first measured one use its values."""
    level, slope = slot_risk(season) or SLOT_RISK[min(SLOT_RISK)]
    odds = np.clip(np.asarray(chance, dtype=float), 1e-4, 0.95)
    odds = odds / (1 - odds) * np.exp(level + slope * (np.asarray(slots, dtype=float) - 10.5) / 10)
    return odds / (1 + odds)


def keep_breakdowns(order, example, incident, broken, rng):
    """(places, outcomes) with the cars of `broken` (lap of the breakdown, 0: none) out in every
    draw and accidents drawn with the chances `incident` (one row, or one per draw) for the others. Behind the finishers come
    the accidents, then the breakdowns, the one that went furthest first."""
    draws, n = order.shape
    broken = np.asarray(broken, dtype=float)
    if broken.shape != (n,):
        raise ValueError("one breakdown lap per entrant")
    out = broken > 0
    accident = (rng.random((draws, n)) < np.asarray(incident)) & ~out
    behind = np.zeros(n)
    behind[out] = 2 + np.argsort(np.argsort(-broken[out], kind="stable"), kind="stable")
    key = np.where(out, behind * (n + 1), order + accident * (n + 1))
    ranking = np.argsort(key, axis=1, kind="stable")
    final = np.empty_like(order)
    np.put_along_axis(final, ranking, np.arange(1, n + 1)[None, :], axis=1)
    paying = points_positions(example.season, example.session_type)
    outcomes = np.where(final == 1, WIN, np.where(final <= paying, OTHER_POINTS, OUTSIDE))
    outcomes = np.where(accident, INCIDENT, outcomes)
    return final, np.where(out, MECHANICAL, outcomes)
