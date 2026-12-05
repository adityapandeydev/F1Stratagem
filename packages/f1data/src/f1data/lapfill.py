"""Fill a race's missing laps from Jolpica (approved, gap-only, provenance-marked).

FastF1 sometimes lacks the end of a race (2026-19 Mexico: laps 57-71). Jolpica has the official lap times and
positions. A fill is listed in config/lap-fills.json with the owner's approval; `preview` shows exactly what would
be added and checks it, `apply` writes it into the session's normalized laps (the source layer keeps FastF1's
extract unchanged) and records it in the session manifest, so its data version changes and only consumers of that
session rebuild. Re-ingesting the session (a FastF1 refresh) re-applies approved fills.

Rules (2026-12-06, agreed with the owner and the analysis service):
  1 gaps only: a (driver, lap) FastF1 has is never changed;
  2 unknown stays unknown: added laps get lap time and position only; tyre, tyre life, stint, sectors, speeds,
    line-crossing times, pit times and track status stay empty (never green by default); IsAccurate, Deleted,
    IsPersonalBest and FreshTyre are empty (nullable), FastF1Generated is False;
  3 every lap carries LapSource: "fastf1" or "jolpica";
  4 the session manifest records the fill (laps, rows, Jolpica pages and their SHA-256) and the new file checksum.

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


def build(data_root, fill):
    """(merged laps, report): pure, nothing written."""
    session_id = fill["session_id"]
    directory = _session_dir(data_root, session_id)
    laps = pd.read_parquet(directory / "normalized" / "laps.parquet")
    if "LapSource" in laps and (laps.LapSource != "fastf1").any():
        laps = laps[laps.LapSource == "fastf1"].drop(columns="LapSource")      # re-apply from the FastF1 rows
    elif "LapSource" in laps:
        laps = laps.drop(columns="LapSource")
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
    for c, v in meta.items():
        new[c] = v
    old = laps.copy()
    for c in UNKNOWN_BOOL:
        if c in old:
            old[c] = old[c].astype("boolean")
            new[c] = pd.array([pd.NA] * len(new), dtype="boolean")
    old["LapSource"], new["LapSource"] = "fastf1", "jolpica"
    merged = pd.concat([old, new.astype({c: old[c].dtype for c in old.columns if c in new and c not in UNKNOWN_BOOL},
                                        errors="ignore")], ignore_index=True)
    merged = merged.sort_values(["LapNumber", "Position"], na_position="last", kind="stable").reset_index(drop=True)
    # checks
    problems = []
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
    filled = ("Compound", "TyreLife", "Stint", "Sector1Time", "Time", "LapStartTime", "PitInTime", "PitOutTime",
              "TrackStatus", "SpeedST")
    added = merged[merged.LapSource == "jolpica"]
    not_empty = [c for c in filled if c in added and added[c].notna().any()]
    if not_empty:
        problems.append(f"added laps carry values in {not_empty}")
    report = {"session_id": session_id, "laps": [first, last], "rows_before": len(laps), "rows_added": len(added),
              "rows_after": len(merged), "added_per_lap": {int(k): int(v) for k, v in added.groupby("LapNumber").size().items()},
              "overlap_checked": {"laps_compared": len(diffs), "max_abs_lap_time_diff_s": max(diffs) if diffs else None,
                                  "position_mismatches": pos_mismatch},
              "unknown_bool_columns_now_nullable": list(UNKNOWN_BOOL), "new_column": "LapSource",
              "problems": problems}
    return merged, report


def apply(data_root, fill):
    if not str(fill.get("approved", "")).strip():
        raise ValueError(f"{fill['session_id']}: fill not approved in lap-fills.json")
    merged, report = build(data_root, fill)
    if report["problems"]:
        raise ValueError(f"{fill['session_id']}: checks failed: {report['problems']}")
    directory = _session_dir(data_root, fill["session_id"])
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
    manifest["lap_fills"] = [{"applied_at_utc": utcnow(), "source": "jolpica", "laps": fill["laps"],
                              "rows_added": report["rows_added"], "approved": fill["approved"],
                              "jolpica_pages": pages, "laps_sha256": info["sha256"]}]
    atomic_json(manifest_path, manifest)
    return report


def apply_configured(data_root, session_id, path=FILLS):
    """Re-apply an approved fill after a session is (re)ingested; no-op for sessions without one."""
    if not path.exists():
        return None
    fill = load_fills(path).get(session_id)
    return apply(data_root, fill) if fill and str(fill.get("approved", "")).strip() else None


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
            merged[merged.LapSource == "jolpica"][cols].to_csv(args.csv, index=False)
        print(json.dumps(report, indent=2, default=str))
        return 1 if report["problems"] else 0
    print(json.dumps(apply(args.data_root, fill), indent=2, default=str))
    return 0
