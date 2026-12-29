"""`predictor yearly-values SEASON`: measures the values a new season needs, on the seasons before it.

    predictor yearly-values 2028               measures and stores every value of 2028
    predictor yearly-values 2028 --dry-run     measures and shows them, stores nothing

Run it once the season before is over and its results are checked, before `predictor weekend prepare-season`. It stores one
row of season_values.csv and the season's rows of qualifying_form.csv:

  stint_scale   how far the reported error of a race pace understates the real one (stintnoise)
  wear_scale    the tyre wear that gives the measured gain of a new set, every race counting the same (race_learning)
  exit_shift    the shift on the log-odds of a pass on the first flying lap after a green stop that makes the simulated
                passes as frequent as the real ones, in the same race, gap, tyre age and train or not
  pace_spread   of SPREADS, the spread of the race pace draws with the best finishing orders
  slot_level, slot_slope   retirement by starting place, on top of the forecast's own chance
  the weights of the qualifying correction at each moment of a weekend

What the measurements need of a past race or qualifying (the inputs of its forecast) is worked out once and kept in
`yearly-values/` of the data root, so a year adds only its own races; without that folder every season is worked out
again, which takes hours. The finished season's own pack is used while it is valid."""
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager
import os
import pickle
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import race_sim, season_values

FIRST_RACES, FIRST_PASSES = 2020, 2021       # seasons the pace spread and the passes are measured from
FIRST_QUALIFYING = "2019-10"                 # nine qualifyings to learn from before the first
FIRST_SLOTS, SLOT_RESULTS = 2018, 2010       # retirements read; results before them for the base rate
SPREADS = (1.0, 0.85, 0.7, 0.55)
PASS_DRAWS = 500
CLOSE = 1.5                                  # s behind the car ahead: a lap that can bring a pass
FINISHED = ("win", "other_points", "outside_points")
MOMENTS = {"pre_weekend": "pre_weekend", "after_FP1": "after_FP1", "after_FP2": "after_FP2", "after_SQ": "last",
           "last": "last"}                   # rows of qualifying_form.csv: the forecast they are learned from
WORKERS = 4
LIMITS = {"stint_scale": (1, 30), "wear_scale": (0.5, 5), "exit_shift": (-1, 4), "pace_spread": (0.4, 1.0),
          "slot_level": (-1.5, 1.5), "slot_slope": (-1.5, 2.0)}   # outside: something went wrong, nothing is stored


def folder(data_root):
    return Path(data_root) / "yearly-values"


def _save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


# ----------------------------------------------------------------------------- what past forecasts were given
class _Given(Exception):
    pass


class _Stop:
    @staticmethod
    def simulate(*args):
        raise _Given(args)


@contextmanager
def _kernel_stopped():
    kernel, race_sim.predictor_race_native = race_sim.predictor_race_native, _Stop
    try:
        yield
    finally:
        race_sim.predictor_race_native = kernel


def simulator_arguments(mixture, view, example):
    """What the native simulator is given for a race forecast after qualifying, without the values of the race day."""
    from .race_learning import simulator_inputs
    part, race, grid, setting, context, seed = simulator_inputs(mixture, view, example)
    try:
        with _kernel_stopped():
            part.order(race, grid, setting, context, seed)
    except _Given as given:
        args = list(given.args[0])
        args[1] = args[1][:1].copy()                 # the same grid in every simulated race
        return args
    raise RuntimeError("the simulator was not reached")


