"""What a race weekend still lacks, by name only."""
import json

import pandas as pd
import pytest

from f1data import race_check

from test_race import schedule_frame


def _root(tmp_path, name, rounds):
    """An archive whose weekends of 2027 hold what `rounds` says: round -> (sessions held, tables with rows)."""
    root = tmp_path / name
    (root / "schedules").mkdir(parents=True)
    frame = pd.concat([schedule_frame(), *(schedule_frame().iloc[[1]].assign(RoundNumber=r, EventName=f"Grand Prix {r}")
                                           for r in range(4, 10))])
    frame.to_parquet(root / "schedules" / "2027.parquet")
    tables = root / "external" / "jolpica" / "tables"
    tables.mkdir(parents=True)
    for table in ("results", "pitstops"):
        held = [r for r, (_, has) in rounds.items() if table in has]
        pd.DataFrame({"season": "2027", "round": [str(r) for r in held]}).to_parquet(tables / f"{table}.parquet")
    for r, (sessions, _) in rounds.items():
        for slot in sessions:
            folder = root / "sessions" / "2027" / f"2027-{r:02d}-{slot}"
            folder.mkdir(parents=True)
            (folder / "manifest.json").write_text(json.dumps({"status": "complete", "telemetry": True,
                                                              "files": {"normalized/laps.parquet": {}}}))
    return root


@pytest.fixture
def facts(monkeypatch):
    monkeypatch.setattr(race_check, "FACTS", {})
    monkeypatch.setattr(race_check, "specs", lambda: {(2027, "C1"): "2027-C1"})


FULL = (range(1, 6), {"results", "pitstops"})


def test_a_race_lacks_what_the_last_races_of_its_kind_hold(tmp_path, facts):
    rounds = {r: FULL for r in (1, 3, 4, 5, 6)}
    rounds[7] = ((1, 2, 3, 4, 5), {"results"})
    result = race_check.check(_root(tmp_path, "a", rounds), 2027, 7, tmp_path / "a")
    assert result["missing"] == ["Jolpica: pitstops"] and not result["by_hand"] and not result["problems"]
    rounds[7] = ((1, 2, 3, 5), {"results", "pitstops"})
    result = race_check.check(_root(tmp_path, "b", rounds), 2027, 7, tmp_path / "b")
    assert result["missing"] == ["FastF1: Qualifying", "FastF1: Qualifying, laps", "FastF1: Qualifying, telemetry"]


def test_a_season_whose_tyres_are_not_described_is_named(tmp_path, facts, monkeypatch):
    root = _root(tmp_path, "a", {r: FULL for r in (1, 3, 4, 5, 6, 7)})
    assert race_check.check(root, 2027, 7, root)["by_hand"] == []
    monkeypatch.setattr(race_check, "specs", lambda: {(2026, "C1"): "2026-C1"})
    assert race_check.check(root, 2027, 7, root)["by_hand"] == [
        "which tyre each compound of 2027 is: rows in config/tyres/compound-specs.csv"]


def test_a_race_fetched_before_its_classification_was_out_is_named(tmp_path, facts):
    root = _root(tmp_path, "a", {r: FULL for r in (1, 3, 4, 5, 6, 7, 8)})
    for r in (1, 3, 4, 5, 6, 7, 8):
        folder = root / "sessions" / "2027" / f"2027-{r:02d}-5" / "normalized"
        folder.mkdir()
        pd.DataFrame({"DriverId": ["" if r == 8 else "norris"]}).to_parquet(folder / "results.parquet")
    assert race_check.check(root, 2027, 8, root)["missing"] == ["FastF1: Race, official classification"]
    assert not race_check.check(root, 2027, 7, root)["missing"]


def test_one_earlier_race_with_the_same_gap_does_not_hide_it(tmp_path, facts):
    rounds = {r: FULL for r in (1, 3, 4, 5)}
    rounds[6] = rounds[7] = ((1, 2, 3, 4, 5), {"results"})
    root = _root(tmp_path, "a", rounds)
    assert race_check.check(root, 2027, 7, root)["missing"] == ["Jolpica: pitstops"]


