"""Layouts and race lengths of the circuits."""
import csv

import pandas as pd

from f1data import circuits


def test_the_distance_rule_gives_every_race_in_the_table():
    with circuits.DISTANCES.open(encoding="utf8") as handle:
        rows = list(csv.DictReader(handle))
    assert len(rows) >= 193
    wrong = [r["event"] for r in rows if circuits.scheduled_laps(r["layout"].split("/")[0], int(r["metres"])) != int(r["scheduled"])]
    assert wrong == []


def test_new_races_are_added_once_and_a_new_layout_is_left_to_a_person(tmp_path, monkeypatch):
    copy = tmp_path / "race-distances.csv"
    copy.write_text("event,layout,metres,scheduled,source\n2026-08,albert_park/one,5278,58,x\n", encoding="utf8")
    monkeypatch.setattr(circuits, "DISTANCES", copy)
    monkeypatch.setattr(circuits, "layouts", lambda: pd.DataFrame(
        {"circuit_id": ["albert_park"], "layout": ["one"], "layout_from": [2022], "layout_to": [2030], "events": [()]}))
    (tmp_path / "reference").mkdir()
    pd.DataFrame({"event_key": ["2027-01", "2027-02"], "season": 2027, "is_testing": False, "event_name": ["A", "B"],
                  "circuit_id": ["albert_park", "newtown"]}).to_parquet(tmp_path / "reference" / "events.parquet")
    added, left = circuits.add_distances(tmp_path, [2027])
    assert [r[:4] for r in added] == [("2027-01", "albert_park/one", 5278, 58)] and len(left) == 1 and "newtown" in left[0]
    assert circuits.race_distances()["2027-01"] == ("albert_park/one", 58)
    assert circuits.add_distances(tmp_path, [2027])[0] == []
