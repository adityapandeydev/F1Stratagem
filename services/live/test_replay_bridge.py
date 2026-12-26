import json
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pandas as pd
import pytest

import live_bridge as live
import replay_bridge as replay

ZERO = pd.Timestamp("2026-10-09 08:00:00")
START = datetime(2026, 10, 9, 8, 0, tzinfo=timezone.utc)
MEETING = {"Name": "Test Grand Prix", "Location": "Town", "Country": {"Name": "Land"}, "Circuit": {"ShortName": "Ring"}}
sec = lambda v: pd.Timedelta(seconds=v) if v is not None else pd.NaT


def lap(number, n, begin, end, time=None, out=None, into=None, deleted=False, stint=1):
    return {"DriverNumber": number, "LapNumber": float(n), "LapStartTime": sec(begin), "Time": sec(end), "LapTime": sec(time), "PitOutTime": sec(out),
            "PitInTime": sec(into), "Sector1Time": sec(30.0 if time else None), "Sector2Time": pd.NaT, "Sector3Time": pd.NaT,
            "Sector1SessionTime": sec(begin + 30 if time else None), "Sector2SessionTime": pd.NaT, "Sector3SessionTime": pd.NaT,
            "Compound": "SOFT", "FreshTyre": True, "TyreLife": float(n), "Stint": float(stint), "Deleted": deleted}


def recording(tmp_path, name, numbers, laps, status, grid=None, places=None):
    at = tmp_path / name
    (at / "pos_data").mkdir(parents=True)
    pd.DataFrame({"DriverNumber": numbers, "Abbreviation": [f"D{n}" for n in numbers], "FullName": numbers, "TeamName": "T", "TeamColor": "FFFFFF",
                  "GridPosition": [float(g) for g in grid] if grid else None, "Position": [float(p) for p in places] if places else float("nan")}).to_parquet(at / "results.parquet")
    pd.DataFrame(laps).to_parquet(at / "laps.parquet")
    pd.DataFrame({"Time": [sec(s) for s, _ in status], "Status": [s for _, s in status]}).to_parquet(at / "session_status.parquet")
    pd.DataFrame({"Time": [sec(0)], "Status": ["1"], "Message": ["AllClear"]}).to_parquet(at / "track_status.parquet")
    pd.DataFrame({"Time": [sec(1)], "AirTemp": [30.0], "TrackTemp": [40.0], "Humidity": [60.0], "Pressure": [1000.0], "Rainfall": [False], "WindSpeed": [1.0],
                  "WindDirection": [10]}).to_parquet(at / "weather.parquet")
    pd.DataFrame({"Time": [ZERO], "Lap": [None], "Category": ["Other"], "Flag": [None], "Message": ["HELLO"]}).to_parquet(at / "race_control.parquet")
    for n in numbers:
        times = [i * .25 for i in range(4 * 600)]
        pd.DataFrame({"Date": [ZERO + pd.Timedelta(seconds=t) for t in times], "SessionTime": [sec(t) for t in times], "Status": "OnTrack",
                      "X": [100.0 + i for i in range(len(times))], "Y": 5.0}).to_parquet(at / "pos_data" / f"driver-{n}.parquet")
    return replay.Recording(at, name, START, ZoneInfo("Asia/Singapore"), MEETING, "k", 3)


