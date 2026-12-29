"""The two forecasts of a session: the expected conditions and the other way round (predictor.conditions)."""
import json
import types

import numpy as np
import pandas as pd
import pytest

from predictor import conditions, routes, weekend
from predictor.forecast import Forecast
from predictor.ledger import Ledger

START = pd.Timestamp("2027-05-02T13:00Z")


def _race(event_key="2027-05", cutoff_label="last", entrants=20, draws=4000):
    """A race forecast from simulated orders: faster cars first, a tenth of the cars retired."""
    rng = np.random.default_rng(0)
    score = np.arange(entrants) * 0.4 + rng.normal(size=(draws, entrants)) * 2
    retired = rng.random((draws, entrants)) < 0.1
    positions = (score + 100 * retired).argsort(axis=1).argsort(axis=1) + 1
    outcomes = np.where(retired, 3 + (rng.random((draws, entrants)) < 0.5),
                        np.where(positions == 1, 0, np.where(positions <= 10, 1, 2)))
    return Forecast.from_draws(positions=positions, outcomes=outcomes, season=int(event_key[:4]), session_type="R",
                               event_key=event_key, cutoff_label=cutoff_label, cutoff_time="", model="m", seed=0,
                               driver_numbers=[str(i) for i in range(entrants)], driver_ids=[str(i) for i in range(entrants)])


@pytest.mark.parametrize("label", ["last", "after_grid"])
def test_the_dry_version_of_a_race_is_surer_and_keeps_its_retirements(label):
    race = _race(cutoff_label=label)
    dry = conditions.version(race, "dry")
    dry.check()
    assert dry.position_probs[0, 0] > race.position_probs[0, 0] and dry.metadata["dry_strength"] == 0.35
    spread = lambda f: (np.diff(f.interval(), axis=0)).mean()
    assert spread(dry) < spread(race)
    assert np.argmax(dry.expected_position) == np.argmax(race.expected_position)
    assert np.allclose(dry.outcome_probs[:, 3:], race.outcome_probs[:, 3:])       # retirements as they were
    assert np.allclose(dry.outcome_probs[:, 0], dry.position_probs[:, 0]) and (dry.outcome_probs > 0).all()
    assert dry.expected_points[0] > race.expected_points[0] and dry.expected_points[-1] < race.expected_points[-1]
    assert conditions.version(race, "wet") is race and conditions.version(race, None) is race


def _with(places, retired, table=(25, 18, 15, 12, 10, 8, 6, 4, 2, 1)):
    """A race forecast from chances of the places and of retiring, points following the places."""
    top = places[:, :10].sum(axis=1)
    outcomes = np.column_stack([places[:, 0], top - places[:, 0], 1 - top - retired, retired / 2, retired / 2])
    n = len(places)
    out = Forecast("2027-05", "R", "last", "", [str(i) for i in range(n)], [str(i) for i in range(n)], places, outcomes,
                   places[:, :10] @ np.array(table, dtype=float), "m", 1000, 0)
    out.check()
    return out


def test_withdrawn_cars_stay_withdrawn_in_the_dry_version():
    """One car or several with a retirement chance of almost 1: it is not cut to a half."""
    for out in (1, 3):
        n = 20
        places = np.full((n, n), 1e-5)
        places[:n - out, :n - out], places[n - out:, n - out:] = 1 / (n - out), 1 / out
        places = conditions.sharpened(places, 0.0)
        retired = np.where(np.arange(n) >= n - out, 1 - 2 * places[:, :10].sum(axis=1), 0.1)
        dry = conditions.version(_with(places, retired), "dry")
        assert retired[-1] > 0.999 and np.allclose(dry.outcome_probs[:, 3:].sum(axis=1), retired, atol=1e-12)


def test_every_chance_of_a_dry_race_fits_the_others():
    """Win <= points <= a paying place, at most ten cars score, and nothing is impossible, for a dominant
    favourite, a car that often retires, and any field in between."""
    rng = np.random.default_rng(2)
    for trial in range(40):
        strength = np.sort(rng.normal(0, 0.5 + trial / 10, 20))
        places = conditions.sharpened(np.exp(-(strength[:, None] - np.sort(strength)[None, :]) ** 2) + 0.02, 0.0)
        room = 1 - places[:, :10].sum(axis=1)
        race = _with(places, room * rng.uniform(0.05, 0.98, 20))
        dry = conditions.version(race, "dry")
        dry.check()
        score = dry.points_probs
        assert (score <= dry.top(10) + 1e-12).all() and score.sum() <= 10 + 1e-9 and (dry.outcome_probs > 0).all()
        kept, before = (f.outcome_probs[:, 3:].sum(axis=1) for f in (dry, race))
        fits = before <= 0.9 * (1 - dry.position_probs[:, 0])
        assert np.allclose(kept[fits], before[fits]) and (kept <= before + 1e-12).all()
        assert (dry.expected_points >= 0).all() and dry.expected_points.sum() <= 101 + 1e-9


