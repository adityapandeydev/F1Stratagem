"""The race forecasts pooled from two models, the weekend's evidence and the race day values."""
import dataclasses
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import evidence, mixtures, race_day, track
from predictor.forecast import Forecast
from predictor.models import model_registry


def test_reserve_every_tied_fastest_practice_lap(monkeypatch):
    now = pd.Timestamp("2024-06-22", tz="UTC")
    data = pd.DataFrame({
        "DriverNumber": ["1", "1", "1", "2", "2", "2"],
        "LapTime": pd.to_timedelta([90, 90, 91, 88, 92, 94], unit="s"),
        "Deleted": [False, False, False, True, False, False],
        "FastF1Generated": False, "PitInTime": pd.NaT, "PitOutTime": pd.NaT,
    })
    session = dict(event_key="2024-10", session_type="FP1", session_id="2024-10-1",
                   slot=1, available_at_utc=now)
    view = SimpleNamespace(cutoff=now, sessions=pd.DataFrame([session]),
                           laps=lambda _: data,
                           entrants=lambda _: pd.DataFrame({"driver_number": ["1", "2"],
                                                             "driver_id": ["a", "b"]}))
    seen = []

    def record(frame):
        seen.append(frame.index.tolist())
        return pd.DataFrame()

    monkeypatch.setattr(evidence.laps, "push_pace", record)
    monkeypatch.setattr(evidence.laps, "long_run_pace", record)
    evidence.readings(view, "2024-10", ["a", "b"], [0., 0.])
    # The deleted 88s lap is ineligible for the base and cannot displace the 92s row.
    assert seen == [[2, 3, 5], [2, 3, 5]]
    view.cutoff -= pd.Timedelta(seconds=1)
    with pytest.raises(ValueError, match="unreleased"):
        evidence.readings(view, "2024-10", ["a", "b"], [0., 0.])


def test_schedule_rejects_wrong_identity_and_keeps_unknown_event_fallback():
    layout, distance = track._EVENT_DISTANCES["2024-10"]
    assert track.event_distance(layout.split("/")[0], 2024, "2024-10") == (layout, distance)
    with pytest.raises(ValueError, match="identity"):
        track.event_distance("monaco", 2024, "2024-10")
    assert track.event_distance("unknown", 2027, "2027-01") is None


def test_race_day_values_come_from_the_season_or_the_latest_before_it():
    assert race_day.race_day(2020) is None
    assert race_day.race_day(2021).exit_shift == 0 and race_day.race_day(2021).pace_spread == 1
    assert race_day.race_day(2024) is race_day.RACE_DAY[2024]
    assert race_day.race_day(2031) is race_day.RACE_DAY[max(race_day.RACE_DAY)]


def test_race_day_changes_the_simulator_only_through_its_three_values():
    from predictor import race_sim
    rng = np.random.default_rng(3)
    pace, grid = rng.normal(np.linspace(-1, 1, 12), 0.3, (400, 12)), np.arange(1, 13.0)
    model = race_sim.PassModel()
    strategy = {"wear": 0.03, "pit_loss": 22.0, "sc_ratio": 0.5, "stops": 2.0, "residuals": np.zeros(5)}

    def run(day, pace=pace, strategy=strategy):
        cars, passes = pace, model
        if day is not None:
            cars, passes, strategy = day.apply(pace, model, strategy)
        return race_sim.simulate(cars, grid, passes, 0.0, 50, 90.0, 0.3, np.random.default_rng(1), strategy=strategy)
    plain = run(None)
    np.testing.assert_array_equal(plain, run(race_day.RaceDay()))
    np.testing.assert_array_equal(run(race_day.RaceDay(wear_scale=2.0)), run(None, strategy={**strategy, "wear": 0.06}))
    narrow = race_day.RaceDay(pace_spread=0.5).apply(pace, model, strategy)[0]
    assert np.allclose(narrow.mean(axis=0), pace.mean(axis=0)) and np.allclose(narrow.std(axis=0), pace.std(axis=0) / 2)
    assert not np.array_equal(plain, run(race_day.RaceDay(exit_shift=1.7)))
    np.testing.assert_array_equal(run(None, strategy=None), run(race_day.RaceDay(exit_shift=1.7), strategy=None))
    assert strategy["wear"] == 0.03 and len(model.coef) == 6      # the model's own inputs are left alone
    for bad in ({"wear_scale": -1.0}, {"pace_spread": 0.0}, {"exit_shift": np.nan}):
        with pytest.raises(ValueError, match="race day"):
            race_day.RaceDay(**bad)


