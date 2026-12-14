"""Fill a race's missing laps from Jolpica (approved, gap-only, provenance-marked).

FastF1 sometimes lacks the end of a race (2026-19 Mexico: laps 57-71). Jolpica has the official lap times and
positions. A fill is listed in config/lap-fills.json with the owner's approval; `preview` shows exactly what would
be added and checks it, `apply` writes it into the session's normalized laps (the source layer keeps FastF1's
extract unchanged) and records it in the session manifest, so its data version changes and only consumers of that
session rebuild. Re-ingesting the session (a FastF1 refresh) re-applies approved fills.

Sources: "jolpica" (lap time and position) or "openf1" (owner 2026-12-06: FastF1 stays the main source; OpenF1 adds
lap and sector times, speed traps, tyres, track status and deletions, each field only where it reproduces FastF1 on
the laps both have; positions and a lap-time cross-check from Jolpica).

Rules (2026-12-06, agreed with the owner and the analysis service):
  1 add missing driver-laps; a separately approved track-status repair may correct existing laps strictly after
    the status feed ends. Record the original status and its replacement source on those rows;
  2 unknown stays unknown: added laps get lap time and position only; tyre, tyre life, stint, sectors, speeds,
    line-crossing times, pit times and track status stay empty (never green by default); IsAccurate, Deleted,
    IsPersonalBest and FreshTyre are empty (nullable), FastF1Generated is False;
  3 every lap carries LapSource: "fastf1" or "jolpica";
  4 the session manifest records the fill (laps, rows, Jolpica pages and their SHA-256) and the new file checksum.

  5 with "clock" in the entry (OpenF1 fills only), the laps' clock is rebuilt: each lap starts where the car's last one
    ended and lasts its lap time, accepted only if OpenF1's own lap starts agree within CLOCK_S; pit entries and exits
    come from OpenF1's pit list, accepted only if it reproduces FastF1's on the laps both have.

    f1data lapfill preview --session-id 2026-19-5 [--csv out.csv]
    f1data lapfill apply   --session-id 2026-19-5
"""

import json

import numpy as np
import pandas as pd

from .paths import CONFIG_DIR
from .storage import atomic_json, checksum, utcnow, write_table

FILLS = CONFIG_DIR / "lap-fills.json"
UNKNOWN_BOOL = ("IsAccurate", "Deleted", "IsPersonalBest", "FreshTyre")


def load_fills(path=FILLS):
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("schema_version") != 1:
        raise ValueError("lap-fills.json: unsupported schema")
    return {f["session_id"]: f for f in data["fills"]}


def _session_dir(data_root, session_id):
    return data_root / "sessions" / session_id[:4] / session_id


def _seconds(text):
    parts = str(text).split(":")
    return sum(float(p) * 60 ** i for i, p in enumerate(reversed(parts)))


