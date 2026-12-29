"""One race, simulated from given race pace and starting slots.

The calendar simulation brings its own pace and grid; the race itself is run
by the live forecast's two models, unchanged: the lap simulator for half of the draws and its
partner, the score model, for the other half, as the live forecasts pool them. Each model has random
numbers of its own (`part_seed`), so no two seasons share a race's luck. The result is every
draw's finishing order and outcomes, not only their chances, so draws can be added up over a
season.

Sealed races are refused (`refuse_sealed`)."""
from dataclasses import dataclass

import numpy as np

from f1data import sealed

from .race import withdraw


class SealedRace(PermissionError):
    pass


def refuse_sealed(event_key, root=None):
    """`event_key`, unless the race is sealed (`f1data.sealed`; `root`: in this data root)."""
    if sealed.is_sealed(event_key, root):
        raise SealedRace(f"{event_key} is sealed: no simulation may read it")
    return event_key


def part_seed(seed, index):
    """The seed of a race's model number `index`; the first keeps the race's own."""
    return seed if index == 0 else int(np.random.SeedSequence([seed, index]).generate_state(1)[0])


@dataclass
class Prepared:
    """A race's inputs besides pace and grid, per model: (model, settings key, settings, context)."""
    example: object
    parts: list


class RaceRunner:
    def __init__(self, parts):
        """`parts`: the live forecast's models (its mixture's `components`)."""
        self.parts = list(parts)

    def run(self, prepared, race, grid, seed):
        """(places, outcomes), draws x entrants. `race`: race pace, % of a lap, lower is faster;
        `grid`: starting slots, one row or one per draw. Which draws a model runs is drawn from `seed`."""
        race = np.asarray(race, dtype=float)
        grid = np.asarray(np.broadcast_to(grid, race.shape), dtype=float)
        turn = np.random.default_rng([seed, 20]).permutation(len(race))
        places, outcomes = np.empty(race.shape, dtype=int), np.empty(race.shape, dtype=int)
        for index, (rows, part) in enumerate(zip(np.array_split(turn, len(prepared.parts)), prepared.parts)):
            if len(rows):
                rows = np.sort(rows)
                places[rows], outcomes[rows] = self.run_part(prepared.example, part, race[rows], grid[rows],
                                                            part_seed(seed, index))
        return places, outcomes

    @staticmethod
    def run_part(example, prepared_part, race, grid, seed):
        """`run` with one of the models for every draw."""
        part, key, setting, context = prepared_part
        part.select(key)
        order = part.run(race, grid, setting, context, seed)
        final, outcomes = part.retirements.apply(order, example, np.random.default_rng([seed, 9]))
        withdrawn = context.get("withdrawn")
        if withdrawn is not None and withdrawn.any():
            final, outcomes = withdraw(final, outcomes, withdrawn, example)
        return final, outcomes


def incident_chance(retirements, example):
    """Each car's chance of an accident or driver error, without breakdowns."""
    if hasattr(retirements, "chances"):
        return retirements.chances(example)[0]
    return np.full(len(example.driver_numbers), retirements.retire_rate * (1 - retirements.mechanical_share))
