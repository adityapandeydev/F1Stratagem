"""The shadow plan, the forecast ledger and the live weekend helpers (no archive needed)."""

import io
import json
import pickle

import numpy as np
import pandas as pd
import pytest

from predictor import live, shadow, weekend
from predictor.ledger import GENESIS, Ledger, backup, canonical, sha256_bytes


def _entry(batch=3, **extra):
    return {"event_key": "2027-05", "session_type": "R", "cutoff_label": "last", "condition": "dry",
            "role": "serving", "model": "race_champion", "batch": batch, "kind": "live",
            "forecast": {"position_probs": [[0.5, 0.5], [0.5, 0.5]]}, **extra}


def test_the_plan_forecasts_every_route_with_three_batches_and_one_challenger_at_most():
    assert shadow.models("R", "after_grid") == [("serving", "race_champion"),
                                                ("challenger", "race_mix3ffnps51aps5gofs"),
                                                ("diagnostic", "race_mix3ffnps51aps5gof")]
    assert shadow.models("Q", "last") == [("serving", "champion")]
    # qualifying in both conditions, races dry only; every model in every seed batch
    assert len(shadow.slots("Q", "pre_weekend")) == 2 * 3
    assert len(shadow.slots("R", "after_grid")) == 3 * 3
    for session_type, label in shadow.ROUTES:
        roles = [r for r, _ in shadow.models(session_type, label)]
        assert roles.count("challenger") <= 1 and roles[0] == "serving"


def test_a_key_is_written_once_and_the_chain_verifies(tmp_path):
    ledger = Ledger(tmp_path)
    first = ledger.append(_entry())
    assert first["prev_sha256"] == GENESIS
    assert ledger.append(_entry()) is None                    # the same key: kept as it was
    second = ledger.append(_entry(batch=4))
    assert second["prev_sha256"] == first["sha256"]
    assert ledger.keys(2027) == {("2027-05", "R", "last", "dry", "serving", "race_champion", 3),
                                 ("2027-05", "R", "last", "dry", "serving", "race_champion", 4)}
    assert ledger.verify(2027) == []


def test_an_edited_entry_or_a_removed_one_fails_verification(tmp_path):
    ledger = Ledger(tmp_path)
    for batch in (3, 4, 5):
        ledger.append(_entry(batch=batch))
    path = ledger.path("ledger", 2027)
    lines = path.read_text(encoding="utf-8").splitlines()
    edited = json.loads(lines[0])
    edited["forecast"]["position_probs"][0] = [0.6, 0.4]
    path.write_text("\n".join([canonical(edited), *lines[1:]]) + "\n", encoding="utf-8")
    assert any("hash does not match" in p for p in ledger.verify(2027))
    path.write_text("\n".join([lines[0], lines[2]]) + "\n", encoding="utf-8")
    assert any("chain broken" in p for p in ledger.verify(2027))


def test_inputs_are_stored_once_by_content_and_checked(tmp_path):
    ledger = Ledger(tmp_path / "forecasts")
    table = tmp_path / "events.parquet"
    table.write_bytes(b"one version")
    digest = ledger.store_input(table)
    assert ledger.store_input(table) == digest and len(list(ledger.inputs.iterdir())) == 1
    ledger.append(_entry(inputs={"reference_tables": {"events": digest}}))
    assert ledger.verify(2027) == []
    next(ledger.inputs.iterdir()).unlink()
    assert any("not stored" in p for p in ledger.verify(2027))


def test_a_backup_copies_what_changed_and_leaves_season_packs(tmp_path):
    root = tmp_path / "forecasts"
    Ledger(root).append(_entry())
    (root / "packs" / "2027").mkdir(parents=True)
    (root / "packs" / "2027" / "manifest.json").write_text("{}")
    (root / "packs" / "2027" / "m.pkl").write_bytes(b"big")
    assert backup(root, tmp_path / "copy") == 2
    assert (tmp_path / "copy" / "ledger" / "2027.jsonl").is_file()
    assert not (tmp_path / "copy" / "packs" / "2027" / "m.pkl").exists()
    assert backup(root, tmp_path / "copy") == 0


