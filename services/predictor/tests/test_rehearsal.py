"""A rehearsal shows what was known by its clock, opens sealed rounds only when told to, and never touches its sources."""
import json

import pandas as pd
import pytest

from f1data import sealed
from predictor import conditions, rehearsal

T = lambda text: pd.Timestamp(text, tz="UTC")  # noqa: E731
STARTS = ["10-01 10:00", "10-01 14:00", "10-02 10:00", "10-02 14:00", "10-03 13:00"]
NAMES = ["Practice 1", "Practice 2", "Practice 3", "Qualifying", "Race"]


def _sessions(source, rounds):
    rows = []
    for r in rounds:
        for slot, kind in enumerate(("FP1", "FP2", "FP3", "Q", "R"), 1):
            start = T("2026-" + STARTS[slot - 1]) + pd.Timedelta(days=7 * (r - 1))
            sid = f"2026-{r:02d}-{slot}"
            for folder in (source / "sessions" / "2026" / sid, source / "snapshots" / sid):
                folder.mkdir(parents=True)
                (folder / "laps.parquet").write_bytes(sid.encode())
            rows.append({"session_id": sid, "event_key": sid[:7], "season": 2026, "round": r, "session_type": kind,
                         "scheduled_start_utc": start, "last_lap_end_utc": start + pd.Timedelta(hours=1)})
    (source / "reference").mkdir(exist_ok=True)
    pd.DataFrame(rows).to_parquet(source / "reference" / "sessions.parquet")


def _outside(source, rounds):
    def table(name, file, frame):
        path = source / "external" / name / "tables" / f"{file}.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        pd.DataFrame(frame).to_parquet(path)
    races = lambda f: [f(r) for r in rounds]  # noqa: E731
    race_day = lambda r: T("2026-10-03") + pd.Timedelta(days=7 * (r - 1))  # noqa: E731
    old = [{"season": "2025", "round": "24"}]
    for file in ("results", "qualifying", "driver_standings"):
        table("jolpica", file, old + races(lambda r: {"season": "2026", "round": str(r)}))
    table("jolpica", "races", [{"season": "2026", "round": str(r)} for r in (1, 2, 3)])
    table("f1db", "pit_stops", races(lambda r: {"season": 2026, "round": r}))
    docs = [{"season": 2026, "event": f"E{r}", "url": f"u{r}{when}", "file": f"{r}{when}.pdf",
             "published_utc": (race_day(r) + pd.Timedelta(hours=h)).isoformat()}
            for r in rounds for when, h in (("before", -40), ("after", 20))]
    table("fia", "entry_lists", docs)
    (source / "external" / "fia" / "index").mkdir()
    (source / "external" / "fia" / "index" / "2026.json").write_text(json.dumps({"documents": docs}))
    (source / "external" / "fia" / "manifest.json").write_text(json.dumps({"files": {d["file"]: d for d in docs}}))
    hours = [(r, race_day(r) + pd.Timedelta(hours=h)) for r in rounds for h in range(24)]
    table("open-meteo", "observed_hourly", [{"season": 2026, "round": r, "time": t} for r, t in hours])
    # every run says how many days before the hour it was made, in mm
    table("open-meteo", "forecast_runs_hourly", [{"season": 2026, "round": r, "time": t, "variable": "precipitation",
                                                  "lead_days": d, "value": float(d)} for r, t in hours for d in range(8)])


@pytest.fixture
def roots(tmp_path, monkeypatch):
    """An archive with rounds 1 and 2 of 2026, a folder with the sealed round 3, and a rehearsal of the archive."""
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2026-03"}))
    main, apart = tmp_path / "main", tmp_path / "apart"
    for source, rounds in ((main, (1, 2)), (apart, (3,))):
        source.mkdir()
        _sessions(source, rounds)
        _outside(source, rounds)
    (main / "sessions" / "2025" / "2025-01-1").mkdir(parents=True)
    (main / "sessions" / "2025" / "2025-01-1" / "laps.parquet").write_bytes(b"keep me")
    (main / "schedules").mkdir()
    pd.DataFrame([{"RoundNumber": r, "EventFormat": "conventional",
                   **{f"Session{i + 1}": NAMES[i] for i in range(5)},
                   **{f"Session{i + 1}DateUtc": pd.Timestamp("2026-" + STARTS[i]) + pd.Timedelta(days=7 * (r - 1))
                      for i in range(5)}} for r in (1, 2, 3)]).to_parquet(main / "schedules" / "2026.parquet")
    root = tmp_path / "rehearsal"
    rehearsal.init(root, [main], 2026)
    return root, main, apart


def _rounds(root, name, file):
    frame = pd.read_parquet(root / "external" / name / "tables" / f"{file}.parquet")
    return sorted(frame[frame.season.astype(int) == 2026]["round"].astype(int).unique())