def build(data_root, fill, *, directory=None):
    """(merged laps, report): pure, nothing written."""
    session_id = fill["session_id"]
    directory = directory or _session_dir(data_root, session_id)
    laps = pd.read_parquet(directory / "normalized" / "laps.parquet")
    if "LapSource" in laps and (laps.LapSource != "fastf1").any():
        laps = laps[laps.LapSource == "fastf1"].drop(columns="LapSource")      # re-apply from the FastF1 rows
    elif "LapSource" in laps:
        laps = laps.drop(columns="LapSource")
    if "FastF1TrackStatus" in laps:
        repaired = laps.TrackStatusSource.eq("openf1")
        laps.loc[repaired, "TrackStatus"] = laps.loc[repaired, "FastF1TrackStatus"]
        laps = laps.drop(columns=["FastF1TrackStatus", "TrackStatusSource"])
    results = pd.read_parquet(directory / "normalized" / "results.parquet")
    season, rnd = int(session_id[:4]), int(session_id.split("-")[1])
    jol = pd.read_parquet(data_root / "external" / "jolpica" / "tables" / "laps.parquet")
    jol = jol[(jol.season == season) & (jol["round"] == rnd)].copy()
    if jol.empty:
        raise ValueError(f"no Jolpica laps for {season} round {rnd}")
    ident = results.set_index("DriverId")[["DriverNumber", "Abbreviation"]]
    unknown = sorted(set(jol.driverId) - set(ident.index))
    if unknown:
        raise ValueError(f"Jolpica drivers not in the session results: {unknown}")
    jol["DriverNumber"] = jol.driverId.map(ident.DriverNumber).astype(str)
    jol["Driver"] = jol.driverId.map(ident.Abbreviation)
    jol["seconds"] = jol["time"].map(_seconds)
    first, last = fill["laps"]
    have = set(zip(laps.DriverNumber.astype(str), laps.LapNumber.astype(int)))
    # check the overlap: Jolpica against FastF1 on laps both have
    ff = {(str(d), int(l)): (t, p) for d, l, t, p in zip(laps.DriverNumber, laps.LapNumber, laps.LapTime, laps.Position)}
    both = jol[[(d, int(l)) in have for d, l in zip(jol.DriverNumber, jol.lap)]]
    diffs, pos_mismatch = [], 0
    for r in both.itertuples():
        lap_time, position = ff[(r.DriverNumber, int(r.lap))]
        if pd.notna(lap_time):
            diffs.append(abs(lap_time.total_seconds() - r.seconds))
        if pd.notna(position) and int(position) != int(r.position):
            pos_mismatch += 1
    add = jol[(jol.lap >= first) & (jol.lap <= last)
              & np.array([(d, int(l)) not in have for d, l in zip(jol.DriverNumber, jol.lap)])]
    meta_cols = [c for c in ("year", "round", "slot", "session_id", "event_name", "session_name", "scheduled_start_utc",
                             "purpose", "location", "country", "event_format", "collected_at_utc", "schema_version")
                 if c in laps]
    meta = laps.iloc[0][meta_cols].to_dict()
    team = laps.sort_values("LapNumber").groupby(laps.DriverNumber.astype(str)).Team.last()
    new = laps.iloc[:0].reindex(range(len(add)))          # every column empty (NaN / NaT / None), types kept
    new["Driver"] = add.Driver.to_numpy()
    new["DriverNumber"] = add.DriverNumber.to_numpy()
    new["LapNumber"] = add.lap.astype(float).to_numpy()
    new["LapTime"] = pd.to_timedelta(add.seconds.to_numpy(), unit="s")
    new["Position"] = add.position.astype(float).to_numpy()
    new["Team"] = add.DriverNumber.map(team).to_numpy()
    new["FastF1Generated"] = False
    source = fill.get("source", "jolpica")
    validation, extra_problems = {}, []
    if source == "openf1":
        values, validation, extra_problems = _openf1_fields(data_root, fill, laps, add, directory)
        for c, v in values.items():
            new[c] = v
    for c, v in meta.items():
        new[c] = v
    old = laps.copy()
    for c in UNKNOWN_BOOL:
        if c in old:
            old[c] = old[c].astype("boolean")
            new[c] = pd.array(list(values[c]) if source == "openf1" and c in values else [pd.NA] * len(new),
                              dtype="boolean")
    old["LapSource"], new["LapSource"] = "fastf1", source
    merged = pd.concat([old, new.astype({c: old[c].dtype for c in old.columns if c in new and c not in UNKNOWN_BOOL},
                                        errors="ignore")], ignore_index=True)
    merged = merged.sort_values(["LapNumber", "Position"], na_position="last", kind="stable").reset_index(drop=True)
    # checks
    problems = list(extra_problems)
    unchanged = merged[merged.LapSource == "fastf1"].drop(columns="LapSource").sort_values(
        ["DriverNumber", "LapNumber"]).reset_index(drop=True)
    base = laps.sort_values(["DriverNumber", "LapNumber"]).reset_index(drop=True)
    for c in base.columns:
        a, b = base[c], unchanged[c]
        same = ((a.astype(object) == b.astype(object)) | (a.isna() & b.isna())).all()
        if not same:
            problems.append(f"FastF1 column {c} changed")
    if merged.duplicated(["DriverNumber", "LapNumber"]).any():
        problems.append("duplicate (driver, lap)")
    for lap, g in merged[merged.LapNumber.between(first, last)].groupby("LapNumber"):
        pos = sorted(g.Position.dropna().astype(int))
        if pos != list(range(1, len(pos) + 1)):
            problems.append(f"lap {int(lap)}: positions {pos}")
    last_lap = merged.groupby(merged.DriverNumber.astype(str)).LapNumber.max()
    classified = results.set_index(results.DriverNumber.astype(str)).Laps
    off = {d: (int(last_lap.get(d, 0)), int(n)) for d, n in classified.items() if pd.notna(n) and int(last_lap.get(d, 0)) != int(n)}
    if off:
        problems.append(f"last lap differs from the classification's laps: {off}")
    if fill.get("track_status_repair_laps"):
        changes = validation.get("existing_status_repairs", [])
        merged["FastF1TrackStatus"] = pd.Series(None, index=merged.index, dtype="string")
        merged["TrackStatusSource"] = merged.LapSource.where(merged.TrackStatus.notna())
        for driver, lap, code in changes:
            mask = (merged.DriverNumber == driver) & (merged.LapNumber == lap)
            mask &= merged.TrackStatusSource.ne("openf1").fillna(True)
            merged.loc[mask, "FastF1TrackStatus"] = merged.loc[mask, "TrackStatus"]
            merged.loc[mask, "TrackStatus"] = code
            merged.loc[mask, "TrackStatusSource"] = "openf1"
    if fill.get("clock"):
        validation["clock"], found = _rebuild_clock(data_root, fill, merged)
        problems += found
    filled = (() if fill.get("clock") else ("Time", "LapStartTime", "LapStartDate", "PitInTime", "PitOutTime", "SpeedFL")
              if source == "openf1" else
              ("Compound", "TyreLife", "Stint", "Sector1Time", "Time", "LapStartTime", "PitInTime", "PitOutTime",
               "TrackStatus", "SpeedST"))
    added = merged[merged.LapSource == source]
    not_empty = [c for c in filled if c in added and added[c].notna().any()]
    if not_empty:
        problems.append(f"added laps carry values in {not_empty}")
    report = {"session_id": session_id, "laps": [first, last], "rows_before": len(laps), "rows_added": len(added),
              "rows_after": len(merged), "added_per_lap": {int(k): int(v) for k, v in added.groupby("LapNumber").size().items()},
              "overlap_checked": {"laps_compared": len(diffs), "max_abs_lap_time_diff_s": max(diffs) if diffs else None,
                                  "position_mismatches": pos_mismatch},
              "source": source, "openf1_validation": validation,
              "filled_fields": {c: int(added[c].notna().sum()) for c in added.columns
                                if c not in meta_cols and c != "LapSource" and added[c].notna().any()},
              "unknown_bool_columns_now_nullable": list(UNKNOWN_BOOL), "new_column": "LapSource",
              "problems": problems}
    provenance = [c for c in ("LapSource", "FastF1TrackStatus", "TrackStatusSource") if c in merged]
    return merged[[c for c in merged if c not in provenance] + provenance], report


