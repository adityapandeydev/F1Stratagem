import copy
import json
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import program
from predictor.archive import Archive
from predictor.baselines import Example
from predictor.pace import Hyper, PaceModel
from predictor.program import Recorder

UTC = "UTC"
CARS = {"fast": -1.0, "mid": 0.0, "slow": 1.0}
DRIVERS = {"a": -0.2, "b": 0.2, "c": -0.1, "d": 0.1, "e": 0.0, "f": 0.3}
LINEUP = [("a", "fast"), ("b", "fast"), ("c", "mid"), ("d", "mid"), ("e", "slow"), ("f", "slow")]
PRIORS = {"car": lambda h: h.car_prior, "driver": lambda h: h.driver_prior, "weekend": lambda h: h.weekend_prior}
SETTINGS = dict(car_winter=0.3, driver_winter=0.04, regulation_multiplier=2.5, weekend_prior=0.3, car_drift=0.01,
                robust_dof=0.0)
DRY_LAPS = pd.DataFrame({"LapTime": pd.to_timedelta([90.0], unit="s"), "Compound": ["SOFT"]})     # of a dry qualifying
GOLDEN_EXAMPLES = {  # event, cutoff label, cutoff time
    "before_B": ("2022-02", "pre_weekend", "2022-03-25 00:00"),
    "after_FP1_A": ("2022-01", "after_FP1", "2022-03-18 12:00"),
}


def estimate(recorder, hyper, cars, drivers, session_type="Q"):
    """Mean pace of each (car, driver) under `hyper` at the recorder's current point."""
    rows = recorder.columns(cars, drivers, session_type)
    state = recorder.replay(hyper)
    return state.design(rows) @ state.mean, state


def test_filter_recovers_car_and_driver_pace_from_qualifying_segments():
    rng = np.random.default_rng(1)
    hyper = Hyper(noise={"Q": 0.1}, car_drift=1e-4, driver_drift=1e-4, car_prior=2.0, driver_prior=0.5, weekend_prior=1e-3)
    state = Recorder(("Q",))
    start = pd.Timestamp("2023-01-01", tz=UTC)
    for week in range(30):
        state.advance(start + pd.Timedelta(weeks=week))
        truth = np.array([CARS[c] + DRIVERS[d] for d, c in LINEUP])
        state.update([c for _, c in LINEUP], [d for d, _ in LINEUP], truth + rng.normal(0, 0.1, len(LINEUP)))
    pace, _ = estimate(state, hyper, [c for _, c in LINEUP], [d for d, _ in LINEUP])
    relative = pace - pace.mean()
    truth = np.array([CARS[c] + DRIVERS[d] for d, c in LINEUP])
    assert np.allclose(relative, truth - truth.mean(), atol=0.06)


def _career_run(retire=None):
    """Drivers 'b', 'c' and 'd' and the 'mid' car leave halfway; 'g' arrives."""
    rng = np.random.default_rng(7)
    state = Recorder(("Q", "FP2"), retire=retire)
    time = pd.Timestamp("2021-03-01", tz=UTC)
    for event in range(12):
        lineup = LINEUP if event < 6 else [("a", "fast"), ("g", "fast"), ("e", "slow"), ("f", "slow")]
        cars, drivers = [c for _, c in lineup], [d for d, _ in lineup]
        time += pd.Timedelta(weeks=7)
        state.advance(time)
        state.start_event(event)
        state.update(cars, drivers, rng.normal(90, 0.5, len(lineup)), "FP2")
        state.advance(time + pd.Timedelta(days=1))
        state.update(cars, drivers, rng.normal(90, 0.5, len(lineup)), "Q")
    return state


def test_dropping_states_after_their_last_use_leaves_the_likelihood_unchanged():
    hyper = Hyper(noise={"Q": 0.3, "FP2": 0.6}, car_drift=1e-3, driver_drift=1e-3, car_prior=1.0, driver_prior=0.3,
                  offset_prior=0.3, offset_drift=1e-3, weekend_prior=0.2, car_winter=0.1, driver_winter=0.01)
    full = _career_run()
    lean = _career_run(retire=full.last_use)
    assert any(op[0] == program.DROP for op in lean.ops)                        # something was dropped
    a, b = full.replay(hyper), lean.replay(hyper)
    assert b.objective == pytest.approx(a.objective, rel=1e-12)
    assert ("driver", "b") in a.keys and ("driver", "b") not in b.keys


def write_archive(root, later_time_q1):
    """Two qualifying sessions; the second one is after the forecast cutoff."""
    reference = root / "reference"
    reference.mkdir(parents=True, exist_ok=True)
    rows = []
    for session_id, start in (("2023-01-4", "2023-03-04 15:00"), ("2023-02-4", "2023-03-18 17:00")):
        rows.append({"session_id": session_id, "event_key": session_id[:7], "season": 2023, "session_type": "Q",
                     "scheduled_start_utc": pd.Timestamp(start, tz=UTC),
                     "last_lap_end_utc": pd.Timestamp(start, tz=UTC) + pd.Timedelta(hours=1)})
    pd.DataFrame(rows).to_parquet(reference / "sessions.parquet")
    pd.DataFrame({"event_key": ["2023-01", "2023-02"], "season": [2023, 2023], "is_testing": [False, False],
                  "round": [1, 2]}).to_parquet(reference / "events.parquet")
    entrants = [{"session_id": s, "driver_number": str(i), "driver_id": d, "team_id": c, "lineage_id": c}
                for s in ("2023-01-4", "2023-02-4") for i, (d, c) in enumerate(LINEUP)]
    pd.DataFrame(entrants).to_parquet(reference / "entrants.parquet")
    (reference / "manifest.json").write_text(json.dumps({"built_at_utc": "now"}))
    for session_id, base in (("2023-01-4", 90.0), ("2023-02-4", later_time_q1)):
        folder = root / "sessions" / "2023" / session_id / "normalized"
        folder.mkdir(parents=True, exist_ok=True)
        times = [base * (1 + (CARS[c] + DRIVERS[d]) / 100) for d, c in LINEUP]
        pd.DataFrame({"DriverNumber": [str(i) for i in range(len(LINEUP))], "Position": range(1, 7),
                      "Q1": pd.to_timedelta(times, unit="s"),
                      "Q2": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]"),
                      "Q3": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]")}).to_parquet(
            folder / "results.parquet")
        DRY_LAPS.to_parquet(folder / "laps.parquet")


