"""`predictor`: evaluate models walk-forward, and operate live weekends.

    predictor evaluate --session R --cutoff after_Q --models uniform championship qualifying
    predictor weekend capture 2027-05     (RUNBOOK.md: prepare-season, capture, score, status)
"""

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path
import sys

import pandas as pd

from . import evaluation
from .models import model_registry
from .fitcache import FitCache

SERVICE_ROOT = Path(__file__).resolve().parents[2]
DEVELOPMENT_SEASONS = (2019, 2020, 2021, 2022, 2023)


def _claim(folder):
    """Create `folder` if it does not exist yet; False if another run took it."""
    try:
        folder.mkdir(parents=True, exist_ok=False)
        return True
    except FileExistsError:
        return False


def check_batches(manifests):
    """Problems that make runs unfit to average as seed batches:
    runs differing in what they forecast or in their draws, or repeating a seed batch;
    runs from before the manifest recorded its seed batch are reported, not refused."""
    errors, notes = [], []
    for key in ("session_type", "cutoff", "seasons", "warmup", "models", "events", "allow_holdout",
                "race_draws", "race_fit_draws", "qualifying_draws"):
        values = {json.dumps(m.get(key), sort_keys=True) for m in manifests if key in m}
        if len(values) > 1:
            errors.append(f"runs differ in {key}: {sorted(values)}")
    batches = [m.get("seed_batch") for m in manifests]
    if None in batches:
        notes.append("seed batch not recorded in some manifests: not checked")
    known = [b for b in batches if b is not None]
    if len(set(known)) < len(known):
        errors.append(f"a seed batch is repeated: {batches}")
    if len({json.dumps(m.get("git_revision"), sort_keys=True) for m in manifests}) > 1:
        notes.append("runs come from different code revisions")
    return errors, notes


def _compare_batches(args):
    runs = [Path(r) if Path(r).is_absolute() else SERVICE_ROOT / r for r in args.runs]
    manifests = [json.loads((r / "manifest.json").read_text(encoding="utf-8")) for r in runs]
    errors, notes = check_batches(manifests)
    for note in notes:
        print(f"note: {note}")
    if errors:
        for error in errors:
            print(f"error: {error}")
        return 1
    scores = evaluation.batch_mean([pd.read_csv(r / "scores.csv") for r in runs])
    print(f"{len(runs)} seed batches, {scores.event_key.nunique()} common events; per-race scores averaged over the batches")
    with pd.option_context("display.width", 200, "display.max_columns", 30, "display.precision", 3):
        for metric in ("rps", "outcome_log_loss", "winner_log_loss"):
            if metric in scores:
                c = evaluation.compare(scores, args.reference, metric=metric)
                print(f"\n[{metric}] vs {args.reference} (negative = better):")
                print(c.drop(columns=["reference", "metric"]).to_string(index=False))
        stages = evaluation.stage_comparison(scores, args.reference)
        if not stages.empty and "model" in stages:
            print("\nBy stage of the season (rounds):")
            print(stages[["stage", "model", "events", "mean_difference", "block_90_low", "block_90_high",
                          "verdict"]].to_string(index=False))
        p = scores.pivot_table(index="event_key", columns="model", values="rps")
        if args.reference in p:
            d = p.sub(p[args.reference], axis=0).drop(columns=[args.reference])
            print("\nRPS difference by season:")
            print(d.groupby(d.index.str[:4]).mean().round(6).to_string())
    return 0


def _calibrate(args):
    from . import calibration
    run = Path(args.run)
    if not run.is_absolute():
        run = SERVICE_ROOT / run
    forecasts = pd.read_parquet(run / "forecasts.parquet")
    with pd.option_context("display.width", 200, "display.precision", 4):
        for model in args.models:
            overall, _ = calibration.diagnose(forecasts, model)
            print(f"{model}: randomised PIT, 90% intervals resampling whole races")
            print(overall.to_string(index=False))
            print()
    return 0


def _calendar(args, parser):
    from . import calendar_races
    from .archive import Archive
    archive = Archive(args.data_root)
    if args.action == "prepare":
        print(calendar_races.prepare(archive, int(args.of[:4]), FitCache(SERVICE_ROOT / "data" / "fits")))
        return 0
    if args.out is None:
        parser.error("simulate needs --out")
    document = calendar_races.simulate(archive, args.of, args.out, args.circuits, args.weekends,
                                       args.draws or calendar_races.DRAWS)
    print(f"{len(document['races'])} races of {document['draws']} seasons in {args.out}")
    return 0


