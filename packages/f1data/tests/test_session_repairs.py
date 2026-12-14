import pandas as pd
import pytest

from f1data.session_repairs import corrected, signature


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
