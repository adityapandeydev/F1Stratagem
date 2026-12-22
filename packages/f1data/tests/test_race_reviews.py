import csv

import pandas as pd
import pytest

from f1data.labels import load_labels
from f1data.race_reviews import REVIEWS, jolpica_results, reviews, session_results


def test_reviewed_races_agree_across_both_feeds():
    labels = load_labels()["retirements"]
    with (REVIEWS.parent / "retirements/retirements.csv").open(encoding="utf-8") as stream:
        parts = {(int(x["season"]), int(x["round"]), x["driver_number"]): x["reason"]
                 for x in csv.DictReader(stream) if x["session"] == "race"}
    for sid, cars in reviews().items():
        season, rnd, _ = map(int, sid.split("-"))
        rows = []
        for n, r in cars.items():
            rows.append([sid, n, r["driver"], r["position"], r["laps"], *r["original"]])
            assert r["sources"] and all(s.startswith("https://") for s in r["sources"])
            code, status = r["reviewed"]
            if code.isdigit():
                assert int(code) == r["position"]
            elif code == "W":
                assert status == "Did not start" and r["laps"] == 0
            else:
                assert code == "R"
                family = labels[f"{sid}/{n}"]["cause"]
                assert parts[season, rnd, n] in {
                    "mechanical": {"Gearbox", "Brakes"}, "withdrawn_by_team": {"Withdrew"},
                    "collision_racing_incident": {"Collision damage"}, "damage": {"Damage"},
                }[family]
        raw = pd.DataFrame(rows, columns=["session_id", "DriverNumber", "DriverId", "Position", "Laps",
                                          "ClassifiedPosition", "Status"])
        result = session_results(raw, sid, cars)
        pd.testing.assert_frame_equal(session_results(result, sid, cars), result)
        jol = raw.copy()
        jol.columns = ["session_id", "number", "Driver_driverId", "position", "laps", "positionText", "status"]
        fixed = jolpica_results(jol.assign(season=season, round=rnd))
        assert fixed[["positionText", "status"]].values.tolist() == [r["reviewed"] for r in cars.values()]
        assert result[["ClassifiedPosition", "Status"]].values.tolist() == fixed[["positionText", "status"]].values.tolist()
        pd.testing.assert_frame_equal(jolpica_results(fixed), fixed)
        for bad in (raw.iloc[1:], raw.assign(DriverId="wrong"), raw.assign(Status="unknown"),
                    raw.assign(Position=99), raw.assign(Laps=-1), pd.concat([raw, raw], ignore_index=True)):
            with pytest.raises(ValueError):
                session_results(bad, sid, cars)


def test_every_lone_crash_is_a_retirement_with_a_cause_and_a_source():
    folder = REVIEWS.parent / "retirements"
    with (folder / "lone-crashes.csv").open(encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    with (folder / "retirements.csv").open(encoding="utf-8") as stream:
        stopped = {(x["season"], x["round"]) for x in csv.DictReader(stream) if x["session"] == "race"}
    keys = [(r["season"], r["round"], r["driver_code"]) for r in rows]
    assert len(set(keys)) == len(keys)
    for r in rows:
        assert (r["season"], r["round"]) in stopped
        assert r["own_mistake"] in ("yes", "no") and r["cause"] and r["source"].startswith("https://")
        assert len(r["driver_code"]) == 3 and r["driver_code"].isupper()
