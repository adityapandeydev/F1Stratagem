"""The website's copy of the ledger (predictor.publish, contracts/import/v1)."""
import json

import numpy as np
import pandas as pd
import pytest

from predictor import publish, routes, weekend
from predictor.ledger import Ledger
from predictor.targets import OUTCOMES

DRIVERS = [("1", "max_verstappen", "milton_keynes"), ("4", "norris", "woking"), ("16", "leclerc", "maranello")]


def _probs(seed, n=3):
    rng = np.random.default_rng(seed)
    p = rng.dirichlet(np.ones(n), size=n)
    return p.tolist()


def _entry(session_type, label, slot, issuance, issued, kind="live"):
    seed = hash((session_type, label, slot.model, slot.condition, slot.batch, issuance)) % 2 ** 32
    return {"event_key": "2027-05", "session_type": session_type, "cutoff_label": label, "condition": slot.condition,
            "model": slot.model, "batch": slot.batch, "kind": kind, "issuance": issuance,
            "plan": routes.PLAN, "issued_at_utc": issued, "cutoff_time_utc": "2027-05-02T15:00:00+00:00",
            "information_cutoff_utc": "2027-05-02T15:00:00+00:00", "window_closes_utc": "2027-05-03T13:00:00+00:00",
            "anchor_session": "2027-05-4", "served_by": f"{slot.model}-component",
            "provenance": {"draws": 20000, "seed": slot.batch, "package_fingerprint": "fp",
                           "git": {"head": "abc", "uncommitted_changes": False}},
            "inputs": {"roster": [{"driver_number": n, "driver_id": d, "lineage_id": l} for n, d, l in DRIVERS],
                       "band_rank": [1, 2, 3], "expected_condition": "dry",
                       "weather": {"expected": "dry", "rain_mm": 0.1, "fetched_at_utc": "2027-05-02T12:00:00+00:00"}},
            "forecast": {"driver_numbers": [n for n, _, _ in DRIVERS], "driver_ids": [d for _, d, _ in DRIVERS],
                         "position_probs": _probs(seed),
                         "outcome_probs": np.random.default_rng(seed + 1).dirichlet(np.ones(len(OUTCOMES)),
                                                                                     size=3).tolist(),
                         "expected_points": [10.0 + slot.batch, 8.0, 6.0]}}


def _issue(ledger, session_type, label, issuance, issued, kind="live"):
    for slot in routes.slots(session_type, label):
        ledger.append(_entry(session_type, label, slot, issuance, issued, kind))


@pytest.fixture
def root(tmp_path):
    ledger = Ledger(weekend.forecasts_root(tmp_path))
    _issue(ledger, "Q", "last", "q1", "2027-05-02T13:00:00+00:00")
    _issue(ledger, "R", "last", "r1", "2027-05-02T17:00:00+00:00")
    # a later issuance written after its window closed is never published
    _issue(ledger, "R", "last", "r2", "2027-05-03T14:00:00+00:00", kind="late")
    # an after-grid issuance with one slot missing is not official
    slots = routes.slots("R", "after_grid")
    for slot in slots[1:]:
        ledger.append(_entry("R", "after_grid", slot, "g1", "2027-05-03T11:00:00+00:00"))
    return tmp_path


def test_only_the_official_forecasts_are_published(root):
    docs = publish.forecasts(root, "2027-05")
    assert [(d["session_type"], d["route"], d["condition"]) for d in docs] == [("Q", "last", "dry"), ("Q", "last", "wet"),
                                                                              ("R", "last", "dry"), ("R", "last", "wet")]
    race = docs[2]
    assert race["issuance"] == "r1" and race["model"] == "race_champion" and race["simulated_races"] == 60000
    entries = Ledger(weekend.forecasts_root(root)).entries(2027, "2027-05")
    by = {e["sha256"]: e for e in entries}
    used = [by[h["sha256"]] for h in race["ledger"]["entries"]]
    assert {(e["model"], e["kind"], e["issuance"]) for e in used} == {("race_champion", "live", "r1")}
    assert [e["batch"] for e in used] == sorted(routes.SEED_BATCHES)
    # the shown probabilities are the mean of the seed batches
    mean = np.mean([e["forecast"]["position_probs"] for e in used], axis=0)
    assert np.array_equal(np.array([d["position_probs"] for d in race["drivers"]]), mean)
    assert race["drivers"][0]["expected_points"] == pytest.approx(np.mean([13.0, 14.0, 15.0]))
    assert race["drivers"][1]["lineage_id"] == "woking" and race["outcome_names"] == list(OUTCOMES)
    # the issuance's last ledger entry (all its slots) is its head
    issuance = [e for e in entries if e["issuance"] == "r1"]
    assert race["ledger"]["issuance_head_sha256"] == issuance[-1]["sha256"]


