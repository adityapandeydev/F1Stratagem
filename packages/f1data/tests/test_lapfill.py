import json

import pandas as pd
import pytest

from f1data import lapfill


def make(tmp_path, approved="owner 2026-12-06"):
    d = tmp_path / "sessions" / "2026" / "2026-19-5" / "normalized"
    d.mkdir(parents=True)
    laps = pd.DataFrame({
        "Time": pd.to_timedelta([90.0, 91.0, 180.0], unit="s"), "Driver": ["AAA", "BBB", "AAA"],
        "DriverNumber": ["1", "2", "1"], "LapTime": pd.to_timedelta([90.0, 91.0, 90.0], unit="s"),
        "LapNumber": [1.0, 1.0, 2.0], "Compound": ["SOFT", "SOFT", "SOFT"], "TrackStatus": ["1", "1", "1"],
        "Position": [1.0, 2.0, 1.0], "Team": ["T1", "T2", "T1"], "Deleted": [False, False, False],
        "IsAccurate": [True, True, True], "FastF1Generated": [False, False, False], "session_id": "2026-19-5"})
    laps.to_parquet(d / "laps.parquet", index=False)
    pd.DataFrame({"DriverNumber": ["1", "2"], "Abbreviation": ["AAA", "BBB"], "DriverId": ["a", "b"],
                  "Laps": [3.0, 3.0]}).to_parquet(d / "results.parquet", index=False)
    (d.parent / "manifest.json").write_text(json.dumps({"files": {}}))
    t = tmp_path / "external" / "jolpica" / "tables"
    t.mkdir(parents=True)
    rows = [(1, "a", "1", "1:30.000"), (1, "b", "2", "1:31.000"), (2, "a", "1", "1:30.000"), (2, "b", "2", "1:32.000"),
            (3, "a", "1", "1:29.000"), (3, "b", "2", "1:33.000")]
    pd.DataFrame([{"season": 2026, "round": 19, "lap": l, "driverId": d_, "position": p, "time": tm}
                  for l, d_, p, tm in rows]).to_parquet(t / "laps.parquet", index=False)
    return {"session_id": "2026-19-5", "source": "jolpica", "laps": [2, 3], "approved": approved}


def test_fills_only_gaps_and_leaves_unknowns_empty(tmp_path):
    fill = make(tmp_path)
    merged, report = lapfill.build(tmp_path, fill)
    assert report["problems"] == [] and report["rows_added"] == 3            # b lap 2, a and b lap 3
    old = merged[merged.LapSource == "fastf1"]
    assert len(old) == 3 and (old.Compound == "SOFT").all() and (old.TrackStatus == "1").all()
    new = merged[merged.LapSource == "jolpica"]
    assert new.TrackStatus.isna().all() and new.Compound.isna().all() and new.Time.isna().all()
    assert new.IsAccurate.isna().all() and new.Deleted.isna().all() and not new.FastF1Generated.any()
    assert sorted(new.LapTime.dt.total_seconds()) == [89.0, 92.0, 93.0]


def test_apply_needs_approval_and_records_the_fill(tmp_path):
    with pytest.raises(ValueError):
        lapfill.apply(tmp_path, make(tmp_path, approved=""))
    fill = {**make(tmp_path / "x"), "approved": "owner"}
    lapfill.apply(tmp_path / "x", fill)
    manifest = json.loads((tmp_path / "x" / "sessions/2026/2026-19-5/manifest.json").read_text())
    assert manifest["lap_fills"][0]["rows_added"] == 3 and "normalized/laps.parquet" in manifest["files"]
    again, report = lapfill.build(tmp_path / "x", fill)                     # re-applying is idempotent
    assert report["rows_added"] == 3 and len(again) == 6
