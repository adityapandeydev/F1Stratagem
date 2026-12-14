import numpy as np
import pandas as pd

from predictor.championship import standings
from predictor.season import SeasonSimulator, teams_at

END = pd.Timestamp("2030-01-01", tz="UTC")


def _entries(rows):
    return pd.DataFrame(rows, columns=["season", "round", "session_type", "driver", "team", "position", "fastest"])


def _sim():
    return SeasonSimulator(model=None, setting={}, fastest=np.zeros(31), draws=3)


def test_driver_race_offset_walks_at_its_own_rate_and_weekend_resets():
    from types import SimpleNamespace
    from predictor.pace import Hyper
    from predictor.program import DAY_SCALE

    hyper = Hyper(driver_offset_drift=0.04, offset_drift=0.001)
    state = SimpleNamespace(kind=["driver_offset", "weekend"], mean=np.zeros(2), cov=np.eye(2))
    designs = {"Q": np.array([[0., 1.]]), "R": np.array([[1., 1.]])}
    pace = SimpleNamespace(hyper=hyper, _ensure_hyper=lambda *args: None,
                           state_at=lambda *args: (state, designs))
    sim = _sim()
    sim.model = SimpleNamespace(pace=pace)
    s = sim._state(None, SimpleNamespace(season=2025))
    assert s["fresh"].tolist() == [False, True]
    assert s["drift"].tolist() == [0.04, 0.0]
    times = [END, END + pd.Timedelta(days=DAY_SCALE)]
    paths = sim.state_paths(s, times, np.random.default_rng(43))
    rng = np.random.default_rng(43)
    rng.standard_normal((3, 2))
    np.testing.assert_allclose(paths[:, 1, 0] - paths[:, 0, 0], rng.standard_normal(3) * 0.2)
    np.testing.assert_allclose(paths[:, 1, 1], rng.standard_normal(3))


def test_driver_missing_from_the_roster_keeps_points_and_title_chance():
    # 2020 before Sakhir: Hamilton leads but is not in the next race's roster
    carried = standings(_entries([
        (2020, 1, "R", "hamilton", "mercedes", 1, False), (2020, 1, "R", "bottas", "mercedes", 2, False),
        (2020, 1, "R", "russell", "williams", 3, False)]), END)
    roster = ["bottas", "russell"]
    add = np.array([[0.0, 0.0], [10.0, 0.0], [0.0, 30.0]])          # three simulated seasons
    gp = np.zeros((3, 2, 3))
    out = _sim()._tables(add, gp, roster, carried, {"bottas": "mercedes", "russell": "mercedes"})
    assert out["drivers"] == ["bottas", "russell", "hamilton"]
    i = out["drivers"].index("hamilton")
    assert (out["points"][:, i] == 25).all()
    assert out["rank"][:, i].tolist() == [1, 2, 2]     # Bottas 18 + 0 | 18 + 10 | 18, Russell 15 | 15 | 15 + 30
    assert out["points"][:, 1].tolist() == [15.0, 15.0, 45.0]


def test_known_seat_change_wins_over_the_last_result():
    # 2019 before Belgium: Albon has moved to Red Bull, Gasly to Toro Rosso
    teams = pd.DataFrame({"season": [2019, 2019], "lineage_id": ["milton_keynes", "faenza"],
                          "constructor_id": ["red_bull", "toro_rosso"]})
    seats = teams_at(["albon", "gasly", "kubica"], ["milton_keynes", "faenza", None], 2019, teams,
                     {"albon": "toro_rosso", "gasly": "red_bull", "kubica": "williams"})
    assert seats == {"albon": "red_bull", "gasly": "toro_rosso", "kubica": "williams"}
    carried = standings(_entries([
        (2019, 1, "R", "albon", "toro_rosso", 1, False), (2019, 1, "R", "gasly", "red_bull", 2, False)]), END)
    out = _sim()._tables(np.array([[18.0, 0.0]]), np.zeros((1, 2, 3)), ["albon", "gasly"], carried, seats)
    c = dict(zip(out["constructors"], out["constructor_points"][0]))
    assert c == {"red_bull": 18.0 + 18.0, "toro_rosso": 25.0}         # Albon's new points go to Red Bull


def test_countback_keeps_finishes_deeper_than_the_remaining_field():
    # a and b: 33 points each, one P2 and one P3 each; a also has a P20, b a retirement. Three
    # cars race on (a field of 3), so the P20 is deeper than any simulated finish; countback
    # must still count it and put a ahead (b is listed first, so a tie would favour b)
    carried = standings(_entries([
        (2022, 1, "R", "a", "x", 2, False), (2022, 1, "R", "b", "y", 3, False),
        (2022, 2, "R", "b", "y", 2, False), (2022, 2, "R", "a", "x", 3, False),
        (2022, 3, "R", "a", "x", 20, False), (2022, 3, "R", "b", "y", np.nan, False)]), END)
    out = _sim()._tables(np.zeros((1, 3)), np.zeros((1, 3, 4)), ["b", "a", "c"], carried, {})
    i, j = out["drivers"].index("a"), out["drivers"].index("b")
    assert out["points"][0, i] == out["points"][0, j] == 33
    assert out["rank"][0, i] == 1 and out["rank"][0, j] == 2


def test_sprint_retirements_scale_the_detailed_model_too():
    from predictor.season import _Scaled
    seen = {}

    class Detailed:
        retire_rate, incident_rate, mechanical_rate = 0.12, 0.06, 0.06

        def apply(self, positions, example, rng, grid=None):
            seen.update(retire=self.retire_rate, incident=self.incident_rate, mechanical=self.mechanical_rate)
            return positions, None
    base = Detailed()
    _Scaled(base, 1 / 3).apply(None, None, None)
    assert abs(seen["incident"] - 0.02) < 1e-12 and abs(seen["mechanical"] - 0.02) < 1e-12
    assert (base.retire_rate, base.incident_rate, base.mechanical_rate) == (0.12, 0.06, 0.06)


def test_sprint_scaling_never_changes_the_shared_retirement_model():
    """Review 2026-11-27: a race simulated while a sprint's scaled call was running read
    the sprint's rates from the shared model."""
    from predictor.season import _Scaled
    seen = []

    class Base:
        retire_rate = 0.12

        def apply(self, positions, example, rng, grid=None):
            if positions == "sprint":                # a race simulated in the middle of the sprint's call
                base.apply("race", None, None)
            seen.append((positions, self.retire_rate, base.retire_rate))
            return positions, None
    base = Base()
    _Scaled(base, 1 / 3).apply("sprint", None, None)
    assert seen[0][0] == "race" and seen[0][1] == 0.12                  # the race saw the full rate
    assert seen[1][0] == "sprint" and abs(seen[1][1] - 0.04) < 1e-12 and seen[1][2] == 0.12
