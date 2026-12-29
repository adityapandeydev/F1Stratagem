"""`f1data race download EVENT`: everything the archive keeps for one race weekend.

    f1data race download 2027-05 [--sources fastf1 jolpica openmeteo rain fia f1db facts]
                                 [--no-previous] [--refresh-results] [--holdback-minutes N]
                                 [--fia-categories CAT ...] [--report PATH]
    f1data race check 2027-05 [--like DATA_ROOT]     what the weekend still lacks (race_check.py)
    f1data race sweep 2027                           every race of the season so far again (sweep.py)

One command per race for the operator and the backend's job runner. It runs, in order,
the same source commands an operator would type, for the event and (by default) the
event before it in the same season, whose late corrections it picks up:

1. FastF1 sessions with telemetry (sessions not yet complete are tried again)
2. Jolpica results and standings; for the season in progress also the two events'
   lap pages (a finished season's laps are a whole-season download of their own:
   `f1data jolpica download --seasons YEAR --laps`)
3. Open-Meteo weather of the season (weekends whose reanalysis has settled)
4. the rain forecast on hand for the coming days (nothing for a past weekend)
5. FIA documents: index of the two events, download (failures from four days before
   the event's first session are tried again), table extraction
6. the reference tables, rebuilt from everything above
7. F1DB's newest release: qualifying times, pit stops, retirement causes
8. the facts kept with the code: Pirelli's compounds of the events, race lengths of the season

A sealed round (`f1data.sealed`) is refused outside the folder kept for it, and so are the
sources that only come by whole season while a round of it is sealed (Jolpica, F1DB).

Every step runs even when an earlier one failed; the command exits non-zero if any
step failed, naming it, and running it again resumes (verified files are skipped).
The steps run in this process, one after another, so stopping the command stops every
write. `--refresh-results` first fetches the classified sessions (qualifying, sprint,
race) of the event and of the one before it again past the HTTP cache, for a provider's
corrected classification; a changed session is replaced and its earlier content kept as a snapshot.

`--fia-categories` limits the FIA download to those document categories (the prediction
engine's first, fast fetch takes only what its forecasts read). `--report PATH` writes a
JSON record of the download, rewritten after every step so a stopped download still
leaves one: each step's name, whether it succeeded, its seconds and the end of its
output, the step running, and whether the download finished.
"""

import contextlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time

import pandas as pd

SOURCES = ("fastf1", "jolpica", "openmeteo", "rain", "fia", "f1db", "facts")
WHOLE_SEASON = {"jolpica", "f1db"}     # sources that bring a season's other rounds too
HOLDBACK_MINUTES = 180          # a session is fetched three hours after its scheduled start
DOCUMENTS_FROM_DAYS = 4         # an event's FIA documents: from 4 days before its first session
CLASSIFIED = {"Qualifying", "Sprint Qualifying", "Sprint Shootout", "Sprint", "Race"}
EVENT = re.compile(r"^(\d{4})-(\d{2})$")
DETAIL_CHARS = 1500             # the end of a step's output kept in the report


def register(commands, common):
    parser = commands.add_parser("race", parents=[common], help="download everything for one race weekend, or check it",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["download", "check", "sweep"])
    parser.add_argument("event", help="season and round, e.g. 2027-05; sweep: the season")
    parser.add_argument("--sources", nargs="+", choices=SOURCES, default=list(SOURCES),
                        help="limit the download to these sources (the reference is rebuilt either way)")
    parser.add_argument("--no-previous", action="store_true", help="only this event, not the one before it")
    parser.add_argument("--refresh-results", action="store_true",
                        help="fetch the classified sessions of the selected events again first (a corrected classification)")
    parser.add_argument("--holdback-minutes", type=int, default=HOLDBACK_MINUTES,
                        help=f"fetch a session this long after its scheduled start (default {HOLDBACK_MINUTES})")
    from .fia import CATEGORIES
    parser.add_argument("--fia-categories", nargs="+", metavar="CATEGORY",
                        choices=[name for name, _ in CATEGORIES] + ["other"],
                        help="FIA documents of these categories only (default: the download's default categories)")
    parser.add_argument("--report", type=Path, metavar="PATH",
                        help="write a JSON record of the steps (rewritten after each step)")
    parser.add_argument("--like", type=Path, metavar="DATA_ROOT", help="check: the archive whose last races show what a "
                        "race holds (default: the main archive)")
    parser.set_defaults(handler=run, parser=parser)


def parse_event(text):
    match = EVENT.match(text or "")
    if not match or int(match.group(2)) < 1:
        raise ValueError(f"event must look like 2027-05, not {text!r}")
    return int(match.group(1)), int(match.group(2))