def forecast_after_first_session(root):
    archive = Archive(root)
    cutoff = pd.Timestamp("2023-03-10", tz=UTC)
    example = Example(event_key="2023-03", season=2023, session_type="Q", cutoff_label="pre_weekend",
                      cutoff_time=cutoff, target_available_at=cutoff + pd.Timedelta(days=1),
                      driver_numbers=[str(i) for i in range(6)], driver_ids=[d for d, _ in LINEUP],
                      positions=np.arange(1, 7), outcomes=[None] * 6, excluded=np.zeros(6, dtype=bool),
                      band_rank=np.arange(1, 7, dtype=float), lineage_ids=[c for _, c in LINEUP])
    model = PaceModel("pace:test")
    model.hyper, model.fitted_season = Hyper(), 2023   # skip fitting in this test
    return model.predict(archive.view(cutoff), example, draws=2000)


def test_data_after_the_cutoff_cannot_change_a_forecast(tmp_path):
    write_archive(tmp_path / "one", later_time_q1=90.0)
    write_archive(tmp_path / "two", later_time_q1=200.0)
    first = forecast_after_first_session(tmp_path / "one")
    second = forecast_after_first_session(tmp_path / "two")
    assert np.array_equal(first.position_probs, second.position_probs)
    assert first.position_probs[0, 0] > first.position_probs[5, 0]   # fast car, faster driver leads


def test_team_session_offset_absorbs_practice_flattering():
    """One team is always 0.6% quicker in FP2 than its qualifying pace (e.g. engine
    modes). The offset learns it, so the qualifying estimate is not fooled."""
    rng = np.random.default_rng(2)
    noise = {"Q": 0.1, "FP2": 0.15}
    hyper = Hyper(noise=noise, car_drift=1e-4, driver_drift=1e-4, offset_drift=1e-5,
                  car_prior=2.0, driver_prior=0.5, offset_prior=1.0, weekend_prior=1e-3)
    state = Recorder(("Q", "FP2"))
    cars, drivers = [c for _, c in LINEUP], [d for d, _ in LINEUP]
    truth = np.array([CARS[c] + DRIVERS[d] for d, c in LINEUP])
    flatter = np.array([-0.6 if c == "fast" else 0.0 for _, c in LINEUP])
    start = pd.Timestamp("2023-01-01", tz=UTC)
    for week in range(40):
        state.advance(start + pd.Timedelta(weeks=week))
        state.update(cars, drivers, truth + flatter + rng.normal(0, 0.15, 6), "FP2")
        state.update(cars, drivers, truth + rng.normal(0, 0.1, 6), "Q")
    pace, result = estimate(state, hyper, cars, drivers)
    offsets = {c: result.mean[result.index[("offset", (c, "FP2"))]] for c in CARS}
    assert offsets["fast"] - np.mean([offsets["mid"], offsets["slow"]]) == pytest.approx(-0.6, abs=0.1)
    assert np.allclose(pace - pace.mean(), truth - truth.mean(), atol=0.08)


def test_winter_inflation_is_larger_at_regulation_changes():
    def car_variance_after(year_from, year_to):
        hyper = Hyper(car_drift=0.0, driver_drift=0.0, car_prior=1.0, driver_prior=1.0,
                      car_winter=0.5, driver_winter=0.05, regulation_multiplier=3.0)
        state = Recorder(("Q",))
        state.column("fast", "car")
        state.advance(pd.Timestamp(f"{year_from}-11-01", tz=UTC))
        state.advance(pd.Timestamp(f"{year_to}-03-01", tz=UTC))
        return state.replay(hyper).cov[0, 0]
    assert car_variance_after(2020, 2021) == pytest.approx(1.0 + 0.5)       # ordinary winter
    assert car_variance_after(2021, 2022) == pytest.approx(1.0 + 1.5)       # new regulations
    assert car_variance_after(2021, 2021) == pytest.approx(1.0)             # no season boundary


def test_weekend_effect_informs_that_weekend_only():
    """Each event the cars swing around constant long-run pace. Practice reveals the
    swing to that weekend's qualifying, but long-run pace stays put and the next event
    starts from it."""
    rng = np.random.default_rng(3)
    hyper = Hyper(noise={"Q": 0.05, "FP2": 0.05}, car_drift=1e-4, driver_drift=1e-5, offset_drift=1e-6,
                  car_prior=2.0, driver_prior=0.5, offset_prior=0.01, weekend_prior=0.5)
    state = Recorder(("Q", "FP2"))
    cars, drivers = [c for _, c in LINEUP], [d for d, _ in LINEUP]
    truth = np.array([CARS[c] + DRIVERS[d] for d, c in LINEUP])
    start = pd.Timestamp("2023-01-01", tz=UTC)
    for event in range(30):
        swing = {c: rng.normal(0, 0.5) for c in CARS}
        weekend = np.array([swing[c] for _, c in LINEUP])
        state.advance(start + pd.Timedelta(weeks=2 * event))
        state.start_event(event)
        state.update(cars, drivers, truth + weekend + rng.normal(0, 0.05, 6), "FP2")
        if event == 29:
            after_practice, _ = estimate(state, hyper, cars, drivers)
            assert np.allclose(after_practice - after_practice.mean(),
                               (truth + weekend) - (truth + weekend).mean(), atol=0.15)
        state.update(cars, drivers, truth + weekend + rng.normal(0, 0.05, 6), "Q")
    state.start_event(30)
    long_run, result = estimate(state, hyper, cars, drivers)
    assert np.allclose(long_run - long_run.mean(), truth - truth.mean(), atol=0.25)
    weekend_columns = [i for i, kind in enumerate(result.kind) if kind == "weekend"]
    assert np.allclose(result.mean[weekend_columns], 0) and np.allclose(
        np.diag(result.cov)[weekend_columns], hyper.weekend_prior ** 2)


