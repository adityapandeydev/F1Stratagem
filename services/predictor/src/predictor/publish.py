"""What the website gets from the forecast ledger (contracts/import/v1).

The ledger stays the predictor's record (append-only, hash-chained, backed up). These
documents are the published copy the backend imports; they are derived from the ledger
alone, so the same ledger always gives the same documents.

- forecast: one per route (target session and cutoff) and condition of an event, from the
  route's OFFICIAL issuance (weekend.official_plan: every slot the plan prescribes issued
  live, in time and with complete inputs, on the same inputs). Only the serving model is
  published; challengers and diagnostics stay in the ledger. The probabilities are the mean
  of the serving model's seed batches (owner 2026-12-03: one forecast from all its simulated
  races; visitors never see batches). A route with no official issuance publishes nothing:
  a forecast written after its window closed (late) or with missing inputs never is.
- score: one per published forecast whose session has a classification, the mean forecast
  scored against the result version observed last: the forecast for the conditions that
  happened, and the expected one (what was shown first) even when they were not those.
- ledger_head: the season's chain head (the SHA-256 of its last entry), which commits to
  every entry before it, challengers included, without showing them.

    predictor weekend publish EVENT          forecast documents, one JSON per line
    predictor weekend publish-scores EVENT   score documents
    predictor weekend publish-head SEASON    the ledger head
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd

from . import shadow
from .ledger import Ledger, canonical, sha256_bytes

FORECAST_SCHEMA = "f1stratagem.import.forecast.v1"
SCORE_SCHEMA = "f1stratagem.import.score.v1"
HEAD_SCHEMA = "f1stratagem.import.ledger_head.v1"


def _forecasts_root(data_root):
    from .weekend import forecasts_root
    return forecasts_root(Path(data_root))


def _mean(rows, key):
    values = [r["forecast"][key] for r in rows]
    if any(v is None for v in values):
        return None
    return np.mean([np.asarray(v, dtype=float) for v in values], axis=0)


def _serving_rows(entries, session_type, label):
    """[(issuance, plan, condition, [serving entries by batch])] of the route's official issuance."""
    from .weekend import official_plan
    found = official_plan(entries, session_type, label)
    if found is None:
        return []
    ident, plan = found
    serving = shadow.SERVING[session_type]
    wanted = {(s.condition, s.batch) for s in shadow.slots(session_type, label, plan) if s.role == "serving"}
    out = []
    for condition in sorted({c for c, _ in wanted}):
        rows = {}
        for e in entries:
            if ((e["session_type"], e["cutoff_label"], e["issuance"], e["role"], e["model"], e["condition"], e["kind"])
                    == (session_type, label, ident, "serving", serving, condition, "live")):
                rows.setdefault(int(e["batch"]), e)          # the key is unique in the ledger; first kept
        batches = sorted(b for c, b in wanted if c == condition)
        if sorted(rows) != batches:
            raise ValueError(f"{session_type} {label} issuance {ident}: serving batches {sorted(rows)}, plan {batches}")
        out.append((ident, plan, condition, [rows[b] for b in batches]))
    return out


def _code(provenance):
    """The code a forecast ran: git HEAD, whether tracked files had changes, the package fingerprint."""
    git = provenance.get("git")
    head, dirty = (git.get("head"), git.get("uncommitted_changes")) if isinstance(git, dict) else (git, None)
    return {"git_head": head, "uncommitted_changes": None if dirty is None else bool(dirty),
            "package_fingerprint": provenance.get("package_fingerprint")}


def forecast_document(ident, plan, condition, rows, ledger_entries):
    """One published forecast: the serving model's batches averaged."""
    first = rows[0]
    ids = first["forecast"]["driver_ids"]
    for r in rows[1:]:
        if r["forecast"]["driver_ids"] != ids or r["forecast"]["driver_numbers"] != first["forecast"]["driver_numbers"]:
            raise ValueError(f"{first['event_key']} {first['session_type']} {first['cutoff_label']}: batches list "
                             "different entrants")
    positions, outcomes, points = (_mean(rows, k) for k in ("position_probs", "outcome_probs", "expected_points"))
    from .targets import OUTCOMES
    issuance_entries = [e for e in ledger_entries if e["issuance"] == ident and
                        (e["session_type"], e["cutoff_label"]) == (first["session_type"], first["cutoff_label"])]
    last = max(issuance_entries, key=lambda e: ledger_entries.index(e)) if issuance_entries else rows[-1]
    roster = {r["driver_id"]: r for r in first["inputs"].get("roster", [])} if first.get("inputs") else {}
    inputs = first.get("inputs") or {}
    expected = inputs.get("expected_condition")
    hashes = [{"batch": int(r["batch"]), "sha256": r["sha256"]} for r in rows]
    doc = {
        "schema": FORECAST_SCHEMA,
        "event_key": first["event_key"], "season": int(first["event_key"][:4]),
        "session_type": first["session_type"], "route": first["cutoff_label"], "condition": condition,
        "expected": None if expected is None else expected == condition,
        "rain_mm": (inputs.get("weather") or {}).get("rain_mm"),
        "issuance": ident, "plan": plan, "model": first["model"], "served_by": first.get("served_by"),
        "issued_at_utc": max(r["issued_at_utc"] for r in rows),
        "cutoff_time_utc": first["cutoff_time_utc"],
        "information_cutoff_utc": max(r.get("information_cutoff_utc") or r["cutoff_time_utc"] for r in rows),
        "window_closes_utc": first.get("window_closes_utc"), "anchor_session": first.get("anchor_session"),
        "simulated_races": int(sum(r["provenance"]["draws"] for r in rows)),
        "outcome_names": list(OUTCOMES) if outcomes is not None else None,
        "drivers": [{"driver_number": str(n), "driver_id": d,
                     "lineage_id": roster.get(d, {}).get("lineage_id"),
                     "position_probs": positions[i].tolist(),
                     "outcome_probs": None if outcomes is None else outcomes[i].tolist(),
                     "expected_points": None if points is None else float(points[i])}
                    for i, (n, d) in enumerate(zip(first["forecast"]["driver_numbers"], ids))],
        "ledger": {"entries": hashes, "issuance_head_sha256": last["sha256"],
                   "code": _code(first["provenance"])},
    }
    doc["publication_id"] = sha256_bytes(canonical(sorted(h["sha256"] for h in hashes)).encode())
    return doc


