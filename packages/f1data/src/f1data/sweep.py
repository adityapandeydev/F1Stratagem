"""`f1data race sweep SEASON`: every race of a season so far, fetched again from its sources.

    f1data race sweep 2027

A result can change weeks after its race (a protest, an appeal). A race weekend's own download fetches the results of
that race and of the one before it again; this command does it for every session run so far. It is run in the middle of
the summer break and on 31 December, before the new year makes the season final (from then on Jolpica's results and the
FIA's index are kept as stored).

It runs the steps of a race download for the whole season: the FastF1 sessions event by event past the HTTP cache,
Jolpica with the laps, the weather, the FIA documents, the reference, F1DB, tyre compounds and race lengths. A session
that differs replaces the stored one, whose content stays as a snapshot. At the end it names the sessions that changed.
FastF1 allows a limited number of requests an hour, so the command waits when they are used up. Stopped or failed, it is
run again: events checked in the last two days are not fetched a second time. `sweeps/SEASON.json` in the data root keeps
what was checked and what changed.
"""
from datetime import timedelta
import json
from pathlib import Path
import re
import tempfile

import pandas as pd

from .storage import atomic_json, utcnow

SEASON = re.compile(r"^\d{4}$")
AGAIN_AFTER = timedelta(days=2)
RATE_LIMIT_MINUTES = 60          # the wait when FastF1 does not say when its limit ends


def rounds_run(schedule, holdback, now):
    """(round, event name) of every event whose last session's data is due by `now`, first round first."""
    out = []
    for row in schedule[schedule.RoundNumber >= 1].sort_values("RoundNumber").to_dict("records"):
        starts = pd.to_datetime([row.get(f"Session{s}DateUtc") for s in range(1, 6)], utc=True, errors="coerce").dropna()
        if len(starts) and starts.max() + pd.Timedelta(minutes=holdback) <= now:
            out.append((int(row["RoundNumber"]), row["EventName"]))
    return out


def collected(root, season):
    """{session ID: when its stored content was fetched}: a refresh that finds the same content leaves it."""
    out = {}
    for path in sorted((Path(root) / "sessions" / str(season)).glob("*/manifest.json")):
        out[path.parent.name] = json.loads(path.read_text(encoding="utf-8")).get("collected_at_utc")
    return out


def run(args, runner=None, now=None):
    from . import race, sealed
    from .jolpica import season_final
    if not SEASON.match(args.event):
        args.parser.error(f"sweep needs a season like 2027, not {args.event!r}")
    season, root = int(args.event), args.data_root
    now = pd.Timestamp.now(tz="UTC") if now is None else now
    if any(r.startswith(f"{season}-") for r in sealed.refused(root)):
        args.parser.error(f"{season} has sealed rounds")
    if season_final(season, now.date()):
        print(f"note: {season} is over, so Jolpica's results and the FIA's index stay as stored", flush=True)
    try:
        schedule = race.load_schedule(root, season)
    except LookupError as error:
        print(f"race sweep {season}: {error}; run it again later", flush=True)
        return 1
    events = rounds_run(schedule, args.holdback_minutes, now)
    if not events:
        print(f"race sweep {season}: no race has been run yet", flush=True)
        return 0
    path = root / "sweeps" / f"{season}.json"
    state = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    if not state or state.get("finished_utc") or now - pd.Timestamp(state["started_utc"]) > AGAIN_AFTER:
        state = {"season": season, "started_utc": now.isoformat(), "through": None, "checked": [],
                 "before": collected(root, season)}          # a new sweep; an unfinished one goes on
    keys = {f"{season}-{r:02d}": {"year": season, "round": r, "event_name": name} for r, name in events}
    state["through"] = max(keys)
    with tempfile.TemporaryDirectory(prefix="f1data-sweep-") as scratch:
        plan = []
        for key, weekend in keys.items():
            if key in state["checked"]:
                continue
            file = Path(scratch) / f"{key}.json"
            file.write_text(json.dumps({"schema_version": 1, "weekends": [weekend]}), encoding="utf-8")
            plan.append((f"fastf1 {key}", ["fastf1", "ingest", "--weekends", str(file), "--refresh", "--telemetry", "--retry-failed",
                                           "--wait-on-rate-limit", str(RATE_LIMIT_MINUTES)]))
        whole = [] if season_final(season, now.date()) else ["--laps"]
        text = str(season)
        plan += [("jolpica", ["jolpica", "download", "--seasons", text, *whole]),
                 ("open-meteo", ["openmeteo", "download", "--seasons", text]),
                 ("fia index", ["fia", "index", "--seasons", text]),
                 ("fia download", ["fia", "download", "--seasons", text, "--retry-failed"]),
                 ("fia extract", ["fia", "extract", "--seasons", text]),
                 ("reference build", ["reference", "build"]),
                 ("f1db", ["f1db", "update"]),
                 ("tyre compounds", ["tyres", "update", "--events", *keys]),
                 ("race lengths", ["circuits", "distances", "--seasons", text])]

        def done(name, ok):
            if ok and name.startswith("fastf1 "):
                state["checked"].append(name.split()[1])
            path.parent.mkdir(parents=True, exist_ok=True)
            atomic_json(path, state)
        print(f"race sweep {season}: {len(keys)} races through {state['through']}, {len(state['checked'])} of them checked already", flush=True)
        failed = race.run_plan(plan, root, runner or race.run_step, after=done)
    after = collected(root, season)
    state["changed"] = sorted(s for s in after if after[s] != state["before"].get(s))
    if not failed:
        state["finished_utc"] = utcnow()
    atomic_json(path, state)
    print(f"race sweep {season}: " + (f"changed: {', '.join(state['changed'])}" if state["changed"] else "no session changed"), flush=True)
    if failed:
        print(f"race sweep {season}: {len(failed)} steps failed ({', '.join(failed)}); run it again to resume", flush=True)
        return 1
    print(f"race sweep {season}: complete through {state['through']}", flush=True)
    return 0
