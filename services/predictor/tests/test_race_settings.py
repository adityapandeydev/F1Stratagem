"""How a season's races run, as plain numbers for the driver swaps of the analysis service."""
import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor.baselines import Example
from predictor.race_day import RaceDay
from predictor.race_runner import Prepared
from predictor.replay_rules import SeasonRules, document

DRIVERS = [f"d{i}" for i in range(12)]


def _example(event):
    n = len(DRIVERS)
    return Example(event_key=event, season=2023, session_type="R", cutoff_label="last",
                   cutoff_time=pd.Timestamp("2023-06-01", tz="UTC"), target_available_at=None,
                   driver_numbers=[str(i) for i in range(n)], driver_ids=list(DRIVERS), positions=np.full(n, np.nan),
                   outcomes=[None] * n, excluded=np.zeros(n, bool), band_rank=np.array([]))


def test_the_race_settings_are_written_as_plain_numbers():
    neutral = {"hazard": np.full(60, 0.02), "kinds": np.array([0.5, 0.4, 0.1]), "red_end": 0.1,
               "lengths": {"sc": np.array([5, 6]), "vsc": np.array([3]), "red": np.array([2])}}
    stops = {"residuals": np.array([-0.5, 1.0]), "deviate": np.full((3, 3), 0.1), "wear": 0.05, "pit_loss": 22.0,
             "sc_ratio": 0.8, "stops": 1.6, "team": np.arange(12) // 2, "team_mean": np.zeros(6), "team_sd": np.full(6, 0.02)}
    part = SimpleNamespace(select=lambda key: None, passes=SimpleNamespace(coef=np.arange(6.0)), race_day=RaceDay(2.0, 1.5),
                           retirements=SimpleNamespace(retire_rate=0.1, mechanical_share=0.5), _follow=np.array([0.4, 0.9]), _release=0.1, _window=np.array([0.4]))
    context = {"strategy": stops, "neutral": neutral, "laps": 57, "lap_seconds": 90.0, "circuit_term": 0.2, "withdrawn": None}
    races = {e: Prepared(_example(e), [(part, (2023, "last"), None, context)]) for e in ("2023-01", "2023-02")}
    rules = SeasonRules(2023, races, {"d0": (0.2, 0.1)}, np.r_[0, np.ones(12)], ("2023-02",), (("2023-01", "race", "d3"),))
    out = json.loads(json.dumps(document(rules)))
    race = out["races"][1]
    assert race["wear"] == 0.1 and race["exit_shift"] == 1.5 and race["pass_coef"] == [0, 1, 2, 3, 4, 5]    # race day values in it
    assert len(race["neutral_hazard"]) == race["laps"] == 57 and race["sprint"] and not out["races"][0]["sprint"]
    assert race["cars"][3] == {"driver_id": "d3", "accident": 0.05, "wear_team": 1} and race["grid_rule"] == "art42"
    assert out["points"] == {"race": [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], "sprint": [8, 7, 6, 5, 4, 3, 2, 1]}
    assert out["drivers"] == {"d0": {"attack": 0.2, "defence": 0.1}} and document(rules)["fingerprint"] == out["fingerprint"]
    races["2023-02"].parts[0][3]["strategy"] = {**stops, "residuals": np.array([2.0])}
    context["withdrawn"] = np.arange(12) == 1
    with pytest.raises(ValueError, match="did not start"):
        document(rules)
