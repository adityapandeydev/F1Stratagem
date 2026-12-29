"""The correction of the qualifying forecast by what earlier qualifyings show."""
import pickle
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import qualifying_form as form
from predictor.fitcache import _fit_name
from predictor.models import model_registry

EVENTS = {"2023-01": "a", "2023-02": "b", "2024-01": "a", "2024-02": "b"}


class View:
    """Three earlier qualifyings of four cars in two teams; the third is wet."""

    def __init__(self, sessions=("2023-01", "2023-02", "2024-01")):
        self.archive = SimpleArchive()
        self.sessions = pd.DataFrame({
            "session_id": [f"{e}-Q" for e in sessions], "event_key": list(sessions), "session_type": "Q", "slot": 5,
            "season": [int(e[:4]) for e in sessions],
            "available_at_utc": pd.to_datetime([f"{e[:4]}-0{e[-1]}-01" for e in sessions], utc=True)})

    def results(self, session_id):
        gaps = {"2023-01-Q": [0, 1, 2, 3, 4, 5], "2023-02-Q": [5, 4, 3, 2, 1, 0], "2024-01-Q": [0, 0, 0, 0, 0, 0]}[session_id]
        seconds = pd.to_timedelta([90 * np.exp(g / 100) for g in gaps], unit="s")
        return pd.DataFrame({"DriverNumber": list("123456"), "Position": np.argsort(np.argsort(gaps)) + 1.0, "Q1": seconds})

    def entrants(self, session_id):
        return pd.DataFrame({"driver_number": list("123456"), "driver_id": list("uvwxyz"),
                             "lineage_id": ["red", "red", "blue", "blue", "grey", "grey"]})

    def laps(self, session_id):
        return session_id

    def standings(self, season):
        return pd.Series([50.0, 20.0], index=["u", "v"])


class SimpleArchive:
    root = "here"


@pytest.fixture(autouse=True)
def third_is_wet(monkeypatch):
    monkeypatch.setattr(form, "wet_session", lambda laps: laps == "2024-01-Q")


def _example(drivers=("u", "x", "new"), cars=("red", "blue", "green"), event="2024-02"):
    return SimpleNamespace(event_key=event, season=int(event[:4]), cutoff_label="pre_weekend",
                           driver_ids=list(drivers), lineage_ids=list(cars), driver_numbers=["1", "4", "9"])


def test_a_lap_pace_takes_out_the_track_and_leaves_slow_and_missing_times():
    seconds = 90 * np.exp(np.array([[0, -1], [1, 0], [2, 1], [3, np.nan], [4, np.nan], [20, np.nan], [np.nan] * 2]) / 100)
    pace = form.one_lap_pace(seconds)
    np.testing.assert_allclose(pace[:5], [-2, -1, 0, 1, 2], atol=1e-9)
    assert np.isnan(pace[5:]).all() and np.isnan(form.one_lap_pace(np.full((6, 3), np.nan))).all()


def test_the_facts_are_the_earlier_qualifyings_of_the_driver_the_car_and_the_circuit():
    got = pd.DataFrame(form.facts(View(), _example(), np.array([-0.3, 0.1, 0.2]), EVENTS.get), columns=form.FACTS)
    u = got.iloc[0]
    assert u.place_championship == 1 / 20 and u.season_start == 0.5 and u.forecast == pytest.approx(-0.3)
    # gaps -2.5 (three races back) and +2.5 (two back); the wet one, one back, has no pace
    weight = 0.5 ** (np.array([3, 2]) / 2)
    assert u.driver_gap_2 == pytest.approx((weight * [-2.5, 2.5]).sum() / (weight.sum() + 0.3))
    assert u.driver_circuit == pytest.approx(2.5 / 1.3)                       # only circuit b, 2023-02
    assert u.car_circuit == pytest.approx(2.0 / 1.3) and u.new_driver == 0
    new = got.iloc[2]
    assert new.new_driver == 1 and np.isnan(new.driver_gap_8) and np.isnan(new.car_place)