GREEN_AGREEMENT_MIN = 0.99           # rebuilt track status must agree with FastF1 (green or not) on this share
CLOCK_S = 1.0                        # OpenF1's lap starts and pit entries must agree with the rebuilt clock within this
EDGE_S = 1.0                         # a flag change this close to a lap's start or end: its status stays unknown
DELETED_RE = r"CAR (\d+) \(\w+\) TIME [\d:.]+ DELETED - (.*?) LAP (\d+)"


def status_changes(race_control):
    """[(UTC time, code)] from race-control messages: 1 clear, 2 yellow somewhere, 4 safety car, 5 red, 6 VSC,
    7 VSC ending (FastF1's track-status codes)."""
    rc = pd.DataFrame(race_control)
    rc["t"] = pd.to_datetime(rc.date, utc=True, format="ISO8601").dt.tz_localize(None)
    rc = rc.sort_values("t", kind="stable")
    yellow, sc, red, out = set(), None, False, [(pd.Timestamp.min, "1")]
    for r in rc.itertuples():
        m, cat, flag, scope = str(r.message), r.category, r.flag, r.scope
        if cat == "Flag" and flag in ("YELLOW", "DOUBLE YELLOW") and scope == "Sector":
            yellow.add(r.sector)
        elif cat == "Flag" and flag == "CLEAR" and scope == "Sector":
            yellow.discard(r.sector)
        elif cat == "Flag" and flag in ("CLEAR", "GREEN") and scope == "Track":
            yellow.clear()
            sc = None if sc in ("4e", "7") else sc
        elif cat == "Flag" and flag == "RED":
            red = True
        elif cat == "SafetyCar":
            sc = ("6" if "VSC DEPLOYED" in m or "VIRTUAL SAFETY CAR DEPLOYED" in m else
                  "7" if "VSC ENDING" in m or "VIRTUAL SAFETY CAR ENDING" in m else
                  "4" if "SAFETY CAR DEPLOYED" in m else "4e" if "IN THIS LAP" in m else sc)
        elif cat == "SessionStatus" and "ABORTED" in m:
            red = True
        elif cat == "SessionStatus" and ("STARTED" in m or "RESUMED" in m):
            red, sc = False, None
            yellow.clear()
        code = "5" if red else (sc or "").replace("4e", "4") or ("2" if yellow else "1")
        if code != out[-1][1]:
            out.append((r.t, code))
    return out