def collect_races(archive, season, fit_cache, log=print):
    """Keeps the simulator's inputs of every race of `season`: races/KEY.pkl."""
    from . import routes, weekend
    from .models import model_registry
    out = folder(archive.root) / "races"
    every = weekend.history(archive, "R", "last", season, before=pd.Timestamp(f"{season + 1}-01-01", tz="UTC"))
    todo = [e for e in every if e.season == season and not (out / f"{e.event_key}.pkl").is_file()]
    if not todo:
        return
    log(f"races of {season}: {len(todo)} to work out")
    batch, start = routes.SEED_BATCHES[0], pd.Timestamp(f"{season}-01-01", tz="UTC")
    weekend._set_batch(batch)
    pack, view = weekend.SeasonPack(archive.root, season), weekend.ViewFor(archive)
    if not pack.problems():
        model = pack.load("R", "last", batch, archive)
    else:
        log(f"races of {season}: no valid season pack, so its race settings are fitted first")
        model = weekend._share(model_registry()[routes.MODELS["R"]]())
        model.fit_cache = fit_cache
        model.fit([e for e in every if e.target_available_at < start], view)
        weekend._warm(model, season, "last", archive.view(start))
    for example in todo:
        model.fit([e for e in every if e.target_available_at < example.cutoff_time], view)
        args = simulator_arguments(model.models["last"], archive.view(example.cutoff_time), example)
        session = archive.sessions[(archive.sessions.event_key == example.event_key)
                                   & (archive.sessions.session_type == "R")].session_id.iloc[0]
        _save(out / f"{example.event_key}.pkl", pickle.dumps(dict(
            args=args, ids=example.driver_ids, numbers=[str(n) for n in example.driver_numbers], outcomes=example.outcomes,
            excluded=np.asarray(example.excluded), positions=example.positions, session=session)))


def collect_qualifying(archive, label, season, fit_cache, log=print):
    """Keeps, for every dry qualifying before `season`, the facts of the correction and the pace that came out:
    qualifying/LABEL/KEY.npz."""
    from . import qualifying_form as form, routes, weekend
    from .models import model_registry
    from .pace import PaceModel
    out = folder(archive.root) / "qualifying" / label
    every = weekend.history(archive, "Q", label, season)
    todo = [e for e in every if e.event_key >= FIRST_QUALIFYING and not (out / f"{e.event_key}.npz").is_file()]
    if not todo:
        return
    log(f"qualifying {label}: {len(todo)} to work out")
    weekend._set_batch(routes.SEED_BATCHES[0])
    model = model_registry()[routes.MODELS["Q"]]()
    model.fit_cache = fit_cache
    model.fit([], weekend.ViewFor(archive))
    circuits = dict(zip(archive.events.event_key, archive.events.circuit_id))
    for example in todo:
        view, key = archive.view(example.cutoff_time), example.event_key
        if "Q" in set(view.sessions[view.sessions.event_key == key].session_type):
            continue
        session = archive.sessions[(archive.sessions.event_key == key)
                                   & (archive.sessions.session_type == "Q")].session_id.iloc[0]
        after = archive.view(example.target_available_at + pd.Timedelta(days=2))
        pace = form.read_qualifying(after, session).dropna(subset=["driver"]).set_index("driver").pace
        real = np.array([pace.get(d, np.nan) for d in example.driver_ids], dtype=float)
        part = model.models[model.route(example, view)]
        part._ensure_hyper(view, example.season)
        mean, _ = PaceModel.distribution(part, view, example)
        facts = form.facts(view, example, mean, circuits.get)
        if label != "pre_weekend":
            facts = np.hstack([facts, form.practice_facts(view, example)])
        out.mkdir(parents=True, exist_ok=True)
        with open(out / f"{key}.tmp", "wb") as handle:
            np.savez(handle, X=facts, y=real)
        os.replace(out / f"{key}.tmp", out / f"{key}.npz")


# ----------------------------------------------------------------------------- the values
def qualifying_weights(data_root, season):
    """The season's rows of qualifying_form.csv."""
    from . import qualifying_form as form
    names, out = form.FACTS + form.PRACTICE_FACTS, []
    for moment, label in MOMENTS.items():
        count = len(form.FACTS) if moment in ("pre_weekend", "after_SQ") else len(names)
        facts, real = [], []
        for path in sorted((folder(data_root) / "qualifying" / label).glob("*.npz")):
            if FIRST_QUALIFYING <= path.stem < str(season):
                with np.load(path) as saved:
                    timed = np.isfinite(saved["y"])
                    facts.append(saved["X"][timed])
                    real.append(saved["y"][timed])
        facts, real = np.concatenate(facts), np.concatenate(real)
        forecast = facts[:, len(form.FACTS) - 1]                       # the last fact of every weekend: the forecast itself
        out.append(form.fit(facts[:, :count], real - forecast, names[:count]).assign(cutoff=moment, season=season))
    return pd.concat(out)[["cutoff", "season", "fact", "missing", "middle", "scale", "weight"]].reset_index(drop=True)


