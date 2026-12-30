"""F1DB (https://github.com/f1db/f1db, CC BY 4.0): pinned releases and the tables built from them.

    data/external/f1db/
      raw/<release>/f1db-csv.zip        the release archive, unchanged
      raw/<release>/manifest.json       release, URL, SHA-256 (checked against the release's checksums)
      tables/qualifying_times.parquet   one row per driver, event, session and segment, 1996 onward
      tables/qualifying_times_early.parquet   one row per driver and Grand Prix, 1950-1995: the best qualifying time
      tables/pit_stops.parquet          every pit stop from 1996 (lap, pit-lane time), next to the results source's
      tables/pit_stop_events.parquet    one row per Grand Prix: where its stops come from (`none` = unknown)
      tables/race_results.parquet       every car's result in every Grand Prix and sprint, to compare the results source with
      tables/manifest.json

    f1data f1db update                            the newest release, its tables, new retirement causes and circuit facts
    f1data f1db download [--release v2025.24.2]
    f1data f1db tables [--release v2025.24.2]     (default: the newest release downloaded)
    f1data f1db drawings [--release v2026.22.0]   circuit layout drawings for the web (frontend/public/circuits/f1db/)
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

from . import sealed
from .paths import repository_root
from .storage import atomic_json, checksum, utcnow, write_table

RELEASE = "v2026.22.0"
# Releases allowed while rounds are sealed. v2025.24.2 holds no 2026 race. From v2026.22.0 (owner, 2026-12-06)
# a release may hold sealed rounds: they are dropped by event before any row is used (SEALED below), so no table built
# here carries them, and the predictor never reads F1DB. Add a release only after comparing it with the current one.
ALLOWED_RELEASES = {"v2025.24.2", "v2026.22.0"}
URL = "https://github.com/f1db/f1db/releases/download/{release}/{name}"
ARCHIVE = "f1db-csv.zip"
FIRST_SEASON = 1996
CONFIG = Path(__file__).parent / "config" / "qualifying"
SEALED = frozenset((int(r[:4]), int(r[5:])) for r in sealed.ROUNDS)
SESSIONS = {"qualifying": "f1db-races-qualifying-results.csv",
            "qualifying_1": "f1db-races-qualifying-1-results.csv",
            "qualifying_2": "f1db-races-qualifying-2-results.csv"}


def source_root(data_root):
    return Path(data_root) / "external" / "f1db"


def _closed(data_root):
    """The sealed rounds no table of this data root may hold: none in a folder kept for them."""
    return frozenset((int(r[:4]), int(r[5:])) for r in sealed.refused(data_root))


def _allowed(release, data_root):
    if sealed.refused(data_root) and release not in ALLOWED_RELEASES:
        raise ValueError(f"{release} is not an allowed release while rounds are sealed: {sorted(ALLOWED_RELEASES)}")


def current(data_root):
    """The newest release downloaded into the archive."""
    folders = (source_root(data_root) / "raw").glob("v*/manifest.json")
    versions = [p.parent.name for p in folders]
    return max(versions, key=lambda v: [int(x) for x in v[1:].split(".")]) if versions else RELEASE


def download(data_root, release=RELEASE, get=requests.get):
    """Fetch the release's CSV archive and checksums; keep it only when the SHA-256 matches."""
    _allowed(release, data_root)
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


def decide(f1db_ms, other, fix):
    """(check, time to use) for one driver, session and segment. A resolution applies only while
    both sources still hold the times it reviewed; otherwise the pair is flagged for review.
    A time only the results source holds is kept but not used unless a resolution chooses it."""
    if fix is not None:
        reviewed = (int(fix["f1db_ms"]) if fix.get("f1db_ms") else None, int(fix["jolpica_ms"]) if fix.get("jolpica_ms") else None)
        if reviewed != (f1db_ms, other):
            return "review: the reviewed times changed", None
        return f"settled: {fix['basis']}", int(fix["chosen_ms"]) if fix["chosen_ms"] else None
    if f1db_ms is None:
        return "results source only", None
    if other is None:
        return "f1db only", f1db_ms
    if abs(other - f1db_ms) <= 1:
        return "agree", f1db_ms
    return "differ", None


