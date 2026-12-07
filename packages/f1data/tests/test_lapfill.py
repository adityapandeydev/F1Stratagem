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


def test_openf1_rebuilds_a_cut_status_and_preserves_the_original(tmp_path):
    from f1data.storage import checksum

    fill = dict(make(tmp_path), source="openf1", openf1_session_key=123, track_status_repair_laps=[2, 3])
    directory = tmp_path / "sessions/2026/2026-19-5/normalized"
    laps = pd.read_parquet(directory / "laps.parquet")
    epoch = pd.Timestamp("2026-11-01T20:00:00")
    laps["LapStartTime"] = laps.Time - laps.LapTime
    laps["LapStartDate"] = epoch + laps.LapStartTime
    last = laps.iloc[[-1]].copy()
    last["LapNumber"], last["TrackStatus"] = 3., "2"
    last["LapStartTime"], last["LapTime"] = pd.Timedelta(seconds=182), pd.Timedelta(seconds=89)
    last["Time"], last["LapStartDate"] = last.LapStartTime + last.LapTime, epoch + last.LapStartTime
    laps = pd.concat([laps, last], ignore_index=True)
    laps["Stint"], laps["TyreLife"], laps["FreshTyre"] = 1., laps.LapNumber, True
    for col in ("Sector1Time", "Sector2Time", "Sector3Time"):
        laps[col] = pd.Timedelta(seconds=30)
    for col in ("SpeedI1", "SpeedI2", "SpeedST"):
        laps[col] = 300.
    laps.to_parquet(directory / "laps.parquet")
    pd.DataFrame({"Time": [pd.Timedelta(seconds=181)]}).to_parquet(directory / "track_status.parquet")
    pages = {"race_control": [dict(date="2026-11-01T20:00:00Z", message="GREEN", category="Flag", flag="GREEN",
                                   scope="Track", sector=None)], "stints": [], "pit": [], "laps": []}
    for driver in (1, 2):
        pages["stints"].append(dict(driver_number=driver, stint_number=1, compound="SOFT", tyre_age_at_start=0,
                                    lap_start=1, lap_end=3))
        for lap, seconds in enumerate(([90,90,89] if driver == 1 else [91,92,93]), 1):
            pages["laps"].append(dict(driver_number=driver, lap_number=lap, lap_duration=seconds,
                                      date_start=(epoch + pd.Timedelta(seconds=90*(lap-1))).isoformat()+"Z",
                                      duration_sector_1=30, duration_sector_2=30, duration_sector_3=30,
                                      i1_speed=300, i2_speed=300, st_speed=300, is_pit_out_lap=False))
    raw = tmp_path / "external/openf1/raw/123"
    raw.mkdir(parents=True)
    manifest = {"session": {"date_start": "2026-11-01T20:00:00Z"}, "fetched_at_utc": "test", "pages": {}}
    for name, data in pages.items():
        path = raw / f"{name}.json"
        path.write_text(json.dumps(data))
        manifest["pages"][name] = {"sha256": checksum(path)}
    (raw / "manifest.json").write_text(json.dumps(manifest))
    lapfill.apply(tmp_path, fill)
    merged = pd.read_parquet(directory / "laps.parquet")
    repaired = merged[(merged.DriverNumber == "1") & (merged.LapNumber == 3)].iloc[0]
    assert (repaired.LapSource, repaired.FastF1TrackStatus, repaired.TrackStatus, repaired.TrackStatusSource) == (
        "fastf1", "2", "1", "openf1")
    assert (merged.loc[merged.LapSource == "openf1", "SpeedST"] == 300).all()
    rebuilt, report = lapfill.build(tmp_path, fill)
    assert not report["problems"]
    pd.testing.assert_frame_equal(rebuilt, merged)

def test_fill_targets_the_refresh_copy(tmp_path):
    import shutil

    fill = make(tmp_path)
    archived = tmp_path / "sessions" / "2026" / fill["session_id"]
    fresh = archived.with_name(archived.name + ".refresh")
    shutil.copytree(archived, fresh)
    lapfill.apply(tmp_path, fill, directory=fresh)
    assert len(pd.read_parquet(fresh / "normalized/laps.parquet")) == 6
    assert len(pd.read_parquet(archived / "normalized/laps.parquet")) == 3
    assert "lap_fills" not in json.loads((archived / "manifest.json").read_text())