def slot_panel(archive, season):
    """Every car of the races before `season`: its starting slot, whether it retired and the chance its forecast gave."""
    from . import routes, weekend
    from .models import model_registry
    from .retirements import classify_status
    from .targets import RETIREMENTS
    every, view = weekend.history(archive, "R", "last", season), weekend.ViewFor(archive)
    model, rows = model_registry()[routes.MODELS["R"]]().models["last"], []
    for example in every:
        if example.season <= FIRST_SLOTS:
            continue
        model.fit([e for e in every if e.target_available_at < example.cutoff_time], view)
        detailed, simple = (part.retirements for part in model.components)
        mechanical, incident = detailed.chances(example)
        risk = (np.clip(mechanical + incident, 0, 0.95) + simple.retire_rate) / 2
        rows += [dict(event=example.event_key, driver=driver, risk=chance, retired=float(outcome in RETIREMENTS))
                 for driver, chance, outcome, out in zip(example.driver_ids, risk, example.outcomes, example.excluded)
                 if not out and outcome is not None]
    results = pd.read_parquet(archive.root / "external" / "jolpica" / "tables" / "results.parquet")
    results = results[results.season.astype(int).between(SLOT_RESULTS, season - 1)]
    status = results.status.astype(str).str.lower()
    results = results[~status.str.contains("not start|qualify|withdrew|excluded|disqualified|107")]
    finished = results.status.map(classify_status).eq("finished") | results.positionText.astype(str).str.isdigit()
    grid = results.grid.astype(float)
    cars = pd.DataFrame({"event": results.season.astype(int).astype(str) + "-" + results["round"].astype(int).map("{:02d}".format),
                         "driver": results.Driver_driverId, "grid": grid.where(grid > 0, 21.0), "stopped": (~finished).astype(float)})
    base, bases = 0.15, {}
    for event, race in cars.groupby("event", sort=True):               # the field's rate of the races before
        bases[event] = base
        base = 0.98 * base + 0.02 * race.stopped.mean()
    cars["base"] = cars.event.map(bases)
    return cars[cars.event >= str(FIRST_SLOTS)].merge(pd.DataFrame(rows), on=["event", "driver"], how="left")


def slot_effect(panel):
    """(level, slope per ten slots) on the log-odds of retiring, pulled towards none."""
    from scipy.optimize import minimize
    from scipy.special import expit, logit
    retired = panel.retired.fillna(panel.stopped).to_numpy(float)
    offset = logit(panel.risk.fillna(panel.base).clip(0.02, 0.6)).to_numpy(float)
    slot = ((panel.grid - 10.5) / 10).to_numpy(float)
    middle, scale = slot.mean(), slot.std(ddof=1)
    design, pull = np.column_stack([np.ones(len(slot)), (slot - middle) / scale]), np.array([2.0, 20.0])

    def loss(b):
        z = design @ b + offset
        return (np.logaddexp(0, z) - retired * z).sum() + 0.5 * (pull * b) @ b, design.T @ (expit(z) - retired) + pull * b
    level, slope = minimize(loss, np.zeros(2), jac=True).x.round(3)
    return float(level - slope / scale * middle), float(slope / scale)


def _race(path):
    """(saved inputs, laps) of a dry race with stops; None for another one."""
    saved = pickle.loads(path.read_bytes())
    root, session = path.parents[2], saved["session"]
    laps = pd.read_parquet(root / "sessions" / session[:4] / session / "normalized" / "laps.parquet")
    wet = laps.Compound.astype(str).str.upper().isin(["INTERMEDIATE", "WET"]).mean() >= 0.05
    return None if wet or not saved["args"][19] > 0 else (saved, laps)          # args[19]: the time a stop costs


def _tyre_ages(stops):
    age, count = np.zeros(stops.shape), np.zeros((stops.shape[0], stops.shape[2]))
    for lap in range(stops.shape[1]):
        count = count + 1
        age[:, lap] = count
        count = np.where(stops[:, lap], 0, count)
    return age