def test_optimiser_reaches_the_minimum_of_a_curved_valley():
    from predictor.pace import _optimise

    def rosenbrock(x):
        return float(sum(100 * (x[1:] - x[:-1] ** 2) ** 2 + (1 - x[:-1]) ** 2))

    x, value, converged = _optimise(rosenbrock, np.full(8, -1.5))
    assert converged
    assert value < 1e-3
    assert np.allclose(x, 1.0, atol=0.05)


def write_circuit_archive(root):
    """Three weekends (circuits A, B, A) across a regulation change, with practice; a fourth (B) ahead."""
    reference = root / "reference"
    reference.mkdir(parents=True, exist_ok=True)
    events = [("2021-01", "A", "2021-07-02"), ("2021-02", "B", "2021-07-16"), ("2022-01", "A", "2022-03-18")]
    sessions, entrants = [], []
    for event, _, day in events:
        for number, (kind, hour) in enumerate((("FP1", 10), ("Q", 15)), start=1):
            session_id = f"{event}-{number}"
            start = pd.Timestamp(f"{day} {hour}:00", tz=UTC)
            sessions.append({"session_id": session_id, "event_key": event, "season": int(event[:4]),
                             "session_type": kind, "scheduled_start_utc": start,
                             "last_lap_end_utc": start + pd.Timedelta(hours=1)})
            entrants += [{"session_id": session_id, "driver_number": str(i), "driver_id": d, "team_id": c,
                          "lineage_id": c} for i, (d, c) in enumerate(LINEUP)]
            folder = root / "sessions" / event[:4] / session_id / "normalized"
            folder.mkdir(parents=True, exist_ok=True)
            rng = np.random.default_rng(len(sessions))
            times = [90 * (1 + (CARS[c] + DRIVERS[d] + rng.normal(0, 0.3)) / 100) for d, c in LINEUP]
            if kind == "Q":
                pd.DataFrame({"DriverNumber": [str(i) for i in range(6)], "Position": range(1, 7),
                              "Q1": pd.to_timedelta(times, unit="s"),
                              "Q2": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]"),
                              "Q3": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]")}).to_parquet(folder / "results.parquet")
                DRY_LAPS.to_parquet(folder / "laps.parquet")
            else:
                pd.DataFrame({"DriverNumber": [str(i) for i in range(6)], "Position": range(1, 7)}).to_parquet(
                    folder / "results.parquet")
                pd.DataFrame({"DriverNumber": [str(i) for i in range(6)], "LapTime": pd.to_timedelta(times, unit="s"),
                              "PitInTime": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]"),
                              "PitOutTime": pd.Series([pd.NaT] * 6, dtype="timedelta64[ns]"),
                              "Deleted": [False] * 6}).to_parquet(folder / "laps.parquet")
    pd.DataFrame(sessions).to_parquet(reference / "sessions.parquet")
    # a fourth weekend at B with no sessions yet: forecast before it, B's parked affinity resumes
    pd.DataFrame({"event_key": [e for e, _, _ in events] + ["2022-02"], "season": [2021, 2021, 2022, 2022],
                  "is_testing": False, "round": [1, 2, 1, 2], "circuit_id": [c for _, c, _ in events] + ["B"]}
                 ).to_parquet(reference / "events.parquet")
    pd.DataFrame(entrants).to_parquet(reference / "entrants.parquet")
    (reference / "manifest.json").write_text(json.dumps({"built_at_utc": "now"}))


def golden_example(event, label, cutoff):
    cutoff = pd.Timestamp(cutoff, tz=UTC)
    drivers = [d for d, _ in LINEUP] + [None, "g"]          # an unknown driver, a new driver in an unknown car
    cars = [c for _, c in LINEUP] + ["mid", None]
    return Example(event_key=event, season=int(event[:4]), session_type="Q", cutoff_label=label, cutoff_time=cutoff,
                   target_available_at=cutoff + pd.Timedelta(days=1), driver_numbers=[str(i) for i in range(8)],
                   driver_ids=drivers, positions=np.arange(1, 9), outcomes=[None] * 8,
                   excluded=np.zeros(8, dtype=bool), band_rank=np.arange(1, 9, dtype=float), lineage_ids=cars)


def test_native_filter_reproduces_the_python_filter(tmp_path):
    """Reference values written by the Python filter before it was replaced by the
    native one (tests/data/pace_golden.json): log-likelihood, final state and forecast
    distributions, across weekend resets, a regulation winter and unknown entrants."""
    expected = json.loads((Path(__file__).parent / "data" / "pace_golden.json").read_text(encoding="utf-8"))
    write_circuit_archive(tmp_path)
    archive = Archive(tmp_path)
    model, hyper = PaceModel("pace:test"), Hyper(**SETTINGS)
    view = archive.view(pd.Timestamp("2023-01-01", tz=UTC))
    sessions = model.sessions(view)
    state = model.run(view, hyper, sessions)
    assert state.objective == pytest.approx(expected["objective"], rel=1e-12)
    assert model.objective_function(view, sessions)(hyper) == pytest.approx(expected["objective"], rel=1e-12)
    assert [repr(k) for k in state.keys] == expected["keys"]
    assert np.allclose(state.mean, expected["mean"], rtol=0, atol=1e-9)
    assert np.allclose(state.cov, expected["cov"], rtol=0, atol=1e-9)
    model.hyper = hyper
    for label, args in GOLDEN_EXAMPLES.items():
        example = golden_example(*args)
        mean, cov = model.distribution(archive.view(example.cutoff_time), example)
        assert np.allclose(mean, expected["forecasts"][label]["mean"], rtol=0, atol=1e-9)
        assert np.allclose(cov, expected["forecasts"][label]["cov"], rtol=0, atol=1e-9)