def test_retirement_by_starting_slot_moves_only_what_it_may():
    table = np.array([[0.5, 0.35, 0.05, 0.04, 0.06], [0.01, 0.3, 0.49, 0.1, 0.1], [0.0, 0.0, 0.0, 0.0, 1.0],
                      [0.2, 0.7, 0.1, 0.0, 0.0]])
    out = race_day.outcomes_by_slot(table, [1, 20, 19, 5], -0.1, 0.4)
    np.testing.assert_allclose(out.sum(axis=1), 1)
    np.testing.assert_array_equal(out[:, 0], table[:, 0])                      # the win chance stays
    assert out[0, 3:].sum() < 0.1 and out[1, 3:].sum() > 0.2                    # front safer, back riskier
    np.testing.assert_allclose(out[:2, 3] / out[:2, 4], table[:2, 3] / table[:2, 4])
    np.testing.assert_array_equal(out[:, 1], table[:, 1])                      # places, so points, do not move
    tight = race_day.outcomes_by_slot([[0.1, 0.7, 0.05, 0.05, 0.1]], [20], 0.5, 0.4)[0]
    assert tight[3:].sum() > 0.2 and tight[2] == 0 and tight.sum() == pytest.approx(1)   # no room left: points give way
    np.testing.assert_allclose(out[2:], table[2:])                              # not starting, or no risk at all
    np.testing.assert_allclose(race_day.outcomes_by_slot(table, [1, 20, 19, 5], 0.0, 0.0), table)
    assert race_day.slot_risk(2019) is None and race_day.slot_risk(2030) == race_day.SLOT_RISK[max(race_day.SLOT_RISK)]


def test_each_mixture_of_a_known_grid_forecasts_only_at_its_own_cutoff():
    registry = model_registry()
    last, grid = (registry[f"race_mix_partition_{v}"]() for v in ("v2", "v2g"))
    assert (last.cutoff, grid.cutoff) == ("last", "after_grid")
    assert last.learns and last.slot_risk and not grid.learns and not grid.slot_risk
    assert last.known_grid and all(part.published_grid for part in grid.components)
    now = pd.Timestamp("2024-06-22", tz="UTC")
    for model, label in ((last, "after_grid"), (grid, "last")):
        x = SimpleNamespace(session_type="R", cutoff_label=label, cutoff_time=now)
        with pytest.raises(ValueError, match="its own"):
            model.predict(SimpleNamespace(cutoff=now), x)


class Part:
    """A component that notes how it is run; its settings are there already."""
    race_day, grid_form, known_penalties, published_grid = None, False, False, False
    name, pace, settings_cutoff = "part", "pace", None
    settings = {(season, label): {} for season in (2020, 2024) for label in ("pre_weekend", "after_practice", "last")}

    def __init__(self, seen, k=0.0):
        self.seen, self.k = seen, k

    def run(self, race, grid, setting, context, seed):
        return race

    def predict(self, view, example, **kwargs):
        ran = self.run(np.full((4, 2), self.k), np.array([[2.0, 1.0]]), {}, {}, 0)
        self.seen.append(SimpleNamespace(ran=ran, day=self.race_day, form=self.grid_form, label=example.cutoff_label,
                                         known=(self.known_penalties, self.published_grid)))
        return Forecast.from_draws(positions=np.array([[1, 2], [2, 1]]), season=2024, session_type="R", event_key="2024-10",
                                   cutoff_label=example.cutoff_label, cutoff_time="t", driver_numbers=["1", "2"],
                                   driver_ids=["a", "b"], outcomes=np.array([[0, 1], [3, 0]]), model="part", seed=0)


def test_before_the_weekend_only_the_strategy_simulator_gets_the_race_day_values():
    seen = []
    parts = [Part(seen), Part(seen)]
    model = mixtures.RaceDayMixture(parts, "x")
    result = model.predict(None, SimpleNamespace(season=2024, cutoff_label="pre_weekend"))
    want = dataclasses.replace(race_day.race_day(2024), pace_spread=1.0)
    assert [s.day for s in seen] == [want, None] and want.wear_scale == 2.134 and want.exit_shift > 1
    assert all(s.form for s in seen) and result.metadata["race_day"] == dataclasses.asdict(want)
    assert model.components == parts and all(part.race_day is None and not part.grid_form for part in parts)
    assert model.predict(None, SimpleNamespace(season=2020, cutoff_label="pre_weekend")).metadata["race_day"] is None


def test_the_model_after_the_grid_has_the_top_three_bonus_and_the_split_grid():
    simulator, simple = model_registry()["race_mix_partition_v2g"]().components
    assert simple.front_bonus and simple.split_grid and simple.published_grid and simulator.published_grid
    assert not simulator.front_bonus and not simulator.split_grid


