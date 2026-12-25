"""Who becomes champion: the races left in a season, simulated on the standings as they are.

From the forecast moment before `next_event`, every Grand Prix and sprint left is run with the
calendar's races (`calendar_races`): each simulated season draws the strength of the cars and drivers
once, lets it drift to every later weekend, and runs each race as the live forecast before a weekend
does. The points are added to the standings of the sessions in the archive.

A sprint has a grid of its own, races alone (no pit stops) over a third of the distance and has a
third of the retirements. The entrants of the next event race every event left; a driver with points
who is not one of them keeps the points. Dates and sprints are those of the stored schedule. A
constructor's deduction decided by the FIA counts once it is in `championship.CONSTRUCTOR_DEDUCTIONS`.

`next_race` says how each possible winner of the next Grand Prix changes the title: the drivers'
chances in the simulated seasons that driver won it in, for winners of at least MIN_SEASONS of them.

`capture` keeps every document (forecasts/titles, append-only); a run on unchanged inputs adds
nothing. They are published by `predictor weekend publish-titles`."""
import hashlib
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from . import calendar_races as C
from . import live, track
from .archive import Cutoff
from .championship import recorded_share, standings
from .race_runner import refuse_sealed
from .rules import points_table
from .season import SPRINT_RETIREMENT_SHARE, Scaled, teams_at
from .season_table import empty_standings, final_tables, race_points

SCHEMA = "f1stratagem.import.title-chances.v1"
DRAWS, SEED = 10000, 1
MIN_SEASONS = 200               # simulated seasons behind the title chances after one winner
RAINY_DAY = 0.32                # chance of a rainy day where the climate table has none


def results(archive, season, before):
    """(one row per car and scoring session of `season` before the event `before` (None: all of
    them), as `championship.standings` reads them; when the last of them was available)."""
    teams = pd.read_parquet(Path(archive.root) / "reference" / "teams.parquet")
    seats = teams[teams.season == season].drop_duplicates("lineage_id").set_index("lineage_id").constructor_id
    rows, sessions = [], archive.sessions
    sessions = sessions[(sessions.season == season) & sessions.session_type.isin(["R", "S"])]
    if before is not None:
        sessions = sessions[sessions.event_key < before]
    for s in sessions.sort_values("scheduled_start_utc").itertuples():
        refuse_sealed(s.event_key, archive.root)
        table = archive._table(s.session_id, "results")
        cars = archive.entrants[archive.entrants.session_id == s.session_id].set_index("driver_number")
        known = table.DriverNumber.isin(cars.index)
        table = table[known]
        cars = cars.loc[table.DriverNumber]
        rows.append(pd.DataFrame({
            "season": season, "round": int(s.round), "session_type": s.session_type, "event_key": s.event_key,
            "driver": cars.driver_id.to_numpy(), "team": cars.lineage_id.map(seats).to_numpy(),
            "position": pd.to_numeric(table.ClassifiedPosition, errors="coerce").to_numpy(float),
            "fastest": False, "share": recorded_share(season, int(s.round), s.session_type)}))
    if not rows:
        return None, None
    return pd.concat(rows, ignore_index=True), sessions.available_at_utc.max()


def events_left(archive, season, first):
    """The season's events from `first`: event_key, circuit_id, time (the moment before the weekend), sprint."""
    plan = live.schedule(Path(archive.root), season)
    plan = plan[plan.event_key >= first]
    circuits = archive.events.set_index("event_key").circuit_id
    rows = [{"event_key": key, "circuit_id": circuits[key], "sprint": "S" in set(g.session_type),
             "time": g.scheduled_start_utc.min() - pd.Timedelta(minutes=1)}
            for key, g in plan.groupby("event_key") if "R" in set(g.session_type)]
    return pd.DataFrame(rows).sort_values("time").reset_index(drop=True)


