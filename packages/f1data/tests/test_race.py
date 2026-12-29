import datetime
import json
import os

import pandas as pd
import pytest

from f1data import cli, jolpica, race


def schedule_frame(season=2027):
    """A three-round season: a conventional weekend, a sprint weekend, another conventional one."""
    rows = []
    for rnd, fmt in ((1, "conventional"), (2, "sprint_qualifying"), (3, "conventional")):
        sessions = (["Practice 1", "Practice 2", "Practice 3", "Qualifying", "Race"] if fmt == "conventional"
                    else ["Practice 1", "Sprint Qualifying", "Sprint", "Qualifying", "Race"])
        day = pd.Timestamp(f"{season}-03-{rnd * 7:02d} 10:00")
        row = {"RoundNumber": rnd, "EventName": f"Grand Prix {rnd}", "EventFormat": fmt, "EventDate": day}
        for slot, name in enumerate(sessions, 1):
            row[f"Session{slot}"] = name
            row[f"Session{slot}DateUtc"] = day + pd.Timedelta(hours=6 * slot)
        rows.append(row)
    testing = {"RoundNumber": 0, "EventName": "Pre-Season Testing", "EventFormat": "testing",
               "EventDate": pd.Timestamp(f"{season}-02-20")}
    return pd.DataFrame([testing, *rows])


@pytest.fixture
def root(tmp_path):
    (tmp_path / "schedules").mkdir()
    schedule_frame().to_parquet(tmp_path / "schedules" / "2027.parquet")
    return tmp_path


def run_download(root, *extra, fail=()):
    """Runs `f1data race download` with a recording step runner; returns (status, calls)."""
    calls = []

    def runner(argv, data_root):
        assert data_root == root.resolve()
        selection = None
        if "--weekends" in argv:
            selection = json.loads(open(argv[argv.index("--weekends") + 1], encoding="utf-8").read())
        calls.append((argv, selection))
        return not any(" ".join(argv).startswith(f) for f in fail)

    args = cli.build_parser().parse_args(["race", "download", *extra, "--data-root", str(root)])
    args.data_root = args.data_root.resolve()
    return race.run(args, runner=runner), calls


def test_event_keys():
    assert race.parse_event("2027-05") == (2027, 5)
    for bad in ("2027-5", "2027-00", "27-05", "2027-05x", "", None):
        with pytest.raises(ValueError):
            race.parse_event(bad)


def test_weekends_and_classified_sessions():
    frame = schedule_frame()
    assert [w["round"] for w in race.weekends(frame, 2027, 3)] == [2, 3]
    assert [w["round"] for w in race.weekends(frame, 2027, 1)] == [1]         # no round 0: testing is not an event
    assert [w["round"] for w in race.weekends(frame, 2027, 3, previous=False)] == [3]
    assert race.weekends(frame, 2027, 2)[1] == {"year": 2027, "round": 2, "event_name": "Grand Prix 2"}
    with pytest.raises(ValueError, match="no round 4"):
        race.weekends(frame, 2027, 4)
    assert race.classified_sessions(frame, 2027, 1) == ["2027-01-4", "2027-01-5"]
    assert race.classified_sessions(frame, 2027, 2) == ["2027-02-2", "2027-02-3", "2027-02-4", "2027-02-5"]
    # documents from four days before the first session (UTC)
    assert race.documents_from(frame, 3) == "2027-03-17T16:00:00+00:00"


def test_every_source_in_order(root, capsys):
    status, calls = run_download(root, "2027-03")
    assert status == 0
    names = [argv[:2] for argv, _ in calls]
    assert names == [["fastf1", "ingest"], ["jolpica", "download"], ["openmeteo", "download"], ["openmeteo", "capture"],
                     ["fia", "index"], ["fia", "download"], ["fia", "extract"], ["reference", "build"], ["f1db", "update"],
                     ["tyres", "update"], ["circuits", "distances"]]
    fastf1, selection = calls[0]
    assert selection["weekends"] == [{"year": 2027, "round": 2, "event_name": "Grand Prix 2"},
                                     {"year": 2027, "round": 3, "event_name": "Grand Prix 3"}]
    assert {"--telemetry", "--retry-failed"} <= set(fastf1) and fastf1[fastf1.index("--holdback-minutes") + 1] == "180"
    laps = [] if jolpica.season_final(2027) else ["--laps"]
    assert calls[1][0] == ["jolpica", "download", "--seasons", "2027", *laps, "--rounds", "2", "3"]
    assert calls[2][0] == ["openmeteo", "download", "--seasons", "2027"]
    assert calls[4][0][-2:] == ["Grand Prix 2", "Grand Prix 3"]
    assert calls[5][0][-1] == "2027-03-17T16:00:00+00:00"
    assert calls[9][0] == ["tyres", "update", "--events", "2027-02", "2027-03"]
    assert calls[10][0] == ["circuits", "distances", "--seasons", "2027"]
    out = capsys.readouterr().out
    assert "step 1 of 11: fastf1 sessions" in out and out.strip().endswith("race download 2027-03: all 11 steps done")


