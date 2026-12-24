"""Walk-forward evaluation: score forecasts against the final classification.

For every event in the evaluated seasons, a model is fitted on events whose
target session finished before the event's cutoff, then forecasts the target
session from data available at the cutoff. Held-out
seasons (targets.HOLDOUT_SEASONS) need allow_holdout.

Metrics, each averaged over scored entrants (excluded entrants are not scored):

    winner_log_loss    -log p(actual winner); pole for qualifying
    rps                ranked probability score of the position distribution
    brier_top3/top10   Brier score of finishing in the top 3 / top 10
    position_mae       |expected position - actual position|, overall and by band
                       (bands by championship rank at the cutoff: 1-5, 6-12, 13+)
    coverage_80        share of actual positions inside the central 80% interval
    interval_mass      probability the forecast itself puts inside that interval;
                       calibration is the gap between coverage and mass
    interval_width     mean width of that interval, in positions
    outcome_log_loss   five-way outcome, entrants with a known outcome only
    retirement_brier   any retirement (cause known or not)
"""

import json
import subprocess

from dataclasses import replace

import numpy as np
import pandas as pd

from .archive import Archive
from .baselines import Example, dense_ranks, rank_championship
from .models import model_registry, record_settings
from .targets import HOLDOUT_SEASONS, OUTCOMES, RETIREMENTS, session_target

EPS = 1e-12  # safety only; forecasts carry a prior pseudo-draw, so no probability is zero
BANDS = ((1, 5, "front"), (6, 12, "midfield"), (13, 99, "back"))
ID_COLUMNS = ("event_key", "season", "model", "served_by")   # served_by: a router's champion of the race


def score(forecast, example):
    keep = ~example.excluded
    actual = example.positions[keep]
    p = forecast.position_probs[keep]
    n = forecast.position_probs.shape[1]
    winners = np.flatnonzero((example.positions == 1) & ~example.excluded)
    winner = int(winners[0]) if len(winners) else None     # None: the winner was not forecast (late substitute)
    cdf = np.cumsum(p, axis=1)
    observed = (np.arange(1, n + 1)[None, :] >= np.minimum(actual, n)[:, None]).astype(float)
    lower, upper = forecast.interval()
    lower, upper = lower[keep], upper[keep]
    inside = (np.arange(1, n + 1)[None, :] >= lower[:, None]) & (np.arange(1, n + 1)[None, :] <= upper[:, None])
    expected = forecast.expected_position[keep]
    band_rank = example.band_rank[keep]
    row = {
        "winner_log_loss": -np.log(max(forecast.position_probs[winner, 0], EPS)) if winner is not None else np.nan,
        "rps": float(np.mean(np.sum((cdf - observed) ** 2, axis=1) / (n - 1))),
        "brier_top3": float(np.mean((forecast.top(3)[keep] - (actual <= 3)) ** 2)),
        "brier_top10": float(np.mean((forecast.top(10)[keep] - (actual <= 10)) ** 2)),
        "position_mae": float(np.mean(np.abs(expected - actual))),
        "coverage_80": float(np.mean((actual >= lower) & (actual <= upper))),
        "interval_mass": float(np.mean(np.sum(p * inside, axis=1))),
        "interval_width": float(np.mean(upper - lower + 1)),
    }
    for low, high, band in BANDS:
        in_band = (band_rank >= low) & (band_rank < high + 1)
        row[f"position_mae_{band}"] = float(np.mean(np.abs(expected - actual)[in_band])) if in_band.any() else np.nan
    if forecast.outcome_probs is not None:
        outcomes = [o for o, x in zip(example.outcomes, example.excluded) if not x]
        probs = forecast.outcome_probs[keep]
        known = [(i, OUTCOMES.index(o)) for i, o in enumerate(outcomes) if o in OUTCOMES]
        row["outcome_log_loss"] = float(np.mean([-np.log(max(probs[i, k], EPS)) for i, k in known])) if known else np.nan
        retired = np.array([o in RETIREMENTS for o in outcomes], dtype=float)
        p_retired = probs[:, OUTCOMES.index("mechanical")] + probs[:, OUTCOMES.index("incident_or_other")]
        row["retirement_brier"] = float(np.mean((p_retired - retired) ** 2))
    return row


