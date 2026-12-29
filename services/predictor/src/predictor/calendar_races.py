"""Races of any calendar with today's cars and drivers: every circuit on every weekend.

A calendar's season is the sum of its races, so the races are simulated once and any calendar is
added up from them. Every simulated season draws the strength of the cars and drivers once, from the
pace model after the last real race (the snapshot), and lets it drift over the WEEKENDS of a
season; race number k of every circuit and weekend is run with season k's strength. Nothing else
of a race depends on the calendar it is in: its random numbers come from its circuit and weekend.

The race is the live forecast before a weekend (`race_mix3fwp2apkwf`), unchanged: half of the
seasons by its first model, half by its second (`race_runner`), a grid simulated from qualifying
pace with the live correction for the circuit, and retirements by circuit and team. A circuit
without a race since 2018 has its own length and lap time, and otherwise the average circuit's
passing, tyre wear and pit stops. Rain changes qualifying only: a wet one has the pace model's wet
noise. There are no sprints, no grid penalties and no winter: weekend 1 has the snapshot's cars.

`write` makes the files the website imports (contracts/import/v1, calendar-races): the places of
every driver in every simulated race, one byte each, and the list that says which race is where.
Never a forecast, never in the ledger."""
import copy
import hashlib
import io
import json
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np
import pandas as pd

from . import race_sim
from .archive import Cutoff
from .pace import knockout_positions
from .qualifying_form import correction
from .race_day import race_day
from .race_runner import Prepared, RaceRunner, refuse_sealed
from .rules import points_table
from .season import CLASSIFIED, fresh_effects, strength, strength_paths, teams_at
from .season_table import final_tables, race_points

SCHEMA = "f1stratagem.import.calendar-races.v1"
MODEL, LABEL, BATCH = "race_mix3fwp2apkwf", "pre_weekend", 3
WEEKENDS, DRAWS, SEED = 42, 2000, 1
# chance of a wet qualifying per chance of a rainy day: 193 qualifyings 2018 to 2026, 19 wet
WET_QUALIFYING = 0.304
CHECK_RACES = 24
CODE = ("calendar_races.py", "season.py", "season_table.py", "race_runner.py", "race.py", "race_sim.py", "race_day.py", "season_values.csv",
        "retirements.py", "qualifying_form.py", "qualifying_form.csv", "pace.py", "championship.py", "rules.py")


@dataclass(frozen=True)
class Venue:
    circuit_id: str
    layout: str
    laps: int
    lap_seconds: float


