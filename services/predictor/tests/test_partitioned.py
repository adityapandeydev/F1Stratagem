"""Release invariants for the observed-grid race forecast."""
from types import SimpleNamespace

import pandas as pd
import pytest

from predictor import partitioned, track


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