def test_publishing_twice_prints_the_same_bytes(root):
    first = publish.lines(publish.forecasts(root, "2027-05"))
    assert first == publish.lines(publish.forecasts(root, "2027-05"))
    assert len({json.loads(l)["publication_id"] for l in first}) == len(first)


def test_an_event_without_an_official_issuance_publishes_nothing(tmp_path):
    ledger = Ledger(weekend.forecasts_root(tmp_path))
    _issue(ledger, "R", "last", "r1", "2027-05-03T14:00:00+00:00", kind="late")
    assert publish.forecasts(tmp_path, "2027-05") == []
    assert publish.forecasts(tmp_path, "2027-06") == []


def test_batches_listing_different_entrants_are_refused(tmp_path):
    ledger = Ledger(weekend.forecasts_root(tmp_path))
    for slot in routes.slots("R", "last"):
        e = _entry("R", "last", slot, "r1", "2027-05-02T17:00:00+00:00")
        if slot.batch == 4:
            e["forecast"]["driver_ids"] = list(reversed(e["forecast"]["driver_ids"]))
        ledger.append(e)
    with pytest.raises(ValueError, match="different entrants"):
        publish.forecasts(tmp_path, "2027-05")


def _observe(root, session_type, realised, positions):
    ledger = Ledger(weekend.forecasts_root(root))
    rows = [{"driver_number": n, "driver_id": d, "position": p, "outcome": "finished", "excluded": False}
            for (n, d, _), p in zip(DRIVERS, positions)]
    version = ledger.store_json({"session_id": f"2027-05-{4 if session_type == 'Q' else 5}",
                                 "realised_condition": realised, "rows": rows})
    ledger.log("results", 2027, {"event_key": "2027-05", "session_type": session_type,
                                 "result_session": f"2027-05-{4 if session_type == 'Q' else 5}",
                                 "result_version": version, "realised_condition": realised,
                                 "observed_utc": "2027-05-03T18:00:00+00:00", "refresh_failed": False})
    return version


def test_scores_are_of_the_shown_forecast_and_the_condition_that_happened(root):
    assert publish.scores(root, "2027-05") == []                       # nothing observed yet
    version = _observe(root, "Q", "wet", [2, 1, 3])
    _observe(root, "R", "dry", [1, 3, 2])
    scores = publish.scores(root, "2027-05")
    # qualifying: the expected forecast (dry) and the one for the rain that came; the race: dry, as expected
    assert [(s["session_type"], s["condition"]) for s in scores] == [("Q", "dry"), ("Q", "wet"), ("R", "dry")]
    assert [(d["condition"], d["expected"], d["rain_mm"]) for d in publish.forecasts(root, "2027-05")] == \
        [("dry", True, 0.1), ("wet", False, 0.1)] * 2
    q = scores[1]
    assert q["metrics"]["outcome_log_loss"] is None
    assert q["result_version"] == version and q["realised_condition"] == "wet"
    docs = {d["publication_id"]: d for d in publish.forecasts(root, "2027-05")}
    assert docs[q["publication_id"]]["condition"] == "wet"
    assert all(np.isfinite(s["metrics"]["rps"]) for s in scores)


def test_the_head_commits_to_every_entry(root):
    head = publish.ledger_head(root, 2027)
    entries = Ledger(weekend.forecasts_root(root)).entries(2027)
    assert head["entries"] == len(entries) and head["head_sha256"] == entries[-1]["sha256"] and head["verified"]
    assert publish.ledger_head(root, 2026)["head_sha256"] is None


def _contracts():
    from pathlib import Path
    for parent in Path(__file__).resolve().parents:
        folder = parent / "contracts" / "import" / "v1"
        if folder.is_dir():
            return folder
    pytest.skip("no contracts folder")