def load_schedule(root, season):
    """The stored season schedule, fetched (and stored) when there is none with a round in it."""
    path = root / "schedules" / f"{season}.parquet"
    if path.is_file():
        stored = pd.read_parquet(path)
        if len(stored) and (stored.RoundNumber >= 1).any():
            return stored
    from .sessions import season_schedule
    from .storage import write_table
    write_table(season_schedule(season), path, {})
    return pd.read_parquet(path)


def weekends(schedule, season, round_number, previous=True):
    """The selected weekends, oldest first: the event and the one before it in the season."""
    names = {int(r): name for r, name in zip(schedule.RoundNumber, schedule.EventName) if int(r) >= 1}
    if round_number not in names:
        raise ValueError(f"{season} has no round {round_number} (rounds {min(names)}-{max(names)})")
    rounds = [r for r in ((round_number - 1, round_number) if previous else (round_number,)) if r in names]
    return [{"year": season, "round": r, "event_name": names[r]} for r in rounds]


def classified_sessions(schedule, season, round_number):
    """Session IDs of the event's classified sessions (qualifying, sprint, race)."""
    row = schedule[schedule.RoundNumber == round_number].iloc[0]
    return [f"{season}-{round_number:02d}-{slot}" for slot in range(1, 6)
            if str(row.get(f"Session{slot}")) in CLASSIFIED]


def documents_from(schedule, round_number):
    row = schedule[schedule.RoundNumber == round_number].iloc[0]
    starts = [pd.Timestamp(row[f"Session{s}DateUtc"]) for s in range(1, 6)
              if f"Session{s}DateUtc" in row and pd.notna(row[f"Session{s}DateUtc"])]
    first = min(starts) if starts else pd.Timestamp(row["EventDate"])
    if first.tzinfo is None:
        first = first.tz_localize("UTC")
    return (first - pd.Timedelta(days=DOCUMENTS_FROM_DAYS)).isoformat()


def steps(selected, sources, refresh_ids, holdback, docs_from, today=None, fia_categories=None):
    """The (name, f1data arguments) of a download, in order. `selected` is the weekend
    selection file of every selected event."""
    from .jolpica import season_final
    season = str(selected["weekends"][0]["year"])
    rounds = [str(w["round"]) for w in selected["weekends"]]
    names = [w["event_name"] for w in selected["weekends"]]
    out = []
    if "fastf1" in sources:
        out += [(f"fastf1 refresh {session_id}", ["fastf1", "ingest", "--weekends", str(selected["path"]),
                                                   "--session-id", session_id, "--refresh"])
                for session_id in refresh_ids]
        out.append(("fastf1 sessions", ["fastf1", "ingest", "--weekends", str(selected["path"]), "--telemetry",
                                        "--retry-failed", "--holdback-minutes", str(holdback)]))
    if "jolpica" in sources:
        # `--rounds` limits a provisional season's per-race pages to these events; a final
        # season ignores it, so `--laps` there would fetch the laps of every race
        laps = [] if season_final(int(season), today) else ["--laps"]
        out.append(("jolpica", ["jolpica", "download", "--seasons", season, *laps, "--rounds", *rounds]))
    if "openmeteo" in sources:
        out.append(("open-meteo", ["openmeteo", "download", "--seasons", season]))
    if "rain" in sources:
        out.append(("rain forecast", ["openmeteo", "capture", "--horizon-days", "7"]))
    if "fia" in sources:
        out += [("fia index", ["fia", "index", "--seasons", season, "--events", *names]),
                ("fia download", ["fia", "download", "--seasons", season,
                                  *(["--categories", *fia_categories] if fia_categories else []),
                                  "--retry-failed-after", docs_from]),
                ("fia extract", ["fia", "extract", "--seasons", season])]
    out.append(("reference build", ["reference", "build"]))
    if "f1db" in sources:
        out.append(("f1db", ["f1db", "update"]))
    if "facts" in sources:
        keys = [f"{w['year']}-{w['round']:02d}" for w in selected["weekends"]]
        out += [("tyre compounds", ["tyres", "update", "--events", *keys]),
                ("race lengths", ["circuits", "distances", "--seasons", season])]
    return out


def run_step(argv, root):
    """One f1data command in this process; True when it succeeded."""
    from . import cli
    try:
        return cli.main([*argv, "--data-root", str(root)]) in (0, None)
    except SystemExit as error:                      # argparse errors, explicit exits
        return error.code in (0, None)
    except KeyboardInterrupt:
        raise
    except Exception as error:                       # noqa: BLE001 - recorded, the next step still runs
        print(f"error: {type(error).__name__}: {error}", flush=True)
        return False


