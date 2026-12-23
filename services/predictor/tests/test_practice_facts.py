"""What the weekend's own practice adds to the qualifying forecast's correction."""
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import practice_facts as practice


def _laps(gaps, compound="SOFT", trap=300.0, **changes):
    """One timed lap per driver, `gaps` % behind 90 seconds, in three equal sectors."""
    seconds = 90 * np.exp(np.asarray(gaps, dtype=float) / 100)
    frame = pd.DataFrame({
        "DriverNumber": [str(i + 1) for i in range(len(seconds))], "LapTime": pd.to_timedelta(seconds, unit="s"),
        **{sector: pd.to_timedelta(seconds / 3, unit="s") for sector in practice.SECTORS},
        "PitInTime": pd.NaT, "PitOutTime": pd.NaT, "Deleted": False, "FastF1Generated": False, "Compound": compound,
        "TyreLife": 2.0, "Stint": 1.0, "SpeedST": trap, "TrackStatus": "1", "IsAccurate": True})
    return frame.assign(**changes)


class View:
    def __init__(self, **sessions):
        self.tables = {f"2025-05-{name}": laps for name, laps in sessions.items()}
        self.sessions = pd.DataFrame({"session_id": list(self.tables), "event_key": "2025-05",
                                      "session_type": list(sessions), "slot": range(1, len(sessions) + 1)})

    def laps(self, session_id):
        return self.tables[session_id]


EXAMPLE = SimpleNamespace(event_key="2025-05", driver_numbers=list("1234567"), lineage_ids=list("aabbccd"))


def _facts(**sessions):
    return pd.DataFrame(practice.practice_facts(View(**sessions), EXAMPLE), columns=practice.PRACTICE_FACTS)


def test_gaps_teammates_and_the_gain_between_the_first_and_the_latest_session():
    got = _facts(FP1=_laps([0, 1, 2, 3, 4, 5]), FP2=_laps([5, 4, 3, 2, 1, 0]))
    first, last = np.array([-2, -1, 0, 1, 2, 2]) - 1 / 3, np.array([2, 2, 1, 0, -1, -2]) - 1 / 3    # at most 4 behind
    np.testing.assert_allclose(got.ideal_last[:6], last, atol=1e-6)
    np.testing.assert_allclose(got.best_all[:6], (first + last) / 2, atol=1e-6)
    np.testing.assert_allclose(got.gain[:6], last - first, atol=1e-6)
    np.testing.assert_allclose(got.car_ideal_last[:2], last[:2].mean(), atol=1e-6)
    np.testing.assert_allclose(got.teammate_ideal[:2], [-0.25, 0.25], atol=1e-6)
    assert got.sprint_qualifying.isna().all() and got.iloc[6].isna().all()              # driver 7 did not run


def test_laps_that_do_not_count_and_wet_sessions_leave_no_trace():
    dry = _laps([0, 1, 2, 3, 4, 5])
    deleted, inlap = _laps([-3] * 6, Deleted=True), _laps([-3] * 6, PitInTime=pd.Timedelta(hours=1))
    pd.testing.assert_frame_equal(_facts(FP1=pd.concat([dry, deleted, inlap], ignore_index=True)), _facts(FP1=dry))
    wet = _facts(FP1=dry, FP2=_laps([5, 4, 3, 2, 1, 0], compound="INTERMEDIATE"))
    pd.testing.assert_frame_equal(wet, _facts(FP1=dry))
    assert _facts(FP1=dry).gain.isna().all() and _facts(FP1=dry.iloc[:0]).isna().all(axis=None)
    assert _facts(FP1=dry.iloc[:5]).ideal_last.isna().all()                             # too few drivers


def test_the_tyre_the_speed_and_sprint_qualifying():
    laps = _laps([0, 1, 2, 3, 4, 5], compound=["SOFT"] * 5 + ["HARD"], trap=[300.0, 306, 300, 300, 300, 300])
    laps["TyreLife"] = [1.0, 2, 3, 4, 5, 30]
    got = _facts(FP1=laps, SQ=_laps([0, 0, 0, 0, 0, 3]))
    assert got.softer[:6].tolist() == [0, 0, 0, 0, 0, -2] and got.tyre_age[:6].tolist() == [1, 2, 3, 4, 5, 12]
    np.testing.assert_allclose(got.speed_trap[:6], [-1, 5, -1, -1, -1, -1])
    np.testing.assert_allclose(got.sprint_qualifying[:6], [-0.5] * 5 + [2.5], atol=1e-6)
    assert got.push_laps[:6].tolist() == [1] * 6 and got.gain.isna().all()              # sprint qualifying is no practice


def test_a_fact_no_season_had_gets_no_weight():
    from predictor.qualifying_form import fit
    values = np.random.default_rng(0).standard_normal((500, 3))
    values[:, 1] = np.nan
    row = fit(values, 0.3 * values[:, 0], ("a", "b", "c")).set_index("fact")
    assert row.weight.b == 0 and row.missing.b == 0 and row.weight.a == pytest.approx(0.3 * 500 / 800, abs=0.02)