def qualifying_rows(archive, results_source_drivers, results_source_qualifying, formats, resolutions, closed=SEALED):
    """One row per driver, event, session and segment from 1996, with both sources' values."""
    races = {r["id"]: (int(r["year"]), int(r["round"])) for r in _csv(archive, "f1db-races.csv")}
    ids = driver_ids(_csv(archive, "f1db-drivers.csv"), results_source_drivers)
    jolpica = {}
    for r in results_source_qualifying.itertuples():
        jolpica[(int(r.season), int(r.round), r.Driver_driverId)] = (
            {s: _ms(getattr(r, s)) for s in ("Q1", "Q2", "Q3")}, str(r.number), r.Constructor_constructorId)
    settled = {(int(r["season"]), int(r["round"]), r["driver_id"], r["session"], r["segment"]): r for r in resolutions}
    rows = []
    seen = set()

    def row(season, round_, session, segment, driver, f1db_driver, number, constructor, f1db_ms, other):
        check, use = decide(f1db_ms, other, settled.get((season, round_, driver, session, segment)))
        fmt = format_of(formats, season, round_, session, segment)
        seen.add((season, round_, driver, session, segment))
        rows.append({
            "season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "session": session,
            "segment": segment, "driver_id": driver, "f1db_driver_id": f1db_driver, "car_number": number,
            "constructor_id": constructor, "f1db_ms": f1db_ms, "results_source_ms": other, "time_ms": use,
            "check": check, "fuel": fmt["fuel"] if fmt else None, "fuel_basis": fmt["basis"] if fmt else None,
            "comparable": bool(fmt and fmt["eligible"] == "yes" and use is not None and driver is not None),
        })

    for session, name in SESSIONS.items():
        for r in _csv(archive, name):
            season, round_ = races[r["raceId"]]
            if season < FIRST_SEASON or (season, round_) in closed:
                continue
            if session == "qualifying" and season in (2003, 2004):
                continue  # the grid session, already in qualifying_2
            driver = ids.get(r["driverId"])
            segments = [("Q", r["timeMillis"], "Q1")] if season <= 2005 else [
                (s, r[f"{s.lower()}Millis"], s) for s in ("Q1", "Q2", "Q3")]
            for segment, value, jolpica_segment in segments:
                f1db_ms = int(value) if value else None
                other = (jolpica.get((season, round_, driver), ({}, None, None))[0].get(jolpica_segment)
                         if session == compared_session(season, round_) else None)
                if f1db_ms is None and other is None:
                    continue
                row(season, round_, session, segment, driver, r["driverId"], r["driverNumber"], r["constructorId"],
                    f1db_ms, other)
    # times only the results source holds, in the seasons the release covers
    last = max(s for s, r in races.values() if (s, r) not in closed)
    for (season, round_, driver), (times, number, constructor) in jolpica.items():
        if not FIRST_SEASON <= season <= last or (season, round_) in closed:
            continue
        session = compared_session(season, round_)
        for segment, jolpica_segment in ([("Q", "Q1")] if season <= 2005 else [(s, s) for s in ("Q1", "Q2", "Q3")]):
            if times.get(jolpica_segment) is not None and (season, round_, driver, session, segment) not in seen:
                row(season, round_, session, segment, driver, None, number, constructor, None, times[jolpica_segment])
    return pd.DataFrame(rows).sort_values(["season", "round", "session", "segment", "time_ms"]).reset_index(drop=True)