def select_cutoff(archive, event_key, cutoff_label, target_start):
    """The named cutoff, or with 'last' the latest cutoff before the target session.
    'after_practice' (races): the latest cutoff before qualifying, when a session has run by then.
    'after_grid' (races): when the latest FIA starting grid before the race was
    published (grid penalties applied), not before the last session's cutoff; at that
    cutoff where no grid is on file (2019 grids are images)."""
    if cutoff_label == "after_practice":
        sessions = archive.event_sessions(event_key)
        starts = sessions[sessions.session_type == "Q"].scheduled_start_utc
        latest = None if starts.empty else select_cutoff(archive, event_key, "last", min(starts.iloc[0], target_start))
        return None if latest is None or latest.anchor_session is None else replace(latest, label="after_practice")
    before = [c for c in archive.cutoffs(event_key) if c.time < target_start]
    if cutoff_label == "after_grid":
        from .archive import Cutoff
        from .race import grid_published
        if not before:
            return None
        last = before[-1]
        published = grid_published(archive, event_key, target_start)
        time = max(last.time, published) if published is not None else last.time
        return Cutoff(event_key, "after_grid", time, last.anchor_session)
    if cutoff_label == "last":
        return before[-1] if before else None
    return next((c for c in before if c.label == cutoff_label), None)


def prepare(archive, session_type, cutoff_label, seasons, allow_holdout=False):
    """Examples (target and cutoff) for every championship event in `seasons`."""
    examples = []
    events = archive.events[~archive.events.is_testing & archive.events.season.isin(seasons)]
    for event_key in events.sort_values(["season", "round"]).event_key:
        target = session_target(archive, event_key, session_type, allow_holdout=allow_holdout)
        if target is None or target.empty:
            continue
        target_session = archive.sessions[archive.sessions.session_id == target.session_id.iloc[0]].iloc[0]
        cutoff = select_cutoff(archive, event_key, cutoff_label, target_session.scheduled_start_utc)
        if cutoff is None:
            continue
        target = target.sort_values("driver_number", key=lambda s: s.astype(int)).reset_index(drop=True)
        target = _roster_at_cutoff(archive, event_key, cutoff.time, target)
        from .laps import wet_session
        # the condition the forecast is asked for: in evaluation the one the session ran in,
        # so a dry and a wet forecast are each scored on their own condition
        condition = "wet" if wet_session(archive._table(target_session.session_id, "laps")) else "dry"
        example = Example(
            event_key=event_key, season=int(event_key[:4]), session_type=session_type, cutoff_label=cutoff_label,
            cutoff_time=cutoff.time, target_available_at=target_session.available_at_utc,
            driver_numbers=target.driver_number.tolist(), driver_ids=target.driver_id.tolist(),
            positions=target.position.to_numpy(),
            outcomes=[None if pd.isna(o) else o for o in target.outcome],
            excluded=target.excluded.to_numpy(dtype=bool), band_rank=np.array([]),
            cutoff_session=cutoff.anchor_session, team_ids=target.team_id.tolist(),
            lineage_ids=target.lineage_id.tolist() if "lineage_id" in target else [], condition=condition)
        example.band_rank = dense_ranks(rank_championship(archive.view(cutoff), example))
        examples.append(example)
    return examples


def _roster_at_cutoff(archive, event_key, cutoff_time, target):
    """The drivers a forecast is made for, as known at the cutoff, aligned with their
    actual results.

    The roster is the event's latest FIA entry list published before the cutoff (its
    race drivers): a target driver it does not list is a late substitute and is not
    forecast, and a listed driver without a classification withdrew and is forecast
    but not scored. Without such a list (or with a name it could not resolve) the
    target's entrants stand in for it, corrected by `_substitutions_seen`.

    Actual classification positions are kept as they are (absolute positions are what
    a forecast is scored against)."""
    target = target.assign(driver_number=target.driver_number.astype(str))
    entered = _entry_list_at(archive, event_key, cutoff_time)
    if entered is None:
        rows = _substitutions_seen(archive, event_key, cutoff_time, target)
    else:
        rows = [row._asdict() for row in target.itertuples(index=False) if row.driver_id in entered]
        missing = set(entered) - set(target.driver_id)
        for driver in sorted(missing):
            seat = _latest_seat(archive, driver, cutoff_time, entered[driver])
            if seat is not None:
                rows.append({**{c: None for c in target.columns}, "session_id": target.session_id.iloc[0],
                             "driver_number": seat[0], "driver_id": driver, "lineage_id": seat[1],
                             "position": np.nan, "outcome": None, "excluded": True})
    roster = pd.DataFrame(rows, columns=target.columns)
    # A substitute may be absent from the result. Recover the listed driver's
    # team from the same released entrant history used for the live seat.
    if "team_id" in roster and entered is not None:
        from .live import _seat
        for i in roster.index[roster.team_id.isna()]:
            driver = roster.at[i, "driver_id"]
            seat = _seat(archive, driver, cutoff_time, event_key) or _seat(archive, driver, cutoff_time)
            if seat and pd.notna(seat[1]):
                roster.at[i, "team_id"] = seat[1]
    roster = roster.sort_values("driver_number", key=lambda s: s.astype(int)).reset_index(drop=True)
    roster["excluded"] = roster.excluded.fillna(False).astype(bool) | roster.position.isna()
    roster["position"] = roster.position.fillna(0).astype(int)        # 0: not scored (excluded)
    return roster