def test_recorded_program_exercises_every_operation(tmp_path):
    write_circuit_archive(tmp_path)
    view = Archive(tmp_path).view(pd.Timestamp("2023-01-01", tz=UTC))
    model = PaceModel("pace:test")
    sessions = model.sessions(view)
    p = model.record(view, sessions, retire=model.record(view, sessions).last_use).program()
    assert set(p.ops[:, 0]) == {program.ADVANCE, program.ADD, program.RESET, program.UPDATE, program.DROP}


def test_the_fitted_settings_are_those_the_sessions_can_tell():
    qualifying = ("car_drift", "driver_drift", "car_prior", "driver_prior", "weekend_prior", "robust_dof")
    assert Hyper.fitted(["Q", "QW"]) == qualifying
    assert set(Hyper.fitted(["Q", "FP1"])) - set(qualifying) == {"offset_drift", "offset_prior"}
    assert set(Hyper.fitted(["Q"], winter=True)) - set(qualifying) == {"car_winter", "driver_winter"}
    assert "regulation_multiplier" in Hyper.fitted(["Q"], winter=True, regulation=True)
    every = Hyper.fitted(["Q", "FP1", "R"], winter=True, regulation=True)
    assert set(every) == set(Hyper.SCALARS) - {"estimate_scale"}             # measured, never fitted


def write_grid_archive(root):
    """One qualifying session: 20 drivers, the same lap times in Q1, Q2 and Q3."""
    reference = root / "reference"
    reference.mkdir(parents=True, exist_ok=True)
    start = pd.Timestamp("2023-03-04 15:00", tz=UTC)
    pd.DataFrame([{"session_id": "2023-01-4", "event_key": "2023-01", "season": 2023, "session_type": "Q",
                   "scheduled_start_utc": start, "last_lap_end_utc": start + pd.Timedelta(hours=1)}]).to_parquet(
        reference / "sessions.parquet")
    pd.DataFrame({"event_key": ["2023-01"], "season": [2023], "is_testing": [False], "round": [1]}).to_parquet(
        reference / "events.parquet")
    pd.DataFrame([{"session_id": "2023-01-4", "driver_number": str(i), "driver_id": f"d{i}", "team_id": f"c{i // 2}",
                   "lineage_id": f"c{i // 2}"} for i in range(20)]).to_parquet(reference / "entrants.parquet")
    (reference / "manifest.json").write_text(json.dumps({"built_at_utc": "now"}))
    folder = root / "sessions" / "2023" / "2023-01-4" / "normalized"
    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(0)
    base = 90 + rng.normal(0, 0.5, 20)
    segments = {s: pd.to_timedelta(base, unit="s") for s in ("Q1", "Q2", "Q3")}
    pd.DataFrame({"DriverNumber": [str(i) for i in range(20)], "Position": range(1, 21), **segments}).to_parquet(
        folder / "results.parquet")
    DRY_LAPS.to_parquet(folder / "laps.parquet")


def test_a_numerically_failing_candidate_is_rejected_not_fatal(tmp_path, monkeypatch):
    """At noise near the lower bound (exp(-20)) the covariance update loses its
    precision and an innovation covariance stops being positive definite. The
    optimiser reaches such candidates from an ordinary start; the fit must reject
    them and keep the best finite settings."""
    write_grid_archive(tmp_path)
    view = Archive(tmp_path).view(pd.Timestamp("2023-04-01", tz=UTC))
    model = PaceModel("pace:test")
    monkeypatch.setattr("predictor.pace.FIT_ROUNDS", 1)
    sessions = model.sessions(view)
    recorder = model.record(view, sessions)
    with pytest.raises(ArithmeticError):
        recorder.objective(Hyper(noise={"Q": np.exp(-20)}))
    with pytest.raises(ArithmeticError):                     # a forecast never reads a failed state
        recorder.replay(Hyper(noise={"Q": np.exp(-20)}))
    start = Hyper()
    hyper = model.fit_hyper(view, sessions, start)
    assert model.last_fit["rejected"] > 0
    assert np.isfinite(model.last_fit["objective"])
    assert model.last_fit["objective"] >= recorder.objective(start)
    assert model.last_fit["objective"] == pytest.approx(recorder.objective(hyper))


def test_stage_comparison_reports_each_stage_of_the_season():
    from predictor import evaluation
    rows = [{"event_key": f"{season}-{r:02d}", "season": season, "model": m,
             "rps": 0.1 + (0.01 if m == "b" and r >= 15 else 0) + 0.001 * (r % 3)}
            for season in (2021, 2022) for r in range(1, 23) for m in ("a", "b")]
    stages = evaluation.stage_comparison(pd.DataFrame(rows), "a")
    assert list(stages.stage) == ["1-3", "4-8", "9-14", "15+"]
    late = stages[stages.stage == "15+"].iloc[0]
    assert late.worse_beyond_noise and late.events == 16


def write_session_manifests(root, seasons):
    for season in seasons:
        for folder in (root / "sessions" / str(season)).glob("*"):
            (folder / "manifest.json").write_text(json.dumps(
                {"files": {"normalized/results.parquet": {"sha256": "a"}, "source/weather.parquet": {"sha256": "b"}}}))