def test_nothing_is_newer_than_the_clock(roots):
    root, main, _ = roots
    assert rehearsal.materialise(root, T("2026-10-09 20:00")) == 9            # round 2 after its qualifying
    assert sorted(p.name for p in (root / "snapshots").glob("2026-02*")) == ["2026-02-1", "2026-02-2", "2026-02-3", "2026-02-4"]
    assert _rounds(root, "jolpica", "results") == _rounds(root, "jolpica", "driver_standings") == [1]
    assert _rounds(root, "jolpica", "qualifying") == [1, 2] and _rounds(root, "jolpica", "races") == [1, 2, 3]
    assert _rounds(root, "f1db", "pit_stops") == [1]
    assert len(pd.read_parquet(root / "external" / "jolpica" / "tables" / "results.parquet")) == 2      # last year's stays
    assert _rounds(root, "open-meteo", "observed_hourly") == []               # round 1's weather settles on 10 October
    known = {"1before.pdf", "1after.pdf", "2before.pdf"}
    assert set(pd.read_parquet(root / "external" / "fia" / "tables" / "entry_lists.parquet").file) == known
    assert set(json.loads((root / "external" / "fia" / "manifest.json").read_text())["files"]) == known
    assert len(json.loads((root / "external" / "fia" / "index" / "2026.json").read_text())["documents"]) == 3
    assert rehearsal.materialise(root, T("2026-10-08 12:00")) == 6            # the clock set back
    assert (main / "sessions" / "2026" / "2026-02-4" / "laps.parquet").read_bytes() == b"2026-02-4"


def test_a_sealed_round_stays_closed_until_it_is_opened_and_then_opens_by_the_clock(roots):
    root, _, apart = roots
    friday = T("2026-10-15 12:00")
    for refused in (lambda: rehearsal.materialise(root, friday), lambda: rehearsal.rain_forecast(root, "2026-03", friday),
                    lambda: rehearsal.rain_forecast(root, "2026-03", T("2026-10-10 12:00"))):
        with pytest.raises(PermissionError, match="sealed"):
            refused()
    with pytest.raises(ValueError):
        rehearsal.open_event(root, "2026-02")
    with pytest.raises(FileNotFoundError):
        rehearsal.open_event(root, "2026-03")
    assert rehearsal.mark(root)["opened"] == []
    rehearsal.open_event(root, "2026-03", [apart])
    assert rehearsal.materialise(root, friday) == 11
    assert sealed.opened(root) == {"2026-03-1"} and sealed.rounds(root) == {"2026-03"}
    assert not sealed.is_sealed("2026-03-1", root) and sealed.is_sealed("2026-03-2", root)
    assert _rounds(root, "jolpica", "results") == [1, 2]
    assert rehearsal.materialise(root, T("2026-10-18 12:00")) == 15
    assert sealed.rounds(root) == frozenset() and _rounds(root, "jolpica", "results") == [1, 2, 3]
    assert "3after.pdf" in set(pd.read_parquet(root / "external" / "fia" / "tables" / "entry_lists.parquet").file)


def test_the_rain_forecast_is_the_one_issued_by_the_clock(roots):
    root, _, _ = roots
    start = T("2026-10-10 13:00")
    for now, mm in (("2026-10-10 12:30", 1.0), ("2026-10-09 13:00", 1.0), ("2026-10-09 12:00", 2.0), ("2026-10-07 12:00", 4.0)):
        assert rehearsal.rain_forecast(root, "2026-02", T(now))
        found = conditions.rain(root, "2026-02", "R", start, T(now))
        assert found["fetched_at_utc"] == T(now).isoformat()                 # one set back drops the later ones
        hours = conditions.HOURS["R"]
        assert found["rain_mm"] == pytest.approx(sum(-(-((start + pd.Timedelta(hours=h) - T(now)) / pd.Timedelta(days=1)) // 1)
                                                     for h in range(hours)))
        assert found["rain_mm"] >= mm
    assert not rehearsal.rain_forecast(root, "2026-02", T("2026-10-01 12:00"))   # further ahead than any run


def test_a_download_can_be_held_back_and_a_changed_session_put_in_its_place(roots):
    root, _, _ = roots
    record = rehearsal.mark(root)
    (root / rehearsal.MARK).write_text(json.dumps({**record, "withhold": {"2026-02-4": "2026-10-10T06:00Z"}}))
    assert rehearsal.materialise(root, T("2026-10-09 20:00")) == 8
    own = root / "sessions" / "2026" / "2026-02-4"
    own.mkdir()
    (own / "laps.parquet").write_bytes(b"changed")
    assert rehearsal.materialise(root, T("2026-10-10 07:00")) == 9
    assert (own / "laps.parquet").read_bytes() == b"changed"


def test_removing_a_rehearsal_never_touches_what_it_links(roots):
    root, main, _ = roots
    rehearsal.materialise(root, T("2026-10-05"))
    with pytest.raises(PermissionError):
        rehearsal.remove(main)
    rehearsal.remove(root)
    assert not root.exists()
    assert (main / "sessions" / "2025" / "2025-01-1" / "laps.parquet").read_bytes() == b"keep me"
    assert (main / "sessions" / "2026" / "2026-01-1" / "laps.parquet").read_bytes() == b"2026-01-1"


def test_f1data_changes_nothing_in_a_rehearsal(roots, capsys):
    from f1data import cli
    root, _, _ = roots
    assert cli.main(["race", "download", "2026-02", "--data-root", str(root)]) == 2
    assert "is a rehearsal" in capsys.readouterr().err