@pytest.fixture
def feed(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
    monkeypatch.setattr(live, "load_circuits", list)

    def at(r, *seconds):
        """The snapshots at these seconds of the session."""
        now, since, out = [r.zero], None, []
        state = live.State(lambda: now[0])
        for s in seconds:
            now[0] = START + timedelta(seconds=s)
            r.play(state, since, now[0])
            since = now[0]
            out.append(state.snapshot())
            state.acknowledge(out[-1])
        return out
    return at


def test_practice_shows_only_what_has_happened(tmp_path, feed):
    r = recording(tmp_path, "Practice 1", ["1", "2"], [lap("1", 1, 60, 150, out=60), lap("1", 2, 150, 240, 90.0), lap("2", 1, 70, 170, out=70),
                  lap("2", 2, 170, 258, 88.0, deleted=True), lap("2", 3, 258, 347, 89.0)], [(1, "Inactive"), (30, "Started"), (500, "Finished")])
    waiting, begun, one, both = feed(r, 10, 65, 245, 350)
    assert waiting["session"]["status"] == "Inactive" and all(d["in_pit"] and d["best"] is None for d in waiting["drivers"])
    assert {d["number"]: d["in_pit"] for d in begun["drivers"]} == {"1": False, "2": True}, "car 2 leaves its garage five seconds later"
    assert begun["clock"] == {"remaining": "01:00:00", "running": True, "utc": "2026-10-09T08:00:30+00:00"}
    assert [(d["number"], d["best"]) for d in one["drivers"]] == [("1", "1:30.000"), ("2", None)]
    # the deleted 1:28.0 never counts
    assert [(d["number"], d["best"], d["gap"]) for d in both["drivers"]] == [("2", "1:29.000", None), ("1", "1:30.000", "+1.000")]
    newest = lambda s: max(d["trail"][-1][0] for d in s["drivers"])
    assert newest(begun) == "2026-10-09T08:01:05.000Z" and one["session"]["start"] == "2026-10-09T16:00:00"


def test_qualifying_moves_from_part_to_part(tmp_path, feed):
    numbers = [str(n) for n in range(1, 23)]
    laps = [lap(n, 1, 100, 190 + int(n) / 10, 90 + int(n) / 10) for n in numbers] + [lap("16", 2, 400, 480, 80.0)]
    r = recording(tmp_path, "Qualifying", numbers, laps, [(1, "Inactive"), (60, "Started"), (300, "Finished"), (350, "Inactive"), (390, "Started"), (550, "Finished")])
    first, between, second = feed(r, 250, 360, 500)
    assert first["qualifying"]["part"] == 1 and first["drivers"][0]["number"] == "1"
    assert between["qualifying"]["part"] == 2 and between["clock"]["remaining"] == "00:15:00" and not between["clock"]["running"]
    assert second["drivers"][0]["number"] == "16", "the only time of the second part leads"
    assert {d["number"] for d in second["drivers"] if d["knocked_out"]} == {str(n) for n in range(17, 23)}


def test_a_race_counts_laps_gaps_and_who_is_out(tmp_path, feed):
    laps = [lap("1", n, 60 + 60 * (n - 1), 60 + 60 * n, 60.0) for n in (1, 2, 3)] + [lap("2", n, 60 + 61 * (n - 1), 60 + 61 * n, 61.0) for n in (1, 2, 3)] \
        + [lap("3", 1, 60, 119, 59.0)]
    r = recording(tmp_path, "Race", ["1", "2", "3"], laps, [(1, "Inactive"), (60, "Started"), (260, "Finished"), (300, "Finalised")], grid=[1, 2, 3], places=[2, 1, 3])
    grid, lap1, lap3, final = feed(r, 30, 125, 245, 310)
    assert [d["number"] for d in grid["drivers"]] == ["1", "2", "3"] and grid["lap"] == {"current": 1, "total": 3}
    assert [d["number"] for d in lap1["drivers"]] == ["3", "1", "2"] and lap1["lap"]["current"] == 2
    assert [(d["number"], d["gap"]) for d in lap3["drivers"]][:2] == [("1", "LAP 3"), ("2", "+3.000")]
    assert [d["number"] for d in lap3["drivers"] if d["retired"]] == ["3"]
    assert [d["number"] for d in final["drivers"]][0] == "2", "the classification has the last word"


def test_a_sealed_round_is_not_read_before_it_is_opened(tmp_path):
    sealed = json.loads(replay.SEALED.read_text(encoding="utf-8"))["rounds"][-1]
    (tmp_path / "REHEARSAL.json").write_text(json.dumps({"sources": [str(tmp_path)], "opened": []}), encoding="utf-8")
    with pytest.raises(SystemExit):
        replay.folder(tmp_path, sealed, 1)


def test_a_sprint_runs_100_km():
    assert replay.planned_laps("2026-17", "Sprint") == 21 and replay.planned_laps("2026-17", "Race") == 62


def test_a_session_that_ended_before_the_player_started_is_sent_whole(tmp_path, feed):
    r = recording(tmp_path, "Practice 1", ["1", "2"], [lap("1", 1, 60, 150, out=60), lap("1", 2, 150, 240, 90.0)], [(1, "Inactive"), (30, "Started"), (500, "Finished")])
    last = replay.ended(r)
    assert last["session"]["status"] == "Finished" and [d["best"] for d in last["drivers"]] == ["1:30.000", None]