@pytest.mark.parametrize("options", [{}, {"race_covariance": True, "min_laps": 5}])
def test_a_cached_fit_forecasts_exactly_as_a_fresh_fit(tmp_path, monkeypatch, options):
    from predictor import pace
    from predictor.fitcache import FitCache
    monkeypatch.setattr(pace, "MIN_QUALIFYING_SESSIONS", 1)       # the fixture has two qualifying sessions
    monkeypatch.setattr(pace, "CHAIN_FIRST_SEASON", 2022)         # the fixture's chain starts there
    root = tmp_path / "archive"
    write_circuit_archive(root)
    write_session_manifests(root, (2021, 2022))
    archive = Archive(root)
    examples = [golden_example("2022-02", "pre_weekend", "2022-03-25 00:00"),
                golden_example("2022-02", "pre_weekend", "2022-03-25 00:00")]
    examples[1] = examples[1].__class__(**{**examples[1].__dict__, "season": 2023})   # a second season: the chain

    def forecasts(cache):
        model = PaceModel("pace:test", **options)
        model.fit_cache = cache
        out = []
        for example in examples:
            view = archive.view(example.cutoff_time)
            model._ensure_hyper(view, example.season)
            out.append((copy.deepcopy(model.hyper), model.fit_log[example.season],
                        *model.distribution(view, example)))
        return out

    fresh = forecasts(None)
    cache = FitCache(tmp_path / "fits")
    first = forecasts(cache)                                      # fits and saves both seasons
    assert len(list((tmp_path / "fits").rglob("*.json"))) == 2
    monkeypatch.setattr(PaceModel, "fit_hyper", lambda *a, **k: (_ for _ in ()).throw(AssertionError("refitted")))
    second = forecasts(cache)                                     # reads both saved fits, fits nothing
    for a, b, c in zip(fresh, first, second):
        assert a[0] == b[0] == c[0] and a[1] == b[1] == c[1]
        for x, y, z in zip(a[2:], b[2:], c[2:]):
            assert np.array_equal(x, y) and np.array_equal(x, z)


def test_the_fit_cache_reads_each_archive_season_once(tmp_path, monkeypatch):
    """The same season of another archive is another entry, and a repeated look computes nothing."""
    from predictor import fitcache
    read = []
    monkeypatch.setattr(fitcache, "data_fingerprint", lambda root, season: read.append((root.name, season)) or f"{root.name}-{season}")
    cache, model = fitcache.FitCache(tmp_path / "fits"), PaceModel("pace:test")
    for _ in range(3):
        cache.prime(tmp_path / "a", [2021, 2022])
    assert read == [("a", 2021), ("a", 2022)]
    keys = {name: cache.key(model, 2022, Hyper(), tmp_path / name) for name in ("a", "b") if not cache.prime(tmp_path / name, [2022])}
    assert keys["a"] != keys["b"] and read[2:] == [("b", 2022)]
    assert cache.key(model, 2022, Hyper(), tmp_path / "x" / ".." / "a") == keys["a"]


def test_fit_cache_key_follows_model_start_and_data(tmp_path):
    from predictor.fitcache import FitCache
    root = tmp_path / "archive"
    write_circuit_archive(root)
    write_session_manifests(root, (2021, 2022))
    model = PaceModel("pace:test")

    def key(model=model, start=Hyper()):
        return FitCache(tmp_path / "fits").key(model, 2022, start, root)

    base = key()
    assert key() == base
    assert key(start=Hyper(car_drift=0.02)) != base                                   # another start
    for options in ({"race_covariance": True}, {"min_laps": 5}, {"session_types": ("Q",)}):
        assert key(model=PaceModel("pace:test", **options)) != base                  # other options
    for name, season, column in (("events", 2022, "circuit_id"), ("sessions", 2022, "session_type"),
                                 ("entrants", 2022, "driver_id")):
        path = root / "reference" / f"{name}.parquet"
        table = pd.read_parquet(path)
        rows = table.season if "season" in table else table.session_id.str[:4].astype(int)
        added = table[rows == season].assign(**{column: "new"})
        pd.concat([added, table[::-1]]).to_parquet(path)
        assert key() == base                          # rows of 2022 added, the others in another order
        changed = table.copy()
        changed.loc[rows < season, column] = "other"
        changed.to_parquet(path)
        assert key() != base                          # an earlier season's rows revised
        table.to_parquet(path)
        assert key() == base
    later = next((root / "sessions" / "2022").glob("*/manifest.json"))
    later.write_text(json.dumps({"files": {"normalized/results.parquet": {"sha256": "z"}}}))
    assert key() == base                                    # a 2022 session cannot change a fit for 2022
    earlier = next((root / "sessions" / "2021").glob("*/manifest.json"))
    earlier.write_text(json.dumps({"files": {"normalized/results.parquet": {"sha256": "a"},
                                             "source/weather.parquet": {"sha256": "changed"}}}))
    assert key() == base                                    # a file the fit does not read
    earlier.write_text(json.dumps({"files": {"normalized/results.parquet": {"sha256": "changed"}}}))
    assert key() != base                                    # an earlier session the fit reads


def test_a_new_stint_scale_leaves_the_fits_of_other_seasons(tmp_path, monkeypatch):
    """The scale is part of the key of its own season only: a row added for the next season
    refits nothing, a changed one refits that season."""
    from predictor import stintnoise
    from predictor.fitcache import FitCache
    write_circuit_archive(tmp_path)
    write_session_manifests(tmp_path, (2021, 2022))
    view, used = Archive(tmp_path).view(pd.Timestamp("2022-06-01", tz=UTC)), []

    class Cache(FitCache):
        def get_or_fit(self, path, fit, still_valid=None):
            used.append(path.name)
            return super().get_or_fit(path, fit, still_valid)

    def paths():
        used.clear()
        model = PaceModel("pace:test", race_covariance=True)
        model.fit_cache = Cache(tmp_path / "fits")
        for season in (2021, 2022):
            model.fitted_season = season - 1          # each season's own fit, without the chain before it
            model._ensure_hyper(view, season)
        return list(used)

    before = paths()
    monkeypatch.setitem(stintnoise.STINT_SCALE, 2050, 9.0)
    assert paths() == before
    monkeypatch.setitem(stintnoise.STINT_SCALE, 2022, 9.0)
    after = paths()
    assert after[0] == before[0] and after[1] != before[1]


