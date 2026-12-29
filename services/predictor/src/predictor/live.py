"""Forecast examples for a session that has not run yet.

evaluation.prepare builds an example from the target's classification (the roster,
aligned with the result). Live there is none: the roster comes from the FIA entry list
published by the cutoff (`_entry_list_at`), as in evaluation, or without one from the
event's latest session other than first practice, or else from the previous race; the
cutoffs come from the season's schedule (data/schedules, written by f1data discover)
and the sessions in the archive. Everything else (championship bands, the condition
asked) is what prepare sets, so a capture of a past race forecasts exactly what the
walk-forward forecast (checked by the weekend rehearsal).
"""

import json

import numpy as np
import pandas as pd

from .archive import NOMINAL_DURATION, PUBLICATION_DELAY, Cutoff
from .baselines import Example, dense_ranks, rank_championship
from .routes import EARLY

SESSION_TYPES = {"Practice 1": "FP1", "Practice 2": "FP2", "Practice 3": "FP3", "Qualifying": "Q",
                 "Sprint Shootout": "SQ", "Sprint Qualifying": "SQ", "Sprint": "S", "Race": "R"}   # f1data reference


def schedule(root, season):
    """event_key, round, session_type, session_id, scheduled_start_utc, expected_available_utc
    of every championship session of `season` in the stored FastF1 schedule."""
    frame = pd.read_parquet(root / "schedules" / f"{season}.parquet")
    rows = []
    for event in frame[frame.EventFormat != "testing"].itertuples():
        round_number = int(event.RoundNumber)
        for slot in range(1, 6):
            name = getattr(event, f"Session{slot}")
            start = pd.to_datetime(getattr(event, f"Session{slot}DateUtc"), utc=True, errors="coerce")
            if not isinstance(name, str) or name not in SESSION_TYPES or pd.isna(start):
                continue
            kind = SESSION_TYPES[name]
            rows.append({"event_key": f"{season}-{round_number:02}", "round": round_number, "session_type": kind,
                         "session_id": f"{season}-{round_number:02}-{slot}", "scheduled_start_utc": start,
                         "expected_available_utc": start + NOMINAL_DURATION[kind] + PUBLICATION_DELAY[kind]})
    return pd.DataFrame(rows)


INTO_NEXT = pd.Timedelta(minutes=30)      # a forecast after an earlier session may appear this long into the next


def target_start(plan, event_key, session_type):
    rows = plan[(plan.event_key == event_key) & (plan.session_type == session_type)]
    return None if rows.empty else rows.scheduled_start_utc.iloc[0]


def closes(plan, event_key, session_type, label, without=()):
    """When the route's window closes: the start of the event before the weekend, 30 minutes into the
    next session after an earlier session, the start of qualifying after practice, else of the target.
    None for an earlier session the weekend does not have before the latest one before qualifying."""
    if label in EARLY:
        latest = anchor(plan, event_key, "Q", without)
        rows = plan[(plan.event_key == event_key) & ~plan.session_id.isin(set(without))].sort_values("scheduled_start_utc")
        mine = rows[rows.session_type == label.removeprefix("after_")]
        if latest is None or mine.empty or mine.scheduled_start_utc.iloc[0] >= latest.scheduled_start_utc:
            return None
        return rows[rows.scheduled_start_utc > mine.scheduled_start_utc.iloc[0]].scheduled_start_utc.iloc[0] + INTO_NEXT
    if label == "pre_weekend":
        return plan[plan.event_key == event_key].scheduled_start_utc.min()
    return target_start(plan, event_key, "Q" if label == "after_practice" else session_type)


def anchor(plan, event_key, session_type, without=()):
    """The session a 'last' cutoff waits for: the latest of the event scheduled to be
    available before the target starts, other than sessions declared missing."""
    start = target_start(plan, event_key, session_type)
    rows = plan[(plan.event_key == event_key) & (plan.expected_available_utc < start)
                & ~plan.session_id.isin(set(without))]
    return None if rows.empty else rows.sort_values("scheduled_start_utc").iloc[-1]


DECLARED = "declared-missing.json"


def declared_missing(root):
    """{session ID: reason} the owner declared will never have data (a cancelled
    session), in <data root>/forecasts/declared-missing.json. f1data's missed-sessions
    list is not enough: a session fetched too early fails too, then arrives."""
    path = root / "forecasts" / DECLARED
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def declare_missing(root, session_id, reason):
    path = root / "forecasts" / DECLARED
    path.parent.mkdir(parents=True, exist_ok=True)
    declared = {**declared_missing(root), session_id: reason}
    path.write_text(json.dumps(declared, indent=1, sort_keys=True), encoding="utf-8")
    return declared