def test_after_practice_every_part_runs_on_race_pace_moved_by_the_same_evidence(monkeypatch):
    seen, read = [], []

    def offset(view, example, pace, race):
        read.append(race)
        return np.array([0.25, -0.25]), ["2024-10-3"]
    monkeypatch.setattr(mixtures, "offset", offset)
    parts = [Part(seen, 0.0), Part(seen, 1.0)]
    model = mixtures.RaceDayMixture(parts, "x", practice=True)
    result = model.predict(None, SimpleNamespace(season=2024, cutoff_label="after_practice", driver_ids=["a", "b"]))
    assert len(read) == 1 and result.metadata["weekend"] == {"shift": [0.25, -0.25], "sources": ["2024-10-3"]}
    np.testing.assert_array_equal([s.ran for s in seen], [np.tile([k + 0.25, k - 0.25], (4, 1)) for k in (0.0, 1.0)])
    # after an earlier session: the same fits and random numbers, its own label on the forecast
    early = SimpleNamespace(season=2024, cutoff_label="after_FP1", driver_ids=["a", "b"])
    assert model.predict(None, early).cutoff_label == "after_FP1" == early.cutoff_label
    assert {s.label for s in seen} == {"after_practice"} and not any("run" in part.__dict__ for part in parts)


def sprint_view(kind="S", wet=False, cars=6):
    sessions = pd.DataFrame({"event_key": ["2024-05"], "session_type": [kind], "session_id": ["2024-05-3"]})
    numbers = [str(i) for i in range(cars)]
    return SimpleNamespace(sessions=sessions, laps=lambda _: pd.DataFrame({"wet": [wet]}),
                           entrants=lambda _: pd.DataFrame({"driver_number": numbers,
                                                            "driver_id": [f"d{n}" for n in numbers]}))


def test_the_sprint_moves_race_pace_part_of_the_way_to_the_pace_shown(monkeypatch):
    shown = pd.DataFrame({"driver_number": [str(i) for i in range(6)], "pace": [-0.6, 0, 0, 0, 0, 9.0],
                          "laps": [6, 18, 18, 18, 18, 18]})
    monkeypatch.setattr(evidence.laps, "wet_session", lambda laps: bool(laps.wet.iloc[0]))
    monkeypatch.setattr(evidence.laps, "race_pace", lambda laps, **_: shown[shown.index < cars])
    cars = 6
    x = SimpleNamespace(event_key="2024-05", driver_ids=[f"d{i}" for i in range(7)])     # d6 did not run
    shift, sources = evidence.sprint_shift(sprint_view(), x, np.zeros(7))
    # half the trust with six laps, three quarters with eighteen; the outlier is read as 1.5 %
    moved = np.array([0.2 * 0.5 * -0.6, 0, 0, 0, 0, 0.2 * 0.75 * 1.5, 0])
    np.testing.assert_allclose(shift, moved - moved.mean(), atol=1e-12)
    assert sources == [("2024-05-3", "sprint", 6)]
    # already expected: nothing to learn
    np.testing.assert_allclose(evidence.sprint_shift(sprint_view(), x, np.r_[shown.pace, 0.0])[0], 0, atol=1e-12)
    # a wet sprint, no sprint yet (a normal weekend) or too few cars say nothing
    for view in (sprint_view(wet=True), sprint_view(kind="FP3")):
        shift, sources = evidence.sprint_shift(view, x, np.zeros(7))
        assert not shift.any() and sources == []
    cars = 4
    shift, sources = evidence.sprint_shift(sprint_view(), x, np.zeros(7))
    assert not shift.any() and sources == []


def test_the_sprint_is_read_on_top_of_the_weekends_evidence(monkeypatch):
    asked = []
    monkeypatch.setattr(evidence, "weekend_shift", lambda *a: (np.array([0.1, -0.1]), [("s", 2, 2)]))
    monkeypatch.setattr(evidence, "sprint_shift", lambda view, x, expected: (
        asked.append(expected), (np.array([-0.3, 0.3]), [("s", "sprint", 2)]))[1])
    shift, sources = evidence.offset(None, None, None, np.array([[1.0, 2.0], [3.0, 4.0]]))
    np.testing.assert_allclose(asked[0], [2.1, 2.9])
    np.testing.assert_allclose(shift, [-0.2, 0.2])
    assert sources == [("s", 2, 2), ("s", "sprint", 2)]


def test_after_qualifying_the_cars_start_where_the_published_facts_put_them(monkeypatch):
    """The parts that forecast read the known penalties and grid; the mixture's own, which hold the settings, do not."""
    now = pd.Timestamp("2024-06-22", tz="UTC")
    monkeypatch.setattr(mixtures, "offset", lambda *a: (np.zeros(2), []))
    example = SimpleNamespace(session_type="R", cutoff_label="last", cutoff_time=now, season=2024, event_key="2024-10",
                              driver_ids=["a", "b"])
    for known in (True, False):
        seen = []
        parts = [Part(seen), Part(seen)]
        model = mixtures.KnownGridMixture(parts, "m", known_grid=known, slot_risk=True)
        model.predict(SimpleNamespace(cutoff=now), example)
        assert [s.known for s in seen] == [(known, known)] * 2 and seen[0].day == race_day.race_day(2024) and seen[1].day is None
        assert not any(part.known_penalties or part.published_grid for part in parts)