def lap_status(changes, start, end):
    """FastF1-style lap status (codes in order of appearance) or None if unknown (no window, or a change within
    EDGE_S of either end)."""
    if pd.isna(start) or pd.isna(end):
        return None
    times = [t for t, _ in changes]
    if any(abs((t - start).total_seconds()) < EDGE_S or abs((t - end).total_seconds()) < EDGE_S for t in times[1:]):
        return None
    codes = [c for t, c in changes if t <= start][-1:] + [c for t, c in changes if start < t < end]
    out = []
    for c in codes:
        if c not in out:
            out.append(c)
    return "".join(out)


def _rebuild_clock(data_root, fill, merged):
    """Clock and pit times of the added laps, written into `merged`; (what was checked, problems)."""
    from . import openf1
    data, _ = openf1.load(data_root / "external" / "openf1", fill["openf1_session_key"])
    problems = []
    zero = (merged.LapStartDate - merged.LapStartTime).dropna().iloc[0]
    utc = lambda text: pd.Timestamp(text).tz_convert(None) - zero
    starts = {(str(x["driver_number"]), int(x["lap_number"])): utc(x["date_start"]) for x in data["laps"] if x["date_start"]}
    added = merged.LapSource.eq("openf1")
    offset = [(starts[k] - s).total_seconds() for k, s in zip(zip(merged.DriverNumber[~added], merged.LapNumber[~added].astype(int)),
                                                              merged.LapStartTime[~added]) if k in starts and k[1] >= fill["laps"][0] - 5]
    usual, worst = float(np.median(offset)), 0.0
    for _, rows in merged[added].sort_values("LapNumber").groupby("DriverNumber"):
        for i, row in rows.iterrows():
            last = merged[(merged.DriverNumber == row.DriverNumber) & (merged.LapNumber == row.LapNumber - 1)].Time
            if len(last) != 1 or pd.isna(last.iloc[0]):
                problems.append(f"clock: car {row.DriverNumber} lap {int(row.LapNumber)} has no lap before it")
                break
            merged.loc[i, ["LapStartTime", "Time"]] = [last.iloc[0], last.iloc[0] + row.LapTime]
            merged.loc[i, "LapStartDate"] = last.iloc[0] + zero
            start = starts.get((row.DriverNumber, int(row.LapNumber)))
            worst = max(worst, abs((start - last.iloc[0]).total_seconds() - usual)) if start is not None else np.inf
    if not worst <= CLOCK_S:
        problems.append(f"clock: OpenF1's lap starts differ by {worst:.2f} s")
    # OpenF1 dates a stop by the car's exit and gives the time in the lane
    stops = {(str(x["driver_number"]), int(x["lap_number"])): (utc(x["date"]), x["lane_duration"]) for x in data["pit"]
             if x["lane_duration"]}
    both = [(abs((stops[k][0] - pd.Timedelta(seconds=stops[k][1]) - t).total_seconds()))
            for k, t in zip(zip(merged.DriverNumber, merged.LapNumber.astype(int)), merged.PitInTime)
            if pd.notna(t) and k in stops]
    if not both or max(both) > CLOCK_S:
        problems.append(f"clock: OpenF1's pit entries differ by {max(both, default=np.inf):.2f} s")
    filled = []
    for (car, lap), (left, lane) in sorted(stops.items()):
        here = merged[(merged.DriverNumber == car) & (merged.LapNumber == lap)]
        if here.empty or here.LapSource.iloc[0] != "openf1":
            continue
        after = merged[(merged.DriverNumber == car) & (merged.LapNumber == lap + 1)]
        entered = left - pd.Timedelta(seconds=lane)
        if not here.LapStartTime.iloc[0] < entered <= here.Time.iloc[0] + pd.Timedelta(seconds=1):
            problems.append(f"clock: car {car} enters the pits outside lap {lap}")
        merged.loc[here.index, "PitInTime"] = entered
        merged.loc[after.index, "PitOutTime"] = left
        filled.append([car, lap])
    return {"lap_starts_usual_offset_s": usual, "lap_starts_worst_s": worst, "pit_entries_compared": len(both),
            "pit_entries_worst_s": max(both, default=None), "pit_stops_filled": filled}, problems


