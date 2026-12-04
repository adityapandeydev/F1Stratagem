"""F1DB (https://github.com/f1db/f1db, CC BY 4.0): pinned releases and the tables built from them.

    data/external/f1db/
      raw/<release>/f1db-csv.zip        the release archive, unchanged
      raw/<release>/manifest.json       release, URL, SHA-256 (checked against the release's checksums)
      tables/qualifying_times.parquet   one row per driver, event, session and segment, 1996 onward
      tables/manifest.json

    f1data f1db download [--release v2025.24.2]
    f1data f1db tables [--release v2025.24.2]
    f1data f1db report | verify

Qualifying times fill the results source's gap (Jolpica holds times for only 1 to 10 events a
season in 1996-2002). Every row keeps both sources' values, the value to use, and whether the
session is comparable between teammates (low or free fuel; `config/qualifying/formats.csv`).
Differences between the sources were settled by a third source (`config/qualifying/resolutions.csv`);
an ambiguous one keeps no value to use. Drivers are the results source's driver ids, matched by
date of birth and family name. Sealed rounds are dropped by event before any row is used.
"""

import csv
import io
import json
import unicodedata
import zipfile
from pathlib import Path

import pandas as pd
import requests

from .storage import atomic_json, checksum, utcnow, write_table

RELEASE = "v2025.24.2"
URL = "https://github.com/f1db/f1db/releases/download/{release}/{name}"
ARCHIVE = "f1db-csv.zip"
FIRST_SEASON = 1996
CONFIG = Path(__file__).parent / "config" / "qualifying"
# rounds no process may read until the owner's sealed check opens them
SEALED = {(2026, 21), (2026, 22), (2026, 23)}
SESSIONS = {"qualifying": "f1db-races-qualifying-results.csv",
            "qualifying_1": "f1db-races-qualifying-1-results.csv",
            "qualifying_2": "f1db-races-qualifying-2-results.csv"}


def source_root(data_root):
    return Path(data_root) / "external" / "f1db"


def download(data_root, release=RELEASE, get=requests.get):
    """Fetch the release's CSV archive and checksums; keep it only when the SHA-256 matches."""
    directory = source_root(data_root) / "raw" / release
    directory.mkdir(parents=True, exist_ok=True)
    sums = get(URL.format(release=release, name="checksums_sha256.txt"), timeout=60)
    sums.raise_for_status()
    expected = next((line.split()[0] for line in sums.text.splitlines() if line.strip().endswith(ARCHIVE)), None)
    if expected is None:
        raise ValueError(f"{release}: no checksum for {ARCHIVE}")
    response = get(URL.format(release=release, name=ARCHIVE), timeout=300)
    response.raise_for_status()
    temporary = directory / (ARCHIVE + ".tmp")
    temporary.write_bytes(response.content)
    actual = checksum(temporary)
    if actual != expected:
        temporary.unlink()
        raise ValueError(f"{release}: SHA-256 {actual} does not match the release's {expected}")
    temporary.replace(directory / ARCHIVE)
    manifest = {"release": release, "url": URL.format(release=release, name=ARCHIVE), "licence": "CC BY 4.0",
                "files": {ARCHIVE: {"sha256": actual, "bytes": (directory / ARCHIVE).stat().st_size}},
                "fetched_at_utc": utcnow()}
    atomic_json(directory / "manifest.json", manifest)
    return manifest


def _plain(text):
    return "".join(c for c in unicodedata.normalize("NFKD", str(text).lower()) if c.isalpha())