def early_qualifying_rows(archive, results_source_drivers, results_source_results):
    """One row per driver and Grand Prix of 1950-1995: the driver's best qualifying time of the weekend as F1DB records it
    (the official classification time, the best of every qualifying session). The Indianapolis 500 (1950-1960) is left out:
    other cars, run to other rules. Drivers are the results source's ids (as in `qualifying_rows`); a constructor is the
    results source's id of the same car in that race, else the one the F1DB constructor most often maps to, else F1DB's
    own id prefixed `f1db:`. The entrant is the team that entered the car that round (F1DB's season entries), so works and
    privately entered cars of one constructor can be told apart; None when F1DB lists no entry for that round. Times F1DB
    does not hold are left out."""
    races = {r["id"]: (int(r["year"]), int(r["round"]), r["grandPrixId"]) for r in _csv(archive, "f1db-races.csv")}
    entrant = {}
    for e in _csv(archive, "f1db-seasons-entrants-drivers.csv"):
        if int(e["year"]) < FIRST_SEASON and e.get("testDriver", "false").lower() != "true":
            for rnd in (e["rounds"] or "").split(";"):
                if rnd:
                    entrant[(int(e["year"]), int(rnd), e["driverId"], e["constructorId"])] = e["entrantId"]
    ids = driver_ids(_csv(archive, "f1db-drivers.csv"), results_source_drivers)
    car = {(int(r.season), int(r.round), r.Driver_driverId): r.Constructor_constructorId for r in results_source_results.itertuples()}
    seen_as = {}
    rows = []
    for r in _csv(archive, "f1db-races-qualifying-results.csv"):
        season, round_, grand_prix = races[r["raceId"]]
        if season >= FIRST_SEASON or grand_prix == "indianapolis" or not r["timeMillis"]:
            continue
        driver = ids.get(r["driverId"])
        jolpica = car.get((season, round_, driver))
        if jolpica:
            seen_as.setdefault(r["constructorId"], {}).setdefault(jolpica, 0)
            seen_as[r["constructorId"]][jolpica] += 1
        rows.append({"season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "driver_id": driver,
                     "f1db_driver_id": r["driverId"], "f1db_constructor_id": r["constructorId"], "constructor_id": jolpica,
                     "entrant_id": entrant.get((season, round_, r["driverId"], r["constructorId"])), "time_ms": int(r["timeMillis"])})
    for row in rows:
        if row["constructor_id"] is None:
            options = seen_as.get(row["f1db_constructor_id"])
            row["constructor_id"] = max(options, key=options.get) if options else "f1db:" + row["f1db_constructor_id"]
    return pd.DataFrame(rows).sort_values(["season", "round", "time_ms"]).reset_index(drop=True)


