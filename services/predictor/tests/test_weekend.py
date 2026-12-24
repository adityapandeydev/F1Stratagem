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
            "role": "serving", "model": "race_champion", "batch": batch, "kind": "live", "issuance": "i1",
            "issued_at_utc": "2027-05-02T16:00:00+00:00",
            "forecast": {"position_probs": [[0.5, 0.5], [0.5, 0.5]]}, **extra}


def test_the_plan_forecasts_every_route_with_three_batches_and_its_challengers():
    from predictor.evaluation import model_registry
    assert shadow.models("R", "after_grid") == [("serving", "race_champion"),
                                                ("challenger", "race_mix3ffnps51aps5gofs"),
                                                ("diagnostic", "race_mix3ffnps51aps5gof"),
                                                ("diagnostic", "race_champion_b")]
    assert shadow.models("Q", "last") == [("serving", "champion"), ("diagnostic", "champion_b")]
    assert shadow.models("Q", "pre_weekend") == [("serving", "champion"), ("diagnostic", "champion_b")]
    assert shadow.models("R", "pre_weekend") == [("serving", "race_champion"), ("diagnostic", "race_champion_b")]
    assert shadow.models("R", "pre_weekend", "2026-12-22") == [("serving", "race_champion")]
    # reviews 2026-12-02 and 2026-12-03: three challengers on the race's last route, each
    # compared with serving on its own
    assert shadow.models("R", "last") == [("serving", "race_champion"), ("challenger", "race3ffnps5o"),
                                          ("challenger", "race_champion_vof"), ("challenger", "race_champion_e"),
                                          ("diagnostic", "race_champion_b")]
    # both sessions in both conditions, races dry only before 2026-12-24; every model in every seed batch
    assert len(shadow.slots("Q", "pre_weekend")) == 2 * 2 * 3 and len(shadow.slots("Q", "last")) == 2 * 2 * 3
    assert len(shadow.slots("R", "after_grid")) == 4 * 2 * 3 and len(shadow.slots("R", "after_grid", "2026-12-18")) == 3 * 3
    assert len(shadow.slots("R", "last")) == 5 * 2 * 3 and len(shadow.slots("R", "last", "2026-12-23")) == 5 * 3
    assert ("diagnostic", "race_champion_a") in shadow.models("R", "last", "2026-12-18")
    assert len(shadow.slots("R", "last", "2026-12-14")) == 4 * 3
    assert len(shadow.slots("R", "last", "2026-12-02")) == 3 * 3          # the plans before
    assert len(shadow.slots("R", "last", "2026-11-30")) == 2 * 3
    for plan in shadow.PLANS:
        for session_type, label in shadow.ROUTES:
            models = [m for _, m in shadow.models(session_type, label, plan)]
            assert models[0] == shadow.SERVING[session_type] and len(set(models)) == len(models)
        assert set(shadow.all_models(plan)) <= set(model_registry())