def sprint(races, venue, seed, weekend):
    """Every simulated season's sprint at `venue`: places, draws x entrants, 0 for a car that retired."""
    prepared, shift = races.prepare(venue)
    part, key, setting, context = prepared.parts[1]              # the racing alone, without a strategy
    race, grid = races.pace_and_grid(races.strengths(seed, weekend), shift, (seed + 1) % 2**32)
    part.select(key)
    order = part.run(race, grid, setting, {**context, "laps": max(venue.laps // 3, 1)}, (seed + 1) % 2**32)
    final, outcomes = Scaled(part.retirements, SPRINT_RETIREMENT_SHARE).apply(
        order, replace(prepared.example, session_type="S"), np.random.default_rng([(seed + 1) % 2**32, 9]))
    return np.where(outcomes <= C.CLASSIFIED, final, 0)


def play(races, left, climate, carried, teams):
    """(final tables, the places of the first Grand Prix) of the events `left`."""
    example, draws = races.example, races.draws
    season, size = example.season, len(example.driver_ids)
    points, counts = np.zeros((draws, size)), np.zeros((draws, size, size + 1))
    row, column = np.arange(draws)[:, None], np.arange(size)[None, :]
    first = None
    for number, event in enumerate(left.itertuples()):
        lap = races.parts[0].context(races.view, replace(example, event_key=event.event_key))
        venue = C.Venue(event.circuit_id, str(track.layout_of(event.circuit_id, season, event.event_key)),
                        int(lap["laps"]), float(lap["lap_seconds"]))
        days = (event.time.tz_localize(None).normalize() - pd.Timestamp(season, 3, 1)).days
        weekend = int(np.clip(days // 7 + 1, 1, C.WEEKENDS))
        wet = C.WET_QUALIFYING * climate.get((event.circuit_id, weekend), RAINY_DAY)
        places = races.race(venue, number, wet).astype(int)
        first = places if first is None else first
        sessions = [("R", places)]
        if event.sprint:
            sessions.append(("S", sprint(races, venue, races.race_seed(venue, number), number)))
        for kind, finish in sessions:
            points += race_points(season, kind, finish, finish > 0, np.zeros(finish.shape, bool))[0]
        counts[row, column, places] += 1
    return final_tables(points, counts, list(example.driver_ids), carried, teams), first


def _most(season, left):
    """The most points one driver, and one team, can still score."""
    best = {kind: points_table(season, kind) for kind in ("R", "S")}
    kinds = ["R"] * len(left) + ["S"] * int(left.sprint.sum())
    return sum(best[k][0] for k in kinds), sum(best[k][0] + best[k][1] for k in kinds)


def _side(names, now, points, rank, most):
    """One row per driver or constructor, the likeliest champion first."""
    now = now.points.reindex(names).fillna(0.0).to_numpy(float)
    low, high = np.percentile(points, [10, 90], axis=0)
    rows = [{"id": name, "points": float(now[i]), "title_chance": float((rank[:, i] == 1).mean()),
             "can_win": bool(now[i] + most >= now.max()), "final_points": float(points[:, i].mean()),
             "final_points_low": float(low[i]), "final_points_high": float(high[i]),
             "place_chances": [float(x) for x in (rank[:, i, None] == np.arange(1, len(names) + 1)).mean(axis=0)]}
            for i, name in enumerate(names)]
    return sorted(rows, key=lambda r: (-r["title_chance"], -r["final_points"], r["id"]))


def winners(table, first):
    """How each likely winner of the first Grand Prix left changes the drivers' title."""
    champion, out = table["rank"] == 1, []
    for i in np.argsort(-(first == 1).sum(axis=0), kind="stable"):
        won = first[:, i] == 1
        if won.sum() < MIN_SEASONS:
            break
        after = champion[won].mean(axis=0)
        out.append({"winner": table["drivers"][i], "chance": float(won.mean()),
                    "title_chances": [{"driver_id": d, "title_chance": float(p)}
                                      for d, p in zip(table["drivers"], after) if p > 0]})
    return out


def document(season, as_of_event, left, table, first, carried, teams, draws, information, versions, seed=SEED):
    """The title chances as the website imports them (contracts/import/v1, title-chances)."""
    drivers_now, teams_now = carried
    one, two = _most(season, left)
    drivers = _side(table["drivers"], drivers_now, table["points"], table["rank"], one)
    constructors = _side(table["constructors"], teams_now, table["constructor_points"], table["constructor_rank"], two)
    return {"schema": SCHEMA, "season": season, "as_of_event": as_of_event,
            "next_event": None if left.empty else left.event_key.iloc[0],
            "events_left": [{"event_key": e.event_key, "sprint": bool(e.sprint)} for e in left.itertuples()],
            "information_cutoff_utc": information.isoformat(), "simulated_seasons": draws, "seed": seed,
            "versions": versions,
            "drivers": [{"driver_id": r.pop("id"), "constructor_id": teams.get(d), **r}
                        for r in drivers for d in (r["id"],)],
            "constructors": [{"constructor_id": r.pop("id"), **r} for r in constructors],
            "next_race": [] if first is None else winners(table, first)}


def chances(archive, season, next_event, draws=DRAWS, seed=SEED):
    """The title chances before `next_event`; None: after the season's last race."""
    entries, known = results(archive, season, next_event)
    as_of = None if entries is None else entries.event_key.max()
    seats = {} if entries is None else dict(zip(entries.driver, entries.team))
    carried = empty_standings() if entries is None else standings(entries, known)
    if next_event is None:
        now, teams_now = carried
        table = {"drivers": list(now.index), "points": now.points.to_numpy()[None], "rank": now["rank"].to_numpy()[None],
                 "constructors": list(teams_now.index), "constructor_points": teams_now.points.to_numpy()[None],
                 "constructor_rank": teams_now["rank"].to_numpy()[None]}
        left = pd.DataFrame({"event_key": pd.Series(dtype=str), "sprint": pd.Series(dtype=bool)})
        return document(season, as_of, left, table, None, carried, seats, 1, known, {"code": None, "model": None}, seed)
    left = events_left(archive, season, next_event)
    if left.empty or left.event_key.iloc[0] != next_event:
        raise LookupError(f"{next_event} is not an event of the stored {season} schedule")
    time = left.time.iloc[0]
    example, _ = live.example(archive, next_event, "R", Cutoff(next_event, C.LABEL, time, None))
    view = archive.view(time)
    model, digest = C.load_model(archive, season, time)
    teams = {**seats, **teams_at(example.driver_ids, example.lineage_ids, season,
                                 pd.read_parquet(Path(archive.root) / "reference" / "teams.parquet"), seats)}
    days = [(t - time).total_seconds() / 86400 for t in left.time]
    races = C.CalendarRaces(model.components, view, example, days, draws, seed)
    climate = {(r["circuit_id"], r["weekend"]): r["rain_day_chance"] for r in C.read_inputs(archive.root)[1]["rows"]}
    table, first = play(races, left, climate, None if entries is None else carried, teams)
    here = hashlib.sha256((C.code() + _source()).encode()).hexdigest()
    return document(season, as_of, left, table, first, carried, teams, draws,
                    view.sessions.available_at_utc.max(), {"code": here, "model": digest}, seed)


def _source():
    from .weekend import source_hash
    return source_hash(Path(__file__).resolve())


def next_event(archive, season):
    """The first event of the stored schedule whose race the archive does not have; None after the last."""
    plan = live.schedule(Path(archive.root), season)
    races = plan[plan.session_type == "R"].sort_values("scheduled_start_utc")
    left = races[~races.session_id.isin(set(archive.sessions.session_id))]
    return None if left.empty else left.event_key.iloc[0]


def capture(data_root, season, now, draws=DRAWS):
    """(the season's title chances now, whether they are new); kept in forecasts/titles."""
    from .archive import Archive
    from .ledger import Ledger, canonical, sha256_bytes
    from .weekend import forecasts_root
    archive, ledger = Archive(data_root), Ledger(forecasts_root(data_root))
    body = chances(archive, season, next_event(archive, season), draws)
    ident = sha256_bytes(canonical(body).encode())
    kept = ledger.read("titles", season)
    if kept and kept[-1]["publication_id"] == ident:
        return kept[-1], False
    row = {**body, "publication_id": ident, "issued_at_utc": now.isoformat()}
    ledger.log("titles", season, row)
    return row, True


def published(data_root, season, event_key=None):
    """The season's kept documents, one per state of the season (the latest run of each), oldest
    first; `event_key`: only the one before that event's weekend and the one after its race."""
    from .ledger import Ledger
    from .weekend import forecasts_root
    latest = {}
    for row in Ledger(forecasts_root(data_root)).read("titles", season):
        latest.pop((row["as_of_event"], row["next_event"]), None)
        latest[(row["as_of_event"], row["next_event"])] = row
    return [r for r in latest.values() if event_key is None or event_key in (r["as_of_event"], r["next_event"])]
