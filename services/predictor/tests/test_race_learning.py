"""Race day values that move after every race."""
import json
from dataclasses import replace

import numpy as np
import pandas as pd
import pytest

from predictor import race_learning as learning
from predictor.race_day import race_day


def rows(count, gain=1.0, error=1.0, first=2022):
    return pd.DataFrame([learning.Measured(f"{first + i // 20}-{i % 20 + 1:02d}", 5, gain, 0.4, 0.8, 1.6, 20, error)
                         for i in range(count)])


def test_the_wear_is_the_one_whose_gain_was_measured():
    assert learning.wear_scale(rows(40, 0.8)) == pytest.approx(1.0)
    assert learning.wear_scale(rows(40, 1.2)) == pytest.approx(1.5)
    assert learning.wear_scale(rows(40, 2.0)) == pytest.approx(2.5)           # beyond double: the last step goes on
    assert learning.wear_scale(rows(40, 9.0)) == learning.MAX_WEAR
    assert learning.wear_scale(rows(learning.MIN_RACES - 1)) is None
    few = rows(40)
    few.loc[:10, "gain"] = np.nan                                             # races without enough stops do not count
    assert learning.wear_scale(few) is None


def test_recent_races_count_more():
    changed = rows(60, 0.8)
    changed.loc[50:, "gain"] = 1.6
    assert 1.45 < learning.wear_scale(changed) < 1.55                         # ten races back counts half
    wider = rows(60)
    wider.loc[50:, "pace_error"] = 9.0
    assert learning.spread_ratio(wider) == learning.SPREAD_LIMITS[1]
    assert learning.spread_ratio(rows(60)) == pytest.approx(1.0)


def test_a_forecast_reads_only_the_races_before_it(monkeypatch):
    table = rows(60, 0.8, first=2023)
    monkeypatch.setattr(learning, "measurements", lambda root: table)
    start = race_day(2025)
    before = learning.race_day_for("2025-11")
    assert before.wear_scale == pytest.approx(1.0) and before.exit_shift == start.exit_shift
    table.loc[table.event_key >= "2025-11", ["gain", "pace_error"]] = 1.6, 4.0
    assert learning.race_day_for("2025-11") == before
    assert learning.race_day_for("2025-12").wear_scale > before.wear_scale
    assert learning.race_day_for("2023-05") == race_day(2023)                 # too few races: the season's values
    assert learning.race_day_for("2019-05") is None


def test_measurements_are_stored_once_and_the_last_one_counts(tmp_path, monkeypatch):
    monkeypatch.setattr(learning, "SHIPPED", tmp_path / "none.csv")
    row = learning.Measured("2027-01", 5, 1.0, 0.4, 0.8, 1.6, 20, 0.9)
    assert learning.store(tmp_path, row) and not learning.store(tmp_path, row)
    wet = learning.Measured("2027-02", 0, float("nan"), float("nan"), float("nan"), float("nan"), 0, float("nan"))
    assert learning.store(tmp_path, wet) and not learning.store(tmp_path, wet)
    assert learning.store(tmp_path, replace(row, gain=1.1))
    table = learning.measurements(tmp_path).set_index("event_key")
    assert list(table.index) == ["2027-01", "2027-02"] and table.gain["2027-01"] == 1.1 and np.isnan(table.gain["2027-02"])
    assert all("NaN" not in line and json.loads(line) for line in
               learning.learned_path(tmp_path, 2027).read_text(encoding="utf-8").splitlines())


def test_the_gain_of_a_stop_is_against_cars_that_stayed_out():
    times = np.full((20, 6), 90.0)
    times[:9, 0], times[10:, 0] = 91.0, 89.5                                  # a new set at the end of lap 9
    stops = np.zeros((20, 6), dtype=bool)
    stops[8, 0] = True
    calm = np.zeros(20, dtype=bool)
    assert learning.stop_gains(times, stops, calm) == [pytest.approx(1.5)]
    calm[10] = True
    assert learning.stop_gains(times, stops, calm) == []                      # a neutralised lap in the window
    assert learning.stop_gains(times[:, :4], stops[:, :4], np.zeros(20, dtype=bool)) == []


def test_the_shipped_table_is_whole():
    table = learning.measurements()
    assert table.event_key.is_unique and table.event_key.max() <= "2026-20"
    assert len(table[table.event_key < "2026"]) == 131 and learning.wear_scale(table) is not None
    assert learning.spread_ratio(table) is not None


def test_scoring_a_weekend_measures_its_race_and_any_race_missed_before(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from predictor import weekend
    at = [pd.Timestamp(f"2027-0{m}-10", tz="UTC") for m in (3, 4, 5)]
    races = [SimpleNamespace(event_key=f"2027-0{i + 1}", season=2027, cutoff_time=t, target_available_at=t + pd.Timedelta("1D"))
             for i, t in enumerate(at)]
    seen = []

    class Pack:
        trouble = []

        def __init__(self, root, season):
            pass

        def problems(self):
            return self.trouble

        def load(self, *route):
            model = SimpleNamespace(models={"last": "the recipe"})
            model.fit = lambda past, view_for: seen.append([e.event_key for e in past])
            return {"race_champion": model}
    archive = SimpleNamespace(view=lambda time: time, _table=lambda session, table: session, sessions=pd.DataFrame(
        {"event_key": [r.event_key for r in races], "session_type": "R", "session_id": [r.event_key + "-R" for r in races]}))
    monkeypatch.setattr(weekend, "history", lambda *a, **k: races)
    monkeypatch.setattr(weekend, "SeasonPack", Pack)
    monkeypatch.setattr(learning, "measure", lambda mixture, view, example, laps: learning.Measured(
        example.event_key, 5, 1.0, 0.4, 0.8, 1.6, 20, 0.9))
    attempt = {"errors": []}
    assert weekend.learn(tmp_path, "2027-02", archive, attempt, print) == ["2027-01", "2027-02"]   # not the later race
    assert seen == [[], ["2027-01"]]                                          # fitted on the races before each
    assert weekend.learn(tmp_path, "2027-02", archive, attempt, print) == []  # the same again: nothing new stored
    assert attempt["errors"] == []
    Pack.trouble = ["no season pack"]
    assert weekend.learn(tmp_path, "2027-03", archive, attempt, print) == []
    assert "no season pack" in attempt["errors"][0]                           # recorded, not raised
    assert {"2027-01", "2027-02"} <= set(learning.measurements(tmp_path).event_key)
