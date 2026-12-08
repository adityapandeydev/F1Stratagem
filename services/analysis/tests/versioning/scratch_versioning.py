"""Versioning regression test on scratch databases (F21). Checks the PUBLISHED result, not the rebuild plan.

  (a) incremental rebuild after corrections (copy of the main database) == clean rebuild from the corrected data
      (every current output's fingerprint and every analysis table's rows, ids excluded; card input and content hashes)
  (b) one run carries an E15 comparison-window change through E17b -> E18 -> E20 (Belgium 2023 qualifying: one Q1 lap's tyre
      made unknown -> Q1 no longer uniform -> E15 has no window)
  (c) a round-15 race correction (2024-15) leaves earlier cards on their versions; new versions only where the inputs used changed
  (d) a filtered rebuild of older races works while later teammate-table outputs are missing
  (e) a second run computes nothing
  (f) the race-wide wet training label (teammate table) and the car-only race per-driver wet share keep their own definitions
      after a correction (Germany 2018: its wet-tyre laps lose their tyre age -> out of the final fit; the race stays wet)
  (g) a new calibration version reaches only events from its effective event: unit test calibration::tests
  (h) a year-end sweep makes final only the events it covered (partial boundary); a summer sweep marks them swept
  (i) a status-only change reaches the serving database (a local stand-in for the cloud copy) without recomputing anything
  (j) correcting an event that no season table uses (a mixed qualifying) leaves later season snapshots on their versions
  (k) a withdrawn card stays published as withdrawn, with the reasons of its team-events
  (l) a results-only correction (classification changed, laps unchanged) leaves the race's pace cards on their versions
  (m) a roster correction (a driver added to a weekend's race results) changes that weekend's race skill fit; the stored skills
      and the car-only adjustments stay identical everywhere, the car-only race card gets a new version and the car-only
      qualifying card keeps its version (a race result never changes a qualifying figure)
  (n) the launch baseline refuses while another connection holds the generate lock (nothing deleted), then runs
  (o) a cloud copy waits while another copy holds the copy lock (the serving database untouched), then lands in full
  `--locks` runs only (n) and (o) (a few minutes).

Corrections go into an OVERLAY archive (junctions to the real archive; only corrected session files are copied); the real
archive and the main database are never written. Needs DATABASE_URL (main, local), the analysis binary built (release), the
f1-intelligence venv (pyarrow). usage: python -I scratch_versioning.py [--keep]
"""
import hashlib, json, os, shutil, stat, subprocess, sys, tempfile, time, urllib.parse
from pathlib import Path

import _winapi
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

REPO = Path(__file__).resolve().parents[4]
BIN = REPO / "services/analysis/target/release/analysis.exe"
PSQL = Path("C:/Program Files/PostgreSQL/18/bin")
DATA = REPO / "data"
HISTORY = REPO / "packages/f1data/src/f1data/config/history"
MAIN_URL = os.environ["DATABASE_URL"]
KEEP = "--keep" in sys.argv
FAIL = []


def check(ok, what):
    print(("  PASS " if ok else "  FAIL ") + what, flush=True)
    if not ok:
        FAIL.append(what)


def url_for(db):
    u = urllib.parse.urlsplit(MAIN_URL)
    return urllib.parse.urlunsplit(u._replace(path="/" + db))


