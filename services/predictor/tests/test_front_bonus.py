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


def _fit_with(monkeypatch, split_grid, front_bonus, loss):
    """RaceModel._fit_season_settings on two fake earlier races, a single candidate
    (kappa 0.1, sigma 0.2), forecasts standing in for themselves and `loss(setting)` as
    each race's RPS: the settings the fit chooses."""
    import types
    from predictor import evaluation
    m = RaceModel.__new__(RaceModel)
    m.split_grid, m.front_bonus, m.stable_fit, m.overtaking = split_grid, front_bonus, False, False
    m.settings, m._draws = {}, {}
    earlier = [types.SimpleNamespace(event_key=f"2022-0{i}", session_type="R", cutoff_label="after_grid", season=2022)
               for i in (1, 2)]
    for e in earlier:
        m._draws[(e.event_key, e.cutoff_label, 2023)] = (None, None, {})
    m.candidates = lambda: iter([{"kappa": 0.1, "sigma": 0.2}])
    m.run = lambda race, grid, setting, context, seed: dict(setting)
    m.forecast = lambda example, positions, seed, metadata, withdrawn=None, grid=None: positions
    monkeypatch.setattr(evaluation, "score", lambda forecast, example: {"rps": loss(forecast)})
    m._fit_season_settings(2023, "after_grid", earlier)
    return m.settings[(2023, "after_grid")]


def test_with_the_split_the_bonus_is_fitted_first_on_the_single_grid_term(monkeypatch):
    """Review 2026-11-29: the combination fits the bonus exactly as the bonus alone (no rho in
    the setting: the single grid term), then rho alone with the bonus held fixed. The loss
    below would pick bonus 0.6 had rho 0.5 been fitted first."""
    def loss(s):
        rho, front = s.get("rho", 1.0), s.get("front", 0.0)
        best_front = 0.3 if rho == 1.0 else 0.6
        return (front - best_front) ** 2 + (0.0 if "rho" not in s else 2.0 * (rho - 0.5) ** 2)
    alone = _fit_with(monkeypatch, False, True, loss)
    both = _fit_with(monkeypatch, "alone", True, loss)
    assert alone["front"] == both["front"] == 0.3
    assert both["rho"] == 0.5 and both["kappa"] == alone["kappa"] and both["sigma"] == alone["sigma"]
    # a rho that cannot help keeps rho 1 (ties to the first), the bonus alone's settings
    flat = _fit_with(monkeypatch, "alone", True, lambda s: (s.get("front", 0.0) - 0.3) ** 2)
    assert flat["rho"] == 1.0 and flat["front"] == 0.3


def test_rho_one_with_the_bonus_reproduces_the_bonus_alone():
    rng = np.random.default_rng(4)
    race = rng.normal(size=(500, 8))
    start = np.array([[2.0, 1.0, 3.0, 8.0, 4.0, 5.0, 6.0, 7.0]])     # car 4 demoted from 3rd to 8th
    qualified = np.array([2.0, 1.0, 4.0, 3.0, 5.0, 6.0, 7.0, 8.0])
    m = _model()
    bonus = {"kappa": 0.1, "sigma": 0.3, "front": 0.4}
    alone = m.order(race, start, bonus, {"difficulty": 1.0}, 9)
    both = m.order(race, start, {**bonus, "rho": 1.0}, {"difficulty": 1.0, "qualified": qualified}, 9)
    assert np.array_equal(alone, both)
    # with rho below 1 the bonus still goes to the physical slots 1-3, not the blended ones
    blended = m.order(race, start, {**bonus, "rho": 0.0}, {"difficulty": 1.0, "qualified": qualified}, 9)
    plain = m.order(race, qualified[None, :], {"kappa": 0.1, "sigma": 0.3}, {"difficulty": 1.0}, 9)
    assert not np.array_equal(blended, plain)