def _openf1_fields(data_root, fill, laps, add, directory):
    """Values for the added rows from OpenF1, each field only if it reproduces FastF1 on the laps both have."""
    import re
    from . import openf1
    data, manifest = openf1.load(data_root / "external" / "openf1", fill["openf1_session_key"])
    problems, val = [], {"session_key": fill["openf1_session_key"], "fetched_at_utc": manifest["fetched_at_utc"]}
    # OpenF1's race-control page also carries messages of earlier sessions: keep the race's own (from an hour
    # before the start, when the pit exit opens)
    start = pd.Timestamp(manifest["session"]["date_start"]).tz_convert(None) - pd.Timedelta(hours=1)
    race_control = [m_ for m_ in data["race_control"]
                    if pd.Timestamp(m_["date"]).tz_convert(None) >= start]
    val["race_control_messages_kept"] = [len(race_control), len(data["race_control"])]
    O = pd.DataFrame(data["laps"])
    O["dn"], O["ln"] = O.driver_number.astype(str), O.lap_number.astype(int)
    O = O.set_index(["dn", "ln"])
    L = laps.assign(dn=laps.DriverNumber.astype(str), ln=laps.LapNumber.astype(int))
    ov = L[L.ln > 1].join(O, on=["dn", "ln"], how="inner")

    def agree(a, b, tol):
        d = (a - b).abs()
        return {"compared": int(d.notna().sum()), "differ": int((d > tol).sum())}
    val["lap_time_laps_2_on"] = agree(ov.LapTime.dt.total_seconds(), ov.lap_duration, 0.001)
    keys = [(d, int(l)) for d, l in zip(add.DriverNumber, add.lap)]
    rows = O.reindex(keys)
    if rows.lap_duration.isna().any():
        problems.append(f"OpenF1 has no timed lap for {[k for k, v in zip(keys, rows.lap_duration) if pd.isna(v)]}")
    jdiff = (rows.lap_duration.to_numpy() - add.seconds.to_numpy())
    if (np.abs(jdiff) > 0.001).any():
        problems.append("OpenF1 lap time differs from Jolpica on an added lap")
    val["added_laps_openf1_vs_jolpica_max_diff_s"] = float(np.nanmax(np.abs(jdiff))) if len(jdiff) else None
    out = {"LapTime": pd.to_timedelta(rows.lap_duration.to_numpy(), unit="s")}
    for k in (1, 2, 3):
        a = agree(ov[f"Sector{k}Time"].dt.total_seconds(), ov[f"duration_sector_{k}"], 0.001)
        val[f"sector{k}"] = a
        if a["compared"] and a["differ"] == 0:
            out[f"Sector{k}Time"] = pd.to_timedelta(rows[f"duration_sector_{k}"].to_numpy(), unit="s")
    for col, src in (("SpeedI1", "i1_speed"), ("SpeedI2", "i2_speed"), ("SpeedST", "st_speed")):
        a = agree(ov[col], ov[src], 0.0)
        val[col] = a
        if a["compared"] and a["differ"] == 0:
            out[col] = rows[src].astype(float).to_numpy()
    # tyres: per driver, OpenF1's stint must equal FastF1's on the driver's last FastF1 lap before the fill, and
    # every stint change inside the fill must follow an OpenF1 pit stop
    S = pd.DataFrame(data["stints"]).dropna(subset=["lap_start", "lap_end"])
    tyre = {}
    for s_ in S.itertuples():
        for lap in range(int(s_.lap_start), int(s_.lap_end) + 1):
            tyre[(str(s_.driver_number), lap)] = (float(s_.stint_number), s_.compound,
                                                   float(s_.tyre_age_at_start + lap - s_.lap_start + 1),
                                                   bool(s_.tyre_age_at_start == 0))
    pits = {(str(p_["driver_number"]), int(p_["lap_number"])) for p_ in data["pit"]}
    first = fill["laps"][0]
    tyre_ok, tyre_refused = {}, {}
    for d in sorted(set(add.DriverNumber)):
        mine = L[(L.dn == d) & (L.ln < first)].sort_values("ln")
        if mine.empty:
            tyre_refused[d] = "no FastF1 lap before the fill"
            continue
        r = mine.iloc[-1]
        ff = (float(r.Stint), r.Compound, float(r.TyreLife), bool(r.FreshTyre))
        if tyre.get((d, int(r.ln))) != ff:
            tyre_refused[d] = f"lap {int(r.ln)}: FastF1 {ff} vs OpenF1 {tyre.get((d, int(r.ln)))}"
            continue
        laps_d = sorted(int(l) for dn, l in keys if dn == d)
        prev, ok = tyre.get((d, int(r.ln))), True
        for lap in laps_d:
            cur = tyre.get((d, lap))
            if cur is None or (cur[0] != prev[0] and (d, lap - 1) not in pits):
                ok = False
                break
            prev = cur
        if ok:
            tyre_ok[d] = True
        else:
            tyre_refused[d] = "stint change without a pit stop, or a lap without a stint"
    val["tyres_refused"] = tyre_refused
    for i, col in enumerate(("Stint", "Compound", "TyreLife", "FreshTyre")):
        out[col] = [tyre[k][i] if k[0] in tyre_ok else None for k in keys]
    # track status: rebuilt from race control, checked against FastF1 on laps that end before FastF1's own
    # track-status record stops
    changes = status_changes(race_control)
    t0 = (laps.LapStartDate - laps.LapStartTime).dropna()
    track = pd.read_parquet(directory / "normalized" / "track_status.parquet")
    ff_end = t0.iloc[0] + track.Time.max() if len(t0) and len(track) else None
    chk = L[(L.ln > 1) & L.LapStartDate.notna() & L.LapTime.notna()]
    chk = chk[chk.LapStartDate + chk.LapTime <= ff_end] if ff_end is not None else chk.iloc[:0]
    rebuilt = [lap_status(changes, s0, s0 + lt) for s0, lt in zip(chk.LapStartDate, chk.LapTime)]
    known = [(str(f), r_) for f, r_ in zip(chk.TrackStatus, rebuilt) if r_ is not None]
    g = sum((f == "1") == (r_ == "1") for f, r_ in known) / max(len(known), 1)
    val["track_status"] = {"compared": len(known), "green_or_not_agree": g,
                           "exact": sum(f == r_ for f, r_ in known) / max(len(known), 1),
                           "fastf1_record_ends_utc": str(ff_end)}
    if known and g >= GREEN_AGREEMENT_MIN:
        starts = pd.to_datetime(rows.date_start, utc=True, format="ISO8601").dt.tz_localize(None)
        out["TrackStatus"] = [lap_status(changes, s0, s0 + pd.Timedelta(seconds=float(d_)))
                              for s0, d_ in zip(starts, rows.lap_duration)]
    if fill.get("track_status_repair_laps"):
        if "TrackStatus" not in out:
            problems.append("existing status repair lacks validated overlap")
        else:
            lo, hi = fill["track_status_repair_laps"]
            candidates = L[L.ln.between(lo, hi) & (L.LapStartDate > ff_end) & L.LapTime.notna()]
            repairs = []
            for row in candidates.itertuples():
                code = lap_status(changes, row.LapStartDate, row.LapStartDate + row.LapTime)
                if code is not None and code != row.TrackStatus:
                    repairs.append((row.dn, row.ln, code))
            val["existing_status_repairs"] = repairs
    # pit laps in the fill must not be green (their pit times stay unknown)
    status = out.get("TrackStatus", [None] * len(keys))
    pit_laps = [k for k in keys if k in pits or bool(O.loc[k].is_pit_out_lap if k in O.index else False)]
    green_pits = [k for k, st in zip(keys, status) if k in pit_laps and st == "1"]
    if green_pits:
        problems.append(f"pit laps marked green: {green_pits}")
    val["pit_laps_in_fill"] = [list(k) for k in pit_laps]
    # deletions from race control, if they reproduce FastF1's on its laps
    dele = {}
    for m_ in race_control:
        hit = re.search(DELETED_RE, str(m_.get("message", "")))
        if hit:
            dele[(hit.group(1), int(hit.group(3)))] = hit.group(2).strip()
    ff_del = {(d, int(l)) for d, l, x in zip(L.dn, L.ln, L.Deleted) if pd.notna(x) and bool(x)}
    rc_del = {k for k in dele if k[1] < first}
    val["deletions"] = {"fastf1": len(ff_del), "race_control": len(rc_del), "same": ff_del == rc_del}
    if ff_del == rc_del:
        out["Deleted"] = [k in dele for k in keys]
        out["DeletedReason"] = [dele.get(k) for k in keys]
    return out, val, problems