def test_a_fit_is_not_saved_if_the_data_changed_while_it_ran(tmp_path):
    from predictor.fitcache import FitCache
    cache = FitCache(tmp_path / "fits")
    path = tmp_path / "fits" / "m" / "2022-x.json"
    with pytest.warns(UserWarning, match="not saved"):
        entry, cached = cache.get_or_fit(path, lambda: {"hyper": 1}, still_valid=lambda: False)
    assert entry == {"hyper": 1} and not cached and not path.exists()
    entry, cached = cache.get_or_fit(path, lambda: {"hyper": 2})
    assert entry == {"hyper": 2} and not cached and path.exists()
    assert cache.get_or_fit(path, lambda: {"hyper": 3}) == ({"hyper": 2}, True)
    assert not list(path.parent.glob("*.lock")) and not list(path.parent.glob("*.tmp"))


def test_a_fresh_process_replays_the_chain_of_annual_fits(tmp_path, monkeypatch):
    """Asked first for a later season, a fresh model fits every season from the chain's
    first one, so its settings equal the walk-forward's."""
    from predictor import pace
    monkeypatch.setattr(pace, "MIN_QUALIFYING_SESSIONS", 1)
    monkeypatch.setattr(pace, "CHAIN_FIRST_SEASON", 2022)
    write_circuit_archive(tmp_path)
    view = Archive(tmp_path).view(pd.Timestamp("2023-06-01", tz=UTC))
    walk = PaceModel("pace:test")
    walk._ensure_hyper(view, 2022)
    after_2022 = copy.deepcopy(walk.hyper)
    walk._ensure_hyper(view, 2023)
    fresh = PaceModel("pace:test")
    starts = []
    fit = PaceModel._fit_season
    monkeypatch.setattr(PaceModel, "_fit_season",
                        lambda self, v, season, start: (starts.append((season, copy.deepcopy(start))),
                                                        fit(self, v, season, start))[1])
    fresh._ensure_hyper(view, 2023)
    assert [s for s, _ in starts] == [2022, 2023]
    assert starts[1][1] == after_2022                       # 2023 starts from the 2022 fit
    assert fresh.hyper == walk.hyper and fresh.fit_log == walk.fit_log
    # a season before the current one starts a new chain from the defaults
    starts.clear()
    fresh._ensure_hyper(view, 2022)
    assert [s for s, _ in starts] == [2022] and fresh.hyper == after_2022


def test_cache_paths_are_valid_folder_names(tmp_path):
    from predictor.fitcache import FitCache
    model = PaceModel("pace:v3whw|x4")
    path = FitCache(tmp_path / "fits").path(model, 2022, "0" * 64)
    assert path.parent.name == "pace_v3whw_x4"
    path.parent.mkdir(parents=True)


def test_an_unwritable_cache_fits_without_it(tmp_path, monkeypatch):
    from predictor import fitcache
    cache = fitcache.FitCache(tmp_path / "fits")
    path = tmp_path / "fits" / "m" / "2022-x.json"
    calls = []

    def refuse(*args, **kwargs):
        raise PermissionError("denied")

    monkeypatch.setattr(fitcache.os, "open", refuse)           # lock creation refused, no lock present
    with pytest.warns(UserWarning, match="unavailable"):
        entry, cached = cache.get_or_fit(path, lambda: calls.append(1) or {"hyper": 1})
    assert entry == {"hyper": 1} and not cached and calls == [1]
    monkeypatch.undo()
    monkeypatch.setattr(type(path), "mkdir", refuse)            # the folder cannot be created
    with pytest.warns(UserWarning, match="unavailable"):
        entry, cached = fitcache.FitCache(tmp_path / "other").get_or_fit(tmp_path / "other" / "m" / "x.json",
                                                                         lambda: {"hyper": 2})
    assert entry == {"hyper": 2} and not cached


def test_a_lock_left_by_a_dead_process_is_taken_over(tmp_path):
    import os
    import subprocess
    import sys
    from predictor import fitcache
    finished = subprocess.run([sys.executable, "-c", "import os; print(os.getpid())"], capture_output=True, text=True)
    dead = int(finished.stdout.strip())
    assert fitcache.process_alive(os.getpid()) and not fitcache.process_alive(dead)
    path = tmp_path / "fits" / "m" / "2022-x.json"
    path.parent.mkdir(parents=True)
    path.with_suffix(".lock").write_text(f"{dead}-0")
    entry, cached = fitcache.FitCache(tmp_path / "fits").get_or_fit(path, lambda: {"hyper": 1})
    assert entry == {"hyper": 1} and not cached and path.exists() and not path.with_suffix(".lock").exists()


def test_a_failed_owner_write_leaves_no_lock(tmp_path, monkeypatch):
    from predictor import fitcache
    path = tmp_path / "fits" / "m" / "2022-x.json"

    def full(handle, data):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(fitcache.os, "write", full)
    with pytest.warns(UserWarning, match="unavailable"):
        entry, cached = fitcache.FitCache(tmp_path / "fits").get_or_fit(path, lambda: {"hyper": 1})
    assert entry == {"hyper": 1} and not cached
    assert not path.with_suffix(".lock").exists()


def test_an_ownerless_lock_goes_stale_after_a_grace_period(tmp_path):
    import os
    import time
    from predictor import fitcache
    lock = tmp_path / "x.lock"
    lock.write_text("")
    assert not fitcache.lock_owner_gone(lock)                     # just created: its owner may be writing
    old = time.time() - 2 * fitcache.EMPTY_LOCK_GRACE_S
    os.utime(lock, (old, old))
    assert fitcache.lock_owner_gone(lock)


def test_the_code_fingerprint_covers_the_modules_fits_read():
    from predictor import fitcache
    assert {"pace.py", "program.py", "laps.py", "archive.py", "rules.py"} <= set(fitcache.CODE_MODULES)
    assert all((Path(fitcache.__file__).parent / name).exists() for name in fitcache.CODE_MODULES)


