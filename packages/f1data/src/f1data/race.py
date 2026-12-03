"""`f1data race download EVENT`: everything the archive keeps for one race weekend.

    f1data race download 2027-05 [--sources fastf1 jolpica openmeteo fia]
                                 [--no-previous] [--refresh-results] [--holdback-minutes N]

One command per race for the operator and the backend's job runner. It runs, in order,
the same source commands an operator would type, for the event and (by default) the
event before it in the same season, whose late corrections it picks up:

1. FastF1 sessions with telemetry (sessions not yet complete are tried again)
2. Jolpica results and standings; for the season in progress also the two events'
   lap pages (a finished season's laps are a whole-season download of their own:
   `f1data jolpica download --seasons YEAR --laps`)
3. Open-Meteo weather of the season (weekends whose reanalysis has settled)
4. FIA documents: index of the two events, download (failures from four days before
   the event's first session are tried again), table extraction
5. the reference tables, rebuilt from everything above

Every step runs even when an earlier one failed; the command exits non-zero if any
step failed, naming it, and running it again resumes (verified files are skipped).
The steps run in this process, one after another, so stopping the command stops every
write. `--refresh-results` first fetches the event's classified sessions (qualifying,
sprint, race) again past the HTTP cache, for a provider's corrected classification;
a changed session is replaced and its earlier content kept as a snapshot.
"""

import json
from pathlib import Path
import re
import tempfile
import time

import pandas as pd

SOURCES = ("fastf1", "jolpica", "openmeteo", "fia")
HOLDBACK_MINUTES = 180          # a session is fetched three hours after its scheduled start
DOCUMENTS_FROM_DAYS = 4         # an event's FIA documents: from 4 days before its first session
CLASSIFIED = {"Qualifying", "Sprint Qualifying", "Sprint Shootout", "Sprint", "Race"}
EVENT = re.compile(r"^(\d{4})-(\d{2})$")


def register(commands, common):
    parser = commands.add_parser("race", parents=[common], help="download everything for one race weekend",
                                 description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["download"])
    parser.add_argument("event", help="season and round, e.g. 2027-05")
    parser.add_argument("--sources", nargs="+", choices=SOURCES, default=list(SOURCES),
                        help="limit the download to these sources (the reference is rebuilt either way)")
    parser.add_argument("--no-previous", action="store_true", help="only this event, not the one before it")
    parser.add_argument("--refresh-results", action="store_true",
                        help="fetch this event's classified sessions again first (a corrected classification)")
    parser.add_argument("--holdback-minutes", type=int, default=HOLDBACK_MINUTES,
                        help=f"fetch a session this long after its scheduled start (default {HOLDBACK_MINUTES})")
    parser.set_defaults(handler=run, parser=parser)


def parse_event(text):
    match = EVENT.match(text or "")
    if not match or int(match.group(2)) < 1:
        raise ValueError(f"event must look like 2027-05, not {text!r}")
    return int(match.group(1)), int(match.group(2))


def load_schedule(root, season):
    """The stored season schedule, fetched (and stored) when there is none."""
    path = root / "schedules" / f"{season}.parquet"
    if path.is_file():
        return pd.read_parquet(path)
    import fastf1
    from .storage import write_table
    schedule = fastf1.get_event_schedule(season, include_testing=True)
    write_table(schedule, path, {})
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


def steps(selected, current, sources, refresh_ids, holdback, docs_from, today=None):
    """The (name, f1data arguments) of a download, in order. `selected` is the weekend
    selection file of every selected event, `current` the one of the event alone."""
    from .jolpica import season_final
    season = str(selected["weekends"][0]["year"])
    rounds = [str(w["round"]) for w in selected["weekends"]]
    names = [w["event_name"] for w in selected["weekends"]]
    out = []
    if "fastf1" in sources:
        out += [(f"fastf1 refresh {session_id}", ["fastf1", "ingest", "--weekends", str(current["path"]),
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
    if "fia" in sources:
        out += [("fia index", ["fia", "index", "--seasons", season, "--events", *names]),
                ("fia download", ["fia", "download", "--seasons", season, "--retry-failed-after", docs_from]),
                ("fia extract", ["fia", "extract", "--seasons", season])]
    out.append(("reference build", ["reference", "build"]))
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


def run(args, runner=run_step):
    if args.holdback_minutes < 0:
        args.parser.error("--holdback-minutes must not be negative")
    try:
        season, round_number = parse_event(args.event)
    except ValueError as error:
        args.parser.error(str(error))
    root = args.data_root
    root.mkdir(parents=True, exist_ok=True)
    schedule = load_schedule(root, season)
    try:
        selection = weekends(schedule, season, round_number, previous=not args.no_previous)
    except ValueError as error:
        args.parser.error(str(error))
    refresh_ids = classified_sessions(schedule, season, round_number) if args.refresh_results else []
    with tempfile.TemporaryDirectory(prefix="f1data-race-") as scratch:
        selected = {"path": Path(scratch) / "weekends.json", "weekends": selection}
        current = {"path": Path(scratch) / "event.json", "weekends": selection[-1:]}
        for item in (selected, current):
            item["path"].write_text(json.dumps({"schema_version": 1, "weekends": item["weekends"]}), encoding="utf-8")
        plan = steps(selected, current, set(args.sources), refresh_ids, args.holdback_minutes,
                     documents_from(schedule, round_number))
        events = ", ".join(f"{w['year']}-{w['round']:02d} {w['event_name']}" for w in selection)
        print(f"race download {args.event}: {events}; sources {', '.join(s for s in SOURCES if s in args.sources)}; "
              f"archive {root}", flush=True)
        failed = []
        for number, (name, argv) in enumerate(plan, 1):
            print(f"step {number} of {len(plan)}: {name}", flush=True)
            started = time.monotonic()
            ok = runner(argv, root)
            print(f"step {number} of {len(plan)}: {name} {'done' if ok else 'FAILED'} "
                  f"in {round(time.monotonic() - started)} s", flush=True)
            if not ok:
                failed.append(name)
    if failed:
        print(f"race download {args.event}: {len(failed)} of {len(plan)} steps failed ({', '.join(failed)}); "
              "run it again to resume", flush=True)
        return 1
    print(f"race download {args.event}: all {len(plan)} steps done", flush=True)
    return 0