def test_the_clock_is_set_only_in_a_rehearsal(tmp_path):
    with pytest.raises(PermissionError, match="rehearsal"):
        weekend.clock(tmp_path, "2026-11-06T12:00Z")
    (tmp_path / weekend.REHEARSAL_MARK).write_text("{}")
    assert weekend.clock(tmp_path, "2026-11-06T12:00Z") == pd.Timestamp("2026-11-06T12:00Z")


def test_the_team_on_an_entry_list_is_read_before_its_power_unit():
    assert live._first_not_last("tgr haas f1 team haas ferrari", "ferrari") is None
    assert live._first_not_last("tgr haas f1 team haas ferrari", "haas f1 team") == 4
    assert live._first_not_last("scuderia mission winnow ferrari ferrari", "ferrari") == 24
    assert live._first_not_last("aston martin cognizant f1 team aston martin mercedes", "mercedes") is None


def _plan():
    rows = []
    for slot, (kind, start) in enumerate([("FP1", "2027-05-01T10:00Z"), ("FP2", "2027-05-01T14:00Z"),
                                          ("FP3", "2027-05-02T10:00Z"), ("Q", "2027-05-02T14:00Z"),
                                          ("R", "2027-05-03T13:00Z")], 1):
        start = pd.Timestamp(start)
        rows.append({"event_key": "2027-05", "round": 5, "session_type": kind, "session_id": f"2027-05-{slot}",
                     "scheduled_start_utc": start,
                     "expected_available_utc": start + pd.Timedelta(hours=2)})
    return pd.DataFrame(rows)


def test_the_last_cutoff_waits_for_its_anchor_unless_that_session_is_declared_missing():
    plan = _plan()
    assert live.anchor(plan, "2027-05", "Q").session_id == "2027-05-3"
    assert live.anchor(plan, "2027-05", "Q", without={"2027-05-3"}).session_id == "2027-05-2"
    assert live.anchor(plan, "2027-05", "R").session_id == "2027-05-4"
    archive = type("A", (), {"sessions": pd.DataFrame({"session_id": ["2027-05-1"]})})()
    time = pd.Timestamp("2027-05-02T11:00Z")        # FP2 is due (16:00 the day before), FP3 not yet
    assert live.missing_inputs(archive, plan, time) == ["2027-05-2"]
    assert live.missing_inputs(archive, plan, time, without={"2027-05-2"}) == []


def test_a_score_reads_the_forecast_roster_against_the_result():
    entry = {"event_key": "2027-05", "session_type": "R", "cutoff_label": "last", "condition": "dry",
             "model": "m", "cutoff_time_utc": "2027-05-02T15:30:00+00:00",
             "provenance": {"draws": 100, "seed": 1}, "inputs": {"band_rank": [1, 2, 3]},
             "forecast": {"driver_numbers": ["1", "2", "3"], "driver_ids": ["a", "b", "c"],
                          "position_probs": np.full((3, 3), 1 / 3).tolist(), "outcome_probs": None,
                          "expected_points": None}}
    # "b" withdrew (no row); "d" raced without being on the roster (not scored)
    target = pd.DataFrame({"driver_id": ["c", "a", "d"], "position": [1, 2, 3], "outcome": ["win", "other_points",
                                                                                             "other_points"],
                           "excluded": [False, False, False]})
    forecast, example = weekend.scored_example(entry, target)
    assert list(example.positions) == [2, 0, 1]
    assert list(example.excluded) == [False, True, False]
    assert example.outcomes == ["other_points", None, "win"]
    assert forecast.position_probs.shape == (3, 3)


class _Model:
    pass


