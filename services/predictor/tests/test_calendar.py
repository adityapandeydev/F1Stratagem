"""Races of any calendar: every circuit on every weekend, added up season by season."""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from f1data import sealed

from predictor import calendar_races as C
from predictor.baselines import Example
from predictor.pace import Hyper
from predictor.race_runner import SealedRace
from predictor.targets import OUTCOMES

from test_publish import _valid

N, DRAWS = 22, 400
WIN, OUTSIDE = OUTCOMES.index("win"), OUTCOMES.index("outside_points")
CONTRACTS = Path(__file__).resolve().parents[3] / "contracts" / "import" / "v1"


class _Part:
    """A race model that orders the cars by pace; the last car always retires."""

    def __init__(self):
        kinds = [*["car"] * N, *["weekend"] * N]
        state = SimpleNamespace(kind=kinds, mean=np.r_[np.arange(N) * 0.1, np.zeros(N)], cov=0.01 * np.eye(2 * N))
        design = np.hstack([np.eye(N), np.eye(N)])
        self.pace = SimpleNamespace(hyper=Hyper(), _ensure_hyper=lambda *a: None, circuit=lambda view, event: None,
                                    state_at=lambda *a: (state, {"Q": design, "R": design}))
        self.settings = {(2026, C.LABEL): {}}
        self.retirements = SimpleNamespace(circuits={}, apply=self._apply)
        self._neutral = self._strategy = None

    def _battles_in(self, view, exclude=None):
        return SimpleNamespace(empty=True)

    def select(self, key):
        assert key == (2026, C.LABEL)

    def run(self, race, grid, setting, context, seed):
        self.context = context
        return np.argsort(np.argsort(race, axis=1), axis=1) + 1

    @staticmethod
    def _apply(order, example, rng):
        outcomes = np.where(order == 1, WIN, OUTSIDE)
        outcomes[:, -1] = OUTSIDE + 1
        return order, outcomes


@pytest.fixture
def races(monkeypatch):
    monkeypatch.setattr(C, "correction", lambda view, example, mean, circuit: np.zeros(len(mean)))
    return _races()


def _races(draws=DRAWS, seed=1):
    drivers = [f"d{i}" for i in range(N)]
    example = Example("2026-21/calendar", 2026, "R", C.LABEL, None, None, [str(i + 1) for i in range(N)], drivers,
                      np.zeros(N, int), [None] * N, np.zeros(N, bool), np.array([]), lineage_ids=[f"t{i // 2}" for i in range(N)])
    return C.CalendarRaces([_Part(), _Part()], None, example, draws=draws, seed=seed)


MONACO, SPA = C.Venue("monaco", "monaco-6", 78, 76.0), C.Venue("spa", "spa-4", 44, 108.0)


def test_a_race_is_the_same_in_every_calendar_and_differs_by_circuit_and_weekend(races):
    first = races.race(MONACO, 5, 0.1)
    races.race(SPA, 7)
    assert np.array_equal(first, races.race(MONACO, 5, 0.1)) and np.array_equal(first, _races().race(MONACO, 5, 0.1))
    assert not np.array_equal(first, races.race(MONACO, 6, 0.1)) and not np.array_equal(first, races.race(SPA, 5, 0.1))
    assert not np.array_equal(first, _races(seed=2).race(MONACO, 5, 0.1))


def test_the_circuit_gives_the_laps_and_retired_cars_have_no_place(races):
    places = races.race(SPA, 0)
    assert races.prepare(SPA)[0].parts[0][0].context["laps"] == 44
    assert places.dtype == np.uint8 and (places[:, -1] == 0).all() and (places[:, :-1] > 0).all()
    assert places[:, 0].mean() < places[:, 10].mean() < places[:, 20].mean()


def test_a_simulated_season_keeps_its_strength_from_race_to_race_and_drifts(races):
    weekends = races.paths[:, :, 0]
    for weekend in (1, 41):             # 14 days are one step of the drift, a weekend is half of one
        spread = np.sqrt(0.01 + Hyper().car_drift * weekend / 2)
        assert abs(weekends[:, weekend].std() / spread - 1) < 0.15
        assert abs(np.corrcoef(weekends[:, 0], weekends[:, weekend])[0, 1] - 0.1 / spread) < 0.15