def test_the_dry_version_waits_for_qualifying_and_for_settled_rules():
    for label in ("pre_weekend", "after_FP1", "after_FP2", "after_SQ", "after_practice"):
        race = _race(cutoff_label=label)
        assert conditions.version(race, "dry") is race
    assert conditions.strength("2026-11", "last") == 0 and conditions.strength("2026-12", "last") == 0.35
    assert conditions.strength("2022-01", "after_grid") == 0 and conditions.strength("2027-01", "after_grid") == 0.35


def _fetch(root, name, fetched, rain, hours=6):
    folder = root / "external" / "open-meteo" / "raw" / "live" / "2027" / "2027-05"
    folder.mkdir(parents=True, exist_ok=True)
    times = [(START.floor("h") + pd.Timedelta(hours=h - 1)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    (folder / f"{name}.json").write_text(json.dumps({
        "fetched_at_utc": fetched, "payload": {"hourly": {"time": times, "precipitation": rain[:hours]}}}))


def test_the_expected_conditions_come_from_the_newest_rain_forecast_on_hand(tmp_path):
    rain = lambda now, kind="R": conditions.rain(tmp_path, "2027-05", kind, START, pd.Timestamp(now))
    assert rain("2027-05-02T12:00Z") == {"expected": "dry", "rain_mm": None, "fetched_at_utc": None, "since": None}
    _fetch(tmp_path, "20270501T080000Z", "2027-05-01T08:00:00+00:00", [9.0, 0.0, 0.1, 0.1, 9.0, 9.0])
    _fetch(tmp_path, "20270502T080000Z", "2027-05-02T08:00:00+00:00", [0.0, 0.0, 0.2, 0.3, 0.0, 0.0])
    early, late = rain("2027-05-01T12:00Z"), rain("2027-05-02T12:00Z")
    assert (early["expected"], early["rain_mm"]) == ("dry", 0.2)          # the hours before and after do not count
    assert (late["expected"], late["rain_mm"]) == ("wet", 0.5) and late["fetched_at_utc"] == "2027-05-02T08:00:00+00:00"
    assert rain("2027-05-02T12:00Z", "Q")["rain_mm"] == 0.2               # qualifying: two hours
    # a forecast that misses an hour of the session, or cannot be read, leaves the one before
    _fetch(tmp_path, "20270502T090000Z", "2027-05-02T09:00:00+00:00", [0.0, 0.0, 0.0], hours=3)
    _fetch(tmp_path, "20270502T100000Z", "2027-05-02T10:00:00+00:00", [0.0, 0.0, None, 0.0, 0.0, 0.0])
    (tmp_path / "external/open-meteo/raw/live/2027/2027-05/20270502T110000Z.json").write_text("{")
    assert rain("2027-05-02T12:00Z") == late
    # rain, then rain called off: not the dry forecast from before it
    assert early["since"] is None and late["since"] == late["fetched_at_utc"]
    _fetch(tmp_path, "20270502T113000Z", "2027-05-02T11:30:00+00:00", [0.0, 0.5, 0.5, 0.0, 0.0, 0.0])
    assert rain("2027-05-02T12:00Z")["rain_mm"] == 1.0 and rain("2027-05-02T12:00Z")["since"] == late["since"]
    _fetch(tmp_path, "20270502T114500Z", "2027-05-02T11:45:00+00:00", [0.0] * 6)
    off = rain("2027-05-02T12:00Z")
    assert off["expected"] == "dry" and off["since"] == "2027-05-02T11:45:00+00:00"


def test_only_a_change_of_the_expected_conditions_makes_a_new_issuance():
    from predictor.archive import Cutoff
    cut = Cutoff("2027-05", "last", pd.Timestamp("2027-05-01T15:00Z"), "2027-05-4")
    inputs = {k: None for k in weekend.ISSUANCE_INPUTS}
    ident = lambda **extra: weekend.issuance(cut, [], {**inputs, **extra})
    dry = ident(expected_condition="dry", weather={"rain_mm": 0.0})
    assert ident(expected_condition="dry", weather={"rain_mm": 0.4}) == dry
    assert ident(expected_condition="wet", weather={"rain_mm": 0.6}) != dry
    assert ident(expected_condition="dry", expected_since="2027-05-02T11:45:00+00:00") != dry


def test_a_capture_simulates_a_race_once_for_both_versions(tmp_path, monkeypatch):
    asked = []

    class Model:
        def fit(self, *args):
            return self

        def predict(self, view, example):
            asked.append(example.condition)
            race = _race()
            race.metadata.update(served_by="race", served_settings={})
            return race
    example = lambda condition: _Example(condition)
    pack = types.SimpleNamespace(problems=lambda: [], revised=lambda: [], load=lambda *a: Model(),
                                 manifest=lambda: {"package_fingerprint": "p", "preseason_fingerprint": "s"})
    cut = types.SimpleNamespace(time=pd.Timestamp("2027-05-01T15:00Z"), anchor_session="2027-05-4", label="last")
    window = {"open": True, "cut": cut, "closes": pd.Timestamp("2100-01-01", tz="UTC"), "reason": None}
    shared = {"expected_condition": "wet", "weather": {"expected": "wet", "rain_mm": 1.2, "fetched_at_utc": "t"}}
    monkeypatch.setattr(weekend, "Archive", lambda root: types.SimpleNamespace(view=lambda cut: None))
    monkeypatch.setattr(weekend.live, "schedule", lambda root, season: None)
    monkeypatch.setattr(weekend, "SeasonPack", lambda root, season: pack)
    monkeypatch.setattr(weekend, "windows", lambda *a: {("R", "last"): window})
    monkeypatch.setattr(weekend, "history", lambda *a, **k: [])
    monkeypatch.setattr(weekend, "route_state", lambda *a: ({c: example(c) for c in ("dry", "wet")},
                                                            {"dry": "entry_list", "wet": "entry_list"}, [], shared, "i1"))
    ledger = Ledger(tmp_path / "forecasts")
    attempt = {"routes": {}, "written": 0, "errors": []}
    weekend._capture(tmp_path, "2027-05", None, 2027, ledger, attempt, lambda *a: None)
    entries = ledger.entries(2027)
    assert len(entries) == attempt["written"] == len(routes.slots("R", "last")) == 2 * len(asked)
    assert set(asked) == {None}
    pair = {e["condition"]: e for e in entries if e["batch"] == 3}
    assert pair["dry"]["dry_strength"] == 0.35 and pair["wet"]["dry_strength"] == 0
    first = lambda c: pair[c]["forecast"]["position_probs"][0][0]
    assert first("dry") > first("wet") == pytest.approx(_race().position_probs[0, 0])
    assert pair["dry"]["inputs"]["weather"]["rain_mm"] == 1.2
    assert weekend.official_issuance(entries, "R", "last") == "i1"


def _Example(condition):
    from predictor.baselines import Example
    n = 20
    return Example(event_key="2027-05", season=2027, session_type="R", cutoff_label="last", cutoff_time=START,
                   target_available_at=pd.NaT, driver_numbers=[str(i) for i in range(n)],
                   driver_ids=[str(i) for i in range(n)], positions=np.zeros(n, dtype=int), outcomes=[None] * n,
                   excluded=np.zeros(n, dtype=bool), band_rank=np.arange(1, n + 1), lineage_ids=["t"] * n,
                   condition=condition)


def test_the_rain_forecast_is_fetched_without_the_download(tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(weekend, "run_process_tree", lambda argv, timeout, env: (seen.append(argv), (0, "OK", False))[1])
    step, = weekend.LiveFetch(tmp_path).run("2027-05", None, stage="weather")
    assert step["ok"] and seen[0][1:5] == ["-m", "f1data", "openmeteo", "capture"]
    monkeypatch.setattr(weekend, "run_process_tree", lambda *a: (0, "FAILED live/2027-05: HTTP 429", False))
    step, = weekend.LiveFetch(tmp_path).run("2027-05", None, stage="weather")
    assert not step["ok"] and weekend.retry_steps({"fetch": [step]}) == ["rain forecast: FAILED live/2027-05: HTTP 429"]
    from f1data import cli
    args = cli.build_parser().parse_args(seen[0][3:])
    assert args.command == "capture" and args.horizon_days == weekend.WEATHER_DAYS


def test_the_race_router_serves_the_version_asked_for():
    from predictor.models import ChampionRouter, model_registry

    class Stub:
        def predict(self, view, example):
            return _race()
    router = lambda versions: ChampionRouter({"pre_weekend": "a", "after_session": "a"}, "race_champion",
                                             versions=versions, registry={"a": Stub})
    ask = lambda r, condition: r.predict(None, types.SimpleNamespace(cutoff_label="last", condition=condition)).position_probs[0, 0]
    assert ask(router(True), "dry") > ask(router(True), "wet") == ask(router(True), None) == ask(router(False), "dry")
    registry = model_registry()
    assert registry["race_champion"]().versions and not registry["champion"]().versions