def _entry_list_at(archive, event_key, cutoff_time):
    """{driver ID: number printed on the list} of the race drivers of the event's latest
    entry list published at or before the cutoff; None without one or when a name on
    it is unresolved."""
    lists = getattr(archive, "entry_lists", None)
    if lists is None:
        return None
    published = lists[(lists.event_key == event_key) & (lists.published_utc <= cutoff_time)]
    if published.empty:
        return None
    latest = published[published.doc_number == published.sort_values(["published_utc", "doc_number"]).doc_number.iloc[-1]]
    race = latest[latest.role == "race"]
    if race.driver_id.isna().any() or len(race) < 10:
        return None
    numbers = race.raw_number if "raw_number" in race else pd.Series([None] * len(race), index=race.index)
    return dict(zip(race.driver_id, numbers))


def _latest_seat(archive, driver_id, cutoff_time, printed=None):
    """(driver number, lineage) of a listed driver as known at the cutoff: his latest
    archived session available by then; the number printed on the entry list when he
    has none, lineage unknown. The extractor leaves footnote superscripts out of the
    printed number."""
    seen = archive.entrants[archive.entrants.driver_id == driver_id].drop(columns=["event_key"], errors="ignore").merge(
        archive.sessions[["session_id", "available_at_utc"]], on="session_id")
    seen = seen[seen.available_at_utc <= cutoff_time].sort_values("available_at_utc")
    if not seen.empty:
        last = seen.iloc[-1]
        return str(last.driver_number), last.lineage_id
    if printed is None or pd.isna(printed):
        return None
    return str(printed), None


def _substitutions_seen(archive, event_key, cutoff_time, target):
    """Rows of the target's entrants, a car's entered driver replaced by its regular
    driver when the substitution is visible at the cutoff: the entered driver has run
    no session of the event yet and a regular of the car (`_regular_drivers`) ran its
    latest session instead (Stroll at the 2020 Eifel GP, before Hulkenberg was called
    in). Practice-only reserves are never regulars, and a driver who missed practice
    stays entered."""
    sessions = archive.sessions
    run = sessions[(sessions.event_key == event_key) & (sessions.available_at_utc <= cutoff_time)]
    if "lineage_id" not in target:
        return [row._asdict() for row in target.itertuples(index=False)]
    if run.empty:
        return _regulars_before_the_weekend(archive, event_key, cutoff_time, target)
    entrants = archive.entrants
    ran = set(entrants[entrants.session_id.isin(run.session_id)].driver_id.dropna())
    latest = run.sort_values("available_at_utc").iloc[-1]
    in_latest = entrants[entrants.session_id == latest.session_id]
    regulars = _regular_drivers(archive, event_key)
    rows = []
    for row in target.itertuples(index=False):
        replacement = None
        if row.driver_id not in ran and pd.notna(row.lineage_id):
            stand = in_latest[(in_latest.lineage_id == row.lineage_id) & ~in_latest.driver_id.isin(set(target.driver_id))]
            regular = stand[stand.driver_id.isin(regulars.get(row.lineage_id, set()))]
            if not regular.empty:
                replacement = regular.iloc[0]
        if replacement is None:
            rows.append(row._asdict())
        else:
            rows.append({**row._asdict(), "driver_number": str(replacement.driver_number),
                         "driver_id": replacement.driver_id, "position": np.nan, "outcome": None, "excluded": True})
    return rows