def _check(value, schema, defs, where="$"):
    """The draft 2020-12 keywords the import contracts use (no validator is installed)."""
    import re
    if "$ref" in schema:
        return _check(value, defs[schema["$ref"].split("/")[-1]], defs, where)
    problems = []
    kinds = schema.get("type")
    if kinds is not None:
        kinds = [kinds] if isinstance(kinds, str) else kinds
        ok = {"string": isinstance(value, str), "integer": isinstance(value, int) and not isinstance(value, bool),
              "number": isinstance(value, (int, float)) and not isinstance(value, bool), "boolean": isinstance(value, bool),
              "array": isinstance(value, list), "object": isinstance(value, dict), "null": value is None}
        if not any(ok[k] for k in kinds):
            return [f"{where}: {type(value).__name__} is not {kinds}"]
    if "const" in schema and value != schema["const"]:
        problems.append(f"{where}: {value!r} != {schema['const']!r}")
    if "enum" in schema and value not in schema["enum"]:
        problems.append(f"{where}: {value!r} not in {schema['enum']}")
    if isinstance(value, str) and "pattern" in schema and not re.search(schema["pattern"], value):
        problems.append(f"{where}: {value!r} does not match {schema['pattern']}")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            problems.append(f"{where}: {value} < {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"] + 1e-12:
            problems.append(f"{where}: {value} > {schema['maximum']}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            problems.append(f"{where}: fewer than {schema['minItems']} items")
        for i, item in enumerate(value):
            if "items" in schema:
                problems += _check(item, schema["items"], defs, f"{where}[{i}]")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        problems += [f"{where}: {k} missing" for k in schema.get("required", []) if k not in value]
        for k, v in value.items():
            if k in props:
                problems += _check(v, props[k], defs, f"{where}.{k}")
            elif schema.get("additionalProperties") is False:
                problems.append(f"{where}: unexpected {k}")
            elif isinstance(schema.get("additionalProperties"), dict):
                problems += _check(v, schema["additionalProperties"], defs, f"{where}.{k}")
    return problems


def _valid(doc, name):
    schema = json.loads((_contracts() / f"{name}.schema.json").read_text(encoding="utf-8"))
    return _check(doc, schema, schema.get("$defs", {}))


def test_the_documents_follow_the_contracts(root):
    _observe(root, "Q", "dry", [1, 2, 3])
    _observe(root, "R", "dry", [1, 3, 2])
    for doc in publish.forecasts(root, "2027-05"):
        assert _valid(doc, "forecast") == []
    scores = publish.scores(root, "2027-05")
    assert scores and all(_valid(s, "score") == [] for s in scores)
    assert _valid(publish.ledger_head(root, 2027), "ledger-head") == []
    assert _valid(publish.ledger_head(root, 2026), "ledger-head") == []        # an empty season
    for name in ("forecast", "score", "ledger-head"):
        example = json.loads((_contracts() / f"{name}.example.json").read_text(encoding="utf-8"))
        assert _valid(example, name) == [], name
    broken = {**publish.forecasts(root, "2027-05")[0], "extra": 1}
    assert _valid(broken, "forecast") == ["$: unexpected extra"]


def test_the_exit_status_tells_a_retry_from_a_failure(tmp_path, monkeypatch):
    from predictor import cli
    attempts = iter([{"errors": [], "fetch": [{"step": "jolpica", "ok": False, "detail": "HTTP 503"}]},
                     {"errors": ["NOT CAPTURED: no season pack"], "fetch": []},
                     {"errors": [], "fetch": [{"step": "jolpica", "ok": True, "detail": ""}], "waiting": []},
                     {"errors": [], "fetch": [], "waiting": ["2027-05-3 (S)"]}])
    monkeypatch.setattr(weekend, "capture", lambda *a, **k: next(attempts))
    monkeypatch.setattr(weekend, "status", lambda *a, **k: [])
    run = lambda: cli.main(["weekend", "capture", "2027-05", "--data-root", str(tmp_path), "--no-fetch"])
    assert run() == cli.RETRY_LATER == 75
    assert run() == 1
    assert run() == 0
    assert run() == 75                  # a session that ran late: the same command again


def test_line_endings_are_not_a_change_of_the_code(tmp_path):
    lf, crlf = tmp_path / "a.py", tmp_path / "b.py"
    lf.write_bytes(b"x = 1\ny = 2\n")
    crlf.write_bytes(b"x = 1\r\ny = 2\r\n")
    assert weekend.source_hash(lf) == weekend.source_hash(crlf)
    crlf.write_bytes(b"x = 1\r\ny = 3\r\n")
    assert weekend.source_hash(lf) != weekend.source_hash(crlf)