def test_a_finished_season_downloads_no_laps():
    selected = {"path": "w.json", "weekends": [{"year": 2025, "round": 24, "event_name": "Abu Dhabi Grand Prix"}]}
    for today, laps in ((datetime.date(2025, 12, 8), True), (datetime.date(2026, 1, 2), False)):
        plan = dict(race.steps(selected, {"jolpica"}, [], 180, "x", today=today))
        assert ("--laps" in plan["jolpica"]) is laps and plan["jolpica"][-2:] == ["--rounds", "24"]


def test_a_failed_step_does_not_stop_the_others(root, capsys):
    status, calls = run_download(root, "2027-03", fail=("jolpica", "fia download"))
    assert status == 1 and len(calls) == 11
    last = capsys.readouterr().out.strip().splitlines()[-1]
    assert last == "race download 2027-03: 2 of 11 steps failed (jolpica, fia download); run it again to resume"


def test_sources_previous_and_refresh(root):
    _, calls = run_download(root, "2027-03", "--sources", "fia", "--no-previous")
    assert [argv[:2] for argv, _ in calls] == [["fia", "index"], ["fia", "download"], ["fia", "extract"],
                                               ["reference", "build"]]
    assert calls[0][0][-1] == "Grand Prix 3" and "Grand Prix 2" not in calls[0][0]

    _, calls = run_download(root, "2027-02", "--sources", "fastf1", "--refresh-results", "--holdback-minutes", "120")
    refreshes = [(argv, sel) for argv, sel in calls if "--refresh" in argv]
    assert [argv[argv.index("--session-id") + 1] for argv, _ in refreshes] == \
        ["2027-01-4", "2027-01-5", "2027-02-2", "2027-02-3", "2027-02-4", "2027-02-5"]      # the race before it too
    assert all([w["round"] for w in sel["weekends"]] == [1, 2] for _, sel in refreshes)
    ingest = [argv for argv, _ in calls if "--telemetry" in argv][0]
    assert ingest[ingest.index("--holdback-minutes") + 1] == "120"
    assert calls[-1][0] == ["reference", "build"]
    _, calls = run_download(root, "2027-02", "--sources", "fastf1", "--refresh-results", "--no-previous")
    assert [argv[argv.index("--session-id") + 1] for argv, _ in calls if "--refresh" in argv] == \
        ["2027-02-2", "2027-02-3", "2027-02-4", "2027-02-5"]


def test_bad_requests_are_refused_before_any_step(root):
    for extra in (["2027-3"], ["2027-09"], ["2027-03", "--holdback-minutes", "-1"]):
        with pytest.raises(SystemExit):
            run_download(root, *extra)


def test_steps_run_in_process_and_report_failure(root):
    # an argument error inside a step is a failed step, not the end of the download
    assert race.run_step(["race", "download", "nonsense"], root) is False
    assert race.run_step(["race", "download", "2027-01", "--sources", "nothing"], root) is False


def test_the_selection_files_are_removed(root):
    _, calls = run_download(root, "2027-03", "--sources", "fastf1")
    path = calls[0][0][calls[0][0].index("--weekends") + 1]
    assert not os.path.exists(path)


def test_fia_categories_limit_the_download_only(root):
    _, calls = run_download(root, "2027-03", "--sources", "fia")
    download = next(argv for argv, _ in calls if argv[:2] == ["fia", "download"])
    assert "--categories" not in download                      # the default: the download's own categories
    _, calls = run_download(root, "2027-03", "--sources", "fia", "--fia-categories", "entry_list", "starting_grid")
    download = next(argv for argv, _ in calls if argv[:2] == ["fia", "download"])
    assert download[download.index("--categories") + 1:download.index("--retry-failed-after")] == \
        ["entry_list", "starting_grid"]
    index = next(argv for argv, _ in calls if argv[:2] == ["fia", "index"])
    assert "--categories" not in index
    with pytest.raises(SystemExit):
        run_download(root, "2027-03", "--fia-categories", "not_a_category")


def test_the_report_records_every_step_with_the_end_of_its_output(root, tmp_path):
    report = tmp_path / "out" / "report.json"
    seen = []

    def runner(argv, data_root):
        # the report names the running step before it runs
        seen.append(json.loads(report.read_text(encoding="utf-8"))["running"])
        print(f"working on {argv[0]} {argv[1]}")
        return argv[0] != "jolpica"

    args = cli.build_parser().parse_args(["race", "download", "2027-03", "--report", str(report),
                                          "--data-root", str(root)])
    args.data_root = args.data_root.resolve()
    assert race.run(args, runner=runner) == 1
    record = json.loads(report.read_text(encoding="utf-8"))
    assert record["finished"] and record["running"] is None and record["failed"] == ["jolpica"]
    assert [s["step"] for s in record["steps"]] == record["planned"] == seen
    jolpica_step = next(s for s in record["steps"] if s["step"] == "jolpica")
    assert not jolpica_step["ok"] and "working on jolpica download" in jolpica_step["detail"]
    assert all(s["ok"] for s in record["steps"] if s["step"] != "jolpica")
    assert record["events"] == ["2027-02", "2027-03"] and record["sources"] == list(race.SOURCES)
    assert not report.with_name(report.name + ".tmp").exists()


