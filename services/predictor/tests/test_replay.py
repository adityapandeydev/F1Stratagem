"""The replay of a finished season and a driver swap in it, on a small made-up season."""
import copy
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from predictor.baselines import Example
from predictor.race_runner import Prepared, SealedRace
from predictor.replay import Noise, Replay, Skills, swap
from predictor.replay_rules import SeasonRules

DRIVERS = [f"d{i}" for i in range(12)]
TEAMS = {d: f"t{i // 2}" for i, d in enumerate(DRIVERS)}
NOISE = Noise(qualifying=0.1, wet_qualifying=0.4, season=0.1, lap={"sigma": 0.2})


class _Model:
    retirements = SimpleNamespace(retire_rate=0.1, mechanical_share=0.5)

    def select(self, key):
        pass

    def run(self, race, grid, setting, context, seed):
        assert context["laps"] == 57 if context["strategy"] is not None else context["laps"] == 19      # a sprint: a third
        score = race + 0.05 * grid + setting["sigma"] * np.random.default_rng(seed).standard_normal(race.shape)
        return np.argsort(np.argsort(score, axis=1), axis=1) + 1


def _example(event):
    n = len(DRIVERS)
    return Example(event_key=event, season=2023, session_type="R", cutoff_label="last",
                   cutoff_time=pd.Timestamp("2023-06-01", tz="UTC"), target_available_at=None,
                   driver_numbers=[str(i) for i in range(n)], driver_ids=list(DRIVERS), positions=np.full(n, np.nan),
                   outcomes=[None] * n, excluded=np.zeros(n, bool), band_rank=np.array([]))