def test_live_pack_shares_driver_offset_models_and_keeps_old_control_separate():
    from predictor.evaluation import model_registry, ChampionRouter
    registry = model_registry()
    for session, cutoff in shadow.ROUTES:
        pack = weekend._pack_models(registry, session, cutoff)
        for model in pack.values():
            routes = model.models.values() if isinstance(model, ChampionRouter) else [model]
            for route in routes:
                for component in getattr(route, "components", [route]):
                    pace = getattr(component, "pace", component)
                    assert pace.fixes == {"P4"} and pace.name.endswith("-x4")
        if (session, cutoff) == ("R", "pre_weekend"):
            now, old = (pack[name].models["pre_weekend"] for name in ("race_champion", "race_champion_b"))
            assert (now.name, old.name) == ("race:mix3fwp2apkwf-x4", "race:mix3fwp2apk-x4")
            assert all(a is b for a, b in zip(now.components, old.components, strict=True))
        if (session, cutoff) == ("R", "after_practice"):
            routes = pack["race_champion"].models
            assert routes["after_practice"].practice and not routes["pre_weekend"].practice
            for after, before in zip(routes["after_practice"].components, routes["pre_weekend"].components, strict=True):
                assert after is not before and after.settings_cutoff == "pre_weekend" and before.settings_cutoff is None
            assert weekend._nodes(pack["race_champion"], cutoff) == routes["after_practice"].components
        if (session, cutoff) == ("R", "last"):
            simulator, simple = pack["race_champion"].models["last"].components
            old = pack["race_champion_b"].models["last"]
            assert old.name == "race:partition-v1-x4" and not old.race_day
            assert old.components[0] is simulator and old.components[1] is simple
            assert pack["race_champion"].models["last"].race_day
            assert pack["race_champion_e"].models["last"].components[0] is simulator
            assert pack["race3ffnps5o"] is not simulator
            assert pack["race_champion_e"].models["last"].components[1] is simple
    for name in ("champion", "race_champion"):
        current, tested, original = (registry[name + suffix]() for suffix in ("", "_x4", "_legacy"))
        assert current.name == name and original.name == name + "_legacy"
        if name == "race_champion":
            assert current.champions == {**tested.champions, "pre_weekend": "race_mix3fwp2apkwf",
                                         "last": "race_mix_partition_v2",
                                         "after_session": "race_mix3ffnps51aps5ko",
                                         "after_grid": "race_mix_partition_v2g",
                                         "after_practice": "race_mix3fwp2apkwfe"}
            current = registry["race_champion_a"]()
        assert current.champions == tested.champions == original.champions
        for key, route in current.models.items():
            assert route.name == tested.models[key].name == original.models[key].name + "-x4"


def test_the_challenger_router_differs_from_serving_only_at_last():
    """Review 2026-12-02: where serving falls back (the grid not observed at 'last') the
    challenger falls back to the same champion; it differs only where it was tested."""
    from predictor.evaluation import RACE_CHAMPIONS, model_registry
    router = model_registry()["race_champion_vof"]()
    assert router.name == "race_champion_vof"
    assert router.champions == {**RACE_CHAMPIONS, "last": "race_mix3ffnps51aps5vof"}
    assert [c.name for c in router.models["last"].components] == ["race:v3ffnps5o-x4", "race:v1aps5vof-x4"]
    assert router.models["last"].components[1].pace.dry_evolution
    example = type("E", (), {"cutoff_label": "last", "condition": "dry"})()
    router._grid_observed = lambda view, e: False
    assert router.route(example, None) == "after_session"
    router._grid_observed = lambda view, e: True
    assert router.route(example, None) == "last"


def test_the_driver_battles_router_differs_from_serving_only_in_its_simulator_at_last():
    """Review 2026-12-03: race_champion_e is serving with each driver's attack and defence
    in the simulator half at 'last'; it falls back like serving."""
    from predictor.evaluation import RACE_CHAMPIONS, model_registry
    router = model_registry()["race_champion_e"]()
    assert router.champions == {**RACE_CHAMPIONS, "last": "race_mix3ffnps5e1aps5of"}
    sim, simple = router.models["last"].components
    assert sim.name == "race:v3ffnps5oe-x4" and sim.driver_battles
    assert simple.name == "race:v1aps5of-x4" and not getattr(simple, "driver_battles", False)
    served = model_registry()["race_mix3ffnps51aps5of"]().components[0]
    assert not served.driver_battles
    assert all(not getattr(m, "driver_battles", False) for k, m in router.models.items() if k != "last")


def test_an_issuance_is_judged_by_the_plan_it_was_captured_under():
    """Review 2026-12-02: entries of the plan before (no 'plan' recorded) stay official
    under that plan; under the current one the second challenger's slots are needed."""
    old = [_entry(batch=s.batch, cutoff_label="last", condition=s.condition, role=s.role, model=s.model,
                  issuance="old") for s in shadow.slots("R", "last", "2026-11-30")]
    assert all("plan" not in e for e in old) and weekend.official_issuance(old, "R", "last") == "old"
    new = [{**e, "issuance": "new", "plan": shadow.PLAN, "issued_at_utc": "2027-05-02T17:00:00+00:00"}
           for e in old]
    assert weekend.official_issuance(old + new, "R", "last") == "old"            # the new plan's second challenger lacks
    full = [{**e, "plan": shadow.PLAN, "issued_at_utc": "2027-05-02T17:00:00+00:00"}
            for e in _route("R", "last", issuance="new")]
    assert weekend.official_issuance(old + full, "R", "last") == "new"


