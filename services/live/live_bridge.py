"""Live timing bridge: F1 live timing (through FastF1's client) -> the API, in memory only.

Connects to the F1 live-timing stream with FastF1's SignalR client (F1 TV sign-in), merges the stream into one state in
memory, and posts a compact snapshot to the API about once a second. Nothing is written to disk: each snapshot replaces the
previous one, and the state is gone when the process stops.

    python live_bridge.py                 # post to the API in .env (API_HOST:API_PORT, RUNNER_TOKEN)
    python live_bridge.py --print         # no API: print one line of health per 10 s (message counts, no content)
"""
from __future__ import annotations

import argparse
import base64
import copy
import json
import logging
import math
import os
import threading
import time
import urllib.request
import zlib
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

from fastf1.livetiming.client import SignalRClient
from signalrcore.messages.completion_message import CompletionMessage

TOPICS = ["Heartbeat", "DriverList", "ExtrapolatedClock", "RaceControlMessages", "SessionInfo", "SessionStatus",
          "TimingAppData", "TimingStats", "TrackStatus", "WeatherData", "Position.z", "SessionData", "TimingData",
          "LapCount", "TopThree"]
LOG = logging.getLogger("live")


def load_env() -> None:
    """KEY=VALUE lines of the repository .env, for keys not already set."""
    for d in [Path(__file__).resolve(), *Path(__file__).resolve().parents]:
        p = d / ".env"
        if p.is_file():
            for line in p.read_text(encoding="utf-8").splitlines():
                k, sep, v = line.partition("=")
                if sep and not k.strip().startswith("#"):
                    os.environ.setdefault(k.strip(), v.strip().strip("'\""))
            return


def merge(dst, patch):
    """F1 live-timing deltas: dicts merge; a dict patching a list sets list items by index."""
    if isinstance(patch, dict):
        if isinstance(dst, list):
            for k, v in patch.items():
                if k.isdigit():
                    i = int(k)
                    while len(dst) <= i:
                        dst.append({})
                    dst[i] = merge(dst[i], v)
            return dst
        if not isinstance(dst, dict):
            dst = {}
        for k, v in patch.items():
            dst[k] = merge(dst.get(k), v)
        return dst
    return copy.deepcopy(patch)


def inflate(data: str):
    return json.loads(zlib.decompress(base64.b64decode(data), -zlib.MAX_WBITS))


def items(x):
    """A list, or a dict keyed by index, as an ordered list."""
    if isinstance(x, list):
        return x
    if isinstance(x, dict):
        return [x[k] for k in sorted(x, key=lambda k: int(k) if k.isdigit() else 0)]
    return []


def load_schedule(now: datetime) -> list[dict]:
    """Every session of this season and the next from the archive's schedule files (start times only), oldest first."""
    try:
        import pandas as pd
    except ImportError:
        return []
    root = next((d for d in Path(__file__).resolve().parents if (d / "data" / "schedules").is_dir()), None)
    if root is None:
        return []
    year = now.year
    out = []
    for y in (year, year + 1):
        f = root / "data" / "schedules" / f"{y}.parquet"
        if not f.is_file():
            continue
        for e in pd.read_parquet(f).itertuples():
            for i in range(1, 6):
                name, when = getattr(e, f"Session{i}", None), getattr(e, f"Session{i}DateUtc", None)
                if name and when is not None and not pd.isna(when):
                    out.append({"name": name, "start_utc": when.tz_localize("UTC").isoformat(), "meeting": e.EventName,
                                "location": e.Location, "country": e.Country, "round": int(e.RoundNumber), "season": y})
    return sorted(out, key=lambda s: s["start_utc"])


def load_circuits() -> list[dict]:
    """Circuit facts (name, place, country, length, turns, laps of its latest race) from the archive's F1DB release."""
    try:
        import zipfile
        import pandas as pd
    except ImportError:
        return []
    root = next((d for d in Path(__file__).resolve().parents if (d / "data" / "external" / "f1db" / "raw").is_dir()), None)
    if root is None:
        return []
    zips = sorted((root / "data" / "external" / "f1db" / "raw").glob("*/f1db-csv.zip"))
    if not zips:
        return []
    with zipfile.ZipFile(zips[-1]) as z:
        read = lambda name: pd.read_csv(z.open(next(n for n in z.namelist() if n.endswith(name))))
        circuits, races, countries = read("f1db-circuits.csv"), read("f1db-races.csv"), read("f1db-countries.csv")
    country = dict(zip(countries.id, countries.name))
    def first_number(*values):
        return next((float(v) for v in values if pd.notna(v) and math.isfinite(float(v))), None)

    def text(value):
        return None if pd.isna(value) else value

    out = []
    for c in circuits.itertuples():
        last = races[races.circuitId == c.id].sort_values(["year", "round"]).tail(1)
        row = last.iloc[0] if len(last) else {}
        laps = first_number(row.get("scheduledLaps"), row.get("laps"))
        length = first_number(row.get("courseLength"), c.length)
        turns = first_number(row.get("turns"), c.turns)
        out.append({"name": text(c.fullName), "short": text(c.name), "city": text(c.placeName),
                    "country": text(country.get(c.countryId)), "length_km": length,
                    "turns": int(turns) if turns is not None else None, "laps": int(laps) if laps is not None else None})
    return out