def apply(data_root, fill, *, directory=None):
    if not str(fill.get("approved", "")).strip():
        raise ValueError(f"{fill['session_id']}: fill not approved in lap-fills.json")
    directory = directory or _session_dir(data_root, fill["session_id"])
    merged, report = build(data_root, fill, directory=directory)
    if report["problems"]:
        raise ValueError(f"{fill['session_id']}: checks failed: {report['problems']}")
    path = directory / "normalized" / "laps.parquet"
    info = write_table(merged, path, {})
    manifest_path = directory / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["files"]["normalized/laps.parquet"] = info
    pages = {}
    season, rnd = fill["session_id"][:4], int(fill["session_id"].split("-")[1])
    jroot = data_root / "external" / "jolpica"
    for page in sorted((jroot / "raw" / season / "laps" / f"round-{rnd:02d}").glob("offset-*.json")):
        pages[page.relative_to(jroot).as_posix()] = checksum(page)
    manifest["lap_fills"] = [{"applied_at_utc": utcnow(), "source": report["source"], "laps": fill["laps"],
                              "rows_added": report["rows_added"], "approved": fill["approved"],
                              "jolpica_pages": pages, "laps_sha256": info["sha256"]}]
    if report["source"] == "openf1":
        key = fill["openf1_session_key"]
        source_manifest = data_root / "external" / "openf1" / "raw" / str(key) / "manifest.json"
        manifest["lap_fills"][0].update(openf1_session_key=key, openf1_manifest_sha256=checksum(source_manifest),
                                        track_status_repair_laps=fill.get("track_status_repair_laps"),
                                        existing_status_rows_changed=len(report["openf1_validation"].get("existing_status_repairs", [])))
    atomic_json(manifest_path, manifest)
    return report