def _race_settings(args):
    from . import replay_rules
    from .archive import Archive
    archive = Archive(args.data_root or Archive().root)
    print(replay_rules.write(archive.root, args.season) if args.saved
          else replay_rules.prepare(archive, args.season, FitCache(SERVICE_ROOT / "data" / "fits")))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="predictor", description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    evaluate = commands.add_parser("evaluate", help="walk-forward evaluation of baselines")
    evaluate.add_argument("--session", choices=["Q", "SQ", "S", "R"], required=True)
    evaluate.add_argument("--cutoff", required=True, help="pre_weekend, after_<session> (e.g. after_FP2), last (latest before the target), or for races after_practice (latest before qualifying) or after_grid")
    evaluate.add_argument("--models", nargs="+", choices=sorted(model_registry()), default=["uniform", "championship"])
    evaluate.add_argument("--seasons", type=int, nargs="+", default=list(DEVELOPMENT_SEASONS))
    evaluate.add_argument("--reference", default="uniform", help="model the others are compared against")
    evaluate.add_argument("--allow-holdout", action="store_true",
                          help="evaluate held-out seasons (targets.HOLDOUT_SEASONS)")
    evaluate.add_argument("--save-forecasts", action="store_true",
                          help="also write every forecast per entrant (forecasts.parquet) for error analysis")
    evaluate.add_argument("--no-fit-cache", action="store_true",
                          help="fit every season afresh instead of reusing saved fits (data/fits)")
    evaluate.add_argument("--seed-batch", type=int,
                          help="another set of common random numbers (shared by every model), to check that "
                               "a difference is not Monte Carlo variation")
    evaluate.add_argument("--draws", type=int, help="simulated races per race forecast (default race.DRAWS); "
                          "qualifying forecasts always use pace.DRAWS")
    evaluate.add_argument("--fit-draws", type=int, help="simulated races per race when fitting settings (default race.FIT_DRAWS)")
    batches = commands.add_parser("compare-batches", help="compare models on the mean of several seed batches' runs")
    batches.add_argument("--runs", nargs="+", required=True, help="run folders (data/runs/...), one per seed batch")
    batches.add_argument("--reference", required=True)
    calibrate = commands.add_parser("calibrate", help="randomised PIT calibration of a run's saved forecasts")
    calibrate.add_argument("--run", required=True, help="run folder (data/runs/...) with forecasts.parquet")
    calibrate.add_argument("--models", nargs="+", required=True)
    weekend = commands.add_parser("weekend", help="live weekend: season pack, capture, score, status (RUNBOOK.md)")
    weekend.add_argument("action", choices=["prepare-season", "capture", "score", "status", "declare-missing",
                                            "verify", "backup", "rehearsal-init", "rehearsal-open",
                                            "rehearsal-fetch", "rehearsal-remove",
                                            "publish", "publish-scores", "publish-head", "titles", "publish-titles"])
    weekend.add_argument("target", nargs="?",
                         help="event key (2027-05), season for prepare-season/verify/backup/publish-head/titles, session ID "
                              "for declare-missing")
    weekend.add_argument("--data-root", type=Path, help="archive (default: $F1_DATA_ROOT, else <repository>/data)")
    weekend.add_argument("--now", help="rehearsal only: the time the command runs at (UTC)")
    weekend.add_argument("--no-fetch", action="store_true", help="capture/score with what the archive has")
    weekend.add_argument("--reason", help="declare-missing: why the session will never have data")
    weekend.add_argument("--source", type=Path, nargs="+",
                         help="rehearsal-init: the archive the rehearsal reads, then folders that add rounds to it; "
                         "rehearsal-open: a folder to add; "
                         "prepare-season: fit on this archive (same data before the season)")
    weekend.add_argument("--season", type=int, help="rehearsal-init: the season rehearsed")
    weekend.add_argument("--backup-dir", type=Path,
                         help="verify: check the backup in this folder (default: the data root's forecasts)")
    weekend.add_argument("--deep", action="store_true",
                         help="verify: also check every session snapshot the forecasts read (slower)")
    settings = commands.add_parser("race-settings", help="how a finished season's races run, for the driver swaps "
                                                         "(data/simulations/race-settings)")
    settings.add_argument("season", type=int)
    settings.add_argument("--saved", action="store_true", help="write the settings fitted before again, without a fit")
    settings.add_argument("--data-root", type=Path, help="archive (default: $F1_DATA_ROOT, else <repository>/data)")
    yearly = commands.add_parser("yearly-values", help="measure the values a new season needs, before its season pack")
    yearly.add_argument("season", type=int, help="the new season: measured on every season before it")
    yearly.add_argument("--dry-run", action="store_true", help="show the values, store nothing")
    yearly.add_argument("--data-root", type=Path, help="archive (default: $F1_DATA_ROOT, else <repository>/data)")
    calendar = commands.add_parser("calendar", help="every circuit on every weekend with today's cars (contracts/import/v1, "
                                                    "calendar-races)")
    calendar.add_argument("action", choices=["prepare", "simulate"],
                          help="prepare: fit the season's race model, once a season; simulate: the races after a real race")
    calendar.add_argument("of", help="prepare: the season; simulate: the last real race, for example 2026-20")
    calendar.add_argument("--out", type=Path, help="simulate: folder of the two files")
    calendar.add_argument("--circuits", nargs="+", help="simulate: only these circuit ids")
    calendar.add_argument("--weekends", nargs="+", type=int, help="simulate: only these weekends (1 to 42)")
    calendar.add_argument("--draws", type=int, help="simulated seasons")
    calendar.add_argument("--data-root", type=Path, help="archive (default: $F1_DATA_ROOT, else <repository>/data)")
    args = parser.parse_args(argv)
    if args.command == "calendar":
        return _calendar(args, calendar)
    if args.command == "race-settings":
        return _race_settings(args)
    if args.command == "yearly-values":
        from f1data.paths import default_data_root
        from . import yearly
        return yearly.run((args.data_root or default_data_root()).resolve(), args.season,
                          FitCache(SERVICE_ROOT / "data" / "fits"), args.dry_run, log=lambda line: print(line, flush=True))
    if args.command == "weekend":
        return _weekend(args, weekend)
    if args.command == "calibrate":
        return _calibrate(args)
    if args.command == "compare-batches":
        return _compare_batches(args)
    if args.draws is not None or args.fit_draws is not None:
        from . import race
        race.DRAWS = args.draws or race.DRAWS
        race.FIT_DRAWS = args.fit_draws or race.FIT_DRAWS
    if args.seed_batch is not None:
        from . import baselines
        baselines.SEED_BATCH = args.seed_batch
    fit_cache = None if args.no_fit_cache else FitCache(SERVICE_ROOT / "data" / "fits")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = SERVICE_ROOT / "data" / "runs" / f"{stamp}-{args.session}-{args.cutoff}"
    while out.exists() or not _claim(out):          # two runs started in the same second must not share a folder
        out = out.with_name(out.name + "-b")
    scores, overall, _, comparison, manifest = evaluation.run(args.session, args.cutoff, args.seasons, args.models,
                                                         allow_holdout=args.allow_holdout, out=out,
                                                         reference=args.reference, fit_cache=fit_cache,
                                                         keep_forecasts=args.save_forecasts)
    with pd.option_context("display.width", 200, "display.max_columns", 30, "display.precision", 3):
        print(f"{manifest['events']} events, session {args.session}, cutoff {args.cutoff}")
        print(overall.T)
        if manifest["entrants_from_result"]:
            print(f"entrants known only from the result (no live forecast possible): {', '.join(manifest['entrants_from_result'])}")
            print(evaluation.by_roster(scores)[["events", "rps"]].to_string())
        print()
        if not comparison.empty:
            print(f"Paired RPS difference vs {args.reference} (negative = better), 90% intervals (event and "
                  f"block bootstrap; verdicts use the block interval; margin {evaluation.DEGRADATION_MARGIN}):")
            print(comparison.drop(columns=["reference", "metric"]).to_string(index=False))
        stages = evaluation.stage_comparison(scores, args.reference)
        if not stages.empty and "model" in stages:
            print()
            print("By stage of the season (rounds):")
            print(stages[["stage", "model", "events", "mean_difference", "block_90_low", "block_90_high",
                          "verdict"]].to_string(index=False))
        print()
        print("RPS by season:")
        print(evaluation.common_events(scores).pivot_table(index="season", columns="model", values="rps").round(4))
    print(f"Run: {out}")
    return 0