class CalendarRaces:
    def __init__(self, parts, view, example, days=None, draws=DRAWS, seed=SEED):
        """`parts`: the live mixture's fitted models; `example`: the entrants at the snapshot, a race
        before its weekend; `days`: the days from the snapshot to each weekend."""
        self.view, self.example, self.draws, self.seed = view, example, draws, seed
        self.key = (example.season, LABEL)
        day = race_day(example.season)
        self.parts = [copy.copy(part) for part in parts]
        self.parts[0].race_day = None if day is None else replace(day, pace_spread=1.0)     # as the live forecast
        self.runner = RaceRunner(self.parts)
        self.state = strength(self.parts[0].pace, view, example)
        for part in self.parts[1:]:
            part.pace._ensure_hyper(view, example.season)
            if part.pace.hyper != self.state["hyper"]:
                raise ValueError("the race models read different pace models")
        days = 7 * np.arange(WEEKENDS) if days is None else days
        self.paths = strength_paths(self.state, days, draws, np.random.default_rng([seed, 100]))
        self._passing, self._venues = {}, {}

    # --- a circuit -----------------------------------------------------------------------
    def _context(self, part, example, venue):
        """What the race model takes from the circuit (`SimulatedRace.context`), with the venue's
        own laps and lap time."""
        if id(part) not in self._passing:
            battles = part._battles_in(self.view, exclude=self.example.event_key)
            self._passing[id(part)] = {} if battles.empty else race_sim.circuit_propensity(battles, float(battles.passed.mean()))
        context = {"circuit_term": float(self._passing[id(part)].get(venue.circuit_id, 0.0)), "laps": venue.laps,
                   "lap_seconds": venue.lap_seconds, "event_key": example.event_key}
        if part._neutral is not None:
            context["neutral"] = part._neutral.race(venue.circuit_id, venue.laps)
        if part._strategy is not None:
            context["strategy"] = part._strategy_inputs(self.view, example, venue.circuit_id, venue.lap_seconds)
        return context

    def prepare(self, venue):
        """(the race's inputs, the qualifying correction) of a circuit, the same on every weekend."""
        if venue not in self._venues:
            example = replace(self.example, event_key=f"{self.example.event_key}/{venue.circuit_id}")
            parts = []
            for part in self.parts:
                part.select(self.key)
                context = self._context(part, example, venue)
                part = copy.copy(part)
                part.retirements = copy.copy(part.retirements)
                if hasattr(part.retirements, "circuits"):
                    part.retirements.circuits = {example.event_key: venue.circuit_id}
                parts.append((part, self.key, part.settings[self.key], context))
            pace = self.parts[0].pace
            here = lambda event: venue.circuit_id if event == example.event_key else pace.circuit(self.view, event)  # noqa: E731
            shift = correction(self.view, example, self.state["Q"] @ self.state["mean"], here)
            self._venues[venue] = Prepared(example, parts), shift
        return self._venues[venue]

    # --- a race --------------------------------------------------------------------------
    def race_seed(self, venue, weekend):
        text = f"{self.seed}|{venue.circuit_id}|{venue.layout}|{weekend}"
        return int.from_bytes(hashlib.sha256(text.encode()).digest()[:4], "big")

    def strengths(self, seed, weekend):
        """The states of every simulated season on a weekend (from 0), with that race's own weekend effects."""
        states = self.paths[:, weekend].copy()
        if self.state["fresh"].any():
            states[:, self.state["fresh"]] = fresh_effects(self.state, len(states), np.random.default_rng([seed, 3]))
        return states

    def pace_and_grid(self, states, shift, seed, wet_chance=0.0):
        """(race pace, grid), draws x entrants, drawn as `RaceModel.draws` does."""
        hyper, (n, size) = self.state["hyper"], (len(states), len(self.example.driver_numbers))
        dof = hyper.robust_dof
        qualifying, race = states @ self.state["Q"].T + shift, states @ self.state["R"].T
        noise = hyper.noise["R"] * np.random.default_rng([seed, 4]).standard_normal((n, size))
        if dof > 0:
            noise /= np.sqrt(np.random.default_rng([seed, 5]).chisquare(dof, (n, 1)) / dof)
        wet = np.random.default_rng([seed, 11]).random((n, 1)) < wet_chance
        dry_grid, wet_grid = (knockout_positions(qualifying, hyper.noise[kind], np.random.default_rng([seed, 6]), dof=dof,
                                                 scale_rng=np.random.default_rng([seed, 7])) for kind in ("Q", "QW"))
        grid = np.where(wet, wet_grid, dry_grid).astype(float)
        return race + noise, grid

    def race(self, venue, weekend, wet_chance=0.0):
        """Every simulated season's race at `venue` on weekend number `weekend` (from 0): places,
        draws x entrants, 0 for a car that retired."""
        prepared, shift = self.prepare(venue)
        seed = self.race_seed(venue, weekend)
        race, grid = self.pace_and_grid(self.strengths(seed, weekend), shift, seed, wet_chance)
        places, outcomes = self.runner.run(prepared, race, grid, seed)
        return np.where(outcomes <= CLASSIFIED, places, 0).astype(np.uint8)


def add_up(races, season, drivers, teams):
    """The final tables (`season_table.final_tables`) of a calendar's `races` (its races' places)."""
    points = np.zeros(races[0].shape)
    counts = np.zeros((*points.shape, points.shape[1] + 1))
    rows, columns = np.arange(len(points))[:, None], np.arange(points.shape[1])[None, :]
    for places in races:
        # no fastest lap point: seasons before 2025 are not simulated for a calendar
        points += race_points(season, "R", places, places > 0, np.zeros(places.shape, bool))[0]
        counts[rows, columns, places] += 1
    return final_tables(points, counts, list(drivers), None, teams)


# --- the season's models and the snapshot --------------------------------------------------
def _folder(root):
    return Path(root) / "simulations"


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def code():
    import predictor_race_native
    from .weekend import source_hash
    here = Path(__file__).resolve().parent
    native = Path(predictor_race_native.__file__).resolve().parent
    return _digest([(name, source_hash(here / name)) for name in CODE]
                   + [(p.name, hashlib.sha256(p.read_bytes()).hexdigest()) for p in sorted(native.iterdir())
                      if p.suffix in (".pyd", ".so", ".dll")])


def prepare(archive, season, fit_cache):
    """Fits the live race model on the seasons before `season`, as a season pack does, and saves it
    (data/simulations/models); returns the file."""
    from . import weekend
    from .models import model_registry
    weekend._set_batch(BATCH)
    model = model_registry()[MODEL]()
    model.fit_cache = fit_cache
    model.fit(weekend.history(archive, "R", LABEL, season), weekend.ViewFor(archive))
    weekend._warm(model, season, LABEL, archive.view(pd.Timestamp(f"{season}-01-01", tz="UTC")))
    buffer = io.BytesIO()
    weekend._PackPickler(buffer, protocol=5).dump(model)
    path = _folder(archive.root) / "models" / f"{season}.pkl"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(buffer.getvalue())
    return path


def load_model(archive, season, before):
    """(the saved model with its retirement chances brought up to `before`, SHA-256 of its file)."""
    from . import weekend
    data = (_folder(archive.root) / "models" / f"{season}.pkl").read_bytes()
    model = weekend._PackUnpickler(io.BytesIO(data), archive).load()
    model.fit(weekend.history(archive, "R", LABEL, season, before=before), weekend.ViewFor(archive))
    return model, hashlib.sha256(data).hexdigest()