def _regulars_before_the_weekend(archive, event_key, cutoff_time, target):
    """Before any session of the event, without an entry list: a target driver who is
    not a regular of his car is a substitute announced later (Bearman for Sainz,
    Saudi Arabia 2024), so the car's regular is forecast instead, excluded from
    scoring."""
    regulars = _regular_drivers(archive, event_key)
    entered = set(target.driver_id)
    rows = []
    for row in target.itertuples(index=False):
        car = regulars.get(row.lineage_id, set()) if pd.notna(row.lineage_id) else set()
        missing = sorted(car - entered)
        seat = _latest_seat(archive, missing[0], cutoff_time) if car and row.driver_id not in car and missing else None
        if seat is None:
            rows.append(row._asdict())
        else:
            entered.add(missing[0])
            rows.append({**row._asdict(), "driver_number": seat[0], "driver_id": missing[0], "position": np.nan,
                         "outcome": None, "excluded": True})
    return rows


REGULAR_SESSIONS = ("FP2", "FP3", "Q", "SQ", "S", "R")     # first practice is where reserves drive


def _regular_drivers(archive, event_key):
    """lineage -> its regular drivers: those who drove it in second or third practice
    or a competitive session at the car's most recent earlier event of the season
    (reserves drive first practice only). Looking back to the car's latest event, not
    a fixed one, follows a replacement from its first full weekend on."""
    events = archive.events[~archive.events.is_testing].sort_values(["season", "round"]).reset_index(drop=True)
    keys = list(events.event_key)
    if event_key not in keys:
        return {}
    here = keys.index(event_key)
    season = events.season.iloc[here]
    earlier = [keys[i] for i in range(here - 1, -1, -1) if events.season.iloc[i] == season]
    sessions = archive.sessions[archive.sessions.event_key.isin(earlier)
                                & archive.sessions.session_type.isin(REGULAR_SESSIONS)][["session_id", "event_key"]]
    entrants = archive.entrants.drop(columns=["event_key"], errors="ignore").merge(sessions, on="session_id")
    regulars = {}
    for event in earlier:                                 # most recent first
        for lineage, drivers in entrants[entrants.event_key == event].groupby("lineage_id").driver_id:
            regulars.setdefault(lineage, set(drivers.dropna()))
    return regulars


def walk_forward(examples, models, archive, train_examples=(), fit_cache=None, keep_forecasts=False):
    """Before each example, fit every model on targets that finished before its cutoff,
    then forecast from an ArchiveView at the cutoff. Model instances persist through the
    run, so a model can decide how often to refit its own parameters."""
    pool = sorted([*train_examples, *examples], key=lambda e: e.target_available_at)
    registry = model_registry()
    instances = {name: registry[name]() for name in models}
    for model in instances.values():
        if fit_cache is not None and hasattr(model, "fit_cache"):
            model.fit_cache = fit_cache

    def view_for(example):
        return archive.view(example.cutoff_time)

    rows, settings, kept = [], {}, []
    for example in examples:
        history = [e for e in pool if e.target_available_at < example.cutoff_time]
        view = view_for(example)
        for name, model in instances.items():
            model.fit(history, view_for)
            forecast = model.predict(view, example)
            if forecast is None:
                continue
            # a mixture also reports its components, each scored as its own model
            for one in [forecast, *forecast.metadata.pop("components", [])]:
                record_settings(settings, one, example)
                rows.append({"event_key": example.event_key, "season": example.season, "model": one.model,
                             **({"served_by": one.metadata["served_by"]} if "served_by" in one.metadata else {}),
                             **score(one, example)})
                if keep_forecasts:
                    kept.extend(forecast_rows(one, example))
    scores = pd.DataFrame(rows)
    scores.attrs["settings"] = settings
    scores.attrs["forecasts"] = pd.DataFrame(kept) if keep_forecasts else None
    return scores


def forecast_rows(forecast, example):
    """One row per entrant: its position distribution, expected position and spread,
    its five-way outcome probabilities (races; None otherwise) and what happened (for
    error analysis)."""
    n = forecast.position_probs.shape[1]
    places = np.arange(1, n + 1)
    expected = forecast.position_probs @ places
    spread = np.sqrt(np.clip(forecast.position_probs @ places ** 2 - expected ** 2, 0, None))
    return [{"event_key": example.event_key, "season": example.season, "model": forecast.model,
             "driver_number": str(d), "actual": int(a), "excluded": bool(x), "expected": float(e), "spread": float(s),
             "probs": p.tolist(), "outcomes": None if o is None else o.tolist()}
            for d, a, x, e, s, p, o in zip(forecast.driver_numbers, example.positions, example.excluded, expected, spread,
                                           forecast.position_probs,
                                           [None] * len(forecast.driver_numbers) if forecast.outcome_probs is None
                                           else forecast.outcome_probs)]