def pit_stop_rows(archive, results_source_drivers, results_source_pitstops, closed=SEALED):
    """Every pit stop F1DB records from 1996 (lap and pit-lane time), next to the results source's
    own record (which starts in 2011), and one row per Grand Prix saying where its stops come from.
    An event without any recorded stop has coverage `none`: a driver's missing stop there is unknown,
    not proof that he stayed out."""
    races = {r["id"]: (int(r["year"]), int(r["round"])) for r in _csv(archive, "f1db-races.csv")}
    ids = driver_ids(_csv(archive, "f1db-drivers.csv"), results_source_drivers)
    jolpica = {}
    for r in results_source_pitstops.itertuples():
        duration = None if pd.isna(r.duration) or str(r.duration) in ("None", "nan", "<NA>") else _ms(str(r.duration))
        jolpica[(int(r.season), int(r.round), r.driverId, int(r.stop))] = (int(r.lap), duration)
    first_results_season = min((k[0] for k in jolpica), default=None)
    stops, seen = [], set()
    for r in _csv(archive, "f1db-races-pit-stops.csv"):
        season, round_ = races[r["raceId"]]
        if season < FIRST_SEASON or (season, round_) in closed:
            continue
        driver, stop = ids.get(r["driverId"]), int(r["stop"])
        lap, duration = int(r["lap"]), int(r["timeMillis"]) if r["timeMillis"] else None
        other = jolpica.get((season, round_, driver, stop))
        seen.add((season, round_, driver, stop))
        if first_results_season is None or season < first_results_season:
            check = "f1db only (no results-source record before %s)" % first_results_season
        elif other is None:
            check = "f1db only"
        elif other[0] != lap:
            check = "lap differs"
        elif duration is not None and other[1] is not None and abs(other[1] - duration) > 1:
            check = "time differs"
        else:
            check = "agree"
        stops.append({"season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "driver_id": driver,
                      "f1db_driver_id": r["driverId"], "car_number": r["driverNumber"], "constructor_id": r["constructorId"],
                      "stop": stop, "lap": lap, "pit_lane_ms": duration,
                      "results_source_lap": other[0] if other else None,
                      "results_source_pit_lane_ms": other[1] if other else None, "check": check, "source": "f1db"})
    last = max(s for s, r in races.values() if (s, r) not in closed)
    for (season, round_, driver, stop), (lap, duration) in jolpica.items():
        if FIRST_SEASON <= season <= last and (season, round_) not in closed and (season, round_, driver, stop) not in seen:
            stops.append({"season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "driver_id": driver,
                          "f1db_driver_id": None, "car_number": None, "constructor_id": None, "stop": stop, "lap": lap,
                          "pit_lane_ms": None, "results_source_lap": lap, "results_source_pit_lane_ms": duration,
                          "check": "results source only", "source": "results source"})
    frame = pd.DataFrame(stops).sort_values(["season", "round", "driver_id", "stop"], na_position="last").reset_index(drop=True)
    events = []
    for season, round_ in sorted(v for v in races.values() if FIRST_SEASON <= v[0] <= last and v not in closed):
        here = frame[(frame.season == season) & (frame["round"] == round_)]
        f, j = int((here.source == "f1db").sum()), int(here.results_source_lap.notna().sum())
        events.append({"season": season, "round": round_, "event_key": f"{season}-{round_:02d}", "f1db_stops": f,
                       "results_source_stops": j,
                       "coverage": "f1db and results source" if f and j else "f1db" if f else "results source" if j else "none"})
    return frame, pd.DataFrame(events)


def race_result_rows(archive, results_source_drivers, closed=SEALED):
    """One row per driver and car of every Grand Prix and sprint, as the release says it. `driver_id` is the results source's
    id, None where the names or the dates of birth do not match; the car's number then tells who it is."""
    ids = driver_ids(_csv(archive, "f1db-drivers.csv"), results_source_drivers)
    number = lambda v: int(v) if v else None  # noqa: E731
    rows = [{"event_key": f"{int(r['year'])}-{int(r['round']):02d}", "session": session, "driver_id": ids.get(r["driverId"]),
             "f1db_driver_id": r["driverId"], "car_number": r["driverNumber"], "position": number(r["positionNumber"]),
             "position_text": r["positionText"], "laps": number(r["laps"]), "points": float(r["points"] or 0),
             "reason": r["reasonRetired"] or None}
            for session, name in RESULTS.items() for r in _csv(archive, name)
            if (int(r["year"]), int(r["round"])) not in closed]
    frame = pd.DataFrame(rows)
    return frame.astype({"position": "Int64", "laps": "Int64"}).sort_values(["event_key", "session"], kind="stable").reset_index(drop=True)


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
                                _config("formats.csv"), _config("resolutions.csv"), _closed(data_root))
        early = early_qualifying_rows(archive, pd.read_parquet(tables / "drivers.parquet"), pd.read_parquet(tables / "results.parquet"))
        stops, events = pit_stop_rows(archive, pd.read_parquet(tables / "drivers.parquet"),
                                      pd.read_parquet(tables / "pitstops.parquet"), _closed(data_root))
        results = race_result_rows(archive, pd.read_parquet(tables / "drivers.parquet"), _closed(data_root))
    meta = {"f1db_release": release}
    files = {"qualifying_times": write_table(frame, root / "tables" / "qualifying_times.parquet", meta),
             "qualifying_times_early": write_table(early, root / "tables" / "qualifying_times_early.parquet", meta),
             "pit_stops": write_table(stops, root / "tables" / "pit_stops.parquet", meta),
             "pit_stop_events": write_table(events, root / "tables" / "pit_stop_events.parquet", meta),
             "race_results": write_table(results, root / "tables" / "race_results.parquet", meta)}
    atomic_json(root / "tables" / "manifest.json", {"release": release, "built_at_utc": utcnow(), "files": files})
    return files