def _chases(time, entry, out, good, age, life):
    """Every lap started within CLOSE of the car ahead, both on the same lap, by a car on its first flying lap after a
    green stop (`fresh`) or in ordinary running, and whether it was ahead a lap later. Arrays: races x laps x cars."""
    races, count, cars = time.shape
    flat = np.where(np.isfinite(time), time, np.inf).reshape(races, -1)
    order = np.argsort(flat, axis=1, kind="stable")
    ordered, gaps, before = np.take_along_axis(flat, order, 1), np.full(flat.shape, np.inf), np.full(order.shape, -1)
    with np.errstate(invalid="ignore"):
        gaps[:, 1:] = ordered[:, 1:] - ordered[:, :-1]
    before[:, 1:] = order[:, :-1]
    gap, ahead = np.empty_like(flat), np.empty_like(order)
    np.put_along_axis(gap, order, np.nan_to_num(gaps, nan=np.inf), 1)
    np.put_along_axis(ahead, order, before, 1)
    gap, ahead = gap.reshape(time.shape), ahead.reshape(time.shape)
    a, lap, car = np.nonzero((gap > 0) & (gap < CLOSE))
    inside = (lap >= 3) & (lap + 1 < count)
    a, lap, car = a[inside], lap[inside], car[inside]
    leader, same_lap = ahead[a, lap, car] % cars, ahead[a, lap, car] // cars == lap
    fresh = out[a, lap, car] & entry[a, lap - 1, car]
    ordinary = good[a, lap, car] & good[a, lap - 1, car] & (age[a, lap, car] >= 4)
    keep = (same_lap & (fresh | ordinary) & good[a, lap - 2, car] & good[a, lap, leader] & good[a, lap + 1, car]
            & good[a, lap + 1, leader])
    a, lap, car, leader, fresh = a[keep], lap[keep], car[keep], leader[keep], fresh[keep]
    return pd.DataFrame(dict(fresh=fresh, gap=gap[a, lap, car], age=life[a, lap, leader] - life[a, lap, car],
                             train=gap[a, lap, leader] < CLOSE, passed=time[a, lap + 1, car] < time[a, lap + 1, leader])), \
        (a, lap, car, leader)


def _cells(chases):
    code = ((np.floor(chases.gap / 0.5) * 6 + np.searchsorted([0, 5, 10, 15, 20], chases.age)) * 2 + chases.train).astype(int)
    return np.where(chases.age.isna(), -1, code)


def exits(path):
    """The real chases of a race on the first flying lap after a green stop beside the simulated ones of the same cell:
    (cell of each real one, whether it passed, cells and chances of the simulated ones, their number by cell); None
    without both."""
    race = _race(path)
    if race is None:
        return None
    saved, laps = race
    args, count = list(saved["args"]), saved["args"][4]
    laps = laps[laps.LapNumber <= count].assign(
        number=lambda f: f.DriverNumber.astype(str), seconds=lambda f: f.LapTime.dt.total_seconds(),
        end=lambda f: f.Time.dt.total_seconds(), into=lambda f: f.PitInTime.notna().astype(float),
        out=lambda f: f.PitOutTime.notna().astype(float), green=lambda f: f.TrackStatus.astype(str).str.fullmatch("1+").astype(float))

    def real(name):
        return laps.pivot_table(index="LapNumber", columns="number", values=name, aggfunc="first").reindex(
            index=pd.RangeIndex(1, count + 1), columns=saved["numbers"]).to_numpy(float)[None]
    time, into, out, green, seconds = real("end"), real("into") == 1, real("out") == 1, real("green") == 1, real("seconds")
    good = np.isfinite(seconds) & np.isfinite(time) & green
    actual, _ = _chases(time, into & green, out & ~into & good, good & ~into & ~out, _tyre_ages(into), real("TyreLife"))

    args[0] = np.ascontiguousarray(args[0][:PASS_DRAWS])
    args[1] = np.ascontiguousarray(np.broadcast_to(args[1], args[0].shape))
    args[35] = True                                                    # the lap-by-lap record
    trace = race_sim.predictor_race_native.simulate(*args)
    time, event = np.asarray(trace["time"]).copy(), np.asarray(trace["event"])
    time[~np.broadcast_to(np.arange(count)[None, :, None] < np.asarray(trace["run"])[:, None, None], time.shape)] = np.nan
    # the simulator's times are against a normal lap
    time += np.arange(1, count + 1)[None, :, None] * np.nanmedian(np.where(good, seconds, np.nan))
    calm = np.isfinite(time) & ~np.isnan(np.asarray(trace["wear_age"])).all(2, keepdims=True)
    last = np.zeros_like(event)
    last[:, 1:] = event[:, :-1]
    good = calm & (event == 0) & ~np.isin(last, (1, 2, 3))
    good[:, 0] = False
    age = _tyre_ages(np.isin(event, (1, 2, 4)))
    simulated, (a, lap, car, leader) = _chases(time, (event == 1) & calm, calm & (event == 0) & (last == 1), good, age, age)
    decision = np.asarray(trace["pass"])[a, lap + 1, car]              # car ahead, gap, chance, luck
    direct = decision[:, 0] == leader                                  # still the same opponent when it was decided
    if not (simulated.passed.to_numpy()[direct] == (decision[direct, 3] < decision[direct, 2])).all():
        raise RuntimeError(f"{path.stem}: the recorded passes are not those of the race")
    chance = np.where(direct, decision[:, 2], simulated.passed.to_numpy(float))

    actual, fresh = actual[actual.fresh], simulated.fresh.to_numpy()
    real_cells, cells, chance = _cells(actual), _cells(simulated[fresh]), chance[fresh]
    number = np.bincount(cells[cells >= 0], minlength=300)
    matched = np.flatnonzero((real_cells >= 0) & (number[real_cells] >= 10))
    if not len(matched):
        return None
    keep = np.isin(cells, real_cells[matched])
    return real_cells[matched], actual.passed.to_numpy(float)[matched], cells[keep], chance[keep], number