def missing_inputs(archive, plan, time, without=()):
    """Sessions of the season scheduled to be available by `time` that the archive does
    not have and that were not declared missing."""
    due = plan[plan.expected_available_utc <= time]
    have = set(archive.sessions.session_id) | set(without)
    return sorted(set(due.session_id) - have)


GRID_DUE = pd.Timedelta(minutes=60)       # the FIA publishes the final grid about an hour before the race


def awaited(plan, event_key, session_type, label, without=()):
    """(what the route's forecast waits for, when that is due), or None: a session, the previous
    race before the weekend, the final starting grid."""
    if label == "after_grid":
        start = target_start(plan, event_key, session_type)
        return None if start is None else ("the final starting grid", start - GRID_DUE)
    if label == "pre_weekend":
        rows = plan[(plan["round"] == int(event_key[5:]) - 1) & (plan.session_type == "R")]
        row = None if rows.empty else rows.iloc[0]
    elif label in EARLY:
        rows = plan[(plan.event_key == event_key) & (plan.session_type == label.removeprefix("after_"))]
        row = None if rows.empty else rows.iloc[0]
    else:
        row = anchor(plan, event_key, "Q" if label == "after_practice" else session_type, without)
    return None if row is None else (f"{row.session_id} ({row.session_type})", row.expected_available_utc)


def cutoff(archive, plan, event_key, session_type, label, without=()):
    """(Cutoff, None) for the route, or (None, reason) when it cannot be taken yet:
    'pre_weekend' one minute before the first scheduled session (as Archive.cutoffs);
    'last' once its anchor is in the archive, at the anchor's availability; 'after_grid'
    once a starting grid is published, as evaluation.select_cutoff."""
    from .evaluation import select_cutoff
    start = target_start(plan, event_key, session_type)
    if start is None:
        return None, f"no {session_type} in the schedule"
    if label in EARLY:
        if closes(plan, event_key, session_type, label, without) is None:
            return None, f"no {label.removeprefix('after_')} before the latest session before qualifying"
        rows = plan[(plan.event_key == event_key) & (plan.session_type == label.removeprefix("after_"))]
        session = rows.session_id.iloc[0]
        found = select_cutoff(archive, event_key, label, start) if session in set(archive.sessions.session_id) else None
        if found is None:
            return None, f"waiting for {session} ({rows.session_type.iloc[0]}) in the archive"
        return Cutoff(event_key, label, found.time, found.anchor_session), None
    if label == "after_practice":       # the moment of the qualifying forecast after practice
        found, reason = cutoff(archive, plan, event_key, "Q", "last", without)
        return (None if found is None else Cutoff(event_key, label, found.time, found.anchor_session)), reason
    if label == "pre_weekend":
        first = plan[plan.event_key == event_key].scheduled_start_utc.min()
        return Cutoff(event_key, "pre_weekend", first - pd.Timedelta(minutes=1), None), None
    expected = anchor(plan, event_key, session_type, without)
    if expected is None:
        return None, "no session scheduled before the target"
    if expected.session_id not in set(archive.sessions.session_id):
        return None, f"waiting for {expected.session_id} ({expected.session_type}) in the archive"
    last = select_cutoff(archive, event_key, "last", start)
    if last is None or last.anchor_session != expected.session_id:
        # an unscheduled or undeclared session after the anchor, or the anchor not yet
        # available by its own availability time
        return None, f"the latest cutoff is not after {expected.session_id}"
    if label == "last":
        # labelled as the route, as evaluation.prepare labels its examples: the label is
        # part of every forecast's random seed (baselines.seed_for), not "after_FP3"
        return Cutoff(event_key, "last", last.time, last.anchor_session), None
    if label == "after_grid":
        # the route waits for the final grid: a provisional one would stand in for it. A
        # revised final is a new input state, so a new issuance (weekend.py)
        from .race import starting_grids
        grids = starting_grids(archive.root)
        mine = grids[(grids.event_key == event_key) & (grids.published_utc < start)]
        if mine.empty:
            return None, "no FIA starting grid published yet"
        if "grid_kind" in mine and not (mine.grid_kind == "final").any():
            return None, "only a provisional FIA starting grid so far (waiting for the final grid)"
        return select_cutoff(archive, event_key, "after_grid", start), None
    raise ValueError(label)