def find_circuit(circuits: list[dict], *names: str) -> dict | None:
    """The circuit whose name or place matches one of the names (the feed's circuit name, the schedule's location)."""
    norm = lambda x: "".join(ch for ch in str(x or "").lower() if ch.isalnum())
    for n in filter(None, names):
        for c in circuits:
            if norm(n) in (norm(c["name"]), norm(c["short"])) or norm(c["short"]) and norm(c["short"]) in norm(n):
                return c
    return None


def event_info(schedule: list[dict], circuits: list[dict], meeting: str | None, circuit: str | None, location: str | None,
               season: int | None = None) -> dict | None:
    """Round of the season (counted from the schedule, so cancelled or added races count right) and the circuit's facts."""
    season = season or datetime.now(timezone.utc).year
    year = [x for x in schedule if x["season"] == season]
    sessions = [x for x in year if meeting and x["meeting"] == meeting] or [x for x in year if location and x["location"] == location]
    if not sessions:
        return None
    rounds = len({x["round"] for x in schedule if x["season"] == season and x["round"] > 0})
    c = find_circuit(circuits, circuit, location) or {}
    return {"round": sessions[-1]["round"], "rounds": rounds, "season": season, "circuit": c.get("name") or circuit or location,
            "city": c.get("city") or location, "country": c.get("country") or sessions[-1]["country"],
            "laps": c.get("laps"), "length_km": c.get("length_km"), "turns": c.get("turns")}


def next_session(schedule: list[dict], now: datetime) -> dict | None:
    return next((s for s in schedule if s["start_utc"] > now.isoformat()), None)


