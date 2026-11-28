import numpy as np

from predictor.race import RaceModel


def _model():
    return RaceModel(pace=None, name="race:test")


def test_zero_bonus_reproduces_the_order():
    rng = np.random.default_rng(0)
    race = rng.normal(size=(400, 20))
    grid = np.arange(1, 21, dtype=float)[None, :]
    m = _model()
    a = m.positions(race, grid, 0.075, 0.6, 7)
    b = m.positions(race, grid, 0.075, 0.6, 7, front=0.0)
    c = m.order(race, grid, {"kappa": 0.075, "sigma": 0.6, "front": 0.0}, {"difficulty": 1.0}, 7)
    assert np.array_equal(a, b) and np.array_equal(a, c)


def test_bonus_moves_only_the_front_three_up():
    rng = np.random.default_rng(1)
    race = rng.normal(size=(2000, 20))
    grid = np.arange(1, 21, dtype=float)[None, :]
    m = _model()
    a = m.positions(race, grid, 0.05, 0.6, 3)
    b = m.positions(race, grid, 0.05, 0.6, 3, front=0.5)
    assert (b[:, :3].mean(axis=0) < a[:, :3].mean(axis=0)).all()
    # cars behind keep their order among themselves
    assert np.array_equal(np.argsort(a[:, 3:], axis=1), np.argsort(b[:, 3:], axis=1))


def _split_order(qualified, start, front):
    """Deterministic order (no grid term, no noise) of four equal cars under the split
    grid with rho 0, so the blended slot is the qualifying slot."""
    race = np.zeros((1, 4)) + np.array([0.3, 0.2, 0.1, 0.0])     # without a bonus: car 4 ahead
    setting = {"kappa": 0.0, "sigma": 0.0, "rho": 0.0, "front": front}
    return _model().order(race, np.asarray(start, dtype=float)[None, :], setting,
                          {"difficulty": 1.0, "qualified": np.asarray(qualified, dtype=float)}, 7)[0]


def test_a_demoted_pole_sitter_gets_no_front_bonus():
    """Review 2026-11-28: with the split grid, the bonus read the blended slot, so a
    pole-sitter demoted to 6th still received it."""
    # car 1 qualified 1st, starts 6th; cars 2-4 qualified 2-4 and start 1-3
    order = _split_order([1, 2, 3, 4], [6, 1, 2, 3], front=1.0)
    assert order[0] == 4                     # behind all three front-row starters
    assert sorted(order[1:]) == [1, 2, 3]


def test_a_promoted_car_gets_the_front_bonus():
    # car 4 qualified 5th and starts 3rd after penalties ahead: it gets the bonus
    order = _split_order([1, 2, 3, 5], [4, 1, 2, 3], front=1.0)
    assert order[3] <= 3 and order[0] == 4


def test_the_mask_is_unchanged_without_the_split():
    rng = np.random.default_rng(2)
    race = rng.normal(size=(300, 20))
    grid = np.arange(1, 21, dtype=float)[None, :]
    m = _model()
    a = m.positions(race, grid, 0.05, 0.6, 3, front=0.5)
    b = m.order(race, grid, {"kappa": 0.05, "sigma": 0.6, "front": 0.5}, {"difficulty": 1.0}, 3)
    c = m.order(race, grid, {"kappa": 0.05, "sigma": 0.6, "front": 0.5, "rho": 0.5},
                {"difficulty": 1.0, "qualified": None}, 3)
    assert np.array_equal(a, b) and np.array_equal(a, c)
