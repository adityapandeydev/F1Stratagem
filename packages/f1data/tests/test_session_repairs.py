import pandas as pd
import pytest

from f1data.session_repairs import corrected, signature, with_gaps_closed


def test_reviewed_segments():
    original = pd.DataFrame(dict(DriverNumber=["1"], DriverId=["a"], Position=[1],
                                 Q1=[pd.NaT], Q2=[pd.NaT], Q3=[pd.NaT]))
    for col in ("Q1", "Q2", "Q3"):
        original[col] = pd.Series([pd.NaT], dtype="timedelta64[ns]")
    expected = original.copy()
    expected.loc[0, "Q1"] = pd.Timedelta(seconds=80)
    rule = dict(table="results", input=signature(original, "results"), output=signature(expected, "results"),
                segments_ms={"1": {"Q1": 80000}})
    pd.testing.assert_frame_equal(corrected(original, rule), expected)
    assert pd.isna(original.loc[0, "Q1"])
    with pytest.raises(ValueError, match="input changed"):
        corrected(expected, rule)
    with pytest.raises(ValueError, match="reviewed output"):
        corrected(original, dict(rule, segments_ms={"1": {"Q1": 80001}}))


def test_used_tyres_and_boundaries():
    frame = pd.DataFrame(dict(DriverNumber=["1"] * 3, LapNumber=[1, 2, 3], LapTime=[80, 81, 82],
                              PitInTime=[75, None, None], PitOutTime=[None, 85, None],
                              FastF1Generated=False, Stint=[1., 2., 2.], Compound=["SOFT", None, None],
                              TyreLife=[1., None, None], FreshTyre=[True, False, False]))
    expected = frame.copy()
    expected.loc[1:, "Compound"] = "HARD"
    expected.loc[1:, "TyreLife"] = [4., 5.]
    rule = dict(table="laps", input=signature(frame, "laps"), output=signature(expected, "laps"),
                stints=[["1", 2, 2, 3, "HARD", 3]])
    pd.testing.assert_frame_equal(corrected(frame, rule), expected)
    for spans in (rule["stints"] * 2, [["1", 1, 1, 3, "HARD", 3]]):
        with pytest.raises(ValueError, match="boundaries"):
            corrected(frame, dict(rule, stints=spans))


def lost_laps():
    """A car with five laps of which the feed lost the third: the last two are numbered 3 and 4, their clock 80 s early,
    with the feed's generated row at the end; it left the pits during the lost lap."""
    sec = lambda *v: pd.to_timedelta(list(v), unit="s")
    n = 5
    return pd.DataFrame({
        "Driver": ["A"] * n, "DriverNumber": ["1"] * n, "Team": ["T"] * n, "LapNumber": [1., 2., 3., 4., 5.],
        "LapTime": sec(90, 81, 82, 83, None), "Time": sec(190, 271, 353, 436, 586), "LapStartTime": sec(100, 190, 271, 353, 436),
        "LapStartDate": pd.Timestamp("2020-01-01") + sec(100, 190, 271, 353, 436),
        "Sector1SessionTime": sec(120, 210, 291, 455, None), "Sector2SessionTime": sec(150, 240, 321, None, None),
        "Sector3SessionTime": sec(190, 271, 353, None, None), "PitInTime": sec(None, 270, None, None, None),
        "PitOutTime": sec(None, None, 290, None, None), "Position": [1., 1., 1., 1., None], "TrackStatus": ["1"] * n,
        "IsPersonalBest": [False] * n, "FreshTyre": [True] * n, "Deleted": [False] * n, "IsAccurate": [True] * n,
        "FastF1Generated": [False] * 4 + [True], "Stint": [1.] * n, "Compound": ["SOFT"] * n, "TyreLife": [1., 2., 3., 4., 5.],
        "session_id": ["s"] * n})


def test_lost_lap_is_put_back():
    frame = lost_laps()
    rule = dict(table="laps", drop=[["1", 5]], gaps={"1": {"from": 3, "clock_ms": 80000, "laps": [[3, 80000]]}},
                columns={"position": {"1": [3, [2, 2, 1]]}, "status": {"1": [3, ["1", "12", "1"]]}})
    out = with_gaps_closed(frame, rule)
    seconds = lambda c: [None if pd.isna(x) else x.total_seconds() for x in out[c]]
    assert out.LapNumber.tolist() == [1, 2, 3, 4, 5]
    assert seconds("LapTime") == [90, 81, 80, 82, 83]
    assert seconds("LapStartTime") == [100, 190, 271, 351, 433] and seconds("Time") == [190, 271, 351, 433, 516]
    assert out.LapStartDate.iloc[4] == pd.Timestamp("2020-01-01") + pd.Timedelta(seconds=433)
    assert seconds("PitOutTime") == [None, None, 290, None, None]        # its clock was right: it moves to the lost lap
    assert seconds("Sector1SessionTime") == [120, 210, None, 371, 455]   # only a time on the early clock is moved
    assert out.Position.tolist() == [1, 1, 2, 2, 1] and out.TrackStatus.tolist() == ["1", "1", "1", "12", "1"]
    assert out.LapSource.tolist() == ["fastf1", "fastf1", "jolpica", "fastf1", "fastf1"]
    assert pd.isna(out.IsAccurate[2]) and pd.isna(out.Compound[2]) and out.session_id.eq("s").all()
    assert frame.equals(lost_laps())


def test_a_gap_must_join_and_a_timed_lap_stays():
    frame, gap = lost_laps(), {"from": 3, "clock_ms": 79000, "laps": [[3, 80000]]}
    with pytest.raises(ValueError, match="do not join"):
        with_gaps_closed(frame, {"drop": [["1", 5]], "gaps": {"1": gap}})
    with pytest.raises(ValueError, match="Invalid gap"):
        with_gaps_closed(frame, {"gaps": {"1": {**gap, "laps": [[4, 80000]]}}})
    with pytest.raises(ValueError, match="without a lap time"):
        with_gaps_closed(frame, {"drop": [["1", 4]]})
