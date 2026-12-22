"""Release invariants for the observed-grid race forecast."""
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import partitioned, race_day, track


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

    monkeypatch.setattr(partitioned.laps, "push_pace", record)
    monkeypatch.setattr(partitioned.laps, "long_run_pace", record)
    partitioned.evidence(view, "2024-10", ["a", "b"], [0., 0.])
    # The deleted 88s lap is ineligible for the base and cannot displace the 92s row.
    assert seen == [[2, 3, 5], [2, 3, 5]]
    view.cutoff -= pd.Timedelta(seconds=1)
    with pytest.raises(ValueError, match="unreleased"):
        partitioned.evidence(view, "2024-10", ["a", "b"], [0., 0.])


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
