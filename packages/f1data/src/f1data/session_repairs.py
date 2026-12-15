"""Reapply reviewed corrections to normalized tables only (the source layer keeps the provider's extract).

A rule for "results" fills qualifying times. A rule for "laps" may hold, applied in this order:
  drop     rows that are no lap of the race: [car, lap as the provider numbers it]
  gaps     a stretch of laps the feed lost. Every later lap of the car is numbered too low and its clock runs early:
           {car: {from: first lap after the gap, as the provider numbers it; clock_ms: how early its clock runs;
                  lap_ms: that lap's official time, when the provider has none; laps: [[lap, official time in ms], ...]}}
  columns  {position | status: {car: [first lap, values]}}: the official running order, and the track status read again
           from the session's own status table for the moved laps
  stints   [car, stint, first lap, last lap, compound, age of the set at the start]: each set from its pit stop
Laps added are marked in LapSource; what the official lap times do not tell stays empty. Pit entry and exit times come
from another stream with the right clock: they are not moved.
"""
import hashlib
import json

import pandas as pd

from .paths import CONFIG_DIR
from .storage import checksum, write_table

CONFIG = CONFIG_DIR / "session-repairs.json"
MAYBE = ("IsPersonalBest", "FreshTyre", "Deleted", "IsAccurate")      # unknown on an added lap
META = ("year", "round", "slot", "session_id", "event_name", "session_name", "scheduled_start_utc", "purpose",
        "location", "country", "event_format", "collected_at_utc", "schema_version")


def signature(frame, table):
    fields = (["DriverNumber", "DriverId", "Position", "Q1", "Q2", "Q3"] if table == "results" else
              ["DriverNumber", "LapNumber", "Time", "LapStartTime", "Position", "TrackStatus"] if table == "clock" else
              ["DriverNumber", "LapNumber", "LapTime", "PitInTime", "PitOutTime", "FastF1Generated",
               "Stint", "Compound", "TyreLife", "FreshTyre"])
    content = frame[fields].to_json(orient="split", index=False, date_unit="ns")
    return hashlib.sha256(content.encode()).hexdigest()


def _ms(value):
    return pd.Timedelta(milliseconds=value)


def close_gap(frame, car, gap):
    """The car's laps with the lost ones added, the later ones renumbered and their clock put right."""
    mine = frame[frame.DriverNumber == car].sort_values("LapNumber")
    before, after = mine[mine.LapNumber < gap["from"]], mine[mine.LapNumber >= gap["from"]].copy()
    laps, clock = gap["laps"], _ms(gap["clock_ms"])
    first = int(before.LapNumber.max()) + 1
    if [lap for lap, _ in laps] != list(range(first, first + len(laps))) or after.LapNumber.min() != first or \
            min(t for _, t in laps) <= 0:
        raise ValueError(f"Invalid gap of car {car}")
    for column in ("Sector1SessionTime", "Sector2SessionTime", "Sector3SessionTime"):
        early = after[column].between(after.LapStartTime, after.Time + _ms(100))      # on the lap's own, early clock
        after.loc[early, column] += clock
    after["LapNumber"] += len(laps)
    after["Time"] += clock
    head = after.index[0]
    if "lap_ms" in gap:
        if pd.notna(after.loc[head, "LapTime"]):
            raise ValueError(f"Car {car} has that lap time already")
        after.loc[head, "LapTime"] = _ms(gap["lap_ms"])
    dates = (mine.LapStartDate - mine.LapStartTime).dropna()
    zero = dates.iloc[0] if len(dates) else None                  # a session may carry no dates
    after["LapStartTime"] += clock
    after.loc[head, "LapStartTime"] = after.loc[head, "Time"] - after.loc[head, "LapTime"]
    if zero is not None:
        after["LapStartDate"] = after.LapStartTime + zero
    added = frame.iloc[:0].reindex(range(len(laps)))
    ends = before.Time.max() + pd.Series([_ms(t) for _, t in laps]).cumsum()
    added["Driver"], added["DriverNumber"], added["Team"] = mine.Driver.iloc[0], car, mine.Team.iloc[0]
    added["LapNumber"] = [float(lap) for lap, _ in laps]
    added["LapTime"] = [_ms(t) for _, t in laps]
    added["Time"] = ends
    added["LapStartTime"] = ends - added.LapTime
    if zero is not None:
        added["LapStartDate"] = added.LapStartTime + zero
    added["FastF1Generated"] = False
    added["LapSource"] = "jolpica"
    for column in META:
        if column in mine:
            added[column] = mine[column].iloc[0]
    if abs(after.loc[head, "LapStartTime"] - ends.iloc[-1]) > _ms(100):
        raise ValueError(f"The laps of car {car} do not join")
    # an exit from the pits during the gap belongs to the lap that was lost
    out = after.PitOutTime < after.LapStartTime
    for i in after.index[out]:
        hit = added.LapStartTime.le(after.loc[i, "PitOutTime"]) & added.Time.gt(after.loc[i, "PitOutTime"])
        if hit.sum() != 1:
            raise ValueError(f"A pit exit of car {car} fits no lap")
        added.loc[hit, "PitOutTime"] = after.loc[i, "PitOutTime"]
        after.loc[i, "PitOutTime"] = pd.NaT
    added = added.astype({c: before[c].dtype for c in before.columns})
    return pd.concat([before, added, after])


def with_gaps_closed(frame, rule):
    result = frame.copy()
    for car, lap in rule.get("drop", []):
        hit = (result.DriverNumber == car) & (result.LapNumber == lap)
        if hit.sum() != 1 or result.loc[hit, "LapTime"].notna().any():
            raise ValueError("Only a row without a lap time may be dropped")
        result = result[~hit]
    if rule.get("gaps"):
        for column in MAYBE:
            result[column] = result[column].astype("boolean")
        result["LapSource"] = "fastf1"
        result = pd.concat([close_gap(result, car, rule["gaps"][car]) if car in rule["gaps"] else part
                            for car, part in result.groupby("DriverNumber", sort=False)], ignore_index=True)
    result = result.reset_index(drop=True)
    for name, cars in rule.get("columns", {}).items():
        column = {"position": "Position", "status": "TrackStatus"}[name]
        for car, (first, values) in cars.items():
            for lap, value in enumerate(values, first):
                hit = (result.DriverNumber == car) & (result.LapNumber == lap)
                if hit.sum() != 1:
                    raise ValueError(f"Car {car} has no lap {lap}")
                result.loc[hit, column] = value
    return result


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
        result = with_gaps_closed(result, rule)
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
    if "clock" in rule and signature(result, "clock") != rule["clock"]:
        raise ValueError("Repaired clock differs from reviewed output")
    if signature(result, table) != rule["output"]:
        raise ValueError("Repaired values differ from reviewed output")
    return result


def apply_reviewed(directory, manifest, config=CONFIG):
    from .race_reviews import reviews, session_results

    sid = manifest.get("session_id")
    # A race can have both lap repairs and a classification correction.
    cars = reviews().get(sid)
    if cars:
        name = "normalized/results.parquet"
        path = directory / name
        if checksum(path) != manifest["files"][name]["sha256"]:
            raise ValueError("Unverified race results")
        frame = pd.read_parquet(path)
        result = session_results(frame, sid, cars)
        if not result.equals(frame):
            manifest["files"][name] = write_table(result, path, {})
        manifest["race_review"] = {"file": name, "rule_sha256": hashlib.sha256(
            json.dumps(cars, sort_keys=True).encode()).hexdigest()}
    rules = json.loads(config.read_text(encoding="utf-8"))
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