def test_a_driver_race_offset_is_read_only_in_races():
    recorder = Recorder(("Q", "R"))
    recorder.advance(pd.Timestamp("2021-07-01", tz=UTC))
    race = recorder.columns(["c"], ["a"], "R")[0]
    qualifying = recorder.columns(["c"], ["a"], "Q")[0]
    keys = recorder.keys
    assert ("driver_offset", ("a", "R")) in keys and ("offset", ("c", "R")) in keys
    assert len(race) == len(qualifying) + 2          # car and driver race offsets


def test_every_model_draws_the_same_random_numbers_for_an_example():
    from predictor.baselines import seed_for
    example = golden_example(*GOLDEN_EXAMPLES["before_B"])
    assert seed_for(example) == seed_for(example)
    import inspect
    assert "seed = seed_for(example)" in inspect.getsource(PaceModel.predict)


def test_a_groups_estimation_covariance_enters_its_noise():
    """A group carrying the estimation covariance C of its values: the innovation
    covariance gains scale x cov(v_i - v_0, v_k - v_0), checked against numpy."""
    covariance = np.array([[0.04, 0.01, 0.0], [0.01, 0.09, 0.02], [0.0, 0.02, 0.16]])
    hyper = Hyper(noise={"Q": 0.3}, estimate_scale=1.7, robust_dof=0.0, weekend_prior=1e-9)
    recorder = Recorder(("Q",))
    recorder.advance(pd.Timestamp("2021-07-01", tz=UTC))
    recorder.update(["c", "c", "d"], ["a", "b", "e"], [0.0, 0.6, 1.1], covariance=covariance)
    state = recorder.replay(hyper)
    index = {key: i for i, key in enumerate(state.keys)}
    prior = np.diag([PRIORS[kind](hyper) ** 2 for kind, _ in state.keys])
    rows = np.zeros((3, len(index)))
    for i, (car, driver) in enumerate(zip(["c", "c", "d"], ["a", "b", "e"])):
        rows[i, index[("car", car)]] = rows[i, index[("driver", driver)]] = 1
    h = rows[1:] - rows[0]
    difference = np.array([[-1, 1, 0], [-1, 0, 1]], dtype=float)
    s = h @ prior @ h.T + hyper.noise["Q"] ** 2 * (np.eye(2) + 1) + 1.7 * difference @ covariance @ difference.T
    innovation = np.array([0.6, 1.1])
    gain = prior @ h.T @ np.linalg.inv(s)
    assert np.allclose(state.mean, gain @ innovation, atol=1e-12)
    assert state.objective == pytest.approx(-0.5 * innovation @ np.linalg.solve(s, innovation)
                                            - 0.5 * np.log(np.linalg.det(s)) - np.log(2 * np.pi), rel=1e-12)
    plain = Recorder(("Q",))
    plain.advance(pd.Timestamp("2021-07-01", tz=UTC))
    plain.update(["c", "c", "d"], ["a", "b", "e"], [0.0, 0.6, 1.1])
    zero = replace(hyper, estimate_scale=0.0)
    assert plain.replay(zero).objective == recorder.replay(zero).objective   # scale 0: unused


def test_knockout_positions_follow_q1_q2_q3():
    from predictor.pace import knockout_cuts, knockout_positions
    assert knockout_cuts(20) == (5, 5) and knockout_cuts(22) == (6, 6) and knockout_cuts(19) == (5, 4)
    assert knockout_cuts(8) == (0, 0)
    rng = np.random.default_rng(0)
    pace = np.tile(np.arange(20, dtype=float), (500, 1))          # driver i is i tenths slower
    positions = knockout_positions(pace, 1e-6, rng)
    assert (positions == np.arange(1, 21)).all()                   # no noise: the order of pace
    assert all(sorted(row) == list(range(1, 21)) for row in knockout_positions(pace, 3.0, rng))
    noisy = knockout_positions(pace, 3.0, rng)
    # with lap noise a midfield driver sometimes falls in Q1 (P16-20) and sometimes reaches Q3
    assert (noisy[:, 9] >= 16).mean() > 0 and (noisy[:, 9] <= 10).mean() > 0
    assert (noisy[:, 0] <= 10).mean() > 0.9


def test_wet_sessions_have_their_own_noise_and_share_offsets(tmp_path, monkeypatch):
    from predictor.program import base_type
    assert base_type("FP2W") == "FP2" and base_type("QW") == "Q" and base_type("Q") == "Q"
    write_circuit_archive(tmp_path)
    view = Archive(tmp_path).view(pd.Timestamp("2023-01-01", tz=UTC))
    monkeypatch.setattr(PaceModel, "_wet_session", lambda self, view, sid: sid == "2021-02-1")
    model = PaceModel("pace:test")
    sessions = model.sessions(view)
    assert sessions.set_index("session_id").session_type["2021-02-1"] == "FP1W"
    recorder = model.record(view, sessions)
    offsets = [key for kind, key in recorder.keys if kind == "offset"]
    assert all(t == "FP1" for _, t in offsets)                      # the wet FP1 shares the FP1 offsets
    hyper = model.fit_hyper(view, sessions, Hyper(**{**SETTINGS, "robust_dof": 5.0}))
    assert "FP1W" not in model.last_fit["fitted"]                  # one wet session: held at its default
    monkeypatch.setattr(PaceModel, "_wet_session", lambda self, view, sid: sid.endswith("-1"))
    every = PaceModel("pace:test")
    every.fit_hyper(view, every.sessions(view), Hyper(**{**SETTINGS, "robust_dof": 5.0}))
    assert "FP1W" in every.last_fit["fitted"]                      # three wet sessions: fitted