def apply_configured(data_root, session_id, path=FILLS, *, directory=None):
    """Re-apply an approved fill after a session is (re)ingested; no-op for sessions without one."""
    if not path.exists():
        return None
    fill = load_fills(path).get(session_id)
    return apply(data_root, fill, directory=directory) if fill and str(fill.get("approved", "")).strip() else None


def register(commands, common):
    parser = commands.add_parser("lapfill", parents=[common], help="fill a race's missing laps from Jolpica (approved)",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["preview", "apply"])
    parser.add_argument("--session-id", required=True)
    parser.add_argument("--csv", help="preview: also write the added rows to this CSV")
    parser.set_defaults(handler=run, parser=parser)


def run(args):
    fills = load_fills()
    fill = fills.get(args.session_id)
    if fill is None:
        args.parser.error(f"{args.session_id} has no entry in {FILLS.name}")
    if args.command == "preview":
        merged, report = build(args.data_root, fill)
        if args.csv:
            cols = ["LapNumber", "Position", "Driver", "DriverNumber", "Team", "LapTime", "LapSource", "TrackStatus",
                    "Compound", "PitInTime"]
            merged[merged.LapSource == report["source"]][cols].to_csv(args.csv, index=False)
        print(json.dumps(report, indent=2, default=str))
        return 1 if report["problems"] else 0
    print(json.dumps(apply(args.data_root, fill), indent=2, default=str))
    return 0