def _shifted(chance, shift):
    odds = np.exp(shift)
    return chance * odds / (1 - chance + chance * odds)


def exit_shift(races):
    """The one shift that makes as many simulated passes as real ones, four even chances added to both."""
    real = sum(passed.sum() for _, passed, *_ in races)
    weight = np.concatenate([np.bincount(cell, minlength=300)[cells] / number[cells] for cell, _, cells, _, number in races])
    chance, shift = np.concatenate([c for *_, c, _ in races]), 0.0
    for _ in range(40):
        p, even = _shifted(chance, shift), _shifted(0.5, shift)
        step = ((p * weight).sum() + 4 * even - real - 2) / ((p * (1 - p) * weight).sum() + 4 * even * (1 - even))
        if abs(step) < 1e-8:
            return float(shift)
        shift -= np.clip(step, -1, 1)
    raise RuntimeError("the shift of the passes after a stop was not found")


def spread_scores(path, wear, shift):
    """The score of the finishing order (finishers only, lower is better) with each of SPREADS; None for a wet race."""
    race = _race(path)
    if race is None:
        return None
    saved, args = race[0], race[0]["args"]
    live = np.flatnonzero([o in FINISHED and not out for o, out in zip(saved["outcomes"], saved["excluded"])])
    place = np.argsort(np.argsort(np.array(saved["positions"], dtype=float)[live])) + 1
    reached = np.arange(1, len(live) + 1) >= place[:, None]
    pace, middle, scores = args[0], args[0].mean(axis=0), []
    for spread in SPREADS:
        given = list(args)
        given[0] = np.ascontiguousarray(middle + spread * (pace - middle))
        given[1] = np.ascontiguousarray(np.broadcast_to(args[1], pace.shape))
        given[2], given[18] = np.append(args[2], shift), args[18] * wear
        order = np.asarray(race_sim.predictor_race_native.simulate(*given))[:, live]
        rank = np.argsort(np.argsort(order, axis=1), axis=1) + 1
        chance = np.stack([(rank <= k).mean(axis=0) for k in range(1, len(live) + 1)], axis=1)
        scores.append(float(((chance - reached) ** 2).sum(axis=1).mean() / (len(live) - 1)))
    return scores


# ----------------------------------------------------------------------------- the command
def unready(archive, season):
    """Why the season before `season` cannot be measured yet ([] when it can)."""
    from . import race_learning, weekend
    races = [e.event_key for e in weekend.history(archive, "R", "last", season) if e.season == season - 1]
    if not races:
        return [f"no race of {season - 1} is in the archive"]
    measured = set(race_learning.measurements(archive.root).event_key)
    return [f"{race} was not measured after its race: run `predictor weekend score {race}`" for race in races if race not in measured]