def _entry_list_at(archive, event_key, cutoff_time):
    """{driver ID: number printed on the list} of the race drivers of the event's latest
    entry list published at or before the cutoff; None without one or when a name on
    it is unresolved."""
    lists = getattr(archive, "entry_lists", None)
    if lists is None:
        return None
    published = lists[(lists.event_key == event_key) & (lists.published_utc <= cutoff_time)]
    if published.empty:
        return None
    latest = published[published.doc_number == published.sort_values(["published_utc", "doc_number"]).doc_number.iloc[-1]]
    race = latest[latest.role == "race"]
    if race.driver_id.isna().any() or len(race) < 10:
        return None
    numbers = race.raw_number if "raw_number" in race else pd.Series([None] * len(race), index=race.index)
    return dict(zip(race.driver_id, numbers))


def _entered(archive, time):
    """Every entrant row of the sessions available by `time`, oldest first (joined once per archive)."""
    held = archive.__dict__.get("_entered")
    if held is None or held[0] is not archive.entrants or held[1] is not archive.sessions:
        rows = archive.entrants.drop(columns=["event_key"], errors="ignore")
        rows = rows.merge(archive.sessions[["session_id", "event_key", "available_at_utc"]], on="session_id")
        held = archive.entrants, archive.sessions, rows.sort_values("available_at_utc", kind="stable")
        archive._entered = held
    rows = held[2]
    return rows[rows.available_at_utc <= time]


def _seat(seen):
    """(number, team, lineage) of the latest of a driver's rows, None without one."""
    return (seen[-1].driver_number, seen[-1].team_id, seen[-1].lineage_id) if seen else None


def _number(seen):
    """The latest USABLE car number (a whole number) of a driver's rows, looked up apart from the seat:
    a newer session row without a number must not hide an older valid one. None without one."""
    for row in reversed(seen):
        number = pd.to_numeric(row.driver_number, errors="coerce")
        if pd.notna(number) and np.isfinite(number) and number % 1 == 0:
            return str(int(number))
    return None


def _printed_number(seen, season, printed):
    """The car number an entry list prints, None without one. The extractor can read the sign of a
    footnote behind it as one more digit (63 with footnote 1: "631"): a driver whose rows have 63
    this season still has 63, and no car number has three digits."""
    if printed is None or pd.isna(printed) or not str(printed).isdigit():
        return None
    number = str(int(printed))
    driven = {str(row.driver_number) for row in seen if row.event_key[:4] == str(season)}
    if number not in driven and number[:-1] in driven or len(number) > 2:
        return number[:-1]
    return number


def _team_names(archive, rows, season):
    """What a team can be called on an entry list, [(name, team, lineage)]: first the names of the
    entrants (FastF1, as raced; `rows` of `_entered`, latest per team), then the season's constructor
    names (Jolpica, shorter: "Red Bull" inside "Red Bull Toro Rosso Honda"), which count only when none
    of the first matches, for a team renamed over the winter ("Aston Martin" before any Aston Martin
    entrant)."""
    latest = rows.drop_duplicates("team_id", keep="last")
    teams = _season_teams(archive.root, season)
    return (list(zip(latest.team_name, latest.team_id, latest.lineage_id)),
            list(zip(teams.name, teams.constructor_id, teams.lineage_id)))


def _team_of(team_name, names):
    """(team, lineage) of the entry list's team text: the name (`_team_names`) found earliest in the
    text, the longer on a tie, then the team seen last. The text runs team, chassis, power unit ("TGR
    Haas F1 Team Haas Ferrari"); a name only in the closing words is the power unit's. (None, None)
    without a match."""
    if pd.isna(team_name):
        return None, None
    text = str(team_name).lower()
    for known in names:
        found = [(at, -len(str(n)), -order, team, lineage) for order, (n, team, lineage) in enumerate(known) if pd.notna(n)
                 for at in [_first_not_last(text, str(n).lower())] if at is not None]
        if found:
            *_, team, lineage = min(found, key=lambda hit: hit[:3])
            return team, lineage
    return None, None


def _first_not_last(text, name):
    """Where `name` first occurs in `text` other than as its closing words (the power
    unit: "TGR Haas F1 Team Haas Ferrari"), or None."""
    text = text.rstrip()
    at = text.find(name)
    while at >= 0:
        if at + len(name) < len(text):
            return at
        at = text.find(name, at + 1)
    return None


def _season_teams(root, season):
    """The reference's constructors of `season` (Jolpica names and lineages), if any."""
    path = root / "reference" / "teams.parquet"
    if not path.is_file():
        return pd.DataFrame(columns=["name", "constructor_id", "lineage_id"])
    teams = pd.read_parquet(path)
    return teams[teams.season == season]


