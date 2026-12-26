"""Plays the sessions of a past weekend as if they were live, at the clock of a replay: a stand-in for live_bridge.py.

The archive's tables of a session (car positions about four times a second, laps with their sector times, tyres, weather, flags,
session status) become the messages the timing feed would have sent, each at its own time. They run through the same state as the
real feed's and the API gets the same snapshot once a second. A message later than the replay's clock is never sent, and a sealed
round is only read once the replay opened it.

    REPLAY_ROOT=<folder> python replay_bridge.py 2026-17
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import os
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from live_bridge import LOG, State, load_env, post

REPO = Path(__file__).resolve().parents[2]
SEALED = REPO / "packages/f1data/src/f1data/config/sealed-rounds.json"
KIND = {"Race": "Race", "Sprint": "Race", "Qualifying": "Qualifying", "Sprint Qualifying": "Qualifying"}
# the minutes of a session, and of the parts of qualifying
LENGTH = {"Race": 120, "Sprint": 60, "Sprint Qualifying": 44}
PARTS = {"Qualifying": (18, 15, 13), "Sprint Qualifying": (12, 10, 8)}
# after a skip only the last laps of positions are sent, as much as a page keeps
TRAIL = timedelta(minutes=4)


def lap_text(seconds):
    return f"{int(seconds // 60)}:{seconds % 60:06.3f}" if seconds >= 60 else f"{seconds:.3f}"


def clock_text(seconds):
    s = max(0, int(round(seconds)))
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def folder(root: Path, event: str, slot: int) -> Path:
    """The recorded session; refused while its round is sealed."""
    mark = json.loads((root / "REHEARSAL.json").read_text(encoding="utf-8"))
    if event in SEALED.read_text(encoding="utf-8") and event not in mark["opened"]:
        raise SystemExit(f"{event} is sealed and not opened in this replay")
    for source in mark["sources"]:
        at = Path(source) / "sessions" / event[:4] / f"{event}-{slot}" / "source"
        if (at / "laps.parquet").is_file():
            return at
    raise FileNotFoundError(f"no recording of {event}-{slot}")


class Recording:
    """One session as a list of messages (time, topic, data), oldest first, and every car's positions."""

    def __init__(self, at: Path, name: str, start: datetime, zone: ZoneInfo, meeting: dict, key: str, laps_planned: int | None):
        read = lambda f: pd.read_parquet(at / f"{f}.parquet")
        self.name, self.kind = name, KIND.get(name, "Practice")
        self.cars, zero = {}, None
        for f in sorted((at / "pos_data").glob("driver-*.parquet")):
            p = pd.read_parquet(f, columns=["Date", "SessionTime", "Status", "X", "Y"]).dropna(subset=["Date"])
            if zero is None and len(p):
                zero = (p.Date - p.SessionTime).median()
            self.cars[f.stem.split("-")[1]] = (p.Date.to_numpy("datetime64[ms]"), p.X.to_numpy(), p.Y.to_numpy(), p.Status.to_numpy(object))
        self.zero = zero.floor("ms").to_pydatetime().replace(tzinfo=timezone.utc)
        self.messages: list[tuple[datetime, int, str, dict]] = []
        results, laps, status = read("results"), read("laps"), read("session_status")
        self.numbers = [str(n) for n in results.DriverNumber]
        laps = laps[laps.DriverNumber.isin(self.numbers)].sort_values("Time")
        local = start.astimezone(zone)
        end = local + timedelta(minutes=LENGTH.get(name, 60))
        offset = local.utcoffset().total_seconds()
        self.say(0, "SessionInfo", {"Key": key, "Name": name, "Type": self.kind, "StartDate": local.strftime("%Y-%m-%dT%H:%M:%S"),
                                    "EndDate": end.strftime("%Y-%m-%dT%H:%M:%S"), "GmtOffset": ("-" if offset < 0 else "") + clock_text(abs(offset)), "Meeting": meeting})
        # nobody has a time yet: the grid of a race, else the car numbers
        grid = results.GridPosition.fillna(0).to_numpy() if self.kind == "Race" else np.zeros(len(results))
        order = sorted(range(len(results)), key=lambda i: (grid[i] or 99, int(self.numbers[i])))
        first = {}
        for line, i in enumerate(order, 1):
            r = results.iloc[i]
            first[self.numbers[i]] = {"RacingNumber": self.numbers[i], "Tla": r.Abbreviation, "FullName": r.FullName, "TeamName": r.TeamName,
                                      "TeamColour": r.TeamColor, "Line": line}
        self.order = [self.numbers[i] for i in order]
        self.say(0, "DriverList", first)
        self.lines(0, {n: {"Position": str(d["Line"]), "InPit": self.kind != "Race", "NumberOfPitStops": 0} for n, d in first.items()})
        self.status(status, name)
        for r in read("track_status").itertuples():
            self.say(r.Time.total_seconds(), "TrackStatus", {"Status": str(r.Status), "Message": r.Message})
        for r in read("weather").itertuples():
            self.say(r.Time.total_seconds(), "WeatherData", {"AirTemp": r.AirTemp, "TrackTemp": r.TrackTemp, "Humidity": r.Humidity, "Pressure": r.Pressure,
                                                             "Rainfall": "1" if r.Rainfall else "0", "WindSpeed": r.WindSpeed, "WindDirection": r.WindDirection})
        for i, r in enumerate(read("race_control").itertuples()):
            self.say((r.Time.to_pydatetime().replace(tzinfo=timezone.utc) - self.zero).total_seconds(), "RaceControlMessages", {"Messages": {str(i): {
                "Utc": r.Time.strftime("%Y-%m-%dT%H:%M:%S"), "Lap": r.Lap, "Category": r.Category, "Flag": r.Flag, "Message": r.Message}}})
        for number, mine in laps.groupby("DriverNumber", sort=False):
            self.driver(str(number), mine)
        (self.race if self.kind == "Race" else self.timed)(laps, results, laps_planned)
        self.messages.sort(key=lambda m: (m[0], m[1]))
        self.sent = 0

    def say(self, second: float, topic: str, data: dict):
        self.messages.append((self.zero + timedelta(seconds=max(0.0, float(second))), len(self.messages), topic, data))

    def lines(self, second, lines: dict):
        self.say(second, "TimingData", {"Lines": lines})

    def status(self, table, name):
        """The session's status, its clock, and the parts of qualifying."""
        parts = PARTS.get(name)
        left, since, part, series = (parts[0] if parts else LENGTH.get(name, 60)) * 60.0, None, 0, 0
        self.begins: list[float] = []
        def clock(at, runs):
            self.say(at, "ExtrapolatedClock", {"Utc": (self.zero + timedelta(seconds=at)).isoformat(), "Remaining": clock_text(left), "Extrapolating": runs})
        def next_part(at):
            nonlocal part, series, left
            part += 1
            self.say(at, "SessionData", {"Series": {str(series): {"QualifyingPart": part}}})
            series, left = series + 1, parts[part - 1] * 60.0
        if parts:
            next_part(0)
        clock(0, False)
        over = False
        for r in table.itertuples():
            at = r.Time.total_seconds()
            self.say(at, "SessionStatus", {"Status": r.Status})
            if since is not None:
                # only qualifying stops its clock for a red flag
                left, since = max(0.0, left - (at - since)), None
            if r.Status == "Started":
                if parts and over and part < 3:
                    next_part(at)
                if over or not self.begins:
                    self.begins.append(at)
                over, since = False, at
                clock(at, True)
            elif r.Status == "Aborted" and not parts:
                since = at
            elif r.Status == "Inactive" and parts and over and part < 3:
                next_part(at)
                over = False
                self.begins.append(at)
                clock(at, False)
            else:
                over = over or r.Status == "Finished"
                clock(at, False)

    def driver(self, number, laps):
        """What the feed says of one car lap by lap: tyres, sectors, pit lane, lap times."""
        best_sectors, stops = [None] * 3, 0
        for r in laps.itertuples():
            begin = r.LapStartTime.total_seconds() if pd.notna(r.LapStartTime) else None
            end = r.Time.total_seconds() if pd.notna(r.Time) else None
            fresh = begin if begin is not None else end
            if pd.notna(r.PitOutTime):
                out = r.PitOutTime.total_seconds()
                self.lines(out, {number: {"InPit": False, "PitOut": True}})
                fresh = out
            if fresh is not None:
                if pd.notna(r.Stint):
                    self.say(fresh, "TimingAppData", {"Lines": {number: {"Stints": {str(int(r.Stint) - 1): {
                        "Compound": r.Compound, "New": str(bool(r.FreshTyre)).lower(), "TotalLaps": int(r.TyreLife) if pd.notna(r.TyreLife) else None}}}}})
                self.lines(fresh, {number: {"Sectors": {str(i): {"Value": ""} for i in range(3)}}})
            for i, (took, when) in enumerate(((r.Sector1Time, r.Sector1SessionTime), (r.Sector2Time, r.Sector2SessionTime), (r.Sector3Time, r.Sector3SessionTime))):
                if pd.isna(took) or pd.isna(when):
                    continue
                value, at = took.total_seconds(), when.total_seconds()
                self.lines(at, {number: {"Sectors": {str(i): {"Value": f"{value:.3f}"}}}})
                if best_sectors[i] is None or value < best_sectors[i]:
                    best_sectors[i] = value
                    self.say(at, "TimingStats", {"Lines": {number: {"BestSectors": {str(i): {"Value": f"{value:.3f}"}}}}})
            if pd.notna(r.PitInTime):
                stops += 1
                self.lines(r.PitInTime.total_seconds(), {number: {"InPit": True, "PitOut": False, "NumberOfPitStops": stops}})
            if end is not None:
                line = {"NumberOfLaps": int(r.LapNumber), "PitOut": False}
                if pd.notna(r.LapTime):
                    line["LastLapTime"] = {"Value": lap_text(r.LapTime.total_seconds())}
                self.lines(end, {number: line})

    def timed(self, laps, results, _):
        """Practice and qualifying: the order by the best lap, in qualifying by the best of the part that runs."""
        parts = len(PARTS.get(self.name, (0,)))
        size = {1: len(self.numbers), 2: 10 + (len(self.numbers) - 10 + 1) // 2, 3: 10}
        begins = self.begins[1:parts] if parts > 1 else []
        best: list[dict[str, float]] = [{} for _ in range(parts)]
        order = list(self.order)
        def ranked(k):
            """Who has a time in this part by it, the others who may drive in it as they stood, then those knocked out."""
            on = order[:size[k + 1]] if parts > 1 else order
            return sorted(on, key=lambda n: (n not in best[k], best[k].get(n, 0))) + (order[len(on):] if parts > 1 else [])
        def places(at):
            self.lines(at, {n: {"Position": str(i)} for i, n in enumerate(order, 1)})
        k, left = 0, list(begins)
        timed = laps[laps.LapTime.notna() & laps.Time.notna() & ~laps.Deleted.fillna(False).astype(bool)]
        for r in timed.itertuples():
            at, value, n = r.Time.total_seconds(), r.LapTime.total_seconds(), str(r.DriverNumber)
            while left and at >= left[0]:
                begun = left.pop(0)
                k += 1
                self.lines(begun, {x: {"KnockedOut": True} for x in order[size[k + 1]:]})
            if value < best[k].get(n, 1e9) and (parts == 1 or n in order[:size[k + 1]]):
                best[k][n] = value
                line = {"BestLapTimes": {str(k): {"Value": lap_text(value)}}}
                if value <= min(b.get(n, 1e9) for b in best):
                    line["BestLapTime"] = {"Value": lap_text(value)}
                self.lines(at, {n: line})
                order[:] = ranked(k)
                places(at)
        self.final(results)

    def race(self, laps, results, planned):
        """A race: the order by who crossed the line first on the most laps, the gaps as measured there."""
        done: dict[str, int] = {n: 0 for n in self.order}
        when: dict[str, float] = {n: float(i) for i, n in enumerate(self.order)}
        leader: dict[int, float] = {}
        crossings = [(r.Time.total_seconds(), str(r.DriverNumber), int(r.LapNumber)) for r in laps[laps.Time.notna()].itertuples()]
        total = planned or max((l for _, _, l in crossings), default=0)
        best: dict[str, float] = {}
        times = {(str(r.DriverNumber), int(r.LapNumber)): r.LapTime.total_seconds() for r in laps[laps.LapTime.notna()].itertuples()}
        self.say(0, "LapCount", {"CurrentLap": 1, "TotalLaps": total})
        for at, n, lap in sorted(crossings):
            done[n], when[n] = lap, at
            if lap not in leader:
                leader[lap] = at
                if lap < total:
                    self.say(at, "LapCount", {"CurrentLap": lap + 1})
            order = sorted(done, key=lambda x: (-done[x], when[x]))
            lines = {x: {"Position": str(i)} for i, x in enumerate(order, 1)}
            i = order.index(n)
            ahead = order[i - 1] if i else None
            behind = done[order[0]] - lap
            lines[n]["GapToLeader"] = f"LAP {lap}" if not i else f"+{at - leader[lap]:.3f}" if not behind else f"{behind} LAP{'S' if behind > 1 else ''}"
            lines[n]["IntervalToPositionAhead"] = {"Value": "" if ahead is None else f"+{at - when[ahead]:.3f}" if done[ahead] == lap else "1 LAP"}
            mine = times.get((n, lap))
            if mine is not None and mine < best.get(n, 1e9):
                best[n] = mine
                lines[n]["BestLapTime"] = {"Value": lap_text(mine)}
            self.lines(at, lines)
        middle = float(np.median(list(times.values()))) if times else 100.0
        finish = min((s for s in (m[0] for m in self.messages if m[2] == "SessionStatus" and m[3]["Status"] == "Finished")), default=None)
        for n in self.order:
            # a car that crosses the line no more: out once it is well over a lap late
            out = when[n] + 1.6 * middle if done[n] else self.begins[0] + 1.6 * middle if self.begins else 0
            if finish is None or self.zero + timedelta(seconds=out) < finish:
                self.lines(out, {n: {"Retired": True}})
        self.final(results)

    def final(self, results):
        """The classification, once the session is final."""
        at = [m[0] for m in self.messages if m[2] == "SessionStatus" and m[3]["Status"] == "Finalised"]
        placed = results[results.Position.notna()]
        if at and len(placed):
            self.lines((at[-1] - self.zero).total_seconds(), {str(r.DriverNumber): {"Position": str(int(r.Position))} for r in placed.itertuples()})

    def play(self, state: State, since: datetime | None, now: datetime):
        """Everything after `since` up to `now`."""
        while self.sent < len(self.messages) and self.messages[self.sent][0] <= now:
            _, _, topic, data = self.messages[self.sent]
            state.apply(topic, data)
            self.sent += 1
        naive = lambda t: np.datetime64(t.replace(tzinfo=None), "ms")
        since = max(since or self.zero, now - TRAIL)
        frames: dict = {}
        for number, (when, x, y, status) in self.cars.items():
            for i in range(np.searchsorted(when, naive(since), "right"), np.searchsorted(when, naive(now), "right")):
                frames.setdefault(when[i], {})[number] = {"X": int(x[i]), "Y": int(y[i]), "Status": status[i]}
        if frames:
            state.apply("Position", {"Position": [{"Timestamp": f"{t}Z", "Entries": e} for t, e in sorted(frames.items())]})


def ask(url):
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.load(r)


def planned_laps(event: str, name: str) -> int | None:
    """The laps a race is set for: the distance table's, a sprint's the fewest that make 100 km."""
    table = pd.read_csv(REPO / "packages/f1data/src/f1data/config/circuits/race-distances.csv")
    row = table[table.event == event]
    if not len(row):
        return None
    return math.ceil(100_000 / row.metres.iloc[0]) if name == "Sprint" else int(row.scheduled.iloc[0])


def ended(recording: Recording) -> dict:
    """The last snapshot of a session."""
    last = recording.messages[-1][0]
    state = State(lambda: last)
    recording.play(state, last, last)
    return state.snapshot()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("event", help="the weekend, e.g. 2026-17")
    event = ap.parse_args().event
    logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", level=logging.INFO)
    load_env()
    root = Path(os.environ["REPLAY_ROOT"])
    root = root if root.is_absolute() else REPO / root
    api = f"http://127.0.0.1:{os.environ.get('REPLAY_API_PORT', '8081')}"
    season, round_ = int(event[:4]), int(event[5:])
    weekend = next(w for w in ask(f"{api}/api/v1/seasons/{season}/calendar")["weekends"] if w["round"] == round_)
    zone, circuit = ZoneInfo(weekend["circuit"]["timezone"]), weekend["circuit"]
    meeting = {"Name": weekend["name"], "Location": circuit["locality"], "Country": {"Name": circuit["country"]}, "Circuit": {"ShortName": circuit["name"]}}
    sessions = [(s["name"], datetime.fromisoformat(s["start_utc"].replace("Z", "+00:00"))) for s in weekend["sessions"]]
    now = [datetime.now(timezone.utc)]
    state = State(lambda: now[0])
    on, since, playing = None, None, None
    record = lambda i: Recording(folder(root, event, i + 1), sessions[i][0], sessions[i][1], zone, meeting, f"{event}-{i + 1}", planned_laps(event, sessions[i][0]))
    due_by = lambda t: [i for i, (name, at) in enumerate(sessions) if at - timedelta(minutes=65) <= t]
    token = os.environ.get("RUNNER_TOKEN", "")
    # sessions that ended before the player started: what they ended with is sent once when the site does not have it
    clock = pd.Timestamp(ask(f"{api}/api/v1/clock")["now"]).floor("ms").to_pydatetime()
    kept = ask(f"{api}/api/live/weekend")
    known = {s["name"] for s in kept["sessions"]} if kept["meeting"] == weekend["name"] else set()
    for i in due_by(clock)[:-1]:
        if sessions[i][0] not in known:
            post(f"{api}/internal/live/snapshot", token, json.dumps(ended(record(i)), separators=(",", ":")).encode())
            LOG.info("%s: sent what it ended with", sessions[i][0])
    while True:
        began = time.time()
        try:
            now[0] = pd.Timestamp(ask(f"{api}/api/v1/clock")["now"]).floor("ms").to_pydatetime()
            # the feed turns to a session about a quarter of an hour before it, an hour before a race
            due = due_by(now[0])
            if due and due[-1] != on:
                playing = record(due[-1])
                on, since = due[-1], None
                LOG.info("%s: %d messages from %s", playing.name, len(playing.messages), playing.zero)
            if playing and playing.zero <= now[0] and now[0] != since:
                playing.play(state, since, now[0])
                since = now[0]
            if state.topics:
                snap = state.snapshot()
                post(f"{api}/internal/live/snapshot", token, json.dumps(snap, separators=(",", ":")).encode())
                state.acknowledge(snap)
        except (OSError, FileNotFoundError) as e:
            LOG.warning("%s", e)
        time.sleep(max(0.05, 1 - (time.time() - began)))


if __name__ == "__main__":
    main()
