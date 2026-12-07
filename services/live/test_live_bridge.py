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
    state.apply("TimingData", {"Lines": {"2": {"BestLapTime": {"Value": "1:30.0"}},
                                          "3": {"BestLapTime": {"Value": "1:31.0"}}}})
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