def test_rain_changes_qualifying_and_not_the_race_pace(races):
    states = races.strengths(3, 0)
    dry, wet = (races.pace_and_grid(states, np.zeros(N), 3, chance) for chance in (0.0, 1.0))
    assert np.array_equal(dry[0], wet[0])
    order = np.arange(N)
    assert abs(wet[1] - order - 1).mean() > abs(dry[1] - order - 1).mean()
    some = races.pace_and_grid(states, np.zeros(N), 3, 0.25)[1]
    assert 0.6 < (some == dry[1]).all(axis=1).mean() < 0.9


def test_added_up_races_are_the_season(races):
    calendar = [races.race(MONACO, 3), races.race(SPA, 9), races.race(MONACO, 20)]
    drivers = races.example.driver_ids
    table = C.add_up(calendar, 2026, drivers, {d: f"t{i // 2}" for i, d in enumerate(drivers)})
    points = np.array([0, 25, 18, 15, 12, 10, 8, 6, 4, 2, 1] + [0] * 12)
    assert np.array_equal(table["points"], sum(points[p] for p in calendar))
    assert np.array_equal(table["constructor_points"].sum(axis=1), table["points"].sum(axis=1))


def _exports():
    venues = {"rows": [{"circuit_id": v.circuit_id, "layout": v.layout, "race_laps": v.laps, "lap_seconds": v.lap_seconds,
                        "lap_basis": basis} for v, basis in ((MONACO, "measured"), (SPA, "estimated"))]}
    climate = {"rows": [{"circuit_id": v.circuit_id, "weekend": w, "rain_day_chance": 0.5, "blocked": v is SPA and w == 1}
                        for v in (MONACO, SPA) for w in (1, 2, 3)]}
    return venues, climate


def test_the_files_say_where_every_race_is(races, tmp_path):
    fingerprint = "0" * 64
    teams = {d: f"t{i // 2}" for i, d in enumerate(races.example.driver_ids)}
    document = C.write(races, teams, *_exports(), tmp_path, "2026-20",
                       {k: fingerprint for k in ("code", "model", "venues", "climate")})
    assert [(r["circuit_id"], r["weekend"]) for r in document["races"]] == [
        ("monaco", 1), ("monaco", 2), ("monaco", 3), ("spa", 2), ("spa", 3)]          # Spa's first weekend is ruled out
    assert [r["estimated"] for r in document["races"]] == [False] * 3 + [True] * 2
    data = (tmp_path / "calendar-races.places.bin").read_bytes()
    assert len(data) == document["places"]["bytes"] and hashlib.sha256(data).hexdigest() == document["places"]["sha256"]
    table = np.frombuffer(data, np.uint8).reshape(5, DRAWS, N)
    assert np.array_equal(table[4], races.race(SPA, 2, C.WET_QUALIFYING * 0.5))
    assert json.loads((tmp_path / "calendar-races.json").read_text()) == document
    assert _valid(document, "calendar-races") == []
    _check(document, table)


def _check(document, table):
    """`check` from the files alone, as an importer adds a calendar up."""
    index = {(r["circuit_id"], r["weekend"]): i for i, r in enumerate(document["races"])}
    points = np.zeros(256)
    points[1:len(document["points"]) + 1] = document["points"]
    total = sum(points[table[index[r["circuit_id"], r["weekend"]]]] for r in document["check"]["races"])
    assert np.allclose(total.mean(axis=0), document["check"]["driver_points"])
    assert abs(sum(document["check"]["driver_title_chance"]) - 1) < 1e-9


def test_the_example_is_what_an_importer_gets():
    document = json.loads((CONTRACTS / "calendar-races.example.json").read_text(encoding="utf-8"))
    assert _valid(document, "calendar-races") == []
    data = (CONTRACTS / "calendar-races.example.places.bin").read_bytes()
    assert len(data) == document["places"]["bytes"] and hashlib.sha256(data).hexdigest() == document["places"]["sha256"]
    _check(document, np.frombuffer(data, np.uint8).reshape(len(document["races"]), document["draws"], len(document["drivers"])))


def test_a_sealed_race_can_not_be_the_snapshot(monkeypatch):
    monkeypatch.setattr(sealed, "ROUNDS", frozenset({"2027-05"}))
    with pytest.raises(SealedRace):
        C.snapshot(None, "2027-05")