def measure(data_root, season, fit_cache, log=print):
    """(row of season_values.csv, rows of qualifying_form.csv) of `season`."""
    from . import race_learning
    from .archive import Archive
    from .stintnoise import cut_stint_rows, scale_by_season
    archive, started = Archive(data_root), time.monotonic()
    problems = unready(archive, season)
    if problems:
        raise LookupError("; ".join(problems))
    for label in dict.fromkeys(MOMENTS.values()):
        collect_qualifying(archive, label, season, fit_cache, log)
    for year in range(FIRST_RACES, season):
        collect_races(archive, year, fit_cache, log)
    log(f"inputs ready after {time.monotonic() - started:.0f} s; measuring")
    row, view = {}, archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC"))
    row["stint_scale"] = round(scale_by_season(cut_stint_rows(view, range(FIRST_SLOTS, season), seed=7), [season])[season], 3)
    past = race_learning.measurements(data_root)
    row["wear_scale"] = race_learning.wear_scale(past[past.event_key < str(season)], recent=False)
    row["slot_level"], row["slot_slope"] = slot_effect(slot_panel(archive, season))
    races = [p for p in sorted((folder(data_root) / "races").glob("*.pkl")) if str(FIRST_RACES) <= p.stem < str(season)]
    threads = os.environ.get("RAYON_NUM_THREADS")
    os.environ["RAYON_NUM_THREADS"] = "2"                              # each worker's simulator
    try:
        with ProcessPoolExecutor(WORKERS) as pool:
            found = [r for r in pool.map(exits, [p for p in races if p.stem >= str(FIRST_PASSES)], chunksize=2) if r is not None]
            row["exit_shift"] = exit_shift(found)
            jobs = [pool.submit(spread_scores, p, row["wear_scale"], row["exit_shift"]) for p in races]
            scores = np.array([s for s in (job.result() for job in jobs) if s is not None])
    finally:
        os.environ.pop("RAYON_NUM_THREADS") if threads is None else os.environ.update(RAYON_NUM_THREADS=threads)
    row["pace_spread"] = SPREADS[int(scores.mean(axis=0).argmin())]
    log(f"passes after a stop: {sum(len(r[1]) for r in found)} in {len(found)} races; pace spread: {len(scores)} races, score "
        + ", ".join(f"{s:g}: {v:.5f}" for s, v in zip(SPREADS, scores.mean(axis=0))))
    for name, (low, high) in LIMITS.items():
        if row[name] is None or not low <= row[name] <= high:
            raise RuntimeError(f"{name} came out as {row[name]}, outside {low} to {high}: nothing is stored")
    weights = qualifying_weights(data_root, season)
    if not np.isfinite(weights[["missing", "middle", "scale", "weight"]].to_numpy(float)).all():
        raise RuntimeError("a weight of the qualifying correction is not a number: nothing is stored")
    return row, weights


def store(season, row, weights):
    """Writes the season's values, in place of any it had."""
    from . import qualifying_form
    values = pd.read_csv(season_values.TABLE, float_precision="round_trip")
    values = pd.concat([values[values.season != season], pd.DataFrame([{"season": season, **row}])]).sort_values("season")
    form = pd.read_csv(qualifying_form.TABLE, float_precision="round_trip")
    form = pd.concat([form[form.season != season], weights])
    for path, frame in ((qualifying_form.TABLE, form), (season_values.TABLE, values)):
        _save(path, frame.to_csv(index=False, lineterminator="\n").encode())
    season_values.table.cache_clear()
    qualifying_form.weights.cache_clear()


def run(data_root, season, fit_cache, dry_run=False, log=print):
    try:
        row, weights = measure(Path(data_root), season, fit_cache, log)
    except (LookupError, RuntimeError) as error:
        log(f"ERROR: {error}")
        return 1
    before = season_values.table()
    before = before[before.index < season]
    for name in season_values.WHAT:
        last = before[name].iloc[-1] if len(before) else np.nan
        log(f"  {name:12s} {row[name]:.4f}   ({season - 1}: {last:.4f})")
    log(f"  weights of the qualifying correction: {len(weights)} rows")
    if dry_run:
        log("nothing stored (--dry-run)")
        return 0
    store(season, row, weights)
    lacking = season_values.missing(season)
    log(f"values of {season} stored: next `predictor weekend prepare-season {season}`" if not lacking
        else f"ERROR: {season} still lacks {'; '.join(lacking)}")
    return 0 if not lacking else 1