RETIREMENTS = CONFIG.parent / "retirements" / "retirements.csv"
RESULTS = {"race": "f1db-races-race-results.csv", "sprint": "f1db-races-sprint-race-results.csv"}


def retirement_rows(archive, closed=SEALED):
    """Why each car stopped in a race or sprint from 2018 (config/retirements), as the release says it."""
    return [{"season": r["year"], "round": r["round"], "session": session, "driver_number": r["driverNumber"],
             "f1db_driver": r["driverId"], "position_text": r["positionText"], "laps": r["laps"], "reason": r["reasonRetired"]}
            for session, name in RESULTS.items() for r in _csv(archive, name)
            if int(r["year"]) >= 2018 and r["reasonRetired"] and (int(r["year"]), int(r["round"])) not in closed]


def add_retirements(data_root, release, path=RETIREMENTS):
    """Adds the rows of the races and sprints the table has none of; returns those events. Rows already there stay
    as they are: some were corrected by hand."""
    with open(path, newline="", encoding="utf-8") as f:
        have = list(csv.DictReader(f))
    known = {(r["season"], r["round"], r["session"]) for r in have}
    with zipfile.ZipFile(source_root(data_root) / "raw" / release / ARCHIVE) as archive:
        new = [r for r in retirement_rows(archive, _closed(data_root)) if (r["season"], r["round"], r["session"]) not in known]
    if new:
        rows = sorted(have + new, key=lambda r: (int(r["season"]), int(r["round"]), r["session"], int(r["driver_number"])))
        with open(path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, list(have[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
    return sorted({f"{r['season']}-{int(r['round']):02d} {r['session']}" for r in new})


CIRCUIT_FACTS = CONFIG.parent / "history" / "circuit-facts.csv"


def circuit_fact_rows(archive, closed=SEALED):
    """Every championship race's circuit facts (config/history/circuit-facts.csv), as the release says them."""
    return [{"event_key": f"{int(r['year'])}-{int(r['round']):02d}", "date": r["date"], "f1db_circuit": r["circuitId"],
             "f1db_layout": r["circuitLayoutId"], "type": r["circuitType"].lower(),
             "direction": r["direction"].lower().replace("_", "-"), "length_km": r["courseLength"], "turns": r["turns"],
             "laps": r["laps"], "distance_km": r["distance"]}
            for r in _csv(archive, "f1db-races.csv") if (int(r["year"]), int(r["round"])) not in closed]


def add_circuit_facts(data_root, release, path=CIRCUIT_FACTS, today=None):
    """Adds the facts of the races held since; returns (those events, the earlier events the release tells otherwise,
    left as they are)."""
    today = today or utcnow()[:10]
    with open(path, newline="", encoding="utf-8") as f:
        have = {r["event_key"]: r for r in csv.DictReader(f)}
    with zipfile.ZipFile(source_root(data_root) / "raw" / release / ARCHIVE) as archive:
        rows = {r["event_key"]: r for r in circuit_fact_rows(archive, _closed(data_root)) if r["date"] <= today}
    new = [k for k in sorted(rows) if k not in have]
    if new:
        with open(path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, list(rows[new[0]]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(r for _, r in sorted((have | {k: rows[k] for k in new}).items()))
    return new, [k for k in sorted(rows) if k in have and have[k] != rows[k]]


def update(data_root, get=requests.get):
    """The newest release, its tables, and the retirement causes and circuit facts of new races. Nothing while rounds are
    sealed, except in a folder kept for them: a newer release holds them. Names the earlier events whose qualifying rows
    or circuit facts the release changed."""
    if sealed.refused(data_root):
        return {"skipped": "rounds are sealed"}
    found = get("https://api.github.com/repos/f1db/f1db/releases/latest", timeout=60)
    found.raise_for_status()
    release, before = found.json()["tag_name"], current(data_root)
    if release != before:
        download(data_root, release, get)
    path = source_root(data_root) / "tables" / "qualifying_times.parquet"
    old = pd.read_parquet(path) if path.is_file() else pd.DataFrame(columns=["event_key"])
    build_tables(data_root, release)
    new = pd.read_parquet(path)
    rows = lambda frame, key: (frame[frame.event_key == key].drop(columns="f1db_release", errors="ignore")  # noqa: E731
                               .astype(str).reset_index(drop=True))
    changed = [key for key in sorted(set(old.event_key)) if not rows(old, key).equals(rows(new, key))]
    facts, differ = add_circuit_facts(data_root, release)
    return {"release": release, "before": before, "new_events": sorted(set(new.event_key) - set(old.event_key)),
            "changed_events": changed, "retirement_causes_added": add_retirements(data_root, release),
            "circuit_facts_added": facts, "circuit_facts_differ": differ}


DRAWINGS = "src/assets/circuits/white/"


def drawings(release=RELEASE, get=requests.get):
    """F1DB's circuit layout drawings (one SVG per layout id, white stroke) of a pinned release, unchanged, into the
    site's static files, where they are served from: frontend/public/circuits/f1db/ with its SOURCE.md (CC BY 4.0)."""
    root = repository_root()
    if root is None:
        raise RuntimeError("the drawings go into the checkout's frontend; run from the repository")
    tree = get(f"https://api.github.com/repos/f1db/f1db/git/trees/{release}?recursive=1", timeout=60)
    tree.raise_for_status()
    tree = tree.json()
    if tree.get("truncated"):
        raise ValueError("the repository tree came back truncated")
    files = [t["path"] for t in tree["tree"] if t["path"].startswith(DRAWINGS) and t["path"].endswith(".svg")]
    if not files:
        raise ValueError(f"no circuit drawings in {release}")
    out = root / "frontend" / "public" / "circuits" / "f1db"
    out.mkdir(parents=True, exist_ok=True)
    for path in files:
        r = get(f"https://raw.githubusercontent.com/f1db/f1db/{release}/{path}", timeout=60)
        r.raise_for_status()
        (out / path.rsplit("/", 1)[-1]).write_text(r.text, encoding="utf-8", newline="")
    (out / "SOURCE.md").write_text(f"""# F1DB circuit layout drawings

One SVG per F1DB circuit layout id (`<circuit>-<n>`), white stroke on a 500 x 500 canvas, from F1DB {release}
(https://github.com/f1db/f1db, `src/assets/circuits/white`), licensed CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Unchanged copies; written by `f1data f1db drawings --release {release}`.
""", encoding="utf-8", newline="\n")
    return {"release": release, "drawings": len(files), "directory": str(out)}


def register(commands, common):
    parser = commands.add_parser("f1db", parents=[common], help="F1DB releases (CC BY 4.0): qualifying times and pit stops",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["update", "download", "tables", "drawings", "report", "verify"])
    parser.add_argument("--release", help=f"download, drawings: default {RELEASE}; tables: default the newest downloaded")
    parser.set_defaults(handler=run)


def run(args):
    if args.command in ("report", "verify"):
        from . import audit
        return audit.run_source("f1db", args.data_root, args.command)
    if args.command == "drawings":
        print(json.dumps(drawings(args.release or RELEASE), indent=2), flush=True)
        return 0
    if args.command == "download":
        print(json.dumps(download(args.data_root, args.release or RELEASE), indent=2), flush=True)
        return 0
    if args.command == "update":
        print(json.dumps(update(args.data_root), indent=2), flush=True)
        return 0
    files = build_tables(args.data_root, args.release or current(args.data_root))
    print(json.dumps({name: {k: info[k] for k in ("rows", "sha256")} for name, info in files.items()}, indent=2), flush=True)
    return 0