def qualifying_parts(info, timing, series, codes):
    """The part of qualifying that runs (1-3) and, for every part so far, its fastest driver, how many cars started it and how
    many go on; None outside qualifying or before the feed names a part."""
    if info.get("Type") != "Qualifying" and "Qualifying" not in (info.get("Name") or ""):
        return None
    numbers = [int(s["QualifyingPart"]) for s in series if str((s or {}).get("QualifyingPart", "")).isdigit()]
    part = max(numbers, default=0)
    if part < 1 or not codes:
        return None
    n = len(codes)
    cars = [n, 10 + (n - 10 + 1) // 2, 10, 10]
    parts = []
    for k in range(min(part, 3)):
        best = None
        for number, code in codes.items():
            times = items((timing.get(number) or {}).get("BestLapTimes"))
            t = seconds((times[k] or {}).get("Value")) if k < len(times) else None
            if t is not None and (best is None or t < best[0]):
                best = (t, code)
        parts.append({"part": k + 1, "cars": cars[k], "on": cars[k + 1] if k < 2 else None, "fastest": best and best[1]})
    return {"part": min(part, 3), "parts": parts}


def derive_gaps(drivers, info, timing, series):
    """Gaps and intervals the stream did not carry (official ones are kept), from COMPARABLE times only
    (review 2026-12-08). Practice: each best lap against the classified leader's best (the order is by best lap; if
    the leader's best is not the fastest the times are not comparable and nothing is derived). Qualifying: within
    one segment - a driver still running is measured only on a time in the CURRENT segment (blank until he sets one, never
    an earlier segment's time); a knocked-out driver on the segment he was eliminated in, read from his classified
    position (Q3 holds 10 cars, the rest split evenly between the Q1 and Q2 cuts: 20 cars 5+5, 22 cars 6+6), blank if
    he set no time there. Gap against that segment's fastest, interval against the car ahead's time in the same
    segment. Without the segment times nothing is derived (session-wide bests can come from different segments)."""
    kind = info.get("Type")
    qualifying = kind == "Qualifying" or "Qualifying" in (info.get("Name") or "")
    if not qualifying and kind != "Practice":
        return
    if not qualifying:
        bests = [seconds(r["best"]) for r in drivers]
        known = [b for b in bests if b is not None]
        if not drivers or bests[0] is None or bests[0] != min(known):
            return
        for i, r in enumerate(drivers):
            if i and bests[i] is not None:
                if r["gap"] in (None, ""):
                    r["gap"] = f"{bests[i] - bests[0]:+.3f}"
                if bests[i - 1] is not None and r["interval"] in (None, ""):
                    r["interval"] = f"{bests[i] - bests[i - 1]:+.3f}"
        return
    segments = {r["number"]: [seconds((v or {}).get("Value")) for v in items((timing.get(r["number"]) or {}).get("BestLapTimes"))]
                for r in drivers}
    parts = [int(s["QualifyingPart"]) for s in series if str((s or {}).get("QualifyingPart", "")).isdigit()]
    part = max(parts) if parts else max((len(v) for v in segments.values()), default=0)
    if part < 1:
        return

    q2_size = 10 + (len(drivers) - 10 + 1) // 2           # positions 11..q2_size went out in Q2, the rest in Q1

    def segment_time(r):
        """(segment index, time) the driver is measured on, or (None, None)."""
        if r.get("knocked_out"):
            pos = r.get("position")
            if not isinstance(pos, int) or pos <= 10 or pos > len(drivers):
                return None, None
            k = min(0 if pos > q2_size else 1, part - 1)
        else:
            k = part - 1
        times = segments.get(r["number"], [])
        return (k, times[k]) if k < len(times) and times[k] is not None else (None, None)
    fastest = {}
    for times in segments.values():
        for k, v in enumerate(times[:part]):
            if v is not None and (k not in fastest or v < fastest[k]):
                fastest[k] = v
    for i, r in enumerate(drivers):
        k, mine = segment_time(r)
        if k is None:
            continue
        if r["gap"] in (None, "") and mine > fastest[k]:
            r["gap"] = f"{mine - fastest[k]:+.3f}"
        if i and r["interval"] in (None, ""):
            ahead = segments.get(drivers[i - 1]["number"], [])
            if k < len(ahead) and ahead[k] is not None:
                r["interval"] = f"{mine - ahead[k]:+.3f}"


def seconds(lap):
    """'1:23.956' -> 83.956; None when empty."""
    if not lap:
        return None
    m, _, s = str(lap).rpartition(":")
    try:
        value = (int(m) * 60 if m else 0) + float(s)
        return value if math.isfinite(value) else None
    except ValueError:
        return None


class State:
    """The feed's state; `now` is the time it lives at (a replay has its own)."""

    def __init__(self, now=lambda: datetime.now(timezone.utc)):
        self.now = now
        self.schedule = load_schedule(now())
        self.circuits = load_circuits()
        self.lock = threading.Lock()
        self.topics: dict[str, object] = {}
        self.positions: dict[str, dict] = {}
        self.trail: dict[str, deque] = {}  # position samples since the last snapshot, per car
        self.counts: dict[str, int] = {}
        self.last_message = 0.0

    def apply(self, topic: str, data, ts=None):
        with self.lock:
            self.counts[topic] = self.counts.get(topic, 0) + 1
            self.last_message = self.now().timestamp()
            if topic == "SessionInfo" and isinstance(data, dict) and "Key" in data:
                old = self.topics.get("SessionInfo") or {}
                if old.get("Key") not in (None, data.get("Key")):  # a new session: drop everything of the last one
                    LOG.info("new session; clearing the previous session's state")
                    self.topics.clear()
                    self.positions.clear()
                    self.trail.clear()
            if topic.endswith(".z"):
                data, topic = inflate(data), topic[:-2]
            if topic == "Position":
                for frame in items(data.get("Position") if isinstance(data, dict) else None):
                    if not isinstance(frame, dict):
                        continue
                    when = frame.get("Timestamp")
                    for num, e in (frame.get("Entries") or {}).items():
                        if not isinstance(e, dict):
                            continue
                        self.positions[num] = {"x": e.get("X"), "y": e.get("Y"), "status": e.get("Status")}
                        if e.get("X") or e.get("Y"):
                            self.trail.setdefault(num, deque(maxlen=1024)).append([when, e.get("X"), e.get("Y")])
                return
            if topic == "Heartbeat":
                self.topics[topic] = data
                return
            self.topics[topic] = merge(self.topics.get(topic), data)

    def snapshot(self) -> dict:
        with self.lock:
            t = copy.deepcopy(self.topics)
            pos = dict(self.positions)
            trail = {num: list(samples) for num, samples in self.trail.items()}
            counts = dict(self.counts)
            heard = self.last_message or self.now().timestamp()
        info = t.get("SessionInfo") or {}
        meeting = info.get("Meeting") or {}
        dl = t.get("DriverList") or {}
        timing = (t.get("TimingData") or {}).get("Lines") or {}
        app = (t.get("TimingAppData") or {}).get("Lines") or {}
        stats = (t.get("TimingStats") or {}).get("Lines") or {}
        drivers = []
        for num, d in dl.items():
            if not isinstance(d, dict) or not num.isdigit():
                continue
            ln = timing.get(num) or {}
            stints = items((app.get(num) or {}).get("Stints"))
            last_stint = stints[-1] if stints else {}
            gap = ln.get("GapToLeader") or ln.get("TimeDiffToFastest")
            interval = (ln.get("IntervalToPositionAhead") or {}).get("Value") if isinstance(ln.get("IntervalToPositionAhead"), dict) else ln.get("TimeDiffToPositionAhead")
            best = (ln.get("BestLapTime") or {}).get("Value") or ((stats.get(num) or {}).get("PersonalBestLapTime") or {}).get("Value")
            drivers.append({
                "number": num, "code": d.get("Tla"), "name": d.get("FullName") or d.get("BroadcastName"),
                "team": d.get("TeamName"), "colour": "#" + d["TeamColour"] if d.get("TeamColour") else None,
                "position": int(ln["Position"]) if str(ln.get("Position", "")).isdigit() else (int(d["Line"]) if str(d.get("Line", "")).isdigit() else 99),
                "gap": gap, "interval": interval,
                "last": (ln.get("LastLapTime") or {}).get("Value"), "best": best,
                "sectors": [(s or {}).get("Value") for s in items(ln.get("Sectors"))],
                "laps": ln.get("NumberOfLaps"), "pits": ln.get("NumberOfPitStops"),
                "in_pit": bool(ln.get("InPit")), "pit_out": bool(ln.get("PitOut")), "retired": bool(ln.get("Retired")),
                "stopped": bool(ln.get("Stopped")), "knocked_out": bool(ln.get("KnockedOut")),
                "tyre": {"compound": last_stint.get("Compound"), "age": last_stint.get("TotalLaps"), "new": str(last_stint.get("New")).lower() == "true"} if last_stint else None,
                "car": pos.get(num),
                "trail": trail.get(num, []),
                "best_sectors": [(b or {}).get("Value") for b in items((stats.get(num) or {}).get("BestSectors"))],
            })
        drivers.sort(key=lambda r: r["position"])
        derive_gaps(drivers, info, timing, items((t.get("SessionData") or {}).get("Series")))
        fastest = {"lap": None, "sectors": [None, None, None]}
        for d in drivers:
            b = seconds(d["best"])
            if b is not None and (fastest["lap"] is None or b < fastest["lap"]["s"]):
                fastest["lap"] = {"driver": d["code"], "time": d["best"], "s": b}
            for i, v in enumerate(d["best_sectors"][:3]):
                sv = seconds(v)
                if sv is not None and (fastest["sectors"][i] is None or sv < fastest["sectors"][i]["s"]):
                    fastest["sectors"][i] = {"driver": d["code"], "time": v, "s": sv}
        w = t.get("WeatherData") or {}
        clock = t.get("ExtrapolatedClock") or {}
        lap = t.get("LapCount") or {}
        status = t.get("TrackStatus") or {}
        rc = items((t.get("RaceControlMessages") or {}).get("Messages"))[-15:]
        start = str(info.get("StartDate") or "")
        season = int(start[:4]) if start[:4].isdigit() else None
        num = lambda v: float(v) if v not in (None, "") else None
        return {
            "received_at": datetime.fromtimestamp(heard, timezone.utc).isoformat(timespec="seconds"),  # the feed's last message, not this post
            "session": {
                "name": info.get("Name"), "type": info.get("Type"), "start": info.get("StartDate"), "end": info.get("EndDate"),
                "gmt_offset": info.get("GmtOffset"), "meeting": meeting.get("Name"), "location": meeting.get("Location"),
                "country": (meeting.get("Country") or {}).get("Name"), "circuit": (meeting.get("Circuit") or {}).get("ShortName"),
                "status": (t.get("SessionStatus") or {}).get("Status"),
            },
            "track_status": {"code": status.get("Status"), "message": status.get("Message")},
            "clock": {"remaining": clock.get("Remaining"), "running": clock.get("Extrapolating"), "utc": clock.get("Utc")},
            "qualifying": qualifying_parts(info, timing, items((t.get("SessionData") or {}).get("Series")), {d["number"]: d["code"] for d in drivers}),
            "lap": {"current": lap.get("CurrentLap"), "total": lap.get("TotalLaps")},
            "weather": {"air": num(w.get("AirTemp")), "track": num(w.get("TrackTemp")), "humidity": num(w.get("Humidity")),
                        "pressure": num(w.get("Pressure")), "rain": w.get("Rainfall") in ("1", 1, True),
                        "wind_speed": num(w.get("WindSpeed")), "wind_dir": num(w.get("WindDirection"))},
            "drivers": drivers,
            "fastest": fastest,
            "event": event_info(self.schedule, self.circuits, meeting.get("Name"), (meeting.get("Circuit") or {}).get("ShortName"), meeting.get("Location"), season),
            "next_session": (lambda n: n and {**n, "event": event_info(self.schedule, self.circuits, n["meeting"], None, n["location"], n["season"])})(next_session(self.schedule, self.now())),
            "race_control": [{"utc": m.get("Utc"), "lap": m.get("Lap"), "category": m.get("Category"), "flag": m.get("Flag"),
                              "message": m.get("Message")} for m in rc if isinstance(m, dict)],
            "health": {"messages": counts},
        }

    def acknowledge(self, snapshot):
        """Retire only the transmitted prefix, preserving samples received during POST."""
        with self.lock:
            for driver in snapshot["drivers"]:
                sent = driver["trail"]
                pending = self.trail.get(driver["number"])
                if not sent or not pending:
                    continue
                # Identity distinguishes a new session even if timestamps repeat.
                count = next((i for i, sample in enumerate(pending, 1) if sample is sent[-1]), 0)
                for _ in range(count):
                    pending.popleft()


class Bridge(SignalRClient):
    """FastF1's client, with its file output replaced by the in-memory state."""

    def __init__(self, state: State, no_auth: bool):
        super().__init__(filename=os.devnull, timeout=0, logger=LOG, no_auth=no_auth)
        self.topics = TOPICS
        self.state = state

    def _on_message(self, msg):
        self._t_last_message = time.time()
        try:
            if isinstance(msg, CompletionMessage):  # the subscribe reply: the full current state of every topic
                for topic, data in (msg.result or {}).items():
                    self.state.apply(topic, data)
            elif isinstance(msg, list) and len(msg) >= 2:
                self.state.apply(msg[0], msg[1], msg[2] if len(msg) > 2 else None)
        except Exception:
            LOG.exception("could not apply a live-timing message")

    def _run(self):  # FastF1 opens the output file here; the bridge has none
        try:
            super()._run()
        finally:
            output = getattr(self, "_output_file", None)
            if output is not None:
                output.close()


def post(url: str, token: str, body: bytes) -> int:
    req = urllib.request.Request(url, data=body, method="POST",
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=5) as r:
        return r.status


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--print", action="store_true", help="no API: print health only")
    ap.add_argument("--no-auth", action="store_true", help="connect without the F1 TV sign-in")
    ap.add_argument("--interval", type=float, default=1.0)
    ap.add_argument("--dump", metavar="SECONDS", type=float, help="print one snapshot after this many seconds and exit")
    args = ap.parse_args()
    logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", level=logging.INFO)
    load_env()
    url = f"http://{os.environ.get('API_HOST', '127.0.0.1')}:{os.environ.get('API_PORT', '8080')}/internal/live/snapshot"
    token = os.environ.get("RUNNER_TOKEN", "")
    state = State()
    while True:  # reconnect for as long as the process runs
        client = Bridge(state, args.no_auth)
        threading.Thread(target=client._run, daemon=True).start()
        last_health, failures, started = 0.0, 0, time.time()
        try:
            while True:
                time.sleep(args.interval)
                quiet = time.time() - max(state.last_message, started)
                if not client._is_connected and quiet > 30:
                    LOG.warning("connection lost; reconnecting")
                    break
                snap = state.snapshot()
                if args.dump and time.time() - started > args.dump:
                    print(json.dumps(snap))
                    return
                if time.time() - last_health > 10:
                    last_health = time.time()
                    LOG.info("connected=%s topics=%s drivers=%d", client._is_connected,
                             ",".join(f"{k}:{v}" for k, v in sorted(snap["health"]["messages"].items())), len(snap["drivers"]))
                if args.print:
                    state.acknowledge(snap)
                    continue
                try:
                    post(url, token, json.dumps(snap, separators=(",", ":")).encode())
                    state.acknowledge(snap)
                    failures = 0
                except Exception as e:
                    failures += 1
                    if failures in (1, 10) or failures % 60 == 0:
                        LOG.warning("posting to the API failed (%d): %s", failures, e)
        except KeyboardInterrupt:
            return
        finally:
            try:
                client._connection.stop()
            except Exception:
                pass
        time.sleep(5)


if __name__ == "__main__":
    main()