def _inputs(events=("2023-01", "2023-02"), skill=None):
    skill = skill or {}
    params = [{"pos": i, "idx": 10 + i, "param": "skill", "driver": d, "season": 2023, "mean_pct": skill.get(d, 0.0),
               "sd_pct": 0.1} for i, d in enumerate(DRIVERS)]
    races = []
    for event in events:
        gap = {d: 0.2 * (i // 2) + 0.05 * (i % 2) for i, d in enumerate(DRIVERS)}
        seats = [{"driver": d, "team": TEAMS[d], "started": True,
                  "race": {"gap_pct": gap[d], "range_var": 0.04, "wet_laps": 0, "laps": 40},
                  "qualifying": {"gap_pct": gap[d], "wet_segment": False}} for d in DRIVERS]
        car = lambda t: {"basis": "measured", "raw_pct": 0.2 * int(t[1:]) + 0.025, "wet_share": 0, "noise_var": 0.02,  # noqa: E731
                         "coef": {str(10 + 2 * int(t[1:]) + k): -0.5 for k in (0, 1)}, "reason": None}
        races.append({"round": int(event[5:]), "event_key": event, "seats": seats,
                      "cars": [{"team": t, "race": car(t), "qualifying": car(t)} for t in sorted(set(TEAMS.values()))]})
    cov = (0.01 * np.eye(12)).tolist()
    return {"params": {"race": params, "qualifying": params}, "cov": {"race": cov, "qualifying": cov},
            "race_qualifying_cov": [{"race_idx": 10 + i, "qualifying_idx": 10 + i, "cov": 0.006} for i in range(12)],
            "spreads": {"c": 0.33, "tau": 0.36, "tau_q_dry": 0.4, "tau_q_wet": 1.4}, "races": races}


def _replay(inputs=None, retirements=(), penalties=(), disqualified=()):
    events = ("2023-01", "2023-02")
    parts = [(_Model(), (2023, "last"), None, {"strategy": {}, "laps": 57}), (None, None, None, None)]    # only the first runs
    rules = SeasonRules(2023, {e: Prepared(_example(e), parts) for e in events}, {"d0": (0.2, 0.1)}, np.r_[0, np.ones(12)],
                        ("2023-02",), tuple(disqualified))
    return Replay(rules, inputs or _inputs(), retirements, penalties, NOISE)


def _same(a, b):
    return all(np.array_equal(a["races"][k][f], b["races"][k][f]) for k in a["races"] for f in ("places", "retired", "points", "grid"))


def test_a_driver_put_in_their_own_seat_changes_nothing_and_a_run_repeats_itself():
    r = _replay()
    base = r.run(300, 5, own={"d4"})
    assert _same(base, r.run(300, 5, own={"d4"}))
    assert _same(base, r.run(300, 5, change=swap("t2", "d4", "d4"), own={"d4"}))
    assert not _same(base, r.run(300, 6, own={"d4"}))
    assert set(base["races"]) == {("2023-01", "R"), ("2023-02", "R"), ("2023-02", "S")}


def test_a_swap_exchanges_the_two_seats_and_leaves_the_others():
    out = _replay().run(50, 1, change=swap("t1", "d2", "d9"), own={"d2", "d9"})
    seats = out["races"][("2023-01", "R")]["seats"]
    assert (seats[2].driver, seats[2].team, seats[9].driver, seats[9].team) == ("d9", "t1", "d2", "t4")
    assert all(s.driver == s.original for i, s in enumerate(seats) if i not in (2, 9))
    assert sorted(out["drivers"]) == sorted(DRIVERS)


def test_a_driver_of_another_year_takes_the_seat_and_the_replaced_one_sits_out():
    inputs = _inputs()
    for kind in ("race", "qualifying"):
        inputs["params"][kind] = [*inputs["params"][kind], {"pos": 12, "idx": 50, "param": "skill", "driver": "d9",
                                                            "season": 2019, "mean_pct": -0.6, "sd_pct": 0.1, "comparisons": 9}]
        inputs["cov"][kind] = (0.01 * np.eye(13)).tolist()
    out = _replay(inputs).run(800, 1, change=swap("t1", "d2", "d9", 2019))
    assert "d2" not in out["drivers"] and {"d9", "d9@2019"} <= set(out["drivers"])
    places = out["races"][("2023-01", "R")]["places"]
    assert places[:, 2].mean() < places[:, 9].mean()
    with pytest.raises(ValueError, match="no qualifying skill of d9 in 2018"):
        _replay(inputs).run(10, 1, change=swap("t1", "d2", "d9", 2018))


def test_a_quicker_driver_never_finishes_worse_on_average():
    average = []
    for skill in (0.4, 0.1, -0.2, -0.5):
        out = _replay(_inputs(skill={"d9": skill})).run(1500, 2, change=swap("t1", "d2", "d9"), own={"d2", "d9"})
        average.append(out["races"][("2023-01", "R")]["places"][:, 2].mean())
    assert average == sorted(average, reverse=True)


def test_real_breakdowns_and_disqualifications_score_nothing_and_stay_with_the_car():
    fault = [{"event_key": "2023-01", "session": "race", "driver_id": "d2", "laps_completed": 0, "cause": "mechanical"},
             {"event_key": "2023-01", "session": "race", "driver_id": "d3", "laps_completed": 9, "cause": "collision"}]
    out = _replay(retirements=fault, disqualified=[("2023-02", "race", "d0")]).run(400, 3, change=swap("t1", "d2", "d9"))
    first, second = out["races"][("2023-01", "R")], out["races"][("2023-02", "R")]
    assert first["seats"][2].driver == "d9" and first["retired"][:, 2].all() and (first["points"][:, 2] == 0).all()
    assert 0 < first["retired"][:, 3].mean() < 0.2                   # a collision is drawn again
    assert (second["points"][:, 0] == 0).all() and not second["retired"][:, 2].all()


def test_a_car_keeps_its_grid_penalty_and_a_driver_takes_theirs_away():
    def penalty(belongs):
        return [{"event_key": "2023-01", "session": "race", "driver_id": "d2", "places": None, "back_of_grid": True,
                 "pit_lane": False, "belongs_to": belongs}]
    for belongs, swapped, back in (("car", True, True), ("driver", True, False), ("driver", False, True)):
        out = _replay(penalties=penalty(belongs)).run(200, 4, change=swap("t1", "d2", "d9") if swapped else None)
        assert (out["races"][("2023-01", "R")]["grid"][:, 2] == 12).all() == back


def test_skills_are_drawn_with_their_spread_and_race_with_qualifying():
    s = Skills(_inputs(skill={"d1": 0.3}), 40000, np.random.default_rng(0))
    race, qualifying = (s.value(k, "skill", "d1", 2023) for k in ("race", "qualifying"))
    assert abs(race.mean() - 0.3) < 0.003 and abs(race.std() - 0.1) < 0.002
    assert abs(np.corrcoef(race, qualifying)[0, 1] - 0.6) < 0.02
    assert s.value("race", "wet", "d1", 2023) == 0.0


def test_a_sealed_race_in_the_inputs_is_refused():
    inputs = copy.deepcopy(_inputs())
    inputs["races"][1]["event_key"] = "2026-21"
    with pytest.raises(SealedRace):
        _replay(inputs)


def test_a_car_without_a_figure_says_why():
    inputs = _inputs()
    inputs["races"][0]["cars"][1]["race"].update(raw_pct=None, reason="fewer than 3 measured races")
    with pytest.raises(ValueError, match="fewer than 3 measured races"):
        _replay(inputs).run(10, 1, change=swap("t1", "d2", "d9"))


def _skills(**rows):
    side = lambda mean, wet=None: {"mean_pct": mean, "sd_pct": 0.1, "wet_mean_pct": wet, "wet_sd_pct": wet and 0.2,  # noqa: E731
                                   "cov": wet and 0.001}
    return {"drivers": [{"driver": "d9", "season": 2016, "race": side(-0.3, 0.5), "qualifying": side(-0.2)},
                        {"driver": "d9", "season": 2025, "race": side(-0.3), "qualifying": side(-0.2)},
                        {"driver": "d8", "season": 2016, "race": side(0.1), "qualifying": None}],
            "levels": {"2016": {"2016": {"race": 0.0, "qualifying": 0.0}},
                       "2023": {"2016": {"race": 0.04, "qualifying": 0.0}, "2023": {"race": 0.0, "qualifying": 0.01}},
                       "2025": {"2023": {"race": 0.05, "qualifying": 0.01}, "2025": {"race": 0.3, "qualifying": 0.3}}}}


def _season_inputs():
    inputs = _inputs()
    return {**inputs, "season": 2023, "race_qualifying_cov": [{**c, "correlation": 0.6} for c in inputs["race_qualifying_cov"]]}


def test_a_driver_of_another_season_comes_with_the_skill_of_that_season_only():
    from predictor.swap import with_guest
    for year, race in ((2016, -0.3 + 0.04), (2025, -0.3 - 0.05)):          # the earlier field, where the later fit has it
        inputs = with_guest(_season_inputs(), _skills(), "d9", year)
        s = Skills(inputs, 40000, np.random.default_rng(0))
        assert abs(s.value("race", "skill", "d9", year).mean() - race) < 0.003
        assert abs(s.value("race", "skill", "d9", 2023).mean()) < 0.003     # the same driver of the replayed season stays
        joint = np.corrcoef(s.value("race", "skill", "d9", year), s.value("qualifying", "skill", "d9", year))[0, 1]
        assert abs(joint - 0.6) < 0.02
    with pytest.raises(ValueError, match="no qualifying skill of d8 in 2016"):
        with_guest(_season_inputs(), _skills(), "d8", 2016)
    with pytest.raises(ValueError, match="no race skill of d9 in 2015"):
        with_guest(_season_inputs(), _skills(), "d9", 2015)


def test_the_wet_skill_counts_in_the_wet():
    from predictor.swap import with_guest
    inputs = with_guest(_season_inputs(), _skills(), "d9", 2016)
    r, change = _replay(inputs), swap("t1", "d2", "d9", 2016)
    race = r.races[0]
    seats, skills = change(race, r.seats(race)), Skills(inputs, 20000, np.random.default_rng(1))
    dry = r.pace("race", race, seats, skills, np.random.default_rng(2))
    race["cars"][1]["race"]["wet_share"] = 1
    wet = r.pace("race", race, seats, skills, np.random.default_rng(2))
    assert abs((wet - dry)[:, 2].mean() - 0.5) < 0.01 and np.array_equal(np.delete(wet, 2, 1), np.delete(dry, 2, 1))


def test_a_stand_in_without_a_skill_counts_as_an_average_driver_but_cannot_be_swapped():
    inputs = _inputs()
    for kind in ("race", "qualifying"):
        inputs["params"][kind] = [p for p in inputs["params"][kind] if p["driver"] != "d11"] + [
            {**inputs["params"][kind][11], "driver": "other"}]
    inputs["races"][0]["seats"][11]["race"] = None
    r = _replay(inputs)
    pace = r.pace("race", r.races[0], r.seats(r.races[0]), Skills(inputs, 20000, np.random.default_rng(1)), np.random.default_rng(2))
    assert abs(pace[:, 11].mean() - 1.025) < 0.01 and pace[:, 11].std() > 0.35
    with pytest.raises(ValueError, match="no qualifying skill of d11"):
        r.run(10, 1, own={"d11"})


def _swaps(draws=200):
    from predictor.swap import Swaps
    r = _replay()
    rules = r.rules
    rules.sources["sha256"] = "a" * 64
    inputs = {**r.inputs, "fingerprint": "b" * 64, "as_of_event": "2026-20"}
    versions = {"code": "c" * 64, "retirements": "d" * 64, "grid_penalties": "e" * 64, "driver_skills": "f" * 64}
    return Swaps(rules, inputs, [], [], NOISE, versions, draws)


def test_a_swap_document_follows_the_contract_and_adds_up():
    import json

    from test_publish import _contracts, _valid
    swaps = _swaps()
    doc = swaps.document("t1", "d2", "d9")
    assert _valid(doc, "driver-swap") == [] and doc["seat_races"] == ["2023-01", "2023-02"]
    assert doc == json.loads(json.dumps(doc)) == swaps.document("t1", "d2", "d9")       # the same input, the same bytes
    for side in ("with_swap", "without_swap"):
        r = doc[side]
        assert len(r["races"]) == 3 and abs(sum(r["championship_probs"]) - 1) < 1e-9
        assert all(abs(sum(x["place_probs"]) + x["retired_prob"] - 1) < 1e-9 for x in r["races"])
        assert abs(sum(x["expected_points"] for x in r["races"]) - r["points_in_seat"]["mean"]) < 1e-9
        assert abs(r["season_points"]["mean"] - r["points_in_seat"]["mean"]) < 1e-9
    own = swaps.document("t1", "d2", "d2")
    assert own["with_swap"] == own["without_swap"] and own["scenario_id"] != doc["scenario_id"]
    with pytest.raises(ValueError, match="d2 did not start in t4"):
        swaps.document("t4", "d2", "d9")
    example = json.loads((_contracts() / "driver-swap.example.json").read_text(encoding="utf-8"))
    assert _valid(example, "driver-swap") == []


def test_the_matrix_has_every_driver_in_every_car_once():
    scenarios = [d["scenario"] for d in _swaps(20).matrix()]
    assert len(scenarios) == 72 and len({(s["car"], s["driver"]) for s in scenarios}) == 72


def test_the_race_settings_are_written_as_plain_numbers():
    import json

    from predictor.race_day import RaceDay
    from predictor.replay_rules import document

    neutral = {"hazard": np.full(60, 0.02), "kinds": np.array([0.5, 0.4, 0.1]), "red_end": 0.1,
               "lengths": {"sc": np.array([5, 6]), "vsc": np.array([3]), "red": np.array([2])}}
    stops = {"residuals": np.array([-0.5, 1.0]), "deviate": np.full((3, 3), 0.1), "wear": 0.05, "pit_loss": 22.0,
             "sc_ratio": 0.8, "stops": 1.6, "team": np.arange(12) // 2, "team_mean": np.zeros(6), "team_sd": np.full(6, 0.02)}
    part = SimpleNamespace(select=lambda key: None, passes=SimpleNamespace(coef=np.arange(6.0)), race_day=RaceDay(2.0, 1.5),
                           retirements=_Model.retirements, _follow=np.array([0.4, 0.9]), _release=0.1, _window=np.array([0.4]))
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
