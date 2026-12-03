"""Driver battles (predictor.battles, the race kernel's offsets): A4 Part 4b arm E."""
import types

import numpy as np
import pandas as pd
import pytest

from predictor import battles, race_sim


def _laps(rows):
    """Archive-style laps from (driver, lap, start, s1, s2, end, green, pit) in session seconds."""
    td = lambda x: pd.to_timedelta(x, unit="s")  # noqa: E731
    return pd.DataFrame({"DriverNumber": [str(r[0]) for r in rows], "LapNumber": [float(r[1]) for r in rows],
                         "LapStartTime": td([r[2] for r in rows]), "Sector1SessionTime": td([r[3] for r in rows]),
                         "Sector2SessionTime": td([r[4] for r in rows]), "Time": td([r[5] for r in rows]),
                         "TrackStatus": ["1" if r[6] else "4" for r in rows],
                         "PitInTime": [td(1) if r[7] else pd.NaT for r in rows], "PitOutTime": pd.NaT})


def test_an_opportunity_is_two_cars_crossing_in_turn_within_the_battle_gap_on_green_laps():
    # lap 1 (never counted), then lap 2: car 5 1.0 s behind car 7 at the line, passes in S1;
    # car 9 3 s further back (beyond the battle gap)
    rows = [(7, 1, 0, 30, 60, 90, True, False), (5, 1, 0, 31, 61, 91, True, False), (9, 1, 0, 34, 64, 94, True, False),
            (7, 2, 90, 120, 150, 180, True, False), (5, 2, 91, 119.8, 149.9, 180.3, True, False),
            (9, 2, 94, 124, 154, 184, True, False)]
    opp = battles.session_opportunities("s", battles.lap_table(_laps(rows)))
    assert set(opp.sector) == {1, 2, 3}
    s1 = opp[opp.sector == 1].iloc[0]
    assert (s1.leader, s1.follower, s1.lap) == ("7", "5", 2) and s1.gap_in == pytest.approx(1.0) and s1.reversed
    s2 = opp[opp.sector == 2].iloc[0]          # car 5 now leads into S2 and stays ahead
    assert (s2.leader, s2.follower) == ("5", "7") and not s2.reversed
    s3 = opp[opp.sector == 3].iloc[0]          # car 7 back ahead at the line
    assert (s3.leader, s3.follower) == ("5", "7") and s3.reversed
    assert "9" not in set(opp.leader) | set(opp.follower)


def test_a_pit_lap_or_a_neutralised_lap_is_no_opportunity():
    rows = [(7, 1, 0, 30, 60, 90, True, False), (5, 1, 0, 31, 61, 91, True, False),
            (7, 2, 90, 120, 150, 180, True, True), (5, 2, 91, 120.5, 150.4, 180.3, True, False),
            (7, 3, 180, 210, 240, 270, False, False), (5, 3, 180.3, 210.5, 240.5, 270.5, False, False)]
    assert battles.session_opportunities("s", battles.lap_table(_laps(rows))).empty


def _example(ids, numbers):
    return types.SimpleNamespace(event_key="2099-01", driver_ids=ids, driver_numbers=numbers,
                                 cutoff_time=pd.Timestamp("2099-03-01", tz="UTC"))


def test_offsets_follow_the_driver_not_the_number(monkeypatch):
    """Review 2026-12-03: a reused number, a driver on a new number and a new driver."""
    traits = {"vettel": (-0.21, -0.05), "max_verstappen": (0.15, 0.12)}
    monkeypatch.setattr(battles, "fit", lambda view, sessions=None: (traits, {"races": 3, "success": True}))
    # #5 reused by a new driver (Vettel's old number), #1 the driver who used to be #33
    (attack, defence), record = battles.offsets(None, _example(["bortoleto", "max_verstappen"], ["5", "1"]))
    assert attack.tolist() == [0.0, 0.15] and defence.tolist() == [0.0, 0.12]
    assert record["without_history"] == ["bortoleto"] and record["driver_ids"] == ["bortoleto", "max_verstappen"]


def test_offsets_refuse_entrants_without_one_distinct_driver_id(monkeypatch):
    monkeypatch.setattr(battles, "fit", lambda view, sessions=None: ({}, {}))
    with pytest.raises(ValueError):
        battles.offsets(None, _example(["a", "a"], ["1", "2"]))
    with pytest.raises(ValueError):
        battles.offsets(None, _example(["a", None], ["1", "2"]))


def _race(battles_arg=None, **kw):
    pace = np.tile(np.linspace(0.0, 0.4, 6), (400, 1))
    grid = np.arange(1, 7, dtype=float)
    passes = race_sim.PassModel()
    return race_sim.simulate(pace, grid, passes, 0.0, 20, 90.0, 0.3, np.random.default_rng(1), battles=battles_arg, **kw)


def test_no_offsets_and_zero_offsets_leave_the_race_unchanged():
    base = _race()
    assert np.array_equal(base, _race(None))
    assert np.array_equal(base, _race((np.zeros(6), np.zeros(6))))


def test_attack_and_defence_change_the_race():
    base = _race()
    strong = _race((np.array([0, 0, 0, 0, 0, 0.6]), np.array([0, 0, 0, 0, 0.0, 0])))
    assert not np.array_equal(base, strong)
    # the car with the attack finishes ahead more often than without it
    assert strong[:, 5].mean() <= base[:, 5].mean()
    with pytest.raises(ValueError):
        _race((np.zeros(5), np.zeros(5)))
    with pytest.raises(ValueError):
        _race((np.full(6, np.nan), np.zeros(6)))


def test_the_fit_never_sees_the_offsets(monkeypatch):
    """The fit's inputs come from start_context; offsets are added only by forecast_context."""
    from predictor.race import SimulatedRace
    called = []
    monkeypatch.setattr(battles, "offsets", lambda view, example: (called.append(1) or ((np.zeros(2), np.zeros(2)), {})))
    model = SimulatedRace.__new__(SimulatedRace)
    model.driver_battles = True
    ctx = model.forecast_context(None, None, {"laps": 3})
    assert called and "battles" in ctx and "battles_record" in ctx
    plain = SimulatedRace.__new__(SimulatedRace)
    plain.driver_battles = False
    assert plain.forecast_context(None, None, {"laps": 3}) == {"laps": 3}
    old = SimulatedRace.__new__(SimulatedRace)          # a model saved before the flag existed
    assert old.forecast_context(None, None, {"laps": 3}) == {"laps": 3}