def psql(url, sql, *extra):
    r = subprocess.run([str(PSQL / "psql.exe"), url, "-v", "ON_ERROR_STOP=1", "-At", "-F", "\t", "-c", sql, *extra], capture_output=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError(r.stderr.strip().replace(MAIN_URL, "<db>"))
    return [l.split("\t") for l in r.stdout.splitlines() if l]


def analysis(db, *args, root=None, serving=None):
    """Run the binary on a scratch database. The cloud copy target is always a local scratch database (or none)."""
    env = dict(os.environ, DATABASE_URL=url_for(db), F1DATA_HISTORY=str(HISTORY), NEON_SYNC_SOURCE_DB=db if serving else "never-sync",
               NEON_DATABASE_URL=url_for(serving) if serving else "")
    if root:
        env["F1_DATA_ROOT"] = str(root)
    t = time.time()
    r = subprocess.run([str(BIN), *args, *(["--no-cloud-sync"] if args[0] == "generate" and "--preview" not in args else [])],
                       capture_output=True, encoding="utf-8", errors="replace", env=env)
    if r.returncode:
        raise RuntimeError(f"analysis {' '.join(args)} failed:\n{r.stderr[-3000:]}")
    return r.stdout, time.time() - t


def to_compute(db, root):
    out, _ = analysis(db, "generate", "--preview", root=root)
    return int([l for l in out.splitlines() if l.startswith("to compute")][0].split(":")[1])


# ---------- overlay archive ----------
def junction(target, link):
    _winapi.CreateJunction(str(target), str(link))


def is_junction(p):
    try:
        return os.lstat(p).st_reparse_tag == stat.IO_REPARSE_TAG_MOUNT_POINT
    except OSError:
        return False


def unlink_tree(path):
    """Delete the overlay's own folders and files; a link is removed as a link and never entered."""
    for e in os.scandir(path):
        p = Path(e.path)
        if is_junction(p):
            os.rmdir(p)
        elif e.is_dir(follow_symlinks=False):
            unlink_tree(p)
            os.rmdir(p)
        else:
            os.chmod(p, 0o666)
            os.unlink(p)


def remove_overlay(root):
    if root.exists():
        unlink_tree(root)
        os.rmdir(root)


def materialize(root, rel):
    """Make one archive file a real copy in the overlay: every folder on its path becomes real, with links to its other
    entries (files copied)."""
    parts = Path(rel).parts
    cur, src = root, DATA
    for part in parts[:-1]:
        cur, src = cur / part, src / part
        if is_junction(cur):
            os.rmdir(cur)
            cur.mkdir()
            for e in src.iterdir():
                if e.is_dir():
                    junction(e, cur / e.name)
                else:
                    shutil.copy2(e, cur / e.name)
    target = root / rel
    if is_junction(target.parent):
        raise RuntimeError(f"{target.parent} still a link")
    if not target.exists():
        shutil.copy2(DATA / rel, target)
    return target


def overlay(root, corrected):
    """Every top-level entry and every session as a junction, except the corrected sessions (real folders, files copied)."""
    root.mkdir(parents=True)
    for e in DATA.iterdir():
        if e.name == "sessions":
            continue
        if e.is_dir():
            junction(e, root / e.name)
        else:
            shutil.copy2(e, root / e.name)
    for year in (DATA / "sessions").iterdir():
        (root / "sessions" / year.name).mkdir(parents=True)
        for s in year.iterdir():
            if s.name in corrected:
                (root / "sessions" / year.name / s.name).mkdir()
                for e in s.iterdir():
                    if e.name in ("normalized", "manifest.json"):
                        shutil.copytree(e, root / "sessions" / year.name / s.name / e.name) if e.is_dir() else shutil.copy2(e, root / "sessions" / year.name / s.name / e.name)
                    else:
                        junction(e, root / "sessions" / year.name / s.name / e.name)
            else:
                junction(s, root / "sessions" / year.name / s.name)


def rewrite_laps(root, sid, change):
    d = root / "sessions" / sid[:4] / sid
    f = d / "normalized/laps.parquet"
    t = change(pq.read_table(f))
    os.chmod(f, 0o666)
    pq.write_table(t, f)
    m = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
    m["files"]["normalized/laps.parquet"]["sha256"] = hashlib.sha256(f.read_bytes()).hexdigest()
    os.chmod(d / "manifest.json", 0o666)
    (d / "manifest.json").write_text(json.dumps(m, indent=2), encoding="utf-8")


def unknown_first_q1_lap(t):
    """Belgium 2023 qualifying: the session's first completed lap gets an unknown tyre (Q1 no longer uniform)."""
    tm = t.column("Time").cast(pa.int64())
    i = pc.index(tm, pc.min(pc.drop_null(tm))).as_py()
    comp = t.column("Compound").to_pylist()
    comp[i] = "UNKNOWN"
    return t.set_column(t.schema.get_field_index("Compound"), "Compound", pa.array(comp, type=t.schema.field("Compound").type))


def slower_stint(t):
    """2024-15 race: one driver's laps 25-35 recorded 0.8 s slower."""
    drv = t.column("Driver").to_pylist(); lapn = t.column("LapNumber").to_pylist()
    first = sorted(set(d for d in drv if d))[0]
    lt = t.column("LapTime").cast(pa.int64()).to_pylist()
    new = [x + 800_000_000 if (x is not None and d == first and n is not None and 25 <= n <= 35) else x for x, d, n in zip(lt, drv, lapn)]
    return t.set_column(t.schema.get_field_index("LapTime"), "LapTime", pa.array(new, type=pa.int64()).cast(t.schema.field("LapTime").type))


def results_reclassified(t):
    """2024-15 race: the first two classified positions swapped (a post-race penalty); laps untouched."""
    col = "Position" if "Position" in t.schema.names else "ClassifiedPosition"
    v = t.column(col).to_pylist()
    v[0], v[1] = v[1], v[0]
    return t.set_column(t.schema.get_field_index(col), col, pa.array(v, type=t.schema.field(col).type))


def rewrite_file(root, sid, rel, change):
    d = root / "sessions" / sid[:4] / sid
    f = d / rel
    t = change(pq.read_table(f))
    os.chmod(f, 0o666)
    pq.write_table(t, f)
    m = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
    m["files"][rel]["sha256"] = hashlib.sha256(f.read_bytes()).hexdigest()
    os.chmod(d / "manifest.json", 0o666)
    (d / "manifest.json").write_text(json.dumps(m, indent=2), encoding="utf-8")


def add_entrant(t):
    """2024 Monaco: one more race entry, de Vries (last compared with a teammate in 2023), withdrawn and scoreless."""
    d = t.to_pylist()
    row = dict(next(x for x in d if str(x["season"]) == "2024" and str(x["round"]) == "8"))
    row.update({"Driver_driverId": "de_vries", "Driver_code": "DEV", "Driver_familyName": "de Vries", "Driver_givenName": "Nyck",
                "Driver_permanentNumber": "21", "number": "21", "points": "0", "position": "21", "positionText": "W", "status": "Withdrawn",
                "grid": "0", "laps": "0", "Time_millis": None, "Time_time": None})
    return pa.Table.from_pylist(d + [row], schema=t.schema)


AGREEMENT = """select
  (select count(*) from analysis.driver_skills_current s join analysis.car_race_pace_drivers_current d on d.event_key = s.event_key
     and d.driver_id = s.driver_id where s.kind = 'race' and d.wet_share = 0 and (s.skill_pct <> d.skill_term or s.skill_sd_pct <> d.dry_skill_sd)),
  (select count(*) from analysis.driver_skills_current s join analysis.car_quali_drivers_current q on q.event_key = s.event_key
     and q.driver_id = s.driver_id and q.session = 'qualifying' join analysis.car_quali_pace_current c on c.event_key = q.event_key
     and c.session = q.session and c.team_id = q.team_id and c.class = 'dry'
     where s.kind = 'qualifying' and (s.skill_pct <> q.skill_term or s.skill_sd_pct <> q.skill_sd))"""


def wet_laps_without_tyre_age(t):
    """Germany 2018 race: the intermediate/wet-tyre laps lose their recorded tyre age. They still pass the lap rules (the
    race-wide training label stays wet) but cannot enter the final pace fit (no tyre age): the per-driver wet share becomes 0."""
    comp = t.column("Compound").to_pylist()
    life = t.column("TyreLife").to_pylist()
    new = [None if c in ("INTERMEDIATE", "WET") else x for x, c in zip(life, comp)]
    return t.set_column(t.schema.get_field_index("TyreLife"), "TyreLife", pa.array(new, type=t.schema.field("TyreLife").type))


# ---------- comparison of two databases ----------
def snapshot(db):
    """Everything published: current outputs' fingerprints and every analysis table's current rows (ids excluded)."""
    url = url_for(db)
    snap = {"outputs": sorted(tuple(r) for r in psql(url, "select kind, scope_key, as_of_event, fingerprint from analysis.outputs where current"))}
    tables = [r[0] for r in psql(url, "select table_name from information_schema.columns where table_schema = 'analysis' and column_name = 'output_id' "
                                      "and table_name not in ('card_versions') and table_name in (select table_name from information_schema.tables "
                                      "where table_schema = 'analysis' and table_type = 'BASE TABLE') group by table_name order by 1")]
    for t in tables:
        cols = [r[0] for r in psql(url, f"select column_name from information_schema.columns where table_schema = 'analysis' and table_name = '{t}' "
                                        f"and column_name not in ('output_id', 'version') order by ordinal_position")]
        sel = ", ".join(f"t.{c}::text" for c in cols)
        rows = psql(url, f"select o.kind, o.scope_key, {sel} from analysis.{t} t join analysis.outputs o on o.id = t.output_id where o.current")
        snap[t] = sorted(tuple(r) for r in rows)
    return snap


def cards(db):
    """(measure, card key) -> (version, input hash, event key, withdrawn) of the published cards."""
    return {(r[0], r[1]): (int(r[2]), r[3], r[4], r[5] == "t")
            for r in psql(url_for(db), "select measure, card_key, version, input_hash, event_key, withdrawn from analysis.cards_current")}


def run(db, root, label):
    out, secs = analysis(db, "generate", root=root)
    print(f"  {label}: {out.strip().splitlines()[-1]} ({secs:.0f} s)", flush=True)
    job = int(psql(url_for(db), "select max(id) from analysis.jobs")[0][0])
    made = psql(url_for(db), f"select kind, count(*), min(scope_key), max(scope_key) from analysis.outputs where job_id = {job} group by 1 order by 1")
    print("    recomputed: " + "; ".join(f"{k} {n} ({a}..{z})" for k, n, a, z in made), flush=True)
    return job


def versions_follow_inputs(before, after, label):
    """A card's version changes exactly when its input hash changes."""
    common = [k for k in after if k in before]
    wrong = [k for k in common if (after[k][0] != before[k][0]) != (after[k][1] != before[k][1])]
    changed = [k for k in common if after[k][1] != before[k][1]]
    check(not wrong, f"{label}: versions changed exactly where inputs changed ({len(changed)} changed of {len(common)}, {len(wrong)} inconsistent)")
    return changed


GENERATE_LOCK, CLOUD_LOCK = 0x0F1A0001, 0x0F1A0003  # pipeline::run::GENERATE_LOCK, cloud::CLOUD_LOCK


def hold_lock(db, key, seconds):
    """Another connection holding an advisory lock for a while."""
    return subprocess.Popen([str(PSQL / "psql.exe"), url_for(db), "-At", "-c", f"select pg_advisory_lock({key})", "-c", f"select pg_sleep({seconds})"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def env_for(db, serving):
    return dict(os.environ, DATABASE_URL=url_for(db), F1DATA_HISTORY=str(HISTORY), NEON_SYNC_SOURCE_DB=db, NEON_DATABASE_URL=url_for(serving))


def lock_tests():
    names = {"l": "f1stratagem_scratch_lock", "src": "f1stratagem_scratch_copysrc", "srv": "f1stratagem_scratch_copysrv"}
    for db in names.values():
        psql(MAIN_URL, f"drop database if exists {db} with (force)")
    try:
        # (n) baseline vs a running generate
        main_db = urllib.parse.urlsplit(MAIN_URL).path.lstrip("/")
        psql(MAIN_URL, f"create database {names['l']} template {main_db}")
        L = url_for(names["l"])
        analysis(names["l"], "db-migrate")
        before = psql(L, "select count(*) from analysis.outputs")[0][0]
        holder = hold_lock(names["l"], GENERATE_LOCK, 20)
        time.sleep(3)
        r1 = subprocess.run([str(BIN), "launch-baseline", "--confirm-launch", "--no-cloud-sync"], capture_output=True, encoding="utf-8", errors="replace",
                            env=dict(os.environ, DATABASE_URL=L, NEON_SYNC_SOURCE_DB="never"))
        mid = psql(L, "select count(*) from analysis.outputs")[0][0]
        check(r1.returncode != 0 and "another generate job is running" in r1.stderr and mid == before,
              f"(n) baseline refused while the generate lock is held (outputs {before} -> {mid})")
        holder.wait()
        r2 = subprocess.run([str(BIN), "launch-baseline", "--confirm-launch", "--no-cloud-sync"], capture_output=True, encoding="utf-8", errors="replace",
                            env=dict(os.environ, DATABASE_URL=L, NEON_SYNC_SOURCE_DB="never"))
        live = psql(L, "select count(*) from analysis.site_state")[0][0]
        check(r2.returncode == 0 and live == "1", f"(n) baseline runs once the lock is free ({r2.stdout.strip()})")
        # (o) a copy waits for the copy in progress
        psql(MAIN_URL, f"create database {names['src']}")
        psql(MAIN_URL, f"create database {names['srv']}")
        subprocess.run([str(BIN), "db-migrate"], check=True, capture_output=True, env=env_for(names["src"], names["srv"]))
        psql(url_for(names["src"]), "insert into analysis.data_sweeps (kind, season, through_event, note) values ('summer', 2030, '2030-10', 'copy marker')")
        holder = hold_lock(names["src"], CLOUD_LOCK, 15)
        time.sleep(3)
        copy = subprocess.Popen([str(BIN), "db-sync-cloud"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env_for(names["src"], names["srv"]))
        time.sleep(6)
        during = psql(url_for(names["srv"]), "select count(*) from information_schema.schemata where schema_name = 'analysis'")[0][0]
        check(copy.poll() is None and during == "0", f"(o) the second copy waits while another copy holds the lock (serving analysis schema present: {during})")
        holder.wait()
        out, err = copy.communicate(timeout=600)
        marker = psql(url_for(names["srv"]), "select count(*) from analysis.data_sweeps where note = 'copy marker'")[0][0]
        check(copy.returncode == 0 and marker == "1", f"(o) it then lands in full (serving has the newest rows: {marker})")
    finally:
        if not KEEP:
            for db in names.values():
                try:
                    psql(MAIN_URL, f"drop database if exists {db} with (force)")
                except Exception as e:
                    print("  cleanup:", e)


def main():
    if "--locks" in sys.argv:
        lock_tests()
        print("RESULT:", "ALL PASS" if not FAIL else f"{len(FAIL)} FAILED", flush=True)
        sys.exit(1 if FAIL else 0)
    work = Path(tempfile.mkdtemp(prefix="f21-versioning-"))
    root = work / "archive"
    dbs = {"a": "f1stratagem_scratch_a", "b": "f1stratagem_scratch_b", "c": "f1stratagem_scratch_c", "s": "f1stratagem_scratch_serving"}
    print("overlay archive:", root, flush=True)
    corrected = {"2023-13-4", "2024-15-5", "2018-11-5"}
    for sid in list(corrected):
        if not (DATA / "sessions" / sid[:4] / sid).is_dir():
            sys.exit(f"missing session {sid}")
    overlay(root, corrected)
    for db in dbs.values():
        psql(MAIN_URL, f"drop database if exists {db} with (force)")
    try:
        # A: a copy of the main database; same data through the overlay first -> nothing to compute
        dump = work / "main.dump"
        subprocess.run([str(PSQL / "pg_dump.exe"), "-Fc", "-f", str(dump), MAIN_URL], check=True, capture_output=True)
        psql(MAIN_URL, f"create database {dbs['a']}")
        subprocess.run([str(PSQL / "pg_restore.exe"), "--no-owner", "--no-privileges", "-d", url_for(dbs["a"]), str(dump)], check=True, capture_output=True)
        n0 = to_compute(dbs["a"], root)
        check(n0 == 0, f"copy + uncorrected overlay: nothing to compute ({n0})")
        A = url_for(dbs["a"])
        # (b) the E15 window change, alone in one run: reaches E17b, E18 and E20
        c0 = cards(dbs["a"])
        e15_before = psql(A, "select coalesce(comparison_window, ''), coalesce(unmeasured, '') from analysis.team_quali_sessions_current where event_key = '2023-13' and session = 'qualifying'")
        rewrite_laps(root, "2023-13-4", unknown_first_q1_lap)
        job = run(dbs["a"], root, "run 1 (Belgium 2023 qualifying tyre)")
        c1 = cards(dbs["a"])
        e15_after = psql(A, "select coalesce(comparison_window, ''), coalesce(unmeasured, '') from analysis.team_quali_sessions_current where event_key = '2023-13' and session = 'qualifying'")
        check(e15_before != e15_after and e15_after[0][0] == "", f"(b) E15 window of 2023-13 qualifying: {e15_before} -> {e15_after}")
        made = {r[0] for r in psql(A, f"select kind from analysis.outputs where job_id = {job} and scope_key in ('2023', '2023-13')")}
        for k in ("pace.team_qualifying", "pace.car_qualifying", "pace.combined", "tables.measurements"):
            check(k in made, f"(b) {k} 2023 recomputed in the same run")
        q4 = psql(A, "select count(*) filter (where unmeasured is null), count(*) from analysis.car_quali_pace_current where event_key = '2023-13' and session = 'qualifying'")[0]
        check(q4[0] == "0" and q4[1] != "0", f"(b) E17b 2023-13 qualifying follows the new window (measured {q4[0]} of {q4[1]} teams)")
        for m in ("2 team qualifying pace", "4 car-only qualifying pace", "6 combined car-only pace"):
            k = (m, "2023-13")
            check(k in c0 and k in c1 and c1[k][0] == c0[k][0] + 1, f"(b) card {m} 2023-13 revised ({c0.get(k, ('-',))[0]} -> {c1.get(k, ('missing',))[0]})")
        for m, code in (("2 team qualifying pace", "no_uniform_segment"), ("4 car-only qualifying pace", "no_common_segment")):
            k = (m, "2023-13")
            why = psql(A, f"select distinct code from analysis.measure_reasons_current where measure = '{m}' and event_key = '2023-13' and session = 'qualifying'")
            check(c1.get(k, (0, "", "", False))[3] and [code] in why, f"(k) card {m} 2023-13 published as withdrawn with reason {code} (withdrawn={c1.get(k, (0, '', '', None))[3]}, codes {why})")
        snaps = [k for k, v in c0.items() if k[0] == "2 team qualifying pace / season" and v[2].startswith("2023-") and v[2] >= "2023-13"]
        moved = [k for k in snaps if c1.get(k, (None,))[0] != c0[k][0]]
        check(snaps and not moved, f"(j) team qualifying season snapshots of 2023 from round 13 keep their versions ({len(snaps)} checked, {len(moved)} moved)")
        versions_follow_inputs(c0, c1, "(b)")
        # (l) a results-only correction of the 2024-15 race (classification swapped, laps untouched)
        rewrite_file(root, "2024-15-5", "normalized/results.parquet", results_reclassified)
        run(dbs["a"], root, "run 1b (2024 round-15 results only)")
        c1b = cards(dbs["a"])
        for m in ("1 team race pace", "3 car-only race pace", "5 combined team pace", "6 combined car-only pace"):
            k = (m, "2024-15")
            check(c1b.get(k, (None,))[0] == c1[k][0], f"(l) card {m} 2024-15 keeps its version after a results-only correction ({c1[k][0]} -> {c1b.get(k, (None,))[0]})")
        versions_follow_inputs(c1, c1b, "(l)")
        # (m) a roster correction: one more entrant in the 2024 Monaco results
        f = materialize(root, "external/jolpica/tables/results.parquet")
        os.chmod(f, 0o666)
        pq.write_table(add_entrant(pq.read_table(f)), f)
        run(dbs["a"], root, "run 1c (2024 Monaco roster)")
        c1c = cards(dbs["a"])
        roster = psql(A, "select count(*) from analysis.driver_skills_current where event_key = '2024-08' and driver_id = 'de_vries'")[0][0]
        # a race result never changes a qualifying figure: he joins the race fit only
        check(roster == "1", f"(m) de Vries is on the 2024 Monaco race roster only ({roster} rows)")
        k = ("3 car-only race pace", "2024-08")
        check(c1c.get(k, (None,))[0] == c1[k][0] + 1, f"(m) card 3 car-only race pace 2024-08 revised by the roster ({c1[k][0]} -> {c1c.get(k, (None,))[0]})")
        k = ("4 car-only qualifying pace", "2024-08")
        check(c1c.get(k, (None,))[0] == c1[k][0], f"(m) card 4 car-only qualifying pace 2024-08 keeps its version ({c1[k][0]} -> {c1c.get(k, (None,))[0]})")
        versions_follow_inputs(c1b, c1c, "(m)")
        bad = psql(A, AGREEMENT)[0]
        check(bad == ["0", "0"], f"(m) stored skills = car-only adjustments everywhere (race mismatches {bad[0]}, qualifying {bad[1]})")
        c1 = c1c
        # (c) the round-15 race correction, alone in one run
        rewrite_laps(root, "2024-15-5", slower_stint)
        run(dbs["a"], root, "run 2 (2024 round-15 race laps)")
        c2 = cards(dbs["a"])
        early = [k for k, v in c1.items() if v[2].startswith("2024-") and v[2] < "2024-15"]
        moved = [k for k in early if c2.get(k, (None,))[0] != c1[k][0]]
        check(early and not moved, f"(c) 2024 cards before round 15 (incl. season snapshots) keep their versions ({len(early)} checked, {len(moved)} moved)")
        for m in ("1 team race pace", "3 car-only race pace"):
            k = (m, "2024-15")
            check(c2.get(k, (0,))[0] == c1[k][0] + 1, f"(c) card {m} 2024-15 revised ({c1[k][0]} -> {c2.get(k, (None,))[0]})")
        changed = versions_follow_inputs(c1, c2, "(c)")
        by = {}
        for k in changed:
            by[k[0]] = by.get(k[0], 0) + 1
        print(f"  info: cards with changed inputs after the round-15 correction: {by}", flush=True)
        # (f) the wet-lap correction, alone in one run
        b8_before = psql(A, "select distinct fit_condition from analysis.teammate_race_gaps_current where event_key = '2018-11' and session = 'race'")
        rewrite_laps(root, "2018-11-5", wet_laps_without_tyre_age)
        run(dbs["a"], root, "run 3 (Germany 2018 wet laps)")
        c3 = cards(dbs["a"])
        versions_follow_inputs(c2, c3, "(f)")
        b8_after = psql(A, "select distinct fit_condition from analysis.teammate_race_gaps_current where event_key = '2018-11' and session = 'race'")
        wet = psql(A, "select coalesce(sum(wet_laps), 0) from analysis.race_pace_drivers_current where event_key = '2018-11'")[0][0]
        share = psql(A, "select coalesce(max(wet_share), 0) from analysis.car_race_pace_drivers_current where event_key = '2018-11'")[0][0]
        check(b8_before == b8_after and ["wet or mixed"] in b8_after, f"(f) race-wide training label of 2018-11 unchanged ({b8_before} -> {b8_after})")
        check(wet == "0" and float(share) == 0.0, f"(f) final-fit wet laps of 2018-11 now {wet}, car-only wet share {share}")
        # (e) second run
        n2 = to_compute(dbs["a"], root)
        check(n2 == 0, f"(e) second run computes nothing ({n2})")
        # (h) + (i) sweeps: explicit boundaries, status-only change reaches the serving database without recomputing
        psql(MAIN_URL, f"create database {dbs['s']}")
        jobs0 = psql(A, "select count(*) from analysis.jobs")[0][0]; outs0 = psql(A, "select count(*) from analysis.outputs")[0][0]
        analysis(dbs["a"], "record-sweep", "--kind", "year_end", "--season", "2024", "--through", "2024-10", serving=dbs["s"])
        analysis(dbs["a"], "record-sweep", "--kind", "summer", "--season", "2025", "--through", "2025-12", "--no-cloud-sync")
        st = dict(tuple(r) for r in psql(A, "select event_key, status from analysis.event_status where event_key in ('2024-10', '2024-11', '2025-12', '2025-13')"))
        check(st == {"2024-10": "final", "2024-11": "provisional", "2025-12": "swept", "2025-13": "provisional"}, f"(h) sweep boundaries respected: {st}")
        jobs1 = psql(A, "select count(*) from analysis.jobs")[0][0]; outs1 = psql(A, "select count(*) from analysis.outputs")[0][0]
        check((jobs0, outs0) == (jobs1, outs1), f"(i) recording sweeps recomputed nothing (jobs {jobs0} -> {jobs1}, outputs {outs0} -> {outs1})")
        served = dict(tuple(r) for r in psql(url_for(dbs["s"]), "select event_key, status from analysis.event_status where event_key in ('2024-10', '2024-11')"))
        check(served == {"2024-10": "final", "2024-11": "provisional"}, f"(i) the serving copy shows the new status: {served}")
        # (a) clean rebuild from the corrected data == incremental
        psql(MAIN_URL, f"create database {dbs['b']}")
        analysis(dbs["b"], "db-migrate", root=root)
        out, secs = analysis(dbs["b"], "generate", root=root)
        print(f"  clean run: {out.strip().splitlines()[-1]} ({secs:.0f} s)", flush=True)
        sa, sb = snapshot(dbs["a"]), snapshot(dbs["b"])
        diff = [t for t in sa if sa[t] != sb.get(t)]
        check(not diff and set(sa) == set(sb), f"(a) incremental == clean: {len(sa)} tables and the current outputs ({'differ: ' + ', '.join(diff) if diff else 'identical'})")
        ca, cb = cards(dbs["a"]), cards(dbs["b"])
        check({k: v[1] for k, v in ca.items()} == {k: v[1] for k, v in cb.items()}, f"(a) card input hashes identical ({len(ca)} cards)")
        check(all(v[0] == 1 for v in cb.values()), "(a) clean rebuild: every card at version 1")
        for db in ("a", "b"):
            bad = psql(url_for(dbs[db]), AGREEMENT)[0]
            check(bad == ["0", "0"], f"(m) {db.upper()}: stored skills = car-only adjustments everywhere (race {bad[0]}, qualifying {bad[1]})")
        # (d) filtered rebuild without later outputs: C = copy of A without the 2025-2026 teammate tables and the 2018 car-only races
        psql(MAIN_URL, f"create database {dbs['c']} template {dbs['a']}")
        psql(url_for(dbs["c"]), "delete from analysis.outputs where (kind = 'teammates.unified' and scope_key in ('2025', '2026')) "
                                "or (kind = 'pace.car_race' and scope_key like '2018-%')")
        n18 = psql(url_for(dbs["a"]), "select count(*) from analysis.outputs where current and kind = 'pace.car_race' and scope_key like '2018-%'")[0][0]
        out, secs = analysis(dbs["c"], "generate", "--kind", "pace.car_race", root=root)
        line = out.strip().splitlines()[-1]
        check(f"computed {n18}," in line, f"(d) car-only race rebuilt for 2018 ({n18} races) with the 2025-2026 teammate tables missing: {line}")
        lock_tests()
        same = psql(url_for(dbs["c"]), "select count(*) from analysis.car_race_pace_current") == psql(url_for(dbs["a"]), "select count(*) from analysis.car_race_pace_current")
        check(same, "(d) the rebuilt 2018 car-only race rows match the copy's row count")
    finally:
        if not KEEP:
            for db in dbs.values():
                try:
                    psql(MAIN_URL, f"drop database if exists {db} with (force)")
                except Exception as e:
                    print("  cleanup:", e)
            remove_overlay(root)
            shutil.rmtree(work, ignore_errors=True)
    print("RESULT:", "ALL PASS" if not FAIL else f"{len(FAIL)} FAILED", flush=True)
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    main()