class _Tail(io.TextIOBase):
    """Writes through to `stream` and keeps the last DETAIL_CHARS characters."""

    def __init__(self, stream, tail):
        self.stream, self.tail = stream, tail

    def write(self, text):
        self.stream.write(text)
        self.tail[0] = (self.tail[0] + text)[-DETAIL_CHARS:]
        return len(text)

    def flush(self):
        self.stream.flush()


def write_report(path, record):
    """The report, replaced in one step (a reader never sees half a file)."""
    if path is None:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(record, indent=1), encoding="utf-8")
    os.replace(temporary, path)


def run_plan(plan, root, runner, record=None, report=None, after=None):
    """Runs the (name, f1data arguments) steps one after another, also after one that failed; `report` is rewritten
    with `record` around every step and `after(name, ok)` called behind it. The names of the failed steps."""
    failed = []
    record = {**(record or {}), "planned": [name for name, _ in plan], "steps": [], "running": None, "finished": False}
    for number, (name, argv) in enumerate(plan, 1):
        record["running"] = name
        write_report(report, record)
        print(f"step {number} of {len(plan)}: {name}", flush=True)
        started = time.monotonic()
        tail = [""]
        with contextlib.redirect_stdout(_Tail(sys.stdout, tail)), contextlib.redirect_stderr(_Tail(sys.stderr, tail)):
            ok = runner(argv, root)
        seconds = round(time.monotonic() - started)
        print(f"step {number} of {len(plan)}: {name} {'done' if ok else 'FAILED'} in {seconds} s", flush=True)
        record["steps"].append({"step": name, "ok": bool(ok), "seconds": seconds, "detail": tail[0]})
        if not ok:
            failed.append(name)
        if after is not None:
            after(name, bool(ok))
    record.update({"running": None, "finished": True, "failed": failed})
    write_report(report, record)
    return failed


def sealed_refusal(root, selection, sources):
    """Why a download would bring sealed rounds into this data root; None when it would not."""
    from . import sealed
    closed = sealed.refused(root)
    events = [f"{w['year']}-{w['round']:02d}" for w in selection]
    if closed & set(events):
        return f"{', '.join(sorted(closed & set(events)))} is sealed"
    if any(r.startswith(events[0][:5]) for r in closed) and WHOLE_SEASON & set(sources):
        return (f"{', '.join(sorted(WHOLE_SEASON & set(sources)))} would bring this season's sealed rounds too; name the other "
                "sources with --sources")
    return None


def run(args, runner=run_step):
    if args.command == "check":
        from . import race_check
        return race_check.run(args)
    if args.command == "sweep":
        from . import sweep
        return sweep.run(args)
    if args.holdback_minutes < 0:
        args.parser.error("--holdback-minutes must not be negative")
    try:
        season, round_number = parse_event(args.event)
    except ValueError as error:
        args.parser.error(str(error))
    root = args.data_root
    root.mkdir(parents=True, exist_ok=True)
    try:
        schedule = load_schedule(root, season)
    except LookupError as error:
        print(f"race download {args.event}: {error}; run it again later", flush=True)
        return 1
    try:
        selection = weekends(schedule, season, round_number, previous=not args.no_previous)
    except ValueError as error:
        args.parser.error(str(error))
    refusal = sealed_refusal(root, selection, args.sources)
    if refusal:
        args.parser.error(refusal)
    refresh_ids = [i for w in selection for i in classified_sessions(schedule, season, w["round"])] if args.refresh_results else []
    with tempfile.TemporaryDirectory(prefix="f1data-race-") as scratch:
        selected = {"path": Path(scratch) / "weekends.json", "weekends": selection}
        selected["path"].write_text(json.dumps({"schema_version": 1, "weekends": selection}), encoding="utf-8")
        plan = steps(selected, set(args.sources), refresh_ids, args.holdback_minutes,
                     documents_from(schedule, round_number), fia_categories=args.fia_categories)
        events = ", ".join(f"{w['year']}-{w['round']:02d} {w['event_name']}" for w in selection)
        print(f"race download {args.event}: {events}; sources {', '.join(s for s in SOURCES if s in args.sources)}; "
              f"archive {root}", flush=True)
        record = {"event": args.event, "events": [f"{w['year']}-{w['round']:02d}" for w in selection],
                  "sources": [s for s in SOURCES if s in args.sources]}
        failed = run_plan(plan, root, runner, record, args.report)
    if failed:
        print(f"race download {args.event}: {len(failed)} of {len(plan)} steps failed ({', '.join(failed)}); "
              "run it again to resume", flush=True)
        return 1
    print(f"race download {args.event}: all {len(plan)} steps done", flush=True)
    return 0