def test_a_season_uses_its_own_weights_none_apply_before_the_first_and_a_later_one_is_refused():
    weights = form.weights()
    assert set(weights) == {"pre_weekend", "after_FP1", "after_FP2", "after_SQ", "last"}
    assert all(set(weights[m]) == set(weights["pre_weekend"]) for m in ("last", "after_FP1", "after_FP2"))
    first = min(weights["last"])
    assert not form.correction(View(), _example(event=f"{first - 1}-02"), np.zeros(3), EVENTS.get).any()
    known = form.correction(View(), _example(), np.array([-0.3, 0.1, 0.2]), EVENTS.get)
    assert np.isfinite(known).all() and np.ptp(known) > 0 and abs(known - known.mean()).max() < 0.5
    later = _example()
    later.season = 2040
    with pytest.raises(ValueError, match="no weights of the qualifying correction for 2040"):
        form.correction(View(), later, np.zeros(3), EVENTS.get)
    later.season = max(weights["pre_weekend"])                      # its own weights
    row = weights["pre_weekend"][max(weights["pre_weekend"])]
    values = form.facts(View(), later, np.zeros(3), EVENTS.get)
    values = np.where(np.isnan(values), row.missing, values)
    np.testing.assert_allclose(form.correction(View(), later, np.zeros(3), EVENTS.get),
                               ((values - row.middle.to_numpy()) / row["scale"].to_numpy()) @ row.weight.to_numpy())
    later.cutoff_label = "last"
    assert not np.array_equal(form.correction(View(), later, np.zeros(3), EVENTS.get), known)
    # the practice facts from the second season of the table on; none of them known here
    rows = weights["last"]
    assert len(rows[first]) == len(form.FACTS) and {len(rows[s]) for s in rows if s > first} == {
        len(form.FACTS + form.PRACTICE_FACTS)} and {len(r) for r in weights["pre_weekend"].values()} == {len(form.FACTS)}
    row, extra = rows[max(rows)], np.full((3, len(form.PRACTICE_FACTS)), np.nan)
    values = np.hstack([form.facts(View(), later, np.zeros(3), EVENTS.get), extra])
    values = np.where(np.isnan(values), row.missing, values)
    np.testing.assert_allclose(form.correction(View(), later, np.zeros(3), EVENTS.get),
                               ((values - row.middle.to_numpy()) / row["scale"].to_numpy()) @ row.weight.to_numpy())
    later.cutoff_label = "after_Q"                                  # no session run, no rows: no correction
    assert not form.correction(View(), later, np.zeros(3), EVENTS.get).any()


def test_the_weights_follow_the_sessions_run_so_far_and_not_the_name_of_the_cutoff():
    def moment(*run, label="last"):
        view = SimpleNamespace(sessions=pd.DataFrame({"event_key": ["2024-02"] * len(run) + ["2024-01"],
                                                      "session_type": [*run, "FP3"]}))
        return form.moment(view, SimpleNamespace(event_key="2024-02", cutoff_label=label))
    for label in ("last", "after_practice"):
        assert moment("FP1", "FP2", "FP3", label=label) == "last" and moment("FP1", label=label) == "after_FP1"
        assert moment("FP1", "FP2", label=label) == "after_FP2"
        assert moment("FP1", "SQ", label=label) == moment("FP1", "SQ", "S", label=label) == "after_SQ"
    assert moment(label="pre_weekend") == "pre_weekend"


def test_the_fit_finds_a_miss_that_follows_a_fact_and_pulls_noise_to_nothing():
    rng = np.random.default_rng(0)
    values = rng.standard_normal((4000, len(form.FACTS)))
    values[:50, 3] = np.nan
    row = form.fit(values, 0.1 * values[:, 5] + 0.02 * rng.standard_normal(4000)).set_index("fact").weight
    assert row[form.FACTS[5]] == pytest.approx(0.1 * 4000 / 4300, abs=0.003) and row.drop(form.FACTS[5]).abs().max() < 0.002


def test_the_qualifying_models_share_the_fits_of_the_pace_model_without_the_correction(monkeypatch):
    routes = model_registry()["champion"]().models
    fits = {"pre_weekend": "pace:v3wruqwt-rps-x4", "after_session": "pace:v3wrqwt-rp-x4",
            "pre_weekend_wet": "pace:v3wrqwt-rp-x4", "after_session_wet": "pace:v3wrqwt-rp-x4"}
    assert {route: _fit_name(model) for route, model in routes.items()} == fits
    assert routes["after_session"].options() == routes["after_session_wet"].options()
    for now in routes.values():
        assert isinstance(now, form.FormPaceModel) and pickle.loads(pickle.dumps(now)).name == now.name
    monkeypatch.setattr(form.PaceModel, "distribution", lambda self, view, x: (np.zeros(3), np.eye(3)))
    monkeypatch.setattr(form, "correction", lambda view, x, mean, circuit: np.array([1.0, 2.0, 3.0]))
    mean, cov = now.distribution(None, _example())
    assert mean.tolist() == [1.0, 2.0, 3.0] and np.array_equal(cov, np.eye(3))