def test_a_race_kept_apart_is_compared_with_the_archive(tmp_path, facts):
    like = _root(tmp_path, "archive", {r: FULL for r in (1, 3, 4, 5, 6)})
    apart = _root(tmp_path, "apart", {7: FULL})
    assert race_check.check(apart, 2027, 7, like) == {"missing": [], "by_hand": [], "problems": []}


def test_a_quiet_race_lacks_nothing_but_a_table_never_made_is_missing(tmp_path, facts):
    root = _root(tmp_path, "a", {r: FULL for r in (1, 3, 4, 5, 6, 7)})
    tables = root / "external" / "fia" / "tables"
    tables.mkdir(parents=True)
    rows = pd.DataFrame({"season": 2027, "event": [f"Grand Prix {r}" for r in (1, 3, 4, 5, 6)]})
    rows.to_parquet(tables / "collision_decisions.parquet")
    assert race_check.check(root, 2027, 7, root)["missing"] == []
    apart = _root(tmp_path, "apart", {7: FULL})
    assert race_check.check(apart, 2027, 7, root)["missing"] == ["FIA table: collision decisions"]
    # the reader looked and found none: no file, and nothing missing
    (apart / "external" / "fia" / "tables").mkdir(parents=True)
    (apart / "external" / "fia" / "tables" / "extract-problems.json").write_text('{"tables": ["collision_decisions"]}')
    assert race_check.check(apart, 2027, 7, root)["missing"] == []


def test_documents_not_downloaded_not_read_and_pictures_are_told_apart(tmp_path, facts):
    root = _root(tmp_path, "a", {r: FULL for r in (1, 3, 4, 5, 6, 7)})
    fia = root / "external" / "fia"
    (fia / "index").mkdir(parents=True)
    (fia / "tables").mkdir()
    doc = lambda n, title, category: {"season": 2027, "event": "Grand Prix 7", "doc_number": n, "title": title,  # noqa: E731
                                      "category": category, "url": f"u{n}"}
    (fia / "index" / "2027.json").write_text(json.dumps({"documents": [
        doc(1, "Entry List", "entry_list"), doc(2, "Decision", "decision"), doc(3, "Lap Chart", "classification")]}))
    (fia / "manifest.json").write_text(json.dumps({"files": {"pdf/1.pdf": doc(1, "Entry List", "entry_list")}}))
    (fia / "tables" / "extract-problems.json").write_text(json.dumps({"problems": [
        {"file": "pdf/1.pdf", "kind": "entry_lists", "error": "no table"},
        {"file": "pdf/1.pdf", "kind": "car_updates", "page": 3, "team": "X", "error": "scanned image"},
        {"file": "pdf/other.pdf", "kind": "entry_lists", "error": "another event"}]}))
    result = race_check.check(root, 2027, 7, root)
    # a category that is never downloaded is no problem
    assert result["problems"] == ["not downloaded: decision: Decision, document 2", "not read: entry_lists: 1.pdf"]
    assert result["by_hand"] == ["picture to read: car_updates: 1.pdf, page 3 (X)"]


def test_a_sealed_rounds_documents_go_by_number_only(tmp_path, facts, monkeypatch):
    from f1data import sealed
    root = _root(tmp_path, "a", {r: FULL for r in (1, 3, 4, 5, 6, 7)})
    fia = root / "external" / "fia"
    (fia / "index").mkdir(parents=True)
    (fia / "tables").mkdir()
    told = {"season": 2027, "event": "Grand Prix 7", "category": "infringement", "title": "Car 1 - Causing a collision"}
    (fia / "index" / "2027.json").write_text(json.dumps({"documents": [{**told, "doc_number": 9, "url": "u9"}]}))
    file = "pdf/doc-061-infringement-car-1-causing-a-collision.pdf"
    (fia / "manifest.json").write_text(json.dumps({"files": {file: {**told, "doc_number": 61, "url": "u61"}}}))
    (fia / "tables" / "extract-problems.json").write_text(json.dumps({"problems": [
        {"file": file, "kind": "grid_penalties", "error": "unread"}]}))
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-07"}))
    assert race_check.check(root, 2027, 7, root)["problems"] == ["not downloaded: document 9", "not read: grid_penalties: doc-061"]