def _scores(tmp_path, skip=()):
    """Ledger entries and scores of one live official issuance of the race's last route;
    `skip`: (model, batch) pairs whose score is missing."""
    ledger = Ledger(tmp_path / "forecasts")
    rps = {"race_champion": 0.100, "race3ffnps5o": 0.102, "race_champion_vof": 0.099, "race_champion_e": 0.0995, "race_champion_b": 0.101}
    for s in shadow.slots("R", "last"):
        entry = _entry(batch=s.batch, cutoff_label="last", condition=s.condition, role=s.role, model=s.model,
                       plan=shadow.PLAN)
        ledger.append(entry)
        if s.condition == "dry" and (s.model, s.batch) not in skip:        # the race was dry
            ledger.log("scores", 2027, {**{k: v for k, v in entry.items() if k in weekend.SCORE_KEY},
                                        "result_version": "A", "rps": rps[s.model] + 0.001 * (s.batch - 4),
                                        "outcome_log_loss": 1.0, "scored_utc": "2027-05-03T18:00:00+00:00"})


def test_the_report_compares_each_challenger_with_serving_on_its_own(tmp_path):
    _scores(tmp_path)
    table = weekend.report(tmp_path, 2027).set_index("model")
    assert list(table.role) == ["serving", "challenger", "challenger", "challenger", "diagnostic"]
    assert table.loc["race_champion", "status"] == "complete"
    for model, diff in (("race3ffnps5o", 0.002), ("race_champion_vof", -0.001), ("race_champion_e", -0.0005)):
        assert table.loc[model, "status"] == "paired" and table.loc[model, "paired_live"]
        assert table.loc[model, "minus_serving_rps"] == pytest.approx(diff)
    text = (tmp_path / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "challenger race3ffnps5o: paired live weekends 1" in text
    assert "challenger race_champion_vof: paired live weekends 1" in text
    assert "challenger race_champion_e: paired live weekends 1" in text


def test_a_missing_batch_names_the_comparison_it_leaves_incomplete(tmp_path):
    _scores(tmp_path, skip={("race_champion_vof", 4)})
    table = weekend.report(tmp_path, 2027).set_index("model")
    assert table.loc["race3ffnps5o", "status"] == "paired"
    vof = table.loc["race_champion_vof"]
    assert not vof.paired_live and np.isnan(vof.minus_serving_rps)
    assert vof.status == "incomplete: race_champion_vof lacks batches [4]"
    _scores(tmp_path / "s", skip={("race_champion", 5)})
    table = weekend.report(tmp_path / "s", 2027).set_index("model")
    assert all(table.loc[m, "status"] == "incomplete: serving lacks batches [5]"
               for m in ("race3ffnps5o", "race_champion_vof", "race_champion_e"))
    text = (tmp_path / "s" / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "2027-05: incomplete: serving lacks batches [5]" in text


def test_a_score_counts_only_with_the_exact_batches_and_finite_values():
    """Review 2026-12-02: [0.1, NaN, 0.3] gave a mean of two batches and [3, 4, 5, 6] no reason."""
    frame = lambda batches, rps, outcome=1.0: pd.DataFrame({"batch": batches, "rps": rps,
                                                           "outcome_log_loss": outcome})
    means, batches, reasons, _ = weekend._batch_means(frame([3, 4, 5], [0.1, np.nan, 0.3]))
    assert np.isnan(means["rps"]) and reasons == ["RPS not finite in batches [4]"]
    means, _, reasons, _ = weekend._batch_means(frame([3, 4, 5, 6], [0.1] * 4))
    assert np.isnan(means["rps"]) and reasons == ["unexpected batches [6]"]
    means, _, reasons, _ = weekend._batch_means(frame([3, 4, 4, 5], [0.1] * 4))
    assert np.isnan(means["rps"]) and reasons == ["batches scored more than once [4]"]
    means, _, reasons, no_outcome = weekend._batch_means(frame([3, 4, 5], [0.1, 0.2, 0.3], [1.0, np.inf, 1.0]))
    assert means["rps"] == pytest.approx(0.2) and np.isnan(means["outcome_log_loss"]) and not reasons
    assert no_outcome == [4]


def test_a_pair_without_its_outcome_guardrail_is_reported_as_rps_only(tmp_path):
    _scores(tmp_path)
    rows = Ledger(tmp_path / "forecasts").read("scores", 2027)
    target = next(r for r in rows if r["model"] == "race_champion_vof" and r["batch"] == 5)
    Ledger(tmp_path / "forecasts").log("scores", 2027, {**target, "outcome_log_loss": None})
    table = weekend.report(tmp_path, 2027).set_index("model")
    vof = table.loc["race_champion_vof"]
    assert not vof.paired_live and vof.minus_serving_rps == pytest.approx(-0.001)
    assert vof.status == "RPS only (not counted): race_champion_vof outcome log loss not finite in batches [5]"
    assert table.loc["race3ffnps5o", "status"] == "paired"


def test_a_later_plan_slot_on_the_same_inputs_keeps_the_earlier_official_forecast():
    """Review 2026-12-02: one new-plan slot appended to an issuance the old plan completed
    (then an interruption) must not undo it; complete under the new plan, it is judged by it.
    Pinned to the 2026-11-30 -> 2026-12-02 transition it was written for."""
    old = [_entry(batch=s.batch, cutoff_label="last", condition=s.condition, role=s.role, model=s.model,
                  issuance="same") for s in shadow.slots("R", "last", "2026-11-30")]
    one = [_entry(batch=3, cutoff_label="last", role="challenger", model="race_champion_vof", issuance="same",
                  plan="2026-12-02", issued_at_utc="2027-05-02T16:30:00+00:00")]
    assert weekend.official_plan(old + one, "R", "last") == ("same", "2026-11-30")
    rest = [_entry(batch=b, cutoff_label="last", role="challenger", model="race_champion_vof", issuance="same",
                   plan="2026-12-02", issued_at_utc="2027-05-02T16:31:00+00:00") for b in (4, 5)]
    assert weekend.official_plan(old + one + rest, "R", "last") == ("same", "2026-12-02")


def _two_weekends():
    return pd.concat([_plan(), _plan().assign(event_key="2027-06", round=6,
                                              session_id=lambda f: f.session_id.str.replace("2027-05", "2027-06"),
                                              scheduled_start_utc=lambda f: f.scheduled_start_utc + pd.Timedelta(days=14))])


def _scheduled(tmp_path, monkeypatch, coverage="2027-04-01"):
    (tmp_path / "schedules").mkdir(exist_ok=True)
    (tmp_path / "schedules" / "2027.parquet").write_bytes(b"")
    (tmp_path / weekend.REHEARSAL_MARK).write_text("{}")      # a clock set by hand
    monkeypatch.setattr(live, "schedule", lambda root, season: _two_weekends())
    if coverage:
        weekend.SeasonPack(tmp_path, 2027).mark_coverage(pd.Timestamp(coverage, tz="UTC"))


def test_the_report_lists_every_owed_route_even_without_scores(tmp_path, monkeypatch):
    """Review 2026-12-02: a route with no current scores never entered the report."""
    _scheduled(tmp_path, monkeypatch)
    _scores(tmp_path)                                    # 2027-05 R last: captured and scored
    ledger = Ledger(tmp_path / "forecasts")
    for e in _route("Q", "last"):                        # 2027-05 Q last: captured, result observed, no scores
        ledger.append(e)
    ledger.log("results", 2027, {"event_key": "2027-05", "session_type": "Q", "result_version": "A"})
    for e in _route("R", "after_grid"):                  # 2027-05 R after grid: captured, no result yet
        ledger.append(e)
    table = weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-20", tz="UTC"))
    state = {(r.event_key, r.route): r.status for r in table.itertuples() if r.role is None or pd.isna(r.role)}
    assert state[("2027-05", "Q last")] == "captured, scores missing"
    assert state[("2027-05", "R after_grid")] == "awaiting result"
    assert state[("2027-05", "Q pre_weekend")] == "missed: no official capture"
    assert all(state[("2027-06", route)] == "missed: no official capture"
               for route in ("Q pre_weekend", "Q last", "R pre_weekend", "R after_practice", "R last", "R after_grid"))
    text = (tmp_path / "forecasts" / "reports" / "2027.md").read_text(encoding="utf-8")
    assert "2027-06: missed: no official capture" in text


def test_the_saved_race_forecast_keeps_its_outcome_vector():
    """Review 2026-12-02: the rounds 21-23 gates compare outcome vectors, which the standard
    writer did not save."""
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
    assert ledger.keys(2027) == {("2027-05", "R", "last", "dry", "serving", "race_champion", 3, "i1"),
                                 ("2027-05", "R", "last", "dry", "serving", "race_champion", 4, "i1")}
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
    stored.write_bytes(b"damaged, same name")                 # review 2026-11-30: the content is checked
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


def test_each_weekend_has_the_cutoffs_of_its_own_sessions(monkeypatch):
    from predictor import evaluation
    from predictor.archive import Cutoff
    normal, half = _plan(), pd.Timedelta(minutes=30)
    sprint = normal.assign(session_type=["FP1", "SQ", "S", "Q", "R"])
    start = normal.scheduled_start_utc
    for kind in ("Q", "R"):
        assert [live.closes(normal, "2027-05", kind, label) for label in shadow.EARLY] == [start[1] + half, start[2] + half, None]
        assert [live.closes(sprint, "2027-05", kind, label) for label in shadow.EARLY] == [start[1] + half, None, start[2] + half]
    # FP3 cancelled: the forecast after FP2 is the one after the latest practice
    assert live.closes(normal, "2027-05", "Q", "after_FP2", {"2027-05-3"}) is None
    monkeypatch.setattr(evaluation, "select_cutoff", lambda archive, event, label, before: Cutoff(event, label, start[1], "x"))
    archive = type("A", (), {"sessions": pd.DataFrame({"session_id": ["2027-05-1"]})})()
    assert live.cutoff(archive, sprint, "2027-05", "R", "after_FP1") == (Cutoff("2027-05", "after_FP1", start[1], "x"), None)
    assert "waiting for 2027-05-2 (SQ)" in live.cutoff(archive, sprint, "2027-05", "Q", "after_SQ")[1]
    assert live.cutoff(archive, sprint, "2027-05", "Q", "after_FP2")[0] is None


def test_forecasts_after_earlier_sessions_use_the_pack_of_the_latest_one():
    assert shadow.pack_label("Q", "after_SQ") == "last" and shadow.pack_label("R", "after_FP1") == "after_practice"
    assert shadow.packs() == (("Q", "pre_weekend"), ("Q", "last"), ("R", "pre_weekend"), ("R", "after_practice"),
                              ("R", "last"), ("R", "after_grid"))
    from predictor.evaluation import RACE_CHAMPIONS, ChampionRouter
    router = ChampionRouter.__new__(ChampionRouter)
    router.champions = RACE_CHAMPIONS
    view = type("V", (), {"sessions": pd.DataFrame({"event_key": ["2027-05"], "session_type": ["FP1"]})})()
    for label in (*shadow.EARLY, "after_practice"):
        assert router.route(type("E", (), {"event_key": "2027-05", "cutoff_label": label, "condition": "dry"})(), view) == "after_practice"
        assert all(name in dict(shadow.models(kind, shadow.pack_label(kind, label))).values()
                   for kind in ("Q", "R") for _, name in shadow.models(kind, label) if (kind, label) != ("Q", "after_practice"))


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


def _route(session_type, label, kind="live", issuance="i1", issued="2027-05-02T16:00:00+00:00", skip=()):
    """Entries of every prescribed slot of a route under one issuance."""
    return [_entry(batch=s.batch, session_type=session_type, cutoff_label=label, condition=s.condition,
                   role=s.role, model=s.model, kind=kind, issuance=issuance, issued_at_utc=issued)
            for n, s in enumerate(shadow.slots(session_type, label)) if n not in skip]


def test_the_official_forecast_is_the_latest_issuance_with_every_slot_live():
    """Review 2026-11-30: a weekend counts through one input state, every model and
    seed batch live on it; an incomplete or interrupted later issuance does not replace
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
    """Review 2026-11-30: a change from 3 to 33 is 33 (the extractor leaves footnote
    superscripts out); two drivers on one number are refused before forecasting."""
    numbers = [str(n) for n in range(1, 11)]
    seats = [None] * 10
    numbers[2], seats[2] = "33", "3"
    frame, source = live.roster(_listed(numbers, seats), "2027-05", pd.Timestamp("2027-05-01T09:00Z"))
    assert source == "entry_list" and frame.set_index("driver_id").driver_number["d2"] == "33"
    numbers[4] = "33"
    with pytest.raises(LookupError, match="shared"):
        live.roster(_listed(numbers, seats), "2027-05", pd.Timestamp("2027-05-01T09:00Z"))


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
    """Review 2026-12-08: a returning driver (77 in the previous race) whose current session row and printed number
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
    archive.entrants.loc[archive.entrants.driver_id == "d6", "driver_number"] = None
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
    for s in shadow.slots("Q", "pre_weekend"):
        ledger.append(_entry(batch=s.batch, session_type="Q", cutoff_label="pre_weekend", condition=s.condition,
                             role=s.role, model=s.model, cutoff_time_utc="2027-05-01T09:59:00+00:00",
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
    """Review 2026-11-30 (third): A -> B -> A left B current (A's rows were skipped as
    scored); a revised qualifying condition left dry and wet rows both current."""
    state = _scorable(tmp_path, monkeypatch)
    quiet = lambda *a: None
    current = lambda: weekend.season_scores(tmp_path, 2027)
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    first = set(current().result_version)
    assert len(current()) == 6 and set(current().condition) == {"dry"}        # serving and the rule before it
    state["target"] = state["B"]
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    assert len(current()) == 6 and set(current().result_version) != first
    state["target"] = state["A"]
    assert weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)["scored"] == 0      # A's rows are there
    assert set(current().result_version) == first and len(current()) == 6
    state["wet"] = True
    weekend.score(tmp_path, "2027-05", fetch=False, log=quiet)
    assert len(current()) == 6 and set(current().condition) == {"wet"}
    report = pd.read_csv(tmp_path / "forecasts" / "reports" / "2027.csv")
    assert len(report) == 1 and report.serving_rps.notna().all()
    assert len(Ledger(tmp_path / "forecasts").read("scores", 2027)) == 18


def test_a_failed_result_refresh_scores_the_archive_and_asks_for_a_retry(tmp_path, monkeypatch):
    """Review 2026-11-30 (third): with a valid older result on disk, a refresh that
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
    """Review 2026-11-30 (third): the routine check reads the ledger and inputs/; the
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
    """Review 2026-11-30: capture fetches what the forecasts read, writes them, and only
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


def _old_steps(data_root, event_key, holdback, results, stage):
    """The predictor's own fetch steps before it used `f1data race download` (frozen copy of
    LiveFetch.steps at 9a79ba7, kept only as the reference of the equivalence test)."""
    from f1data.sessions import verified
    from predictor import live
    season, round_number = int(event_key[:4]), int(event_key[5:])
    frame = pd.read_parquet(data_root / "schedules" / f"{season}.parquet")
    names = dict(zip(frame.RoundNumber.astype(int), frame.EventName))
    plan = live.schedule(data_root, season)
    first = plan[plan.event_key == event_key].scheduled_start_utc.min()
    documents_from = (first - pd.Timedelta(days=weekend.DOCUMENTS_FROM_DAYS)).isoformat()
    weekends = [{"year": season, "round": r, "event_name": names[r]} for r in (round_number - 1, round_number)
                if r in names and r >= 1]
    rounds = [str(w["round"]) for w in weekends]
    events = [w["event_name"] for w in weekends]
    s = str(season)
    refresh = [] if not results else [
        (f"fastf1 refresh {r.session_type}", ["fastf1", "ingest", "--weekends", "SEL", "--session-id", r.session_id,
                                              "--refresh"])
        for r in plan[(plan.event_key == event_key) & plan.session_type.isin(["Q", "R"])].itertuples()
        if verified(data_root / "sessions" / s / r.session_id, False)]
    essential = [*refresh,
                 ("fastf1 sessions", ["fastf1", "ingest", "--weekends", "SEL", "--telemetry", "--retry-failed",
                                      "--holdback-minutes", str(holdback)]),
                 ("fia index", ["fia", "index", "--seasons", s, "--events", *events]),
                 ("fia download", ["fia", "download", "--seasons", s, "--categories", *weekend.MODEL_FIA_CATEGORIES,
                                   "--retry-failed-after", documents_from]),
                 ("fia extract", ["fia", "extract", "--seasons", s]),
                 ("reference build", ["reference", "build"])]
    supplementary = [("jolpica", ["jolpica", "download", "--seasons", s, "--laps", "--rounds", *rounds]),
                     ("open-meteo", ["openmeteo", "download", "--seasons", s]),
                     ("fia download (all categories)", ["fia", "download", "--seasons", s, "--retry-failed-after",
                                                        documents_from]),
                     ("fia extract (all categories)", ["fia", "extract", "--seasons", s]),
                     ("reference build (all sources)", ["reference", "build"])]
    return {"essential": essential, "supplementary": supplementary, "all": essential + supplementary}[stage]


def _new_steps(data_root, event_key, holdback, results, stage):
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


def test_the_race_download_runs_what_the_predictor_fetched_before(tmp_path, monkeypatch):
    """Review (backend session, 2026-12-03): one download command. The f1data commands run
    for a capture's two stages and a score are those of the predictor's own former list,
    except the differences listed here."""
    from f1data import jolpica
    _schedule_copy(tmp_path)
    # the season in progress (the old list always asked for laps; f1data drops them once a season is final)
    monkeypatch.setattr(jolpica, "season_final", lambda season, today=None: False)
    event = "2026-20"
    # a capture's essential stage: exactly the same commands (the weekend selection file aside)
    old = [argv for _, argv in _old_steps(tmp_path, event, 120, False, "essential")]
    assert _new_steps(tmp_path, event, 120, False, "essential") == old
    # supplementary: the same, plus one "fia index" of the two events (it lists only those two again;
    # the predictor's essential stage had just run it)
    old = [argv for _, argv in _old_steps(tmp_path, event, 120, False, "supplementary")]
    new = _new_steps(tmp_path, event, 120, False, "supplementary")
    index = [argv for argv in new if argv[:2] == ["fia", "index"]]
    assert len(index) == 1 and [argv for argv in new if argv[:2] != ["fia", "index"]] == old
    # a score: one download of everything instead of the two stages: the FIA documents of every
    # category in one download (a superset of the model's categories first, then the rest) and one
    # reference build; the result refresh covers every classified session (sprint and sprint
    # qualifying too, a superset of Q and R) and a session not yet complete is ingested, not skipped
    old = [argv for _, argv in _old_steps(tmp_path, event, 180, True, "all")]
    new = _new_steps(tmp_path, event, 180, True, "all")
    refreshed = [argv[argv.index("--session-id") + 1] for argv in new if "--refresh" in argv]
    plan = live.schedule(tmp_path, 2026)
    classified = plan[(plan.event_key == event) & plan.session_type.isin(["Q", "SQ", "S", "R"])].session_id
    assert refreshed == sorted(classified)
    body = [argv for argv in new if "--refresh" not in argv]
    old_body = [argv for argv in old if "--refresh" not in argv]
    assert body[0] == old_body[0]                                   # FastF1 sessions, 180 min holdback
    assert {tuple(argv) for argv in body} - {tuple(argv) for argv in old_body} == set()
    assert [argv[:2] for argv in body] == [["fastf1", "ingest"], ["jolpica", "download"], ["openmeteo", "download"],
                                           ["fia", "index"], ["fia", "download"], ["fia", "extract"],
                                           ["reference", "build"]]


def test_the_fetch_records_each_step_of_the_download(tmp_path, monkeypatch):
    """The download's report becomes the attempt's steps; a refresh is named by its session
    type, as the score reads it."""
    _schedule_copy(tmp_path)
    seen = {}

    def fake(argv, timeout, env):
        seen.update(argv=argv, timeout=timeout)
        report = argv[argv.index("--report") + 1]
        Path(report).write_text(json.dumps({"steps": [
            {"step": "fastf1 refresh 2026-20-4", "ok": False, "seconds": 3, "detail": "HTTP 503"},
            {"step": "fastf1 sessions", "ok": True, "seconds": 60, "detail": ""}], "running": None, "finished": True}))
        return 1, "", False
    from pathlib import Path
    monkeypatch.setattr(weekend, "run_process_tree", fake)
    steps = weekend.LiveFetch(tmp_path).run("2026-20", None, holdback=180, results=True)
    assert [s["step"] for s in steps] == ["fastf1 refresh Q", "fastf1 sessions"]
    assert not steps[0]["ok"] and steps[0]["detail"] == "HTTP 503" and seen["timeout"] == weekend.FETCH_TIMEOUT_S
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
                                                                     "--holdback-minutes", "180", "--refresh-results"]
    with pytest.raises(ValueError):
        weekend.LiveFetch.argv("2027-05", 120, stage="everything")


def test_a_partial_capture_never_makes_an_older_issuance_official_again():
    """Review 2026-12-02 (second): A complete at 10:00, B at 11:00; a later-plan slot appended
    to A at 12:00 completes nothing, so B stays official. Pinned to the 2026-11-30 ->
    2026-12-02 transition it was written for."""
    def issued(ident, at):
        return [_entry(batch=s.batch, cutoff_label="last", condition=s.condition, role=s.role, model=s.model,
                       issuance=ident, issued_at_utc=at) for s in shadow.slots("R", "last", "2026-11-30")]
    a, b = issued("A", "2027-05-02T10:00:00+00:00"), issued("B", "2027-05-02T11:00:00+00:00")
    assert weekend.official_plan(a + b, "R", "last") == ("B", "2026-11-30")
    late = [_entry(batch=3, cutoff_label="last", role="challenger", model="race_champion_vof", issuance="A",
                   plan="2026-12-02", issued_at_utc="2027-05-02T12:00:00+00:00")]
    assert weekend.official_plan(a + b + late, "R", "last") == ("B", "2026-11-30")
    rest = [_entry(batch=n, cutoff_label="last", role="challenger", model="race_champion_vof", issuance="A",
                   plan="2026-12-02", issued_at_utc="2027-05-02T12:05:00+00:00") for n in (4, 5)]
    assert weekend.official_plan(a + b + late + rest, "R", "last") == ("A", "2026-12-02")   # completed at 12:05


def test_a_missed_round_stays_in_the_report_after_the_pack_is_built_again(tmp_path, monkeypatch):
    """Review 2026-12-02 (second): a rebuild moved the start of what is owed past the miss."""
    _scheduled(tmp_path, monkeypatch, coverage="2027-04-01")
    pack = weekend.SeasonPack(tmp_path, 2027)
    assert pack.mark_coverage(pd.Timestamp("2027-05-25", tz="UTC")) == pd.Timestamp("2027-04-01", tz="UTC")
    pack.manifest_path.write_text(json.dumps({"built_utc": "2027-05-25T00:00:00+00:00", "files": {}}))
    table = weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-30", tz="UTC"))
    assert set(table[table.event_key == "2027-05"].status) == {"missed: no official capture"}
    assert len(table[table.event_key == "2027-05"]) == len(shadow.ROUTES) - 2        # no sprint qualifying on it


def test_a_scheduled_season_without_a_pack_owes_nothing_yet(tmp_path, monkeypatch):
    _scheduled(tmp_path, monkeypatch, coverage=None)
    assert weekend.report(tmp_path, 2027, now=pd.Timestamp("2027-05-30", tz="UTC")) is None


def test_the_serving_row_names_a_missing_race_outcome_score(tmp_path):
    """Review 2026-12-02 (second): the serving row said complete while the pairs refused."""
    _scores(tmp_path)
    rows = Ledger(tmp_path / "forecasts").read("scores", 2027)
    target = next(r for r in rows if r["model"] == "race_champion" and r["batch"] == 4)
    Ledger(tmp_path / "forecasts").log("scores", 2027, {**target, "outcome_log_loss": None})
    table = weekend.report(tmp_path, 2027).set_index("model")
    assert table.loc["race_champion", "status"] == "incomplete: serving outcome log loss not finite in batches [4]"
    assert table.loc["race_champion", "rps"] == pytest.approx(0.100)
    assert all(table.loc[m, "status"].startswith("RPS only (not counted): serving outcome log loss")
               for m in ("race3ffnps5o", "race_champion_vof", "race_champion_e"))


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
