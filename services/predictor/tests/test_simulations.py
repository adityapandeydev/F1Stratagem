"""The parts of the calendar simulation and of the season's table."""
from types import SimpleNamespace

import numpy as np
import pytest
from f1data import sealed

from predictor.race_runner import Prepared, RaceRunner, SealedRace, refuse_sealed
from predictor.season_table import race_points, ranks
from predictor.targets import OUTCOMES

WIN, OUTSIDE = OUTCOMES.index("win"), OUTCOMES.index("outside_points")


def _example(n=12, season=2023):
    return SimpleNamespace(event_key=f"{season}-05", season=season, session_type="R", cutoff_label="last",
                           driver_numbers=[str(i) for i in range(n)])


class _Model:
    """Orders the cars by pace and says which draws it ran."""

    def __init__(self, sign=1):
        self.sign, self.seen = sign, []
        self.retirements = SimpleNamespace(retire_rate=0.2, mechanical_share=0.5, apply=self._apply)

    def select(self, key):
        self.key = key

    def run(self, race, grid, setting, context, seed):
        self.seen.append(race[:, -1].tolist())
        self.seed = seed
        return np.argsort(np.argsort(self.sign * race, axis=1), axis=1) + 1

    @staticmethod
    def _apply(order, example, rng):
        return order, np.where(order == 1, WIN, OUTSIDE)


def _prepared(models, n=12):
    return Prepared(_example(n), [(m, (2023, "last"), {}, {}) for m in models])


def test_a_sealed_race_is_refused_and_the_one_before_it_is_open(monkeypatch):
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-05"}))
    with pytest.raises(SealedRace):
        refuse_sealed("2027-05")
    assert refuse_sealed("2027-04") == "2027-04"


def test_each_model_runs_half_of_the_draws_and_the_same_seed_gives_the_same_race():
    models = [_Model(), _Model(-1)]
    race = np.tile(np.arange(12.0), (101, 1))
    race[:, -1] = 100 + np.arange(101)              # names the draw
    runner = RaceRunner(models)
    places, outcomes = runner.run(_prepared(models), race, np.arange(1, 13), seed=4)
    first, second = models[0].seen[0], models[1].seen[0]
    assert models[0].seed == 4 != models[1].seed              # random numbers of its own for each model
    assert len(first) == 51 and len(second) == 50 and not set(first) & set(second)
    assert (places[np.isin(race[:, -1], first), 0] == 1).all() and (places[np.isin(race[:, -1], second), 0] == 12).all()
    again = runner.run(_prepared(models), race, np.arange(1, 13), seed=4)
    assert np.array_equal(places, again[0]) and np.array_equal(outcomes, again[1])


def test_points_count_only_classified_cars():
    final = np.tile(np.arange(1, 13), (200, 1))
    classified = np.ones(final.shape, dtype=bool)
    classified[:, 0] = False
    fastest = np.zeros(final.shape, dtype=bool)
    fastest[:100, 1] = True
    points, place = race_points(2023, "R", final, classified, fastest)
    assert (points[:, 0] == 0).all() and (place[:, 0] == 0).all()
    assert np.array_equal(points[:, 1], 18.0 + fastest[:, 1]) and np.array_equal(points[:, 11], np.zeros(200))
    assert np.array_equal(race_points(2025, "R", final, classified, fastest)[0][:, 1], np.full(200, 18.0))


def test_ties_are_decided_by_countback_and_full_ties_keep_the_order():
    counts = np.zeros((1, 3, 4))
    counts[0, 0, 2], counts[0, 1, 1], counts[0, 2, 1] = 2, 1, 1
    assert ranks(np.array([[25.0, 25.0, 25.0]]), counts).tolist() == [[3, 1, 2]]
    assert ranks(np.array([[26.0, 25.0, 25.0]]), counts).tolist() == [[1, 2, 3]]