def test_a_season_pack_never_carries_the_archive():
    from predictor.archive import Archive
    archive = object.__new__(Archive)
    model = _Model()
    model.archive, model.view_for = archive, weekend.ViewFor(archive)
    buffer = io.BytesIO()
    weekend._PackPickler(buffer).dump(model)
    other = object.__new__(Archive)
    loaded = weekend._PackUnpickler(io.BytesIO(buffer.getvalue()), other).load()
    assert loaded.archive is other and loaded.view_for.archive is other
    with pytest.raises((pickle.PicklingError, AttributeError)):     # a closure is refused, never dropped
        weekend._PackPickler(io.BytesIO()).dump(lambda x: x)


def test_a_line_cut_short_by_a_crash_is_not_read_and_the_next_append_removes_it(tmp_path):
    ledger = Ledger(tmp_path)
    ledger.append(_entry(batch=3))
    path = ledger.path("ledger", 2027)
    with open(path, "ab") as handle:
        handle.write(b'{"event_key":"2027-05","sess')        # a write cut short
    assert len(ledger.entries(2027)) == 1
    assert any("unfinished" in p for p in ledger.verify(2027))
    ledger.append(_entry(batch=4))
    assert len(ledger.entries(2027)) == 2 and ledger.verify(2027) == []


def test_a_lock_left_by_a_killed_capture_is_taken_over(tmp_path, monkeypatch):
    from predictor import fitcache
    ledger = Ledger(tmp_path)
    lock = tmp_path / "ledger" / "2027.lock"
    lock.parent.mkdir(parents=True)
    lock.write_text("999999")
    monkeypatch.setattr(fitcache, "process_alive", lambda pid: False)
    assert ledger.append(_entry()) is not None and not lock.exists()


def test_removing_a_rehearsal_never_touches_what_it_links(tmp_path):
    source = tmp_path / "source"
    (source / "sessions" / "2025" / "2025-01-1").mkdir(parents=True)
    (source / "sessions" / "2025" / "2025-01-1" / "laps.parquet").write_bytes(b"keep me")
    (source / "schedules").mkdir()
    (source / "reference").mkdir()
    rehearsal = tmp_path / "rehearsal"
    weekend.init_rehearsal(rehearsal, source, 2026)
    (rehearsal / "forecasts").mkdir()
    (rehearsal / "forecasts" / "x.jsonl").write_text("own file")
    with pytest.raises(PermissionError):
        weekend.remove_rehearsal(source)                      # not a rehearsal
    weekend.remove_rehearsal(rehearsal)
    assert not rehearsal.exists()
    assert (source / "sessions" / "2025" / "2025-01-1" / "laps.parquet").read_bytes() == b"keep me"


def test_a_rehearsal_clock_set_back_unlinks_the_sessions_not_yet_available(tmp_path):
    source = tmp_path / "source"
    for sid in ("2026-01-1", "2026-01-2"):
        (source / "sessions" / "2026" / sid).mkdir(parents=True)
        (source / "sessions" / "2026" / sid / "laps.parquet").write_bytes(sid.encode())
    (source / "reference").mkdir()
    pd.DataFrame({"session_id": ["2026-01-1", "2026-01-2"], "season": [2026, 2026], "session_type": ["FP1", "FP2"],
                  "scheduled_start_utc": pd.to_datetime(["2026-03-06 01:30", "2026-03-06 05:00"], utc=True),
                  "last_lap_end_utc": pd.to_datetime(["2026-03-06 02:30", "2026-03-06 06:00"], utc=True)}).to_parquet(
        source / "reference" / "sessions.parquet")
    rehearsal = tmp_path / "rehearsal"
    weekend.init_rehearsal(rehearsal, source, 2026)
    assert weekend.materialise(rehearsal, source, 2026, pd.Timestamp("2026-03-07", tz="UTC")) == 2
    assert weekend.materialise(rehearsal, source, 2026, pd.Timestamp("2026-03-06 04:00", tz="UTC")) == 1
    assert sorted(p.name for p in (rehearsal / "sessions" / "2026").iterdir()) == ["2026-01-1"]
    assert (source / "sessions" / "2026" / "2026-01-2" / "laps.parquet").read_bytes() == b"2026-01-2"