def test_a_long_step_output_keeps_only_its_end(root, tmp_path):
    report = tmp_path / "r.json"

    def runner(argv, data_root):
        print("x" * 5000 + "THE END")
        return True

    args = cli.build_parser().parse_args(["race", "download", "2027-03", "--sources", "openmeteo",
                                          "--report", str(report), "--data-root", str(root)])
    args.data_root = args.data_root.resolve()
    race.run(args, runner=runner)
    detail = json.loads(report.read_text(encoding="utf-8"))["steps"][0]["detail"]
    assert len(detail) == race.DETAIL_CHARS and detail.rstrip().endswith("THE END")


def test_a_sealed_round_and_whole_season_sources_are_refused(root, monkeypatch):
    from f1data import sealed
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-03"}))
    for extra in (["2027-03"], ["2027-02"], ["2027-02", "--sources", "jolpica"], ["2027-02", "--sources", "f1db"]):
        with pytest.raises(SystemExit):                       # Jolpica and F1DB bring the season's sealed round too
            run_download(root, *extra)
    assert run_download(root, "2027-02", "--sources", "fastf1", "fia", "--no-previous")[0] == 0
    (root / sealed.MARK).write_text("kept apart")             # the folder that holds sealed rounds
    assert run_download(root, "2027-03")[0] == 0


def test_an_empty_schedule_is_never_stored(root, monkeypatch, capsys):
    """FastF1 gives an empty schedule when no source answers: the stored one stays, and one stored empty is fetched again."""
    import fastf1
    from f1data.sessions import discover
    path = root / "schedules" / "2027.parquet"
    before = path.read_bytes()
    monkeypatch.setattr(fastf1, "get_event_schedule", lambda *a, **k: schedule_frame().iloc[:0])
    with pytest.raises(LookupError):
        discover({"years": [2027]}, root)
    assert path.read_bytes() == before
    schedule_frame().iloc[:0].to_parquet(path)
    status, calls = run_download(root, "2027-02")
    assert status == 1 and calls == [] and "no schedule of 2027" in capsys.readouterr().out
    monkeypatch.setattr(fastf1, "get_event_schedule", lambda *a, **k: schedule_frame())
    assert run_download(root, "2027-02")[0] == 0 and len(pd.read_parquet(path)) == 4


def test_a_sweep_fetches_every_race_again_and_resumes(root, capsys):
    from f1data import sweep
    calls, fail = [], {"2027-02"}

    def store(session, at):
        folder = root / "sessions" / "2027" / session
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "manifest.json").write_text(json.dumps({"collected_at_utc": at}), encoding="utf-8")

    def runner(argv, data_root):
        calls.append(argv)
        if argv[0] == "fastf1":
            weekend = json.loads(open(argv[argv.index("--weekends") + 1], encoding="utf-8").read())["weekends"][0]
            key = f"2027-{weekend['round']:02d}"
            if key in fail:
                return False
            if key == "2027-02":
                store("2027-02-5", "later")              # its result was corrected
        return True

    def sweep_at(when):
        calls.clear()
        args = cli.build_parser().parse_args(["race", "sweep", "2027", "--data-root", str(root)])
        args.data_root = args.data_root.resolve()
        return sweep.run(args, runner=runner, now=pd.Timestamp(when, tz="UTC")), [c for c in calls if c[0] == "fastf1"]

    store("2027-01-5", "first"), store("2027-02-5", "first")
    assert sweep_at("2027-03-01") == (0, []) and not calls                       # no race yet
    status, fetched = sweep_at("2027-03-17")                                     # round 3 is still to come
    assert status == 1 and len(fetched) == 2 and all("--refresh" in c for c in fetched)
    assert [c[:2] for c in calls[2:4]] == [["jolpica", "download"], ["openmeteo", "download"]] and "--rounds" not in calls[2]
    fail.clear()
    status, fetched = sweep_at("2027-03-18")                                     # only what is left
    state = json.loads((root / "sweeps" / "2027.json").read_text(encoding="utf-8"))
    assert status == 0 and len(fetched) == 1 and state["changed"] == ["2027-02-5"] and state["through"] == "2027-02"
    assert "changed: 2027-02-5" in capsys.readouterr().out
    assert len(sweep_at("2027-08-01")[1]) == 3 and "no session changed" not in capsys.readouterr().out.split("complete")[1]
    with pytest.raises(SystemExit):
        run_download(root, "2027-3")