def roster(archive, event_key, time):
    """(rows of driver_number, driver_id, team_id, lineage_id; source) known at `time`."""
    entered = _entry_list_at(archive, event_key, time)
    rows = []
    if entered is not None:
        lists = archive.entry_lists
        teams = lists[(lists.event_key == event_key) & (lists.published_utc <= time)].drop_duplicates(
            "driver_id", keep="last").set_index("driver_id").team
        every = _entered(archive, time)
        names = _team_names(archive, every, time.year)
        rows_of = {}
        for row in every.loc[every.driver_id.isin(list(entered)),
                             ["driver_id", "driver_number", "team_id", "lineage_id", "event_key"]].itertuples():
            rows_of.setdefault(row.driver_id, []).append(row)
        for driver, printed in entered.items():
            seen = rows_of.get(driver, [])
            today = [row for row in seen if row.event_key == event_key]
            # the car: the driver's seat at this event if he has run, else the entry list's
            # team, else his latest seat. The number: this event's, else the one printed on
            # the list, else his latest seat's
            seat, here = _seat(seen), _seat(today)
            team, lineage = here[1:] if here else _team_of(teams.get(driver), names)
            if pd.isna(team) and seat:
                team, lineage = seat[1], seat[2]
            printed = _printed_number(seen, int(event_key[:4]), printed)
            # the number apart from the seat: this event's latest usable one, the printed one, the latest usable one
            number = _number(today) or printed or _number(seen)
            if number is None:
                # a forecast without an entrant spreads every chance over the wrong field: no roster (and no
                # forecast, its reason shown) rather than a silent gap
                raise LookupError(f"{event_key}: driver {driver} has no car number (entry list, this event or an "
                                  f"earlier seat) at {time}")
            rows.append({"driver_number": number, "driver_id": driver, "team_id": team, "lineage_id": lineage})
        source = "entry_list"
    else:
        sessions = archive.sessions[(archive.sessions.available_at_utc <= time)]
        here = sessions[(sessions.event_key == event_key) & (sessions.session_type != "FP1")]
        races = sessions[(sessions.session_type == "R") & (sessions.season == int(event_key[:4]))]
        chosen = here.iloc[-1] if not here.empty else (races.iloc[-1] if not races.empty else None)
        if chosen is None:
            raise LookupError(f"{event_key}: no entry list and no session to take the roster from at {time}")
        entrants = archive.entrants[archive.entrants.session_id == chosen.session_id]
        rows = [{"driver_number": r.driver_number, "driver_id": r.driver_id, "team_id": r.team_id,
                 "lineage_id": r.lineage_id} for r in entrants.itertuples()]
        source = f"session {chosen.session_id}"
    frame = pd.DataFrame(rows, columns=["driver_number", "driver_id", "team_id", "lineage_id"]).drop_duplicates("driver_id")
    numbers = pd.to_numeric(frame.driver_number, errors="coerce")
    if (frame.empty or frame.driver_id.isna().any() or numbers.isna().any()
            or not np.isfinite(numbers).all() or (numbers % 1 != 0).any()):
        raise LookupError(f"{event_key}: incomplete driver IDs or car numbers on the roster ({source})")
    frame["driver_number"] = numbers.astype(int).astype(str)
    shared = frame.driver_number[frame.driver_number.duplicated(keep=False)]
    if len(shared):
        # two drivers on one car number: the grid and the results are matched by number
        clash = frame[frame.driver_number.isin(set(shared))]
        raise LookupError(f"{event_key}: car numbers shared on the roster ({source}): "
                          + ", ".join(f"{r.driver_id} {r.driver_number}" for r in clash.itertuples()))
    frame = frame.sort_values("driver_number", key=lambda s: s.astype(int)).reset_index(drop=True)
    return frame, source


def example(archive, event_key, session_type, cut, condition=None):
    """An Example of the session at `cut` without its result (positions 0, nothing
    excluded, no outcome): models never read those."""
    frame, source = roster(archive, event_key, cut.time)
    n = len(frame)
    out = Example(event_key=event_key, season=int(event_key[:4]), session_type=session_type,
                  cutoff_label=cut.label, cutoff_time=cut.time, target_available_at=pd.NaT,
                  driver_numbers=frame.driver_number.tolist(), driver_ids=frame.driver_id.tolist(),
                  positions=np.zeros(n, dtype=int), outcomes=[None] * n, excluded=np.zeros(n, dtype=bool),
                  band_rank=np.array([]), cutoff_session=cut.anchor_session, team_ids=frame.team_id.tolist(),
                  lineage_ids=frame.lineage_id.tolist(), condition=condition)
    out.band_rank = dense_ranks(rank_championship(archive.view(cut), out))
    return out, source