def snapshot(archive, after_event, draws=DRAWS, seed=SEED):
    """(the `CalendarRaces` of the cars and drivers of `after_event`, the last real race; driver ->
    team; SHA-256 of the model)."""
    from . import live
    refuse_sealed(after_event, None if archive is None else archive.root)
    season, round_ = (int(x) for x in after_event.split("-"))
    race = archive.sessions[(archive.sessions.event_key == after_event) & (archive.sessions.session_type == "R")]
    if race.empty:
        raise LookupError(f"no race of {after_event} in the archive")
    time = race.available_at_utc.iloc[0] + pd.Timedelta(minutes=1)
    # the race a calendar asks for is no real one: a key of its own, in the round after the snapshot
    key = f"{season}-{round_ + 1:02d}/calendar"
    cut = Cutoff(key, LABEL, time, race.session_id.iloc[0])
    example, _ = live.example(archive, key, "R", cut)
    view = archive.view(time)
    model, digest = load_model(archive, season, time)
    teams = teams_at(example.driver_ids, example.lineage_ids, season, pd.read_parquet(Path(archive.root) / "reference" / "teams.parquet"))
    return CalendarRaces(model.components, view, example, draws=draws, seed=seed), teams, digest


# --- the files -----------------------------------------------------------------------------
def read_inputs(root):
    """(venues, climate) exports of `manage simulation-inputs`, with their fingerprints."""
    folder = _folder(root) / "inputs"
    return tuple(json.loads((folder / f"{name}.json").read_text(encoding="utf-8")) for name in ("venues", "climate"))


def write(races, teams, venues, climate, folder, as_of_event, versions, circuits=None, weekends=None):
    """Writes `calendar-races.json` and `calendar-races.places.bin` into `folder`; returns the
    document. Weekends the climate rules block for a circuit are left out."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    climate_of = {(r["circuit_id"], r["weekend"]): r for r in climate["rows"]}
    drivers = list(races.example.driver_ids)
    listed, check, digest = [], [], hashlib.sha256()
    with (folder / "calendar-races.places.bin").open("wb") as out:
        for row in venues["rows"]:
            if circuits is not None and row["circuit_id"] not in circuits:
                continue
            venue = Venue(row["circuit_id"], row["layout"], int(row["race_laps"]), float(row["lap_seconds"]))
            for weekend in range(1, WEEKENDS + 1):
                here = climate_of.get((venue.circuit_id, weekend))
                if here is None or here["blocked"] or (weekends is not None and weekend not in weekends):
                    continue
                wet = WET_QUALIFYING * here["rain_day_chance"]
                places = races.race(venue, weekend - 1, wet)
                out.write(places.tobytes())
                digest.update(places.tobytes())
                if len(check) < CHECK_RACES and all(weekend != w for w, _, _ in check) \
                        and all(venue.circuit_id != c for _, c, _ in check):
                    check.append((weekend, venue.circuit_id, places))
                listed.append({"circuit_id": venue.circuit_id, "layout": venue.layout, "weekend": weekend,
                               "estimated": row["lap_basis"] != "measured", "wet_qualifying_chance": round(wet, 4)})
    season = races.example.season
    table = add_up([places for _, _, places in check], season, drivers, teams)
    first = lambda rank: [float(x) for x in (rank == 1).mean(axis=0)]  # noqa: E731
    document = {
        "schema": SCHEMA, "as_of_event": as_of_event, "season_rules": season, "draws": races.draws, "seed": races.seed,
        "versions": versions, "drivers": [{"driver_id": d, "constructor_id": teams.get(d)} for d in drivers],
        "points": [float(p) for p in points_table(season, "R")],
        "places": {"file": "calendar-races.places.bin", "sha256": digest.hexdigest(),
                   "bytes": len(listed) * races.draws * len(drivers)},
        "races": listed,
        "check": {"races": [{"circuit_id": c, "weekend": w} for w, c, _ in sorted(check, key=lambda x: x[0])],
                  "driver_points": [float(x) for x in table["points"].mean(axis=0)],
                  "driver_title_chance": first(table["rank"]), "constructors": table["constructors"],
                  "constructor_points": [float(x) for x in table["constructor_points"].mean(axis=0)],
                  "constructor_title_chance": first(table["constructor_rank"])}}
    (folder / "calendar-races.json").write_text(json.dumps(document, indent=1) + "\n", encoding="utf-8")
    return document


def simulate(archive, after_event, folder, circuits=None, weekends=None, draws=DRAWS, seed=SEED):
    """The files of the calendar races after `after_event`; returns the document."""
    venues, climate = read_inputs(archive.root)
    for export in (venues, climate):
        refuse_sealed(export["as_of_event"], archive.root)
    races, teams, model = snapshot(archive, after_event, draws, seed)
    versions = {"code": code(), "model": model, "venues": venues["fingerprint"], "climate": climate["fingerprint"]}
    return write(races, teams, venues, climate, folder, after_event, versions, circuits, weekends)
