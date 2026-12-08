import json

import live_bridge as live


def test_event_metadata_uses_the_session_season():
    schedule = [dict(meeting="Test GP", location="City", country="Test", season=y, round=r)
                for y, r in [(2026, 4), (2027, 7)]]
    assert live.event_info(schedule, [], "Test GP", None, "City", 2026)["round"] == 4
    assert live.event_info(schedule, [], "Test GP", None, "City", 2027)["round"] == 7


def test_timing_and_trail_survive_partial_updates_and_retries(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", list)
    monkeypatch.setattr(live, "load_circuits", list)
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying"})
    state.apply("DriverList", {str(n): {"Line": n} for n in (1, 2, 3)})
    state.apply("TimingData", {"Lines": {"2": {"BestLapTime": {"Value": "1:30.0"}, "BestLapTimes": [{"Value": "1:30.0"}]},
                                          "3": {"BestLapTime": {"Value": "1:31.0"}, "BestLapTimes": [{"Value": "1:31.0"}]}}})
    state.apply("Position", {"Position": None})
    def sample(x):
        state.apply("Position", {"Position": [{"Entries": {"1": {"X": x, "Y": 2}}}]})
    sample(1)
    first = state.snapshot()
    json.dumps(first, allow_nan=False)
    assert first["drivers"][2]["gap"] == "+1.000"
    assert first["drivers"][2]["interval"] == "+1.000"
    sample(3)
    assert len(state.snapshot()["drivers"][0]["trail"]) == 2
    state.acknowledge(first)
    pending = state.snapshot()
    assert pending["drivers"][0]["trail"] == [[None, 3, 2]]
    state.apply("SessionInfo", {"Key": 2})
    state.apply("DriverList", {"1": {"Line": 1}})
    sample(3)
    state.acknowledge(pending)
    assert state.snapshot()["drivers"][0]["trail"] == [[None, 3, 2]]


def _qualifying(lines, part, name="Qualifying"):
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying", "Name": name})
    state.apply("SessionData", {"Series": [{"QualifyingPart": k} for k in range(1, part + 1)]})
    state.apply("DriverList", {n: {"Line": i + 1} for i, n in enumerate(lines)})
    state.apply("TimingData", {"Lines": {n: {"Position": str(i + 1), "BestLapTimes": [{"Value": v} for v in times],
                                             "BestLapTime": {"Value": min((v for v in times if v), default="")}}
                                         for i, (n, times) in enumerate(lines.items())}})
    return {d["number"]: d for d in state.snapshot()["drivers"]}


def test_qualifying_gaps_compare_times_of_one_segment(monkeypatch):
    """Review 2026-12-08: P1 at 1:31.0 in Q3 and P2 with a 1:30.0 in Q2 (1:31.4 in Q3): P1 has no gap, P2 is +0.400
    on the Q3 fastest - not +1.000 for P1 against a Q2 time. A driver out in Q2 is measured on Q2."""
    monkeypatch.setattr(live, "load_schedule", list)
    monkeypatch.setattr(live, "load_circuits", list)
    d = _qualifying({"1": ["1:32.0", "1:31.5", "1:31.0"], "2": ["1:31.8", "1:30.0", "1:31.4"],
                     "3": ["1:32.5", "1:31.9"]}, part=3)
    assert d["1"]["gap"] in (None, "") and d["1"]["interval"] in (None, "")
    assert d["2"]["gap"] == "+0.400" and d["2"]["interval"] == "+0.400"
    assert d["3"]["gap"] == "+1.900" and d["3"]["interval"] == "+1.900", "Q2 knock-out against Q2 times"


def test_qualifying_without_segment_times_derives_nothing(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", list)
    monkeypatch.setattr(live, "load_circuits", list)
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying"})
    state.apply("DriverList", {"1": {"Line": 1}, "2": {"Line": 2}})
    state.apply("TimingData", {"Lines": {"1": {"Position": "1", "BestLapTime": {"Value": "1:31.0"}},
                                         "2": {"Position": "2", "BestLapTime": {"Value": "1:30.0"}}}})
    drivers = state.snapshot()["drivers"]
    assert all(r["gap"] in (None, "") and r["interval"] in (None, "") for r in drivers)