def test_a_wet_forecast_uses_the_wet_noise_only_where_asked():
    for model, kinds in ((PaceModel("pace:test", wet_forecast=True), ("QW", "Q", "Q")), (PaceModel("pace:test"), ("Q", "Q", "Q"))):
        assert tuple(model.forecast_type(SimpleNamespace(condition=c)) for c in ("wet", "dry", None)) == kinds


def test_wet_session_needs_wet_tyres_on_enough_timed_laps():
    from predictor.laps import wet_session
    laps = pd.DataFrame({"LapTime": [90.0] * 10, "Compound": ["SOFT"] * 9 + ["INTERMEDIATE"]})
    assert wet_session(laps) and not wet_session(laps.assign(Compound="SOFT"))
    assert not wet_session(pd.DataFrame())


def test_robust_updates_follow_the_student_t_density_and_shrink_surprises():
    from math import lgamma, log, pi
    def run(values, dof):
        recorder = Recorder(("Q",))
        recorder.advance(pd.Timestamp("2021-07-01", tz=UTC))
        recorder.update(["c", "d"], ["a", "b"], values)
        return recorder.replay(Hyper(robust_dof=dof, weekend_prior=1e-9))
    hyper = Hyper()
    s = 2 * hyper.car_prior ** 2 + 2 * hyper.driver_prior ** 2 + 2 * hyper.noise["Q"] ** 2
    for gap in (0.3, 5.0):
        state = run([0.0, gap], 4.0)
        q = gap ** 2 / s
        expected = lgamma(2.5) - lgamma(2.0) - 0.5 * log(4.0 * pi) - 0.5 * log(s) - 2.5 * log(1 + q / 4.0)
        assert state.objective == pytest.approx(expected, rel=1e-10)
    gaussian, robust = run([0.0, 5.0], 0.0), run([0.0, 5.0], 4.0)
    moved = lambda st: abs(st.mean[1] - st.mean[0])
    assert moved(robust) < moved(gaussian)                         # a surprising result moves the state less


def test_robust_likelihood_for_a_group_of_three():
    from math import lgamma, log, pi
    recorder = Recorder(("Q",))
    recorder.advance(pd.Timestamp("2021-07-01", tz=UTC))
    recorder.update(["c", "c", "d"], ["a", "b", "e"], [0.0, 0.6, 3.1])
    nu = 5.0
    state = recorder.replay(Hyper(robust_dof=nu, weekend_prior=1e-9))
    hyper = Hyper()
    index = {key: i for i, key in enumerate(state.keys)}
    prior = np.diag([PRIORS[kind](hyper) ** 2 for kind, _ in state.keys])
    rows = np.zeros((3, len(index)))
    for i, (car, driver) in enumerate(zip(["c", "c", "d"], ["a", "b", "e"])):
        rows[i, index[("car", car)]] = rows[i, index[("driver", driver)]] = 1
    h = rows[1:] - rows[0]
    s = h @ prior @ h.T + hyper.noise["Q"] ** 2 * (np.eye(2) + 1)
    y = np.array([0.6, 3.1])
    q = y @ np.linalg.solve(s, y)
    expected = lgamma((nu + 2) / 2) - lgamma(nu / 2) - log(nu * pi) - 0.5 * np.log(np.linalg.det(s)) \
        - (nu + 2) / 2 * log(1 + q / nu)
    assert state.objective == pytest.approx(expected, rel=1e-9)


def test_robust_forecasts_draw_heavy_tailed_laps():
    from predictor.pace import knockout_positions
    pace = np.tile(np.linspace(0, 1, 20), (4000, 1))
    normal = knockout_positions(pace, 0.3, np.random.default_rng(3))
    heavy = knockout_positions(pace, 0.3, np.random.default_rng(3), dof=2.0)
    assert sorted(heavy[0]) == list(range(1, 21))
    assert not (normal == heavy).all()
    gaussian = knockout_positions(pace, 0.3, np.random.default_rng(3), dof=0.0)
    assert (normal == gaussian).all()                          # dof 0: the Gaussian draws, unchanged


def test_robust_forecast_noise_shares_one_scale_per_segment():
    """The production sampler: two drivers far ahead of the field always reach Q3, so
    their order there follows the lap difference, which under the fitted multivariate
    Student-t is a t variable: P(the slower ahead) = t.sf(gap / (noise sqrt 2)). Independent
    scales per driver would give 0.219 at one unit, 0.080 at two."""
    from scipy import stats
    from predictor.pace import knockout_positions
    dof, noise, size, draws = 3.0, 0.4, 20, 200000
    for units in (1.0, 2.0):
        pace = np.full((draws, size), 50.0)
        pace[:, 0], pace[:, 1] = 0.0, units * noise * np.sqrt(2)
        positions = knockout_positions(pace, noise, np.random.default_rng(1), dof=dof,
                                       scale_rng=np.random.default_rng(2))
        assert np.mean(positions[:, 1] < positions[:, 0]) == pytest.approx(stats.t.sf(units, dof), abs=0.005)


def test_student_t_laps_keep_the_gaussian_normals():
    """The t scales come from their own stream: with very many degrees of freedom the
    t forecast equals the Gaussian one draw for draw."""
    from predictor.pace import knockout_positions
    pace = np.random.default_rng(2).normal(size=(3000, 20))
    gaussian = knockout_positions(pace, 0.4, np.random.default_rng(9))
    near = knockout_positions(pace, 0.4, np.random.default_rng(9), dof=1e9, scale_rng=np.random.default_rng(4))
    assert (gaussian == near).mean() > 0.999


def test_packed_pace_rebuilds_circuits_from_the_loaded_archive():
    import pickle
    model = PaceModel("pace:test")
    model._circuits = {"2027-01": "outdated"}
    packed = pickle.dumps(model)
    assert b"outdated" not in packed
    loaded = pickle.loads(packed)
    archive = SimpleNamespace(events=pd.DataFrame({"event_key": ["2027-01"], "circuit_id": ["new"]}))
    assert loaded.circuit(SimpleNamespace(archive=archive), "2027-01") == "new"
