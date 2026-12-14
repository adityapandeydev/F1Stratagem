"""Reapply reviewed classification and tyre corrections to normalized tables only."""
import hashlib
import json

import pandas as pd

from .paths import CONFIG_DIR
from .storage import checksum, write_table

CONFIG = CONFIG_DIR / "session-repairs.json"


def signature(frame, table):
    fields = (["DriverNumber", "DriverId", "Position", "Q1", "Q2", "Q3"] if table == "results" else
              ["DriverNumber", "LapNumber", "LapTime", "PitInTime", "PitOutTime", "FastF1Generated",
               "Stint", "Compound", "TyreLife", "FreshTyre"])
    content = frame[fields].to_json(orient="split", index=False, date_unit="ns")
    return hashlib.sha256(content.encode()).hexdigest()


def corrected(frame, rule):
    table = rule["table"]
    if signature(frame, table) != rule["input"]:
        raise ValueError("Session input changed. Review the repair before replacing the archive.")
    result = frame.copy()
    if table == "results":
        for number, times in rule["segments_ms"].items():
            mask = result.DriverNumber == number
            if mask.sum() != 1:
                raise ValueError("Ambiguous qualifying driver")
            for segment, ms in times.items():
                if segment not in ("Q1", "Q2", "Q3") or not result.loc[mask, segment].isna().all() or ms <= 0:
                    raise ValueError("Invalid qualifying fill")
                result.loc[mask, segment] = pd.Timedelta(milliseconds=ms)
    elif table == "laps":
        touched = set()
        for number, stint, first, last, compound, age in rule["stints"]:
            mask = (result.DriverNumber == number) & result.LapNumber.between(first, last)
            part = result.loc[mask]
            if (first < 1 or last < first or age < 0 or stint < 1 or
                    part.LapNumber.tolist() != list(range(first, last + 1)) or
                    part.FastF1Generated.any() or touched.intersection(part.index) or
                    part.iloc[1:].PitOutTime.notna().any() or part.iloc[:-1].PitInTime.notna().any() or
                    (first > 1 and pd.isna(part.iloc[0].PitOutTime))):
                raise ValueError("Invalid stint boundaries")
            touched.update(part.index)
            result.loc[mask, "Stint"] = stint
            result.loc[mask, "Compound"] = compound
            result.loc[mask, "TyreLife"] = part.LapNumber - first + 1 + age
            result.loc[mask, "FreshTyre"] = age == 0
    else:
        raise ValueError("Unknown repair table")
    if signature(result, table) != rule["output"]:
        raise ValueError("Repaired values differ from reviewed output")
    return result


def apply_reviewed(directory, manifest, config=CONFIG):
    rules = json.loads(config.read_text(encoding="utf-8"))
    sid = manifest.get("session_id")
    if sid not in rules:
        return
    rule = rules[sid]
    name = "normalized/" + rule["table"] + ".parquet"
    path = directory / name
    if checksum(path) != manifest["files"][name]["sha256"]:
        raise ValueError("Unverified input for session repair")
    frame = pd.read_parquet(path)
    if set(frame.session_id) != {sid}:
        raise ValueError("Incorrect session identity")
    if signature(frame, rule["table"]) != rule["output"]:
        result = corrected(frame, rule)
        manifest["files"][name] = write_table(result, path, {})
    manifest["reviewed_repair"] = {"source": rule["source"], "rule_sha256": hashlib.sha256(
        json.dumps(rule, sort_keys=True).encode()).hexdigest(), "file": name}
