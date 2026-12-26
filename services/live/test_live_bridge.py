from datetime import datetime, timezone
import json

import live_bridge as live


def test_event_metadata_uses_the_session_season():
    schedule = [dict(meeting="Test GP", location="City", country="Test", season=y, round=r)
                for y, r in [(2026, 4), (2027, 7)]]
    assert live.event_info(schedule, [], "Test GP", None, "City", 2026)["round"] == 4
    assert live.event_info(schedule, [], "Test GP", None, "City", 2027)["round"] == 7


def test_timing_and_trail_survive_partial_updates_and_retries(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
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


def _qualifying(lines, part, name="Qualifying", out=()):
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying", "Name": name})
    state.apply("SessionData", {"Series": [{"QualifyingPart": k} for k in range(1, part + 1)]})
    state.apply("DriverList", {n: {"Line": i + 1} for i, n in enumerate(lines)})
    state.apply("TimingData", {"Lines": {n: {"Position": str(i + 1), "BestLapTimes": [{"Value": v} for v in times],
                                             "BestLapTime": {"Value": min((v for v in times if v), default="")},
                                             "KnockedOut": n in out}
                                         for i, (n, times) in enumerate(lines.items())}})
    return {d["number"]: d for d in state.snapshot()["drivers"]}


def test_qualifying_gaps_compare_times_of_one_segment(monkeypatch):
    """Review 2026-12-08: P1 at 1:31.0 in Q3 and P2 with a 1:30.0 in Q2 (1:31.4 in Q3): P1 has no gap, P2 is +0.400
    on the Q3 fastest - not +1.000 for P1 against a Q2 time. A driver out in Q2 is measured on Q2."""
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
    monkeypatch.setattr(live, "load_circuits", list)
    lines = {"1": ["1:32.0", "1:31.5", "1:31.0"], "2": ["1:31.8", "1:30.0", "1:31.4"]}
    lines.update({str(n): ["1:32.0", "1:31.0", "1:31.6"] for n in range(3, 11)})               # the rest of Q3
    lines.update({"11": ["1:32.5", "1:31.9"]})                                                  # out in Q2
    lines.update({str(n): ["1:32.6", "1:32.0"] for n in range(12, 16)})
    lines.update({str(n): ["1:33.0"] for n in range(16, 21)})                                   # out in Q1
    d = _qualifying(lines, part=3, out={str(n) for n in range(11, 21)})
    assert d["1"]["gap"] in (None, "") and d["1"]["interval"] in (None, "")
    assert d["2"]["gap"] == "+0.400" and d["2"]["interval"] == "+0.400"
    assert d["11"]["gap"] == "+1.900" and d["11"]["interval"] == "+0.900", "Q2 knock-out against Q2 times"
    assert d["16"]["gap"] == "+1.200" and d["16"]["interval"] == "+0.400", "Q1 knock-out against Q1 times"


def test_an_active_qualifier_never_inherits_an_earlier_segment_gap(monkeypatch):
    """Review 2026-12-08 (second pass): in Q2 a driver who advanced but has no Q2 time yet shows no derived gap (not
    +2.000 from Q1); a driver knocked out in Q1 is still measured on Q1; when the Q2 time arrives, it is used."""
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
    monkeypatch.setattr(live, "load_circuits", list)
    lines = {"1": ["1:30.0", "1:29.5"], "2": ["1:32.0", ""]}
    lines.update({str(n): ["1:31.0", "1:30.0"] for n in range(3, 16)})
    lines.update({str(n): ["1:33.0"] for n in range(16, 21)})
    d = _qualifying(lines, part=2, out={str(n) for n in range(16, 21)})
    assert d["2"]["gap"] in (None, "") and d["2"]["interval"] in (None, ""), "no Q2 time yet: blank"
    assert d["16"]["gap"] == "+3.000", "Q1 knock-out against the Q1 fastest"
    lines["2"] = ["1:32.0", "1:30.2"]
    d = _qualifying(lines, part=2, out={str(n) for n in range(16, 21)})
    assert d["2"]["gap"] == "+0.700"


def test_qualifying_without_segment_times_derives_nothing(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
    monkeypatch.setattr(live, "load_circuits", list)
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying"})
    state.apply("DriverList", {"1": {"Line": 1}, "2": {"Line": 2}})
    state.apply("TimingData", {"Lines": {"1": {"Position": "1", "BestLapTime": {"Value": "1:31.0"}},
                                         "2": {"Position": "2", "BestLapTime": {"Value": "1:30.0"}}}})
    drivers = state.snapshot()["drivers"]
    assert all(r["gap"] in (None, "") and r["interval"] in (None, "") for r in drivers)


def test_received_at_is_the_last_message_of_the_feed(monkeypatch):
    now = [datetime.fromtimestamp(1_800_000_000, timezone.utc)]
    state = live.State(lambda: now[0])
    state.apply("SessionStatus", {"Status": "Started"})
    now[0] = datetime.fromtimestamp(1_800_000_300, timezone.utc)
    assert state.snapshot()["received_at"] == "2027-01-15T08:00:00+00:00"


def test_qualifying_names_its_part_and_what_each_ended_with(monkeypatch):
    monkeypatch.setattr(live, "load_schedule", lambda now: [])
    monkeypatch.setattr(live, "load_circuits", list)
    state = live.State()
    state.apply("SessionInfo", {"Key": 1, "Type": "Qualifying", "Name": "Qualifying"})
    state.apply("DriverList", {str(n): {"Line": n, "Tla": f"D{n}"} for n in range(1, 23)})
    assert state.snapshot()["qualifying"] is None, "the feed has named no part yet"
    state.apply("SessionData", {"Series": [{"QualifyingPart": 0}, {"QualifyingPart": 1}, {"QualifyingPart": 2}]})
    state.apply("TimingData", {"Lines": {"1": {"BestLapTimes": [{"Value": "1:32.0"}, {}]}, "2": {"BestLapTimes": [{"Value": "1:31.0"}, {"Value": "1:30.9"}]}}})
    assert state.snapshot()["qualifying"] == {"part": 2, "parts": [
        {"part": 1, "cars": 22, "on": 16, "fastest": "D2"}, {"part": 2, "cars": 16, "on": 10, "fastest": "D2"}]}
    state.apply("SessionInfo", {"Key": 2, "Type": "Race", "Name": "Race"})
    assert state.snapshot()["qualifying"] is None
