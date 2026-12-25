"""Who becomes champion, from the standings and the races left."""
import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor import calendar_races as C
from predictor import title_chances as T
from predictor.championship import standings
from predictor.ledger import canonical, sha256_bytes

from test_calendar import CONTRACTS, N, _races
from test_publish import _valid

NOW = pd.Timestamp("2026-10-01", tz="UTC")


@pytest.fixture
def races(monkeypatch):
    monkeypatch.setattr(C, "correction", lambda view, example, mean, circuit: np.zeros(len(mean)))
    monkeypatch.setattr(T.track, "layout_of", lambda circuit, season, event: f"{circuit}/one")
    out = _races(draws=2000)
    for part in out.parts:
        part.context = lambda view, example: {"laps": 60, "lap_seconds": 80.0}
    return out


def _left(*sprints):
    return pd.DataFrame([{"event_key": f"2026-{20 + i}", "circuit_id": "monaco", "sprint": s,
                          "time": NOW + pd.Timedelta(days=7 * i)} for i, s in enumerate(sprints)])


def _carried(points):
    """Standings in which driver i has won points[i] / 25 races for team i // 2."""
    rows = [(2026, r, "R", f"d{i}", f"t{i // 2}", 1.0, False) for i, p in enumerate(points) for r in range(int(p // 25))]
    rows += [(2026, 30, "R", f"d{i}", f"t{i // 2}", np.nan, False) for i in range(N)]
    return standings(pd.DataFrame(rows, columns=["season", "round", "session_type", "driver", "team", "position", "fastest"]), NOW)


TEAMS = {f"d{i}": f"t{i // 2}" for i in range(N)}


def _document(races, left, carried):
    table, first = T.play(races, left, {}, carried, TEAMS)
    return T.document(2026, "2026-19", left, table, first, carried, TEAMS, races.draws, NOW, {"code": "0", "model": "0"}), table, first


def test_the_chances_come_from_the_races_left_on_the_points_scored(races):
    left = _left(False, True, False)
    doc, table, first = _document(races, left, _carried([100, 100, 0, 25]))
    assert sum(d["title_chance"] for d in doc["drivers"]) == pytest.approx(1)
    assert sum(c["title_chance"] for c in doc["constructors"]) == pytest.approx(1)
    top = {d["driver_id"]: d for d in doc["drivers"]}
    assert doc["drivers"][0]["driver_id"] == "d0" and top["d0"]["points"] == 100
    assert top["d0"]["title_chance"] > top["d1"]["title_chance"] > 0
    assert top["d0"]["final_points_low"] <= top["d0"]["final_points"] <= top["d0"]["final_points_high"] <= 100 + 3 * 25 + 8
    # 83 points are left for a driver: 25 can still reach 100, 0 cannot
    assert top["d3"]["can_win"] and not top["d2"]["can_win"] and top["d2"]["title_chance"] == 0
    assert all(sum(d["place_chances"]) == pytest.approx(1) for d in doc["drivers"])
    assert doc["events_left"] == [{"event_key": "2026-20", "sprint": False}, {"event_key": "2026-21", "sprint": True},
                                  {"event_key": "2026-22", "sprint": False}]


def test_a_sprint_adds_its_points(races):
    carried = _carried([25])
    plain, sprint = (T.play(races, _left(s), {}, carried, TEAMS)[0] for s in (False, True))
    added = sprint["points"].sum(axis=1) - plain["points"].sum(axis=1)
    # all of them, unless the car that always retires here was among the first eight
    assert (added <= 36).all() and (added == 36).mean() > 0.9


def test_the_next_winner_changes_the_title(races):
    doc, table, first = _document(races, _left(False), _carried([100, 100]))
    for row in doc["next_race"]:
        i = table["drivers"].index(row["winner"])
        won = first[:, i] == 1
        assert won.sum() >= T.MIN_SEASONS and row["chance"] == won.mean()
        after = {c["driver_id"]: c["title_chance"] for c in row["title_chances"]}
        assert sum(after.values()) == pytest.approx(1)
        if row["winner"] in ("d0", "d1"):
            assert after == {row["winner"]: 1.0}          # level on points: whoever wins the last race
    assert [r["chance"] for r in doc["next_race"]] == sorted((r["chance"] for r in doc["next_race"]), reverse=True)


def test_a_race_is_run_as_the_calendar_runs_it(races):
    first = T.play(races, _left(False), {("monaco", 31): 0.5}, None, TEAMS)[1]
    assert np.array_equal(first, races.race(C.Venue("monaco", "monaco/one", 60, 80.0), 0, C.WET_QUALIFYING * 0.5))


def test_documents_are_kept_once_and_the_latest_of_each_state_is_published(races, tmp_path, monkeypatch):
    states = [("2026-19", "2026-20"), ("2026-20", "2026-21"), ("2026-20", "2026-21")]
    docs = [_document(races, _left(False), _carried([100 + 25 * i]))[0] for i in range(3)]
    for doc, (last, following) in zip(docs, states):
        doc.update(as_of_event=last, next_event=following)
    current = iter([docs[0], docs[0], docs[1], docs[2]])
    monkeypatch.setattr(T, "next_event", lambda archive, season: None)
    monkeypatch.setattr(T, "chances", lambda *a: next(current))
    monkeypatch.setattr("predictor.archive.Archive", lambda root: SimpleNamespace(root=root))
    made = [T.capture(tmp_path, 2026, NOW) for _ in range(4)]
    assert [new for _, new in made] == [True, False, True, True]          # unchanged inputs add nothing
    published = T.published(tmp_path, 2026)
    assert [(d["as_of_event"], d["drivers"][0]["points"]) for d in published] == [("2026-19", 100), ("2026-20", 150)]
    assert [d["next_event"] for d in T.published(tmp_path, 2026, "2026-20")] == ["2026-20", "2026-21"]
    assert [d["as_of_event"] for d in T.published(tmp_path, 2026, "2026-21")] == ["2026-20"]
    for doc in published:
        assert _valid(doc, "title-chances") == []
        body = {k: v for k, v in doc.items() if k not in ("publication_id", "issued_at_utc")}
        assert sha256_bytes(canonical(body).encode()) == doc["publication_id"]


def test_the_example_follows_the_contract():
    doc = json.loads((CONTRACTS / "title-chances.example.json").read_text(encoding="utf-8"))
    assert _valid(doc, "title-chances") == []