def forecasts(data_root, event_key):
    """The event's published forecast documents (routes in shadow.ROUTES order)."""
    ledger = Ledger(_forecasts_root(data_root))
    season = int(event_key[:4])
    all_entries = ledger.entries(season)
    entries = [e for e in all_entries if e["event_key"] == event_key]
    docs = []
    for session_type, label in shadow.ROUTES:
        for ident, plan, condition, rows in _serving_rows(entries, session_type, label):
            docs.append(forecast_document(ident, plan, condition, rows, all_entries))
    return docs


def scores(data_root, event_key):
    """Score documents of the event's published forecasts against the result observed last."""
    from .evaluation import score as score_forecast
    from .weekend import observed_results, scored_example
    root = _forecasts_root(data_root)
    ledger = Ledger(root)
    season = int(event_key[:4])
    observed = observed_results(data_root, season)
    entries = {e["sha256"]: e for e in ledger.entries(season, event_key)}
    out = []
    for doc in forecasts(data_root, event_key):
        seen = observed.get((event_key, doc["session_type"]))
        if seen is None:
            continue
        both = len(shadow.conditions(doc["session_type"], doc["plan"])) > 1
        if both and doc["condition"] != seen["realised_condition"] and not doc["expected"]:
            continue                      # neither the conditions that happened nor the ones expected
        target_path = ledger.inputs / f"{seen['result_version']}.json"
        target = pd.DataFrame(json.loads(target_path.read_text(encoding="utf-8"))["rows"])
        base = entries[doc["ledger"]["entries"][0]["sha256"]]
        shown = {**base, "forecast": {**base["forecast"],
                                      "position_probs": [d["position_probs"] for d in doc["drivers"]],
                                      "outcome_probs": (None if doc["outcome_names"] is None
                                                        else [d["outcome_probs"] for d in doc["drivers"]]),
                                      "expected_points": (None if doc["drivers"][0]["expected_points"] is None
                                                          else [d["expected_points"] for d in doc["drivers"]])},
                 "provenance": {**base["provenance"], "draws": doc["simulated_races"]}}
        forecast, example = scored_example(shown, target)
        metrics = {k: (None if isinstance(v, float) and not np.isfinite(v) else
                       float(v) if isinstance(v, (float, np.floating)) else v)
                   for k, v in score_forecast(forecast, example).items()}
        if doc["session_type"] == "Q":
            metrics["outcome_log_loss"] = None
        out.append({"schema": SCORE_SCHEMA, "publication_id": doc["publication_id"], "event_key": event_key,
                    "session_type": doc["session_type"], "route": doc["route"], "condition": doc["condition"],
                    "issuance": doc["issuance"], "result_session": seen["result_session"],
                    "result_version": seen["result_version"], "realised_condition": seen["realised_condition"],
                    "observed_utc": seen["observed_utc"], "refresh_failed": bool(seen.get("refresh_failed")),
                    "metrics": metrics})
    return out


def ledger_head(data_root, season):
    """The season's chain head: the SHA-256 of its last entry, the number of entries, and
    whether the chain and the stored inputs verify."""
    ledger = Ledger(_forecasts_root(data_root))
    entries = ledger.entries(int(season))
    last = entries[-1] if entries else None
    return {"schema": HEAD_SCHEMA, "season": int(season), "entries": len(entries),
            "head_sha256": last["sha256"] if last else None,
            "last_event_key": last["event_key"] if last else None,
            "last_issued_at_utc": last["issued_at_utc"] if last else None,
            "verified": ledger.verify(int(season)) == []}


def lines(docs):
    """One canonical JSON document per line (the same ledger prints the same bytes)."""
    return [canonical(d) for d in docs]