def common_events(scores):
    """Only events every model forecast, so means compare like with like."""
    models = scores.model.nunique()
    counts = scores.groupby("event_key").model.nunique()
    return scores[scores.event_key.isin(counts[counts == models].index)]


def summarise(scores):
    common = common_events(scores)
    metrics = [c for c in scores.columns if c not in ID_COLUMNS]
    overall = common.groupby("model")[metrics].mean()
    overall.insert(0, "events", common.groupby("model").event_key.nunique())
    by_season = common.groupby(["model", "season"])[metrics].mean()
    return overall, by_season


BLOCK_EVENTS = 4             # consecutive events resampled together (shared team form and model state)
DEGRADATION_MARGIN = 3e-4    # RPS: a model is "not acceptably worse" if its 90% upper bound is below this
MIN_BLOCKS = 3               # fewer independent blocks than this: the block interval is withheld


def _block_means(diff, resamples, rng, block):
    """Bootstrap means resampling blocks of `block` consecutive events (circular)."""
    n = diff.size
    starts = rng.integers(0, n, size=(resamples, -(-n // block)))
    index = (starts[:, :, None] + np.arange(block)[None, None, :]) % n
    return diff[index.reshape(resamples, -1)[:, :n]].mean(axis=1)


def compare(scores, reference, metric="rps", lower_is_better=True, resamples=2000, seed=0):
    """Paired per-event difference of each model against `reference` on common events,
    in event order, with 90% intervals from an event bootstrap and from a block
    bootstrap (BLOCK_EVENTS consecutive events: neighbouring races share team form and
    model state, so single-event resampling overstates certainty).

    Verdicts use the block interval: better beyond noise when it lies below zero,
    worse beyond noise when it lies above zero, and within the degradation margin when
    its upper end is below DEGRADATION_MARGIN ("not significantly worse" alone does not
    show that a loss is small)."""
    common = common_events(scores)
    table = common.pivot_table(index="event_key", columns="model", values=metric).sort_index()
    base = f"baseline:{reference}" if f"baseline:{reference}" in table else reference
    rows = []
    for model in table.columns:
        if model == base:
            continue
        diff = (table[model] - table[base]).dropna().to_numpy()
        if not lower_is_better:
            diff = -diff
        rng = np.random.default_rng(seed)
        events = rng.choice(diff, size=(resamples, diff.size)).mean(axis=1)
        low, high = np.quantile(events, [0.05, 0.95])
        if diff.size >= MIN_BLOCKS * BLOCK_EVENTS:
            blocks = _block_means(diff, resamples, np.random.default_rng(seed), BLOCK_EVENTS)
            block_low, block_high = np.quantile(blocks, [0.05, 0.95])
        else:                         # too few independent blocks: no block verdict
            block_low = block_high = np.nan
        rows.append({"model": model, "reference": base, "metric": metric, "events": diff.size,
                     "mean_difference": diff.mean(), "interval_90_low": low, "interval_90_high": high,
                     "block_90_low": block_low, "block_90_high": block_high,
                     "verdict": ("none" if np.isnan(block_low) else "better" if block_high < 0
                                 else "worse" if block_low > 0 else "noise"),
                     "better_beyond_noise": bool(block_high < 0), "worse_beyond_noise": bool(block_low > 0),
                     "within_margin": bool(block_high < DEGRADATION_MARGIN),     # NaN compares False: no verdict
                     "share_of_events_better": float(np.mean(diff < 0))})
    return pd.DataFrame(rows)


SEASON_STAGES = ((1, 3), (4, 8), (9, 14), (15, 99))   # rounds; the last stage is checked on its own
SEED_BATCHES = 3             # a gain under DEGRADATION_MARGIN counts only on the mean over this many seed batches


def batch_mean(scores_list):
    """Scores averaged per (event, model) over seed batches (each a run's
    scores.csv frame); only events and models present in every batch. The protocol
    judges a small gain on these per-race means (common random numbers within each
    batch), so one lucky batch cannot decide."""
    if not scores_list:
        return pd.DataFrame()
    keys = ["event_key", "model"]
    common = set.intersection(*[set(map(tuple, s[keys].itertuples(index=False))) for s in scores_list])
    frames = [s[[tuple(k) in common for k in s[keys].itertuples(index=False)]] for s in scores_list]
    stacked = pd.concat(frames, ignore_index=True)
    numeric = [c for c in stacked.columns if c not in keys + ["season"] and pd.api.types.is_numeric_dtype(stacked[c])]
    out = stacked.groupby(keys + ["season"], as_index=False)[numeric].mean()
    out["batches"] = len(scores_list)
    return out


def stage_comparison(scores, reference):
    """`compare` within each stage of the season (by round). Stages are small (15-34
    events): they show harm in a part of the season, not a gain."""
    rounds = scores.event_key.str[-2:].astype(int)
    tables = []
    for first, last in SEASON_STAGES:
        part = scores[(rounds >= first) & (rounds <= last)]
        if part.event_key.nunique() >= 5:
            label = f"{first}+" if last == 99 else f"{first}-{last}"
            tables.append(compare(part, reference).assign(stage=label))
    return pd.concat(tables, ignore_index=True) if tables else pd.DataFrame()


def git_revision():
    """HEAD, and whether tracked files had uncommitted changes when the run started."""
    try:
        head = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], capture_output=True,
                               text=True, check=True).stdout.strip() != ""
        return {"head": head, "uncommitted_changes": dirty}
    except (OSError, subprocess.CalledProcessError):
        return None


def run(session_type, cutoff_label, seasons, models, warmup=(2018,), allow_holdout=False, archive=None, out=None,
        reference="uniform", fit_cache=None, keep_forecasts=False):
    archive = archive or Archive()
    revision = git_revision()   # the code the run starts with; the tree may change while it runs
    # the history reaches the first evaluated season whatever `seasons` is; a held-out season
    # in it needs the same permission as one evaluated
    warmup = tuple(sorted(set(warmup) | set(range(min(warmup), min(seasons)))))
    held = (set(seasons) | set(warmup)) & HOLDOUT_SEASONS
    if held and not allow_holdout:
        raise PermissionError(f"seasons {sorted(held)} are held out")
    if reference == "uniform" and "uniform" not in models:
        # refused before the run, not after it (the comparison needs the reference's scores)
        raise ValueError("the reference 'uniform' is not among the models: add it or pass another reference")
    if fit_cache is not None:
        fit_cache.prime(archive.root, seasons)
    train = prepare(archive, session_type, cutoff_label, warmup, allow_holdout=allow_holdout)
    examples = prepare(archive, session_type, cutoff_label, seasons, allow_holdout=allow_holdout)
    scores = walk_forward(examples, models, archive, train, fit_cache, keep_forecasts)
    if out is not None:             # saved first: a failing comparison must not lose the run
        out.mkdir(parents=True, exist_ok=True)
        scores.to_csv(out / "scores.csv", index=False)
        if scores.attrs.get("forecasts") is not None:
            scores.attrs["forecasts"].to_parquet(out / "forecasts.parquet", index=False)
    if reference != "uniform" and reference not in set(scores.model):
        raise ValueError(f"reference {reference} was not evaluated: add its model to --models"
                         + (f" (scores saved in {out})" if out is not None else ""))
    overall, by_season = summarise(scores)
    comparison = compare(scores, reference)
    stages = stage_comparison(scores, reference)
    from . import baselines as _baselines, pace as _pace, race as race_module
    manifest = {
        "session_type": session_type, "cutoff": cutoff_label, "seasons": list(seasons), "warmup": list(warmup),
        "models": list(models), "events": len(examples), "git_revision": revision,
        "fit_cache": None if fit_cache is None else str(fit_cache.folder),
        "reference_manifest": json.loads((archive.root / "reference" / "manifest.json").read_text(encoding="utf-8"))
        .get("built_at_utc"), "allow_holdout": allow_holdout,
        # module settings that change the scores (set by the CLI), for compare-batches
        "seed_batch": _baselines.SEED_BATCH, "race_draws": race_module.DRAWS, "race_fit_draws": race_module.FIT_DRAWS,
        # qualifying forecasts draw pace.DRAWS whatever --draws says (that sets the race simulator)
        "qualifying_draws": _pace.DRAWS,
    }
    if out is not None:
        out.mkdir(parents=True, exist_ok=True)
        scores.to_csv(out / "scores.csv", index=False)
        overall.to_csv(out / "overall.csv")
        by_season.to_csv(out / "by_season.csv")
        comparison.to_csv(out / "comparison.csv", index=False)
        stages.to_csv(out / "stages.csv", index=False)
        (out / "settings.json").write_text(json.dumps(scores.attrs.get("settings", {}), indent=2, default=float),
                                           encoding="utf-8")
        (out / "manifest.json").write_text(json.dumps(manifest, indent=2, default=str), encoding="utf-8")
    return scores, overall, by_season, comparison, manifest