def _csv(archive, name):
    with archive.open(name) as stream:
        return list(csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8")))


def _config(name):
    with open(CONFIG / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _ms(text):
    if not isinstance(text, str) or not text:
        return None
    minutes, seconds = text.split(":") if ":" in text else ("0", text)
    return round((int(minutes) * 60 + float(seconds)) * 1000)


def compared_session(season, round_):
    """The F1DB session the results source's one qualifying time belongs to: the grid session
    in 2003-2004, the Saturday run of the 2005 aggregate format, otherwise the main table."""
    if season in (2003, 2004):
        return "qualifying_2"
    if season == 2005 and round_ <= 6:
        return "qualifying_1"
    return "qualifying"


def driver_ids(drivers, results_source_drivers):
    """F1DB driver id -> the results source's driver id, by date of birth and family name;
    unmatched or ambiguous drivers are left out."""
    by_birth = {}
    for r in results_source_drivers.itertuples():
        by_birth.setdefault(str(r.dateOfBirth)[:10], set()).add((_plain(r.familyName), r.driverId))
    out = {}
    for d in drivers:
        last = _plain(d["lastName"])
        hits = {i for family, i in by_birth.get(d["dateOfBirth"], ()) if family == last or family in last or last in family}
        if len(hits) == 1:
            out[d["id"]] = hits.pop()
    return out


def format_of(formats, season, round_, session, segment):
    """The format row of a session and segment, or None when the season is not mapped."""
    for f in formats:
        if (int(f["season_from"]) <= season <= int(f["season_to"]) and f["session"] == session and f["segment"] == segment
                and (not f["round_from"] or int(f["round_from"]) <= round_ <= int(f["round_to"]))):
            return f
    return None


def qualifying_rows(archive, results_source_drivers, results_source_qualifying, formats, resolutions):
    """One row per driver, event, session and segment from 1996, with both sources' values."""
    races = {r["id"]: (int(r["year"]), int(r["round"])) for r in _csv(archive, "f1db-races.csv")}
    ids = driver_ids(_csv(archive, "f1db-drivers.csv"), results_source_drivers)
    jolpica = {}
    for r in results_source_qualifying.itertuples():
        jolpica[(int(r.season), int(r.round), r.Driver_driverId)] = {s: _ms(getattr(r, s)) for s in ("Q1", "Q2", "Q3")}
    settled = {(int(r["season"]), int(r["round"]), r["driver_id"], r["session"], r["segment"]): r for r in resolutions}
    rows = []
    for session, name in SESSIONS.items():
        for r in _csv(archive, name):
            season, round_ = races[r["raceId"]]
            if season < FIRST_SEASON or (season, round_) in SEALED:
                continue
            if session == "qualifying" and season in (2003, 2004):
                continue  # the grid session, already in qualifying_2
            driver = ids.get(r["driverId"])
            segments = [("Q", r["timeMillis"], "Q1")] if season <= 2005 else [
                (s, r[f"{s.lower()}Millis"], s) for s in ("Q1", "Q2", "Q3")]
            for segment, value, jolpica_segment in segments:
                f1db_ms = int(value) if value else None
                if f1db_ms is None:
                    continue
                other = (jolpica.get((season, round_, driver), {}).get(jolpica_segment)
                         if session == compared_session(season, round_) else None)
                fix = settled.get((season, round_, driver, session, segment))
                if other is None:
                    check, use = "f1db only", f1db_ms
                elif abs(other - f1db_ms) <= 1:
                    check, use = "agree", f1db_ms
                elif fix is not None:
                    check, use = f"settled: {fix['basis']}", int(fix["chosen_ms"]) if fix["chosen_ms"] else None
                else:
                    check, use = "differ", None
                fmt = format_of(formats, season, round_, session, segment)
                rows.append({
                    "season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "session": session,
                    "segment": segment, "driver_id": driver, "f1db_driver_id": r["driverId"],
                    "car_number": r["driverNumber"], "f1db_constructor_id": r["constructorId"],
                    "f1db_ms": f1db_ms, "results_source_ms": other, "time_ms": use, "check": check,
                    "fuel": fmt["fuel"] if fmt else None, "fuel_basis": fmt["basis"] if fmt else None,
                    "comparable": bool(fmt and fmt["eligible"] == "yes" and use is not None and driver is not None),
                })
    return pd.DataFrame(rows).sort_values(["season", "round", "session", "segment", "time_ms"]).reset_index(drop=True)


def build_tables(data_root, release=RELEASE):
    root = source_root(data_root)
    path = root / "raw" / release / ARCHIVE
    manifest = json.loads((root / "raw" / release / "manifest.json").read_text(encoding="utf-8"))
    if checksum(path) != manifest["files"][ARCHIVE]["sha256"]:
        raise ValueError(f"{path}: SHA-256 does not match its manifest")
    tables = Path(data_root) / "external" / "jolpica" / "tables"
    with zipfile.ZipFile(path) as archive:
        frame = qualifying_rows(archive, pd.read_parquet(tables / "drivers.parquet"),
                                pd.read_parquet(tables / "qualifying.parquet"),
                                _config("formats.csv"), _config("resolutions.csv"))
    info = write_table(frame, root / "tables" / "qualifying_times.parquet", {"f1db_release": release})
    atomic_json(root / "tables" / "manifest.json", {"release": release, "built_at_utc": utcnow(),
                                                    "files": {"qualifying_times": info}})
    return info


def register(commands, common):
    parser = commands.add_parser("f1db", parents=[common], help="F1DB releases (CC BY 4.0): qualifying times",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["download", "tables", "report", "verify"])
    parser.add_argument("--release", default=RELEASE)
    parser.set_defaults(handler=run)


def run(args):
    if args.command in ("report", "verify"):
        from . import audit
        return audit.run_source("f1db", args.data_root, args.command)
    if args.command == "download":
        print(json.dumps(download(args.data_root, args.release), indent=2), flush=True)
        return 0
    info = build_tables(args.data_root, args.release)
    print(json.dumps({"qualifying_times": {k: info[k] for k in ("rows", "sha256")}}, indent=2), flush=True)
    return 0
