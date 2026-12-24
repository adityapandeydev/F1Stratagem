"""The parts the calendar and driver swap simulations share."""
from types import SimpleNamespace

import numpy as np
import pytest

from predictor.race_runner import (INCIDENT, MECHANICAL, OTHER_POINTS, OUTSIDE, WIN, Prepared, RaceRunner, SealedRace, by_slot,
                                   keep_breakdowns, refuse_sealed)
from predictor.season_table import draw_fastest, race_points, ranks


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
        return np.argsort(np.argsort(self.sign * race, axis=1), axis=1) + 1

    @staticmethod
    def _apply(order, example, rng):
        return order, np.where(order == 1, WIN, OUTSIDE)


def _prepared(models, n=12):
    return Prepared(_example(n), [(m, (2023, "last"), {}, {}) for m in models])


@pytest.mark.parametrize("event", ["2026-21", "2026-22", "2026-23"])
def test_sealed_races_are_refused(event):
    with pytest.raises(SealedRace):
        refuse_sealed(event)
    example = _example()
    example.event_key = event
    with pytest.raises(SealedRace):                 # before anything is read: the view is never touched
        RaceRunner([]).prepare(None, example)


def test_a_race_before_the_seal_is_open():
    assert refuse_sealed("2026-20") == "2026-20"


def test_each_model_runs_half_of_the_draws_and_the_same_seed_gives_the_same_race():
    models = [_Model(), _Model(-1)]
    race = np.tile(np.arange(12.0), (101, 1))
    race[:, -1] = 100 + np.arange(101)              # names the draw
    runner = RaceRunner(models)
    places, outcomes = runner.run(_prepared(models), race, np.arange(1, 13), seed=4)
    first, second = models[0].seen[0], models[1].seen[0]
    assert len(first) == 51 and len(second) == 50 and not set(first) & set(second)
    assert (places[np.isin(race[:, -1], first), 0] == 1).all() and (places[np.isin(race[:, -1], second), 0] == 12).all()
    again = runner.run(_prepared(models), race, np.arange(1, 13), seed=4)
    assert np.array_equal(places, again[0]) and np.array_equal(outcomes, again[1])


def test_cars_that_broke_down_are_out_in_every_draw():
    order = np.tile(np.arange(1, 13), (4000, 1))    # car 0 always wins, car 11 is always last
    broken = np.zeros(12)
    broken[0], broken[4] = 30, 7
    final, outcomes = keep_breakdowns(order, _example(), np.full(12, 0.1), broken, np.random.default_rng(0))
    assert (np.sort(final, axis=1) == np.arange(1, 13)).all()
    assert (final[:, 4] == 12).all() and (final[:, 0] == 11).all()      # the earlier breakdown is last
    assert (outcomes[:, [0, 4]] == MECHANICAL).all() and (np.delete(outcomes, [0, 4], axis=1) != MECHANICAL).all()
    accident = np.delete(outcomes, [0, 4], axis=1) == INCIDENT
    assert abs(accident.mean() - 0.1) < 0.01
    finishers = np.isin(outcomes, (WIN, OTHER_POINTS, OUTSIDE))
    assert (final.max(axis=1, where=finishers, initial=0) == finishers.sum(axis=1)).all()     # retired cars behind
    assert (outcomes[final == 1] == WIN).all()


def test_no_breakdown_and_no_accident_leaves_the_order():
    order = np.argsort(np.random.default_rng(1).random((50, 12)), axis=1) + 1
    final, outcomes = keep_breakdowns(order, _example(), np.zeros(12), np.zeros(12), np.random.default_rng(0))
    assert np.array_equal(final, order) and ((outcomes == OTHER_POINTS) == ((order > 1) & (order <= 10))).all()


def test_points_count_only_classified_cars_and_the_fastest_lap_goes_to_one_of_them():
    final = np.tile(np.arange(1, 13), (200, 1))
    classified = np.ones(final.shape, dtype=bool)
    classified[:, 0] = False
    table = np.r_[0.0, np.ones(12)]
    fastest = draw_fastest(final, classified, table, np.random.default_rng(3))
    assert (fastest.sum(axis=1) == 1).all() and not fastest[:, 0].any()
    points, place = race_points(2023, "R", final, classified, fastest)
    assert (points[:, 0] == 0).all() and (place[:, 0] == 0).all()
    assert np.array_equal(points[:, 1], 18.0 + fastest[:, 1]) and np.array_equal(points[:, 11], np.zeros(200))
    assert np.array_equal(race_points(2025, "R", final, classified, fastest)[0][:, 1], np.full(200, 18.0))


def test_ties_are_decided_by_countback_and_full_ties_keep_the_order():
    counts = np.zeros((1, 3, 4))
    counts[0, 0, 2], counts[0, 1, 1], counts[0, 2, 1] = 2, 1, 1
    assert ranks(np.array([[25.0, 25.0, 25.0]]), counts).tolist() == [[3, 1, 2]]
    assert ranks(np.array([[26.0, 25.0, 25.0]]), counts).tolist() == [[1, 2, 3]]


def test_cars_starting_at_the_front_have_fewer_accidents():
    for season in (2018, 2023, 2026):
        chance = by_slot(np.full(20, 0.08), np.arange(1, 21)[None, :], season)
        assert chance.shape == (1, 20) and (np.diff(chance[0]) > 0).all() and chance[0, 0] < 0.065 < 0.08 < chance[0, -1]
