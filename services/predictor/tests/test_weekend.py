"""The forecast routes, the forecast ledger and the live weekend helpers (no archive needed)."""

import io
import json
import pickle

import numpy as np
import pandas as pd
import pytest

from predictor import live, routes, weekend
from predictor.ledger import GENESIS, Ledger, backup, canonical, sha256_bytes


def _entry(batch=3, **extra):
    return {"event_key": "2027-05", "session_type": "R", "cutoff_label": "last", "condition": "dry",
            "model": "race_champion", "batch": batch, "kind": "live", "issuance": "i1",
            "issued_at_utc": "2027-05-02T16:00:00+00:00",
            "forecast": {"position_probs": [[0.5, 0.5], [0.5, 0.5]]}, **extra}


def test_every_route_is_forecast_in_both_conditions_with_three_batches():
    from predictor.models import model_registry
    for session_type, label in routes.ROUTES:
        slots = routes.slots(session_type, label)
        assert {(s.condition, s.batch) for s in slots} == {(c, b) for c in ("dry", "wet") for b in (3, 4, 5)} and len(slots) == 6
        assert {s.model for s in slots} == {routes.MODELS[session_type]}
    assert set(routes.MODELS.values()) <= set(model_registry())


def test_the_pack_holds_a_model_its_routes_share_once():
    from predictor.models import model_registry
    registry = model_registry()
    router = weekend._share(registry["race_champion"]())
    after, before = router.models["after_practice"], router.models["pre_weekend"]
    assert after.practice and not before.practice
    for a, b in zip(after.components, before.components, strict=True):       # their settings differ: never one
        assert a is not b and a.settings_cutoff == "pre_weekend" and b.settings_cutoff is None
    assert weekend._nodes(router, "after_practice") == after.components
    router = weekend._share(registry["champion"]())
    assert router.models["pre_weekend_wet"] is router.models["after_session_wet"]
    model = type("M", (), {})
    twins = [model(), model(), model()]
    for m, name in zip(twins, "aab"):
        m.name = name
    routed = weekend._share(type("R", (), {"models": dict(enumerate(twins))})())
    assert routed.models[0] is routed.models[1] is not routed.models[2]


def _scores(tmp_path, skip=(), outcome=1.0):
    """Ledger entries and scores of one live official issuance of the race's last route;
    `skip`: batches whose score is missing."""
    ledger = Ledger(tmp_path / "forecasts")
    for s in routes.slots("R", "last"):
        entry = _entry(batch=s.batch, cutoff_label="last", condition=s.condition, model=s.model, plan=routes.PLAN)
        ledger.append(entry)
        if s.condition == "dry" and s.batch not in skip:        # the race was dry
            ledger.log("scores", 2027, {**{k: v for k, v in entry.items() if k in weekend.SCORE_KEY},
                                        "result_version": "A", "realised_condition": "dry", "rps": 0.1 + 0.001 * (s.batch - 4),
                                        "outcome_log_loss": outcome, "scored_utc": "2027-05-03T18:00:00+00:00"})