RETRY_LATER = 75          # EX_TEMPFAIL: run the same command again later (a fetch step failed)


def _weekend(args, parser):
    from f1data.paths import default_data_root
    from . import live, rehearsal, weekend
    from .ledger import Ledger, backup
    root = (args.data_root or default_data_root()).resolve()
    if args.action not in ("rehearsal-init", "rehearsal-remove") and not args.target:
        parser.error(f"{args.action} needs a target")
    if args.action == "rehearsal-init":
        if not (args.source and args.season and args.data_root):
            parser.error("rehearsal-init needs --data-root (the new rehearsal), --source and --season")
        rehearsal.init(root, args.source, args.season)
        print(f"rehearsal data root {root} reads {', '.join(map(str, args.source))} (season {args.season})")
        return 0
    if args.action == "rehearsal-open":
        rehearsal.open_event(root, args.target, args.source or ())
        print(f"{args.target} is open in this rehearsal, session by session")
        return 0
    if args.action == "rehearsal-fetch":              # what a download brings on a live weekend, without a forecast
        steps = weekend.RehearsalFetch(root).run(args.target, weekend.clock(root, args.now))
        for step in steps:
            print(f"fetch {step['step']}: {'ok' if step['ok'] else 'FAILED'} ({step['seconds']} s) {step['detail'][-200:]}")
        return 0 if all(step["ok"] for step in steps) else RETRY_LATER
    if args.action == "rehearsal-remove":
        rehearsal.remove(root)
        print(f"removed {root}")
        return 0
    if args.action == "prepare-season":
        lacking = weekend.lacking(int(args.target))
        if lacking:
            print(f"ERROR: {lacking[0]}")
            return 1
        pack = weekend.SeasonPack(root, int(args.target))
        pack.build(FitCache(SERVICE_ROOT / "data" / "fits"), source=args.source and args.source[0])
        problems = pack.problems()
        print("season pack ready" if not problems else "season pack NOT ready: " + "; ".join(problems))
        return 0 if not problems else 1
    if args.action in ("capture", "score"):
        run = weekend.capture if args.action == "capture" else weekend.score
        attempt = run(root, args.target, now=args.now, fetch=not args.no_fetch)
        for line in weekend.status(root, args.target, now=args.now):
            print(line)
        retry = weekend.retry_steps(attempt)
        for line in retry:
            print(f"RETRY: a fetch step failed ({line}); run `predictor weekend {args.action} {args.target}` again")
        waiting = attempt.get("waiting", [])
        if waiting:
            print(f"WAITING: due but not in the archive yet: {', '.join(waiting)}; run `predictor weekend capture "
                  f"{args.target}` again in some minutes")
        for error in attempt["errors"]:
            print(f"ERROR: {error}")
        # 1: something failed that a rerun alone will not fix; RETRY_LATER: a fetch step failed (a
        # provider down or slow) or a session due by now is late, the same command later resumes it
        return 1 if attempt["errors"] else RETRY_LATER if retry or waiting else 0
    if args.action == "status":
        for line in weekend.status(root, args.target, now=args.now):
            print(line)
        return 0
    if args.action == "declare-missing":
        if not args.reason:
            parser.error("declare-missing needs --reason")
        live.declare_missing(root, args.target, args.reason)
        print(f"{args.target} declared missing: {args.reason}")
        return 0
    if args.action == "verify":
        problems = Ledger(args.backup_dir or weekend.forecasts_root(root)).verify(
            int(args.target), snapshots=root / "snapshots" if args.deep else None)
        print("ledger verified" if not problems else "\n".join(problems))
        return 0 if not problems else 1
    if args.action == "titles":
        from . import title_chances
        row, new = title_chances.capture(root, int(args.target[:4]), weekend.clock(root, args.now))
        state = f"after {row['as_of_event'] or 'no race'}, " + (f"{len(row['events_left'])} weekends left" if row["next_event"]
                                                               else "the season is over")
        print(f"title chances {state}: " + ("written" if new else "unchanged"))
        for d in row["drivers"][:3]:
            print(f"  {d['driver_id']} {d['points']:g} points, title {100 * d['title_chance']:.1f} %")
        return 0
    if args.action in ("publish", "publish-scores", "publish-head", "publish-titles"):
        # the website's copy of the ledger (contracts/import/v1): one JSON document per line
        from . import publish
        if args.action == "publish-head":
            if not re.fullmatch(r"[0-9]{4}(?:-[0-9]{2})?", args.target):
                parser.error("publish-head needs a season or event key")
            docs = [publish.ledger_head(root, int(args.target[:4]))]
        elif args.action == "publish-titles":
            from .title_chances import published
            docs = published(root, int(args.target[:4]), args.target if len(args.target) > 4 else None)
        else:
            docs = (publish.forecasts if args.action == "publish" else publish.scores)(root, args.target)
        for line in publish.lines(docs):
            print(line)
        return 0
    if args.action == "backup":
        import os
        target = os.environ.get(weekend.BACKUP_ENV)
        if not target:
            parser.error(f"set {weekend.BACKUP_ENV} to the backup folder")
        print(f"{backup(weekend.forecasts_root(root), target)} files copied to {target}")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