def test_the_report_has_the_mean_score_of_the_seed_batches_or_what_is_missing(tmp_path):
    _scores(tmp_path)
    row, = weekend.report(tmp_path, 2027).itertuples()
    assert (row.event_key, row.route, row.status) == ("2027-05", "R last", "complete")
    assert row.rps == pytest.approx(0.1) and row.outcome_log_loss == 1.0
    text = (tmp_path / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "1 of 1 weekends complete; mean RPS 0.1000" in text
    _scores(tmp_path / "missing", skip={5})
    row, = weekend.report(tmp_path / "missing", 2027).itertuples()
    assert row.status == "incomplete: batches [3, 4] scored, not [3, 4, 5]" and np.isnan(row.rps)
    _scores(tmp_path / "no_outcome", outcome=None)
    row, = weekend.report(tmp_path / "no_outcome", 2027).itertuples()
    assert row.status == "incomplete: outcome_log_loss not finite in batches [3, 4, 5]" and row.rps == pytest.approx(0.1)


def test_the_report_tells_the_forecast_shown_first_from_the_one_for_the_weather_that_came(tmp_path):
    """Rain was expected and the race stayed dry: the dry version is the accuracy in the conditions
    that happened, the wet one what readers saw, and also the dry race before it was made surer."""
    ledger = Ledger(tmp_path / "forecasts")
    for s in routes.slots("R", "last"):
        entry = _entry(batch=s.batch, cutoff_label="last", condition=s.condition, model=s.model, plan=routes.PLAN,
                       inputs={"expected_condition": "wet"}, dry_strength=0.35 if s.condition == "dry" else 0.0)
        ledger.append(entry)
        ledger.log("scores", 2027, {**{k: v for k, v in entry.items() if k in weekend.SCORE_KEY}, "result_version": "A",
                                    "realised_condition": "dry", "rps": 0.10 if s.condition == "dry" else 0.12,
                                    "outcome_log_loss": 1.0})
    row, = weekend.report(tmp_path, 2027).itertuples()
    assert (row.status, row.expected, row.realised) == ("complete", "wet", "dry")
    assert (row.rps, row.expected_rps, row.plain_rps) == pytest.approx((0.10, 0.12, 0.12))
    text = (tmp_path / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "mean RPS 0.1000" in text and "As shown first: mean RPS 0.1200; the conditions were as expected in 0 of 1" in text
    assert "made surer: mean RPS 0.1000, before that 0.1200 (1 races)" in text


def test_a_score_counts_only_with_the_exact_batches_and_finite_values():
    frame = lambda batches, rps, outcome=1.0, kind="R": pd.DataFrame(
        {"batch": batches, "rps": rps, "outcome_log_loss": outcome, "session_type": kind})
    means, batches, problems = weekend._batch_means(frame([3, 4, 5], [0.1, np.nan, 0.3]))
    assert np.isnan(means["rps"]) and problems == ["rps not finite in batches [4]"]
    for wrong in ([3, 4, 5, 6], [3, 4, 4, 5], [3, 4]):
        means, _, problems = weekend._batch_means(frame(wrong, [0.1] * len(wrong)))
        assert np.isnan(means["rps"]) and problems == [f"batches {wrong} scored, not [3, 4, 5]"]
    means, _, problems = weekend._batch_means(frame([3, 4, 5], [0.1, 0.2, 0.3], [1.0, np.inf, 1.0]))
    assert means["rps"] == pytest.approx(0.2) and problems == ["outcome_log_loss not finite in batches [4]"]
    assert weekend._batch_means(frame([3, 4, 5], [0.1, 0.2, 0.3], np.nan, "Q"))[2] == []       # qualifying has no outcomes


def test_a_partial_capture_never_makes_an_older_issuance_official_again():
    """A complete at 10:00, B at 11:00; an entry appended to A at 12:00 completes nothing, so B
    stays official."""
    a = _route("R", "last", issuance="A", issued="2027-05-02T10:00:00+00:00")
    b = _route("R", "last", issuance="B", issued="2027-05-02T11:00:00+00:00")
    late = _route("R", "last", issuance="A", issued="2027-05-02T12:00:00+00:00")[:1]
    assert weekend.official_issuance(a + b + late, "R", "last") == "B"


def _two_weekends():
    return pd.concat([_plan(), _plan().assign(event_key="2027-06", round=6,
                                              session_id=lambda f: f.session_id.str.replace("2027-05", "2027-06"),
                                              scheduled_start_utc=lambda f: f.scheduled_start_utc + pd.Timedelta(days=14))])


def _scheduled(tmp_path, monkeypatch, coverage="2027-04-01"):
    (tmp_path / "schedules").mkdir(exist_ok=True)
    (tmp_path / "schedules" / "2027.parquet").write_bytes(b"")
    (tmp_path / weekend.rehearsal.MARK).write_text("{}")      # a clock set by hand
    monkeypatch.setattr(live, "schedule", lambda root, season: _two_weekends())
    if coverage:
        weekend.SeasonPack(tmp_path, 2027).mark_coverage(pd.Timestamp(coverage, tz="UTC"))


def test_the_report_lists_every_owed_route_even_without_scores(tmp_path, monkeypatch):
    _scheduled(tmp_path, monkeypatch)
    _scores(tmp_path)                                    # 2027-05 R last: captured and scored
    ledger = Ledger(tmp_path / "forecasts")
    for e in _route("Q", "last"):                        # 2027-05 Q last: captured, result observed, no scores
        ledger.append(e)
    ledger.log("results", 2027, {"event_key": "2027-05", "session_type": "Q", "result_version": "A"})
    for e in _route("R", "after_grid"):                  # 2027-05 R after grid: captured, no result yet
        ledger.append(e)
    table = weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-20", tz="UTC"))
    state = {(r.event_key, r.route): r.status for r in table.itertuples()}
    assert state[("2027-05", "R last")] == "complete"
    assert state[("2027-05", "Q last")] == "captured, scores missing"
    assert state[("2027-05", "R after_grid")] == "awaiting result"
    assert state[("2027-05", "Q pre_weekend")] == "missed: no official capture"
    assert all(state[("2027-06", route)] == "missed: no official capture"
               for route in ("Q pre_weekend", "Q last", "R pre_weekend", "R after_practice", "R last", "R after_grid"))
    text = (tmp_path / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "0 of 2 weekends complete" in text and "missed: no official capture" in text


def test_the_saved_race_forecast_keeps_its_outcome_vector():
    from predictor.evaluation import forecast_rows
    from predictor.forecast import Forecast
    probs = np.array([[0.7, 0.3], [0.3, 0.7]])
    outcomes = np.array([[0.7, 0.2, 0.05, 0.03, 0.02], [0.3, 0.5, 0.1, 0.05, 0.05]])
    forecast = Forecast(event_key="2027-05", session_type="R", cutoff_label="last", cutoff_time="2027-05-02",
                        driver_numbers=["1", "2"], driver_ids=["a", "b"], position_probs=probs,
                        outcome_probs=outcomes, expected_points=None, model="race:x", draws=10, seed=1)
    example = type("E", (), {"event_key": "2027-05", "season": 2027, "positions": np.array([1, 2]),
                             "excluded": np.array([False, False])})()
    rows = forecast_rows(forecast, example)
    assert rows[1]["outcomes"] == outcomes[1].tolist() and rows[0]["probs"] == probs[0].tolist()
    forecast.outcome_probs = None
    assert all(r["outcomes"] is None for r in forecast_rows(forecast, example))


def test_a_key_is_written_once_and_the_chain_verifies(tmp_path):
    ledger = Ledger(tmp_path)
    first = ledger.append(_entry())
    assert first["prev_sha256"] == GENESIS
    assert ledger.append(_entry()) is None                    # the same key: kept as it was
    second = ledger.append(_entry(batch=4))
    assert second["prev_sha256"] == first["sha256"]
    assert ledger.keys(2027) == {("2027-05", "R", "last", "dry", "race_champion", 3, "i1"),
                                 ("2027-05", "R", "last", "dry", "race_champion", 4, "i1")}
    assert ledger.append(_entry(issuance="i2")) is not None   # the same slot on new inputs: a new issuance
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
    stored = next(ledger.inputs.iterdir())
    stored.write_bytes(b"damaged, same name")                 # the content is checked
    assert any("not stored intact" in p for p in ledger.verify(2027))
    stored.unlink()
    assert any("not stored intact" in p for p in ledger.verify(2027))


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
    (tmp_path / weekend.rehearsal.MARK).write_text("{}")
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


def test_each_weekend_has_the_cutoffs_of_its_own_sessions(monkeypatch):
    from predictor import evaluation
    from predictor.archive import Cutoff
    normal, half = _plan(), pd.Timedelta(minutes=30)
    sprint = normal.assign(session_type=["FP1", "SQ", "S", "Q", "R"])
    start = normal.scheduled_start_utc
    for kind in ("Q", "R"):
        assert [live.closes(normal, "2027-05", kind, label) for label in routes.EARLY] == [start[1] + half, start[2] + half, None]
        assert [live.closes(sprint, "2027-05", kind, label) for label in routes.EARLY] == [start[1] + half, None, start[2] + half]
    # FP3 cancelled: the forecast after FP2 is the one after the latest practice
    assert live.closes(normal, "2027-05", "Q", "after_FP2", {"2027-05-3"}) is None
    monkeypatch.setattr(evaluation, "select_cutoff", lambda archive, event, label, before: Cutoff(event, label, start[1], "x"))
    archive = type("A", (), {"sessions": pd.DataFrame({"session_id": ["2027-05-1"]})})()
    assert live.cutoff(archive, sprint, "2027-05", "R", "after_FP1") == (Cutoff("2027-05", "after_FP1", start[1], "x"), None)
    assert "waiting for 2027-05-2 (SQ)" in live.cutoff(archive, sprint, "2027-05", "Q", "after_SQ")[1]
    assert live.cutoff(archive, sprint, "2027-05", "Q", "after_FP2")[0] is None


def test_forecasts_after_earlier_sessions_use_the_pack_of_the_latest_one():
    assert routes.pack_label("Q", "after_SQ") == "last" and routes.pack_label("R", "after_FP1") == "after_practice"
    assert routes.packs() == (("Q", "pre_weekend"), ("Q", "last"), ("R", "pre_weekend"), ("R", "after_practice"),
                              ("R", "last"), ("R", "after_grid"))
    from predictor.models import RACE_CHAMPIONS, ChampionRouter
    router = ChampionRouter.__new__(ChampionRouter)
    router.champions = RACE_CHAMPIONS
    view = type("V", (), {"sessions": pd.DataFrame({"event_key": ["2027-05"], "session_type": ["FP1"]})})()
    for label in (*routes.EARLY, "after_practice"):
        assert router.route(type("E", (), {"event_key": "2027-05", "cutoff_label": label, "condition": "dry"})(), view) == "after_practice"


def test_the_race_forecast_after_practice_is_made_at_the_moment_of_the_qualifying_forecast(monkeypatch):
    from predictor import evaluation
    from predictor.archive import Cutoff
    plan, asked = _plan(), []
    start = {kind: live.target_start(plan, "2027-05", kind) for kind in ("Q", "R")}
    assert live.closes(plan, "2027-05", "R", "after_practice") == start["Q"] < start["R"]
    assert live.closes(plan, "2027-05", "R", "last") == start["R"]
    assert live.closes(plan, "2027-05", "R", "pre_weekend") == plan[plan.event_key == "2027-05"].scheduled_start_utc.min()
    at = pd.Timestamp("2027-05-02T12:00Z")

    def select(archive, event_key, label, before):
        asked.append((label, before))
        return Cutoff(event_key, "after_FP3", at, "2027-05-3")
    monkeypatch.setattr(evaluation, "select_cutoff", select)
    archive = type("A", (), {"sessions": pd.DataFrame({"session_id": ["2027-05-1", "2027-05-2"]})})()
    cut, reason = live.cutoff(archive, plan, "2027-05", "R", "after_practice")
    assert cut is None and "2027-05-3" in reason
    archive.sessions = pd.DataFrame({"session_id": ["2027-05-1", "2027-05-2", "2027-05-3"]})
    cut, reason = live.cutoff(archive, plan, "2027-05", "R", "after_practice")
    assert (cut, reason) == (Cutoff("2027-05", "after_practice", at, "2027-05-3"), None) and asked == [("last", start["Q"])]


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


def _route(session_type, label, kind="live", issuance="i1", issued="2027-05-02T16:00:00+00:00", skip=()):
    """Entries of every prescribed slot of a route under one issuance."""
    return [_entry(batch=s.batch, session_type=session_type, cutoff_label=label, condition=s.condition,
                   model=s.model, kind=kind, issuance=issuance, issued_at_utc=issued)
            for n, s in enumerate(routes.slots(session_type, label)) if n not in skip]


def test_the_official_forecast_is_the_latest_issuance_with_every_slot_live():
    """A weekend counts through one input state, every condition and seed batch live on it; an incomplete or interrupted later issuance does not replace
    an earlier complete one, and a complete later one (a revised final grid) does."""
    first = _route("R", "after_grid", issuance="final", issued="2027-05-03T11:30:00+00:00")
    partial = _route("R", "after_grid", issuance="revised", issued="2027-05-03T12:10:00+00:00", skip={0})
    assert weekend.official_issuance(first + partial, "R", "after_grid") == "final"
    revised = partial + _route("R", "after_grid", issuance="revised", issued="2027-05-03T12:12:00+00:00")[:1]
    assert weekend.official_issuance(first + revised, "R", "after_grid") == "revised"
    missing = _route("Q", "last", kind="incomplete", issuance="no_fp2")
    assert weekend.official_issuance(missing, "Q", "last") is None
    later = _route("Q", "last", issuance="with_fp2", issued="2027-05-02T13:00:00+00:00")
    assert weekend.official_issuance(missing + later, "Q", "last") == "with_fp2"
    assert weekend.official_issuance(_route("Q", "last", kind="late"), "Q", "last") is None


def test_forecasts_made_on_other_code_a_new_pack_or_other_race_day_values_are_never_one_official_forecast():
    ran = {"package_fingerprint": "p", "pack_model_code": "m", "season_pack": "s"}
    whole = [{**e, "provenance": ran, "race_day": {"wear_scale": 1.9}} for e in _route("R", "last")]
    assert weekend.official_issuance(whole, "R", "last") == whole[0]["issuance"]
    for change in ({"race_day": {"wear_scale": 1.8}}, {"race_day": None}, {"provenance": {**ran, "package_fingerprint": "q"}},
                   {"provenance": {**ran, "season_pack": "t"}}):
        assert weekend.official_issuance([{**whole[0], **change}, *whole[1:]], "R", "last") is None


def test_a_capture_names_what_is_due_and_late_and_repeats_no_missed_forecast(tmp_path, monkeypatch):
    """A session that ran late leaves its route open and unforecast: the capture says so while there is time."""
    from predictor.ledger import Ledger
    plan = _plan()
    q = plan[plan.session_type == "Q"].iloc[0]
    due = weekend.live.anchor(plan, "2027-05", "Q").expected_available_utc
    pack = type("Pack", (), {"problems": lambda self: [], "revised": lambda self: []})
    monkeypatch.setattr(weekend, "SeasonPack", lambda *a: pack())
    monkeypatch.setattr(weekend, "Archive", lambda root: None)
    monkeypatch.setattr(weekend.live, "schedule", lambda *a: plan)
    monkeypatch.setattr(weekend, "clock", lambda root, now=None: now)
    monkeypatch.setattr(weekend, "package_fingerprint", lambda: "p")
    def run(now, closes=q.scheduled_start_utc):
        monkeypatch.setattr(weekend, "windows", lambda *a: {("Q", "last"): {
            "cut": None, "reason": "waiting", "closes": closes, "open": False}})
        attempt = {"routes": {}, "waiting": [], "errors": [], "written": 0}
        weekend._capture(tmp_path, "2027-05", now, 2027, Ledger(tmp_path / "forecasts"), attempt, lambda m: None)
        return attempt
    second = pd.Timedelta(seconds=1)
    assert run(due - second)["waiting"] == []                                # nothing is due yet
    assert len(run(due)["waiting"]) == 1                                     # due, not in, and time left
    assert run(q.scheduled_start_utc)["waiting"] == []                       # too late to help
    assert weekend.live.awaited(plan, "2027-05", "R", "after_grid")[1] == weekend.live.target_start(
        plan, "2027-05", "R") - weekend.live.GRID_DUE
    late = _route("Q", "last", kind="late", issuance="late")
    assert weekend.complete_issuance(late, "Q", "last") == "late" and weekend.complete_issuance(late[1:], "Q", "last") is None
    ledger = Ledger(tmp_path / "forecasts")
    for e in late:
        ledger.append({k: v for k, v in e.items() if k not in ("sha256", "previous_sha256")})
    assert run(q.scheduled_start_utc)["routes"] == {"Q last": "missed (issuance late kept)"}


def test_an_issuance_names_what_was_read():
    from predictor.archive import Cutoff
    cut = Cutoff("2027-05", "after_grid", pd.Timestamp("2027-05-03T12:00Z"), "2027-05-4")
    inputs = {"roster_source": "entry_list", "roster": [{"driver_number": "1"}], "band_rank": [1],
              "grid": {"published_grid": {"doc_number": 40}}, "sessions": [{"session_id": "2027-05-4", "snapshot": "a"}],
              "reference_tables": {"starting_grids": "x"}}
    same = weekend.issuance(cut, [], dict(inputs))
    assert weekend.issuance(cut, [], dict(inputs)) == same
    assert weekend.issuance(cut, [], {**inputs, "grid": {"published_grid": {"doc_number": 41}}}) != same
    assert weekend.issuance(cut, ["2027-05-2"], inputs) != same
    assert weekend.issuance(cut, [], {**inputs, "sessions": [{"session_id": "2027-05-4", "snapshot": "b"}]}) != same
    # and what it ran on: the values learned from finished races, the code and the season pack
    known = {**inputs, "race_day": {"wear_scale": 1.9}, "model": {"code": "c", "pack": ["x"]}}
    assert weekend.issuance(cut, [], known) != same
    for change in ({"race_day": {"wear_scale": 1.8}}, {"model": {"code": "d", "pack": ["x"]}}, {"model": {"code": "c", "pack": ["y"]}}):
        assert weekend.issuance(cut, [], {**known, **change}) != weekend.issuance(cut, [], known)


def test_the_race_after_the_grid_waits_for_the_final_grid(monkeypatch):
    from predictor.archive import Cutoff
    plan = _plan()
    archive = type("A", (), {"sessions": pd.DataFrame({"session_id": [f"2027-05-{i}" for i in range(1, 5)]}),
                             "root": None})()
    monkeypatch.setattr("predictor.evaluation.select_cutoff", lambda a, e, label, start: Cutoff(
        e, label, pd.Timestamp("2027-05-03T11:00Z"), "2027-05-4"))
    grids = pd.DataFrame({"event_key": ["2027-05"], "grid_kind": ["provisional"], "doc_number": [30],
                          "published_utc": [pd.Timestamp("2027-05-02T19:00Z")]})
    monkeypatch.setattr("predictor.race.starting_grids", lambda root: grids)
    cut, reason = live.cutoff(archive, plan, "2027-05", "R", "after_grid")
    assert cut is None and "provisional" in reason
    grids.loc[1] = ["2027-05", "final", 41, pd.Timestamp("2027-05-03T11:00Z")]
    cut, reason = live.cutoff(archive, plan, "2027-05", "R", "after_grid")
    assert reason is None and cut.label == "after_grid"


def _listed(numbers, seats):
    """A fake archive: an entry list printing `numbers` (driver d<i>), each driver's
    earlier seat number in `seats` (None: never raced)."""
    t0, listed = pd.Timestamp("2027-04-20T12:00Z"), pd.Timestamp("2027-05-01T08:00Z")
    lists = pd.DataFrame({"event_key": "2027-05", "driver_id": [f"d{i}" for i in range(len(numbers))],
                          "raw_number": numbers, "role": "race", "team": "Team", "doc_number": 3,
                          "published_utc": listed})
    seated = [(f"d{i}", s) for i, s in enumerate(seats) if s is not None]
    entrants = pd.DataFrame({"session_id": "2027-04-5", "driver_id": [d for d, _ in seated],
                             "driver_number": [s for _, s in seated], "team_id": "team", "lineage_id": "team",
                             "team_name": "Team"})
    sessions = pd.DataFrame({"session_id": ["2027-04-5"], "event_key": ["2027-04"], "available_at_utc": [t0],
                             "session_type": ["R"], "season": [2027]})
    from pathlib import Path
    return type("A", (), {"entry_lists": lists, "entrants": entrants, "sessions": sessions,
                          "root": Path("no-such-root")})()


def test_a_listed_car_number_is_read_as_printed_and_a_shared_number_stops_the_capture():
    """A change from 3 to 33 over the winter is 33 (within a season a driver keeps the number); two
    drivers on one number are refused before forecasting."""
    numbers = [str(n) for n in range(1, 11)]
    seats = [None] * 10
    numbers[2], seats[2] = "33", "3"
    archive = _listed(numbers, seats)
    archive.sessions["event_key"] = "2026-24"
    frame, source = live.roster(archive, "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    assert source == "entry_list" and frame.set_index("driver_id").driver_number["d2"] == "33"
    numbers[4] = "33"
    archive = _listed(numbers, seats)
    archive.sessions["event_key"] = "2026-24"
    with pytest.raises(LookupError, match="shared"):
        live.roster(archive, "2027-05", pd.Timestamp("2027-05-01T09:00Z"))


def test_the_sign_of_a_footnote_is_not_part_of_a_car_number():
    """"631" is 63 with footnote 1, and "31" is 3 for the driver who drives with 3 this season, so 31 stays free
    for its own driver. A new driver's number has at most two digits."""
    numbers = [str(n) for n in range(41, 51)]
    seats = [None] * 10
    numbers[:4], seats[:3] = ["631", "31", "31", "871"], ["63", "3", "31"]
    frame, _ = live.roster(_listed(numbers, seats), "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    assert frame.set_index("driver_id").driver_number[["d0", "d1", "d2", "d3"]].tolist() == ["63", "3", "31", "87"]


def test_of_two_teams_with_one_name_the_later_one_is_meant():
    names = ([("Racing Point", "force_india", "x"), ("Racing Point", "racing_point", "x")], [])
    assert live._team_of("SportPesa Racing Point F1 Team Racing Point BWT Mercedes", names) == ("racing_point", "x")


def test_a_listed_driver_without_any_car_number_stops_the_roster_with_the_driver_named():
    """Owner 2026-12-07: a driver with no number on the list, at this event or from an earlier seat is not dropped
    silently (a forecast missing an entrant); the roster is refused with the driver named."""
    numbers = [str(n) for n in range(1, 11)]
    seats = [None] * 10
    numbers[6] = ""
    with pytest.raises(LookupError, match="driver d6 has no car number"):
        live.roster(_listed(numbers, seats), "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    seats[6] = "77"                                   # an earlier seat supplies the number: the roster stands
    frame, _ = live.roster(_listed(numbers, seats), "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    assert len(frame) == 10 and frame.set_index("driver_id").driver_number["d6"] == "77"


def test_a_newer_session_without_a_number_does_not_hide_an_older_valid_number():
    """A returning driver (77 in the previous race) whose current session row and printed number
    are missing keeps 77; the refusal stays for a driver with no usable number anywhere."""
    numbers = [str(n) for n in range(1, 11)]
    seats = [None] * 10
    numbers[6], seats[6] = "", "77"
    archive = _listed(numbers, seats)
    fp1 = pd.Timestamp("2027-05-01T08:30Z")
    archive.sessions = pd.concat([archive.sessions, pd.DataFrame({
        "session_id": ["2027-05-1"], "event_key": ["2027-05"], "available_at_utc": [fp1], "session_type": ["FP1"],
        "season": [2027]})], ignore_index=True)
    archive.entrants = pd.concat([archive.entrants, pd.DataFrame({
        "session_id": ["2027-05-1"], "driver_id": ["d6"], "driver_number": [None], "team_id": ["team"],
        "lineage_id": ["team"], "team_name": ["Team"]})], ignore_index=True)
    frame, _ = live.roster(archive, "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    assert frame.set_index("driver_id").driver_number["d6"] == "77"
    archive.entrants = archive.entrants.assign(driver_number=archive.entrants.driver_number.where(archive.entrants.driver_id != "d6"))
    with pytest.raises(LookupError, match="driver d6 has no car number"):
        live.roster(archive, "2027-05", pd.Timestamp("2027-05-01T09:00Z"))


def test_a_corrected_result_is_a_new_version_and_the_earlier_one_stays_auditable(tmp_path):
    ledger = Ledger(tmp_path)
    target = pd.DataFrame({"session_id": "2027-05-5", "driver_number": ["1", "2"], "driver_id": ["a", "b"],
                           "position": [1, 2], "outcome": ["win", "other_points"], "excluded": [False, False]})
    first = ledger.store_json(weekend.scoring_target(target, "dry"))
    assert ledger.store_json(weekend.scoring_target(target.copy(), "dry")) == first
    renamed = target.assign(driver_id=["a", "c"])            # an identity-only correction
    assert ledger.store_json(weekend.scoring_target(renamed, "dry")) != first
    swapped = target.assign(position=[2, 1], outcome=["other_points", "win"])
    second = ledger.store_json(weekend.scoring_target(swapped, "dry"))
    assert second != first
    for version in (first, second):
        ledger.log("scores", 2027, {**{k: v for k, v in _entry().items() if k in weekend.SCORE_KEY},
                                    "result_version": version, "rps": 0.1})
    rows = ledger.read("scores", 2027)
    assert [r["result_version"] for r in rows] == [first, second]
    assert json.loads((ledger.inputs / f"{first}.json").read_text())["rows"][0]["position"] == 1
    assert ledger.verify(2027) == []


def test_the_latest_result_version_is_current(tmp_path):
    (tmp_path / "forecasts").mkdir()
    ledger = Ledger(tmp_path / "forecasts")
    for version, rps in (("A", 0.2), ("B", 0.1)):
        ledger.log("scores", 2027, {**{k: v for k, v in _entry().items() if k in weekend.SCORE_KEY},
                                    "result_version": version, "rps": rps, "scored_utc": "2027-05-03T18:00:00+00:00"})
    current = weekend.season_scores(tmp_path, 2027)
    assert list(current.result_version) == ["B"] and len(ledger.read("scores", 2027)) == 2


def test_a_restored_backup_verifies_and_a_damaged_one_does_not(tmp_path):
    import shutil
    root = tmp_path / "forecasts"
    ledger = Ledger(root)
    table = tmp_path / "events.parquet"
    table.write_bytes(b"one version")
    ledger.append(_entry(inputs={"reference_tables": {"events": ledger.store_input(table)}}))
    backup(root, tmp_path / "backup")
    restored = tmp_path / "restored" / "forecasts"
    shutil.copytree(tmp_path / "backup", restored)
    assert Ledger(restored).verify(2027) == []
    next((restored / "inputs").iterdir()).write_bytes(b"bit rot")
    assert any("not stored intact" in p for p in Ledger(restored).verify(2027))


def _scorable(tmp_path, monkeypatch):
    """A data root whose ledger holds qualifying before the weekend (every slot, live)
    and stubs for the archive's classification and wetness; returns the stub state."""
    monkeypatch.delenv(weekend.BACKUP_ENV, raising=False)
    ledger = Ledger(tmp_path / "forecasts")
    for s in routes.slots("Q", "pre_weekend"):
        ledger.append(_entry(batch=s.batch, session_type="Q", cutoff_label="pre_weekend", condition=s.condition,
                             model=s.model, cutoff_time_utc="2027-05-01T09:59:00+00:00",
                             provenance={"draws": 100, "seed": 1}, inputs={"band_rank": [1, 2]},
                             forecast={"driver_numbers": ["1", "2"], "driver_ids": ["a", "b"],
                                       "position_probs": [[0.7, 0.3], [0.3, 0.7]], "outcome_probs": None,
                                       "expected_points": None}))
    state = {"wet": False}

    def target(order):
        return pd.DataFrame({"session_id": "2027-05-4", "driver_number": ["1", "2"], "driver_id": order,
                             "position": [1, 2], "outcome": [None, None], "excluded": [False, False]})
    state["A"], state["B"] = target(["a", "b"]), target(["b", "a"])
    state["target"] = state["A"]
    monkeypatch.setattr(weekend, "Archive", lambda root: type("A", (), {"_table": lambda self, s, t: pd.DataFrame()})())
    monkeypatch.setattr("predictor.targets.session_target", lambda archive, e, st, allow_holdout=False: state["target"])
    monkeypatch.setattr("predictor.laps.wet_session", lambda laps: state["wet"])
    return state


def test_the_current_scores_follow_the_result_observed_last_even_a_reinstated_one(tmp_path, monkeypatch):
    """After A -> B -> A the current result is A, though its rows are already scored; a revised
    condition leaves the rows of one result current."""
    state = _scorable(tmp_path, monkeypatch)
    quiet = lambda *a: None
    current = lambda: weekend.season_scores(tmp_path, 2027)
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    first = set(current().result_version)
    assert len(current()) == 6 and set(current().realised_condition) == {"dry"}         # both versions are scored
    state["target"] = state["B"]
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    assert len(current()) == 6 and set(current().result_version) != first
    state["target"] = state["A"]
    assert weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)["scored"] == 0      # A's rows are there
    assert set(current().result_version) == first and len(current()) == 6
    state["wet"] = True
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    assert len(current()) == 6 and set(current().realised_condition) == {"wet"}
    report = pd.read_csv(tmp_path / "forecasts" / "reports" / "2027.csv")
    assert len(report) == 1 and report.rps.notna().all()
    assert len(Ledger(tmp_path / "forecasts").read("scores", 2027)) == 18


def test_an_earlier_race_is_scored_again_once_its_result_changed(tmp_path, monkeypatch):
    state, said = _scorable(tmp_path, monkeypatch), []
    weekend.score(tmp_path, "2027-05", fetch=False, log=said.append)
    observed = lambda: weekend.observed_results(tmp_path, 2027)[("2027-05", "Q")]["result_version"]
    first = observed()
    attempt = weekend.score(tmp_path, "2027-06", fetch=False, log=said.append)        # the next event: nothing changed
    assert attempt["scored"] == 0 and attempt["corrected"] == [] and observed() == first
    state["target"] = state["B"]
    assert weekend.score(tmp_path, "2027-04", fetch=False, log=said.append)["corrected"] == []       # a later event is left alone
    attempt = weekend.score(tmp_path, "2027-06", fetch=False, log=said.append)
    assert attempt["corrected"] == ["2027-05 Q"] and attempt["scored"] == 6 and observed() != first
    assert any("the result changed since it was scored" in line for line in said)


def test_a_failed_result_refresh_scores_the_archive_and_asks_for_a_retry(tmp_path, monkeypatch):
    """With a valid older result on disk, a refresh that
    failed must not pass as success."""
    _scorable(tmp_path, monkeypatch)

    class Failing:
        def __init__(self, root):
            pass

        def run(self, *a, **k):
            return [{"step": "fastf1 refresh Q", "ok": False, "seconds": 3, "detail": "HTTP 503 from the provider"},
                    {"step": "reference build", "ok": True, "seconds": 30, "detail": ""}]
    monkeypatch.setattr(weekend, "LiveFetch", Failing)
    attempt = weekend.score(tmp_path, "2027-05", log=lambda *a: None)
    assert attempt["scored"] == 6                                  # the archived result is still scored
    assert weekend.retry_steps(attempt) == ["fastf1 refresh Q: HTTP 503 from the provider"]
    observed = weekend.observed_results(tmp_path, 2027)[("2027-05", "Q")]
    assert observed["refresh_failed"] and observed["fetch_failed"] == ["fastf1 refresh Q"]


def test_a_deep_verify_names_the_session_whose_snapshot_is_damaged(tmp_path):
    """The routine check reads the ledger and inputs/; the
    deep one checks that the archive can reproduce the forecasts."""
    import hashlib
    from types import SimpleNamespace
    from f1data.sessions import CORE_FILES, export_session
    from f1data.snapshots import record_snapshot
    data = SimpleNamespace(
        laps=pd.DataFrame({"DriverNumber": ["1"], "LapNumber": [1.], "LapTime": pd.to_timedelta([90], unit="s")}),
        results=pd.DataFrame({"DriverNumber": ["1"], "Position": [1.]}),
        weather_data=pd.DataFrame({"Time": pd.to_timedelta([1], unit="s"), "Rainfall": [False]}),
        track_status=pd.DataFrame({"Time": pd.to_timedelta([1], unit="s"), "Status": ["1"]}),
        session_status=pd.DataFrame({"Time": pd.to_timedelta([1], unit="s"), "Status": ["Started"]}),
        race_control_messages=pd.DataFrame({"Time": pd.to_datetime(["2027-05-01T10:00:00"]), "Message": ["CLEAR"]}))
    item = {"year": 2027, "round": 5, "slot": 1, "session_id": "2027-05-1", "session_name": "Practice 1"}
    folder = tmp_path / "sessions" / "2027" / "2027-05-1"
    manifest = export_session(data, folder, item, False)
    (folder / "manifest.json").write_text(json.dumps(manifest))
    record_snapshot(tmp_path, folder)
    identity = hashlib.sha256(json.dumps({n: manifest["files"][n]["sha256"] for n in sorted(CORE_FILES)},
                                         sort_keys=True).encode()).hexdigest()
    ledger = Ledger(tmp_path / "forecasts")
    ledger.append(_entry(inputs={"sessions": [{"session_id": "2027-05-1", "snapshot": identity}]}))
    assert ledger.verify(2027, snapshots=tmp_path / "snapshots") == []
    next((tmp_path / "snapshots" / "2027-05-1" / identity[:20] / "normalized").iterdir()).unlink()
    assert ledger.verify(2027) == []                               # the routine check does not open snapshots
    deep = ledger.verify(2027, snapshots=tmp_path / "snapshots")
    assert len(deep) == 1 and deep[0].startswith("session 2027-05-1: snapshot")


def test_a_slow_supplementary_fetch_never_delays_the_forecasts(tmp_path, monkeypatch):
    """Capture fetches what the forecasts read, writes them, and only
    then the rest of every source; a supplementary failure still asks for a retry."""
    monkeypatch.delenv(weekend.BACKUP_ENV, raising=False)
    order = []

    class Recording:
        def __init__(self, root):
            pass

        def run(self, event_key, now, stage="all", **k):
            order.append(stage)
            if stage == "supplementary":            # a throttled provider, failing in the end
                return [{"step": "jolpica", "ok": False, "seconds": 3600, "detail": "HTTP 429", "stage": stage}]
            return [{"step": "fastf1 sessions", "ok": True, "seconds": 60, "detail": "", "stage": stage}]
    monkeypatch.setattr(weekend, "LiveFetch", Recording)
    monkeypatch.setattr(weekend, "_capture", lambda *a, **k: order.append("forecasts written"))
    attempt = weekend.capture(tmp_path, "2027-05", log=lambda *a: None)
    assert order == ["weather", "essential", "forecasts written", "supplementary"]
    assert weekend.retry_steps(attempt) == ["jolpica: HTTP 429"]


def _steps(data_root, event_key, holdback, results, stage):
    """What `f1data race download` runs for LiveFetch's arguments (a recording step runner)."""
    from f1data import cli, race
    calls = []

    def runner(argv, root):
        argv = list(argv)
        if "--weekends" in argv:
            argv[argv.index("--weekends") + 1] = "SEL"
        calls.append(argv)
        return True
    args = cli.build_parser().parse_args([*weekend.LiveFetch.argv(event_key, holdback, results, stage),
                                          "--data-root", str(data_root)])
    assert race.run(args, runner=runner) == 0
    return calls


def _schedule_copy(tmp_path, season=2026):
    import shutil
    from pathlib import Path
    # the repository's archive (from a git worktree under .worktrees too)
    found = [p / "data" / "schedules" / f"{season}.parquet" for p in Path(__file__).resolve().parents]
    source = next((f for f in found if f.is_file()), None)
    if source is None:
        pytest.skip("no local archive")
    (tmp_path / "schedules").mkdir()
    shutil.copy(source, tmp_path / "schedules")
    (tmp_path / "sessions" / str(season)).mkdir(parents=True)


def test_what_each_stage_downloads(tmp_path, monkeypatch):
    from f1data import jolpica, sealed
    _schedule_copy(tmp_path)
    monkeypatch.setattr(jolpica, "season_final", lambda season, today=None: False)
    monkeypatch.setattr(sealed, "ROUNDS", frozenset())
    names = lambda steps: [" ".join(argv[:2]) for argv in steps]  # noqa: E731
    fia = ["fia index", "fia download", "fia extract", "reference build"]
    essential = _steps(tmp_path, "2026-20", 120, False, "essential")
    assert names(essential) == ["fastf1 ingest", *fia]
    assert essential[0][-2:] == ["--holdback-minutes", "120"]
    documents = essential[2]                                     # only what a forecast reads
    assert set(weekend.MODEL_FIA_CATEGORIES) == set(documents[documents.index("--categories") + 1:
                                                              documents.index("--retry-failed-after")])
    after = _steps(tmp_path, "2026-20", 120, False, "supplementary")
    assert names(after) == ["jolpica download", "openmeteo download", *fia] and "--categories" not in after[3]
    # a score: every classified session of the event and of the one before it again, then every source;
    # never the facts kept with the code
    score = _steps(tmp_path, "2026-20", 180, True, "all")
    refreshed = [argv[argv.index("--session-id") + 1] for argv in score if "--refresh" in argv]
    plan = live.schedule(tmp_path, 2026)
    assert refreshed == sorted(plan[plan.event_key.isin(["2026-19", "2026-20"]) & plan.session_type.isin(["Q", "SQ", "S", "R"])].session_id)
    assert names(argv for argv in score if "--refresh" not in argv) == ["fastf1 ingest", "jolpica download",
                                                                         "openmeteo download", *fia]


def test_the_fetch_records_each_step_of_the_download(tmp_path, monkeypatch):
    """The download's report becomes the attempt's steps; a refresh is named by its session
    type, as the score reads it."""
    _schedule_copy(tmp_path)
    seen = {}

    def fake(argv, timeout, env):
        seen.update(argv=argv, timeout=timeout)
        report = argv[argv.index("--report") + 1]
        Path(report).write_text(json.dumps({"steps": [
            {"step": "fastf1 refresh 2026-19-4", "ok": True, "seconds": 3, "detail": ""},
            {"step": "fastf1 refresh 2026-20-4", "ok": False, "seconds": 3, "detail": "HTTP 503"},
            {"step": "fastf1 sessions", "ok": True, "seconds": 60, "detail": ""}], "running": None, "finished": True}))
        return 1, "", False
    from pathlib import Path
    monkeypatch.setattr(weekend, "run_process_tree", fake)
    steps = weekend.LiveFetch(tmp_path).run("2026-20", None, holdback=180, results=True)
    assert [s["step"] for s in steps] == ["fastf1 refresh 2026-19 Q", "fastf1 refresh Q", "fastf1 sessions"]
    assert not steps[1]["ok"] and steps[1]["detail"] == "HTTP 503" and seen["timeout"] == weekend.FETCH_TIMEOUT_S
    assert seen["argv"][1:4] == ["-m", "f1data", "race"] and "--refresh-results" in seen["argv"]
    assert weekend.retry_steps({"fetch": steps}) == ["fastf1 refresh Q: HTTP 503"]


def test_a_download_past_its_timeout_is_a_failed_step(tmp_path, monkeypatch):
    def fake(argv, timeout, env):
        report = argv[argv.index("--report") + 1]
        from pathlib import Path
        Path(report).write_text(json.dumps({"steps": [{"step": "fastf1 sessions", "ok": True, "seconds": 9, "detail": ""}],
                                            "running": "fia download", "finished": False}))
        return -9, "partial output", True
    monkeypatch.setattr(weekend, "run_process_tree", fake)
    steps = weekend.LiveFetch(tmp_path).run("2027-05", None, stage="essential")
    assert [(s["step"], s["ok"]) for s in steps] == [("fastf1 sessions", True), ("fia download", False)]
    assert "ran past 90 min" in steps[1]["detail"] and all(s["stage"] == "essential" for s in steps)
    # refused before any step (no report): one failed step with the output
    monkeypatch.setattr(weekend, "run_process_tree", lambda argv, timeout, env: (2, "error: bad event", False))
    steps = weekend.LiveFetch(tmp_path).run("2027-05", None, stage="supplementary")
    assert steps == [{"step": "race download", "ok": False, "seconds": steps[0]["seconds"],
                      "detail": "error: bad event", "stage": "supplementary"}]


def test_a_stage_names_its_sources():
    essential = weekend.LiveFetch.argv("2027-05", 120, stage="essential")
    assert essential[:5] == ["race", "download", "2027-05", "--holdback-minutes", "120"]
    assert essential[essential.index("--sources") + 1:essential.index("--fia-categories")] == ["fastf1", "fia"]
    assert essential[essential.index("--fia-categories") + 1:] == list(weekend.MODEL_FIA_CATEGORIES)
    supplementary = weekend.LiveFetch.argv("2027-05", 120, stage="supplementary")
    assert supplementary[supplementary.index("--sources") + 1:] == ["jolpica", "openmeteo", "fia"]
    assert weekend.LiveFetch.argv("2027-05", 180, results=True) == ["race", "download", "2027-05",
                                                                     "--holdback-minutes", "180", "--sources", "fastf1", "jolpica",
                                                                     "openmeteo", "fia", "--refresh-results"]
    with pytest.raises(ValueError):
        weekend.LiveFetch.argv("2027-05", 120, stage="everything")


def test_a_missed_round_stays_in_the_report_after_the_pack_is_built_again(tmp_path, monkeypatch):
    """A rebuild never moves the start of what is owed past a miss."""
    _scheduled(tmp_path, monkeypatch, coverage="2027-04-01")
    pack = weekend.SeasonPack(tmp_path, 2027)
    assert pack.mark_coverage(pd.Timestamp("2027-05-25", tz="UTC")) == pd.Timestamp("2027-04-01", tz="UTC")
    pack.manifest_path.write_text(json.dumps({"built_utc": "2027-05-25T00:00:00+00:00", "files": {}}))
    table = weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-30", tz="UTC"))
    assert set(table[table.event_key == "2027-05"].status) == {"missed: no official capture"}
    assert len(table[table.event_key == "2027-05"]) == len(routes.ROUTES) - 2        # no sprint qualifying on it


def test_a_scheduled_season_without_a_pack_owes_nothing_yet(tmp_path, monkeypatch):
    _scheduled(tmp_path, monkeypatch, coverage=None)
    assert weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-30", tz="UTC")) is None


def test_a_timed_out_download_is_stopped_with_the_processes_it_started():
    """On Windows the venv's launcher runs the interpreter as a child: the timeout stops the
    whole tree, so nothing keeps writing to the archive."""
    import sys
    import time
    child = "import subprocess, sys, time; subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)']); " \
            "print('started', flush=True); time.sleep(60)"
    started = time.monotonic()
    code, output, timed_out = weekend.run_process_tree([sys.executable, "-c", child], 3, None)
    assert timed_out and "started" in output and time.monotonic() - started < 30
    code, output, timed_out = weekend.run_process_tree([sys.executable, "-c", "print('ok')"], 30, None)
    assert (code, output.strip(), timed_out) == (0, "ok", False)


def test_previous_race_declared_missing_opens_pre_weekend(tmp_path):
    from types import SimpleNamespace
    plan = _plan()
    prior = plan[plan.session_type == "R"].assign(event_key="2027-04", round=4, session_id="2027-04-5")
    plan = pd.concat([prior, plan])
    archive = SimpleNamespace(root=tmp_path, sessions=pd.DataFrame(columns=["session_id"]))
    route = ("Q", "pre_weekend")
    assert not weekend.windows(archive, plan, "2027-05", None)[route]["open"]
    live.declare_missing(tmp_path, "2027-04-5", "cancelled")
    assert weekend.windows(archive, plan, "2027-05", None)[route]["open"]


def test_score_waits_for_missing_lap_table(tmp_path, monkeypatch):
    _scorable(tmp_path, monkeypatch)
    class WithoutLaps:
        def _table(self, session, name):
            raise FileNotFoundError(name)
    monkeypatch.setattr(weekend, "Archive", lambda root: WithoutLaps())
    attempt = weekend.score(tmp_path, "2027-05", fetch=False, log=lambda *args: None)
    assert attempt["scored"] == 0 and attempt["waiting"]
    assert not Ledger(tmp_path / "forecasts").read("results", 2027)


def test_ledger_missing_values_are_portable_json():
    data = {"values": [pd.NA, pd.NaT, float("nan"), np.array([np.float32("nan"), 1])]}
    assert json.loads(canonical(data)) == {"values": [None, None, None, [None, 1]]}
    with pytest.raises(ValueError):
        canonical({"value": np.inf})
