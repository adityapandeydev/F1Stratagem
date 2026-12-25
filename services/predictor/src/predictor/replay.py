"""A finished season, simulated again from the pace measured in it.

Every Grand Prix and sprint of a season is run by the live race models (`race_runner`,
`replay_rules`) from what the analysis measured (its export `driver-swap-inputs/1`): each seat's
qualifying and race pace, or for a seat without a measurement the car's pace without its drivers
plus the driver's skill. Grids are simulated from qualifying pace and the weekend's real grid
penalties; real breakdowns and disqualifications stay as they happened; accidents, safety cars and
stops are drawn. The live models' own noise belongs to forecasts, where pace is uncertain, so a
replay has its own (`Noise`).

`seats` changes who sits where (`swap`): a changed seat gets the car's pace without its drivers
plus the new driver's skill. Skills are drawn once per simulated season, race and qualifying together.
"""
import zlib
from dataclasses import dataclass, field, replace

import numpy as np

from .championship import recorded_share
from .gridrules import GridPenalty, apply_grid_penalties, procedure
from .pace import knockout_positions
from .race import GRID_FROM_SPRINT
from .race_runner import INCIDENT, MECHANICAL, Prepared, RaceRunner, by_slot, incident_chance, keep_breakdowns, refuse_sealed
from .season import SPRINT_RETIREMENT_SHARE
from .season_table import draw_fastest, race_points, ranks

KINDS = ("race", "qualifying")
SKILL_SPREAD = {"race": 0.28, "qualifying": 0.30}     # between drivers, % of a lap: the skill fits' own prior


@dataclass(frozen=True, kw_only=True)
class Noise:
    """What a replay adds to measured pace, in % of a lap (`start_noise` in seconds). `season`: a
    seat's deviation that lasts the whole season (what pace does not show but keeps coming back:
    racecraft, strategy, an error of the measurement); the others are drawn for every race. The
    values are the best on the replays of 2018 to 2026."""
    qualifying: float = 0.1                       # per qualifying segment
    wet_qualifying: float = 0.7
    season: float = 0.05
    unknown_car: float = 0.15                     # of a swapped driver: how they suit the car, all season
    lap: dict = field(default_factory=lambda: {"start_noise": 0.0, "sigma": 0.0, "stint_noise": 0.0})
    score: dict = field(default_factory=lambda: {"kappa": 0.04, "sigma": 0.3, "front": 0.3})


@dataclass(frozen=True)
class Seat:
    """A car of a race: `driver`, as good as in `year` (None: the replayed season), drives it;
    `original` drove it."""
    driver: str
    team: str
    original: str
    year: int | None = None

    @property
    def name(self):
        """The driver, or driver@year: the same driver of two years can meet in one race."""
        return self.driver if self.year is None else f"{self.driver}@{self.year}"

    @property
    def changed(self):
        return self.driver != self.original or self.year is not None


class Skills:
    """Draws of every skill of the export, race and qualifying jointly."""

    def __init__(self, inputs, draws, rng):
        blocks = [np.asarray(inputs["cov"][k], dtype=float) for k in KINDS]
        size = [len(b) for b in blocks]
        cov = np.zeros((sum(size), sum(size)))
        cov[:size[0], :size[0]], cov[size[0]:, size[0]:] = blocks
        self.column, mean, where = {}, [], {}
        for k, kind in enumerate(KINDS):
            for p in sorted(inputs["params"][kind], key=lambda p: p["pos"]):
                at = p["pos"] + k * size[0]
                self.column[(kind, p["param"], p["driver"], p["season"])] = at
                where[(kind, p["idx"])] = at
                mean.append(p["mean_pct"])
        for c in inputs["race_qualifying_cov"]:
            i, j = where[("race", c["race_idx"])], where[("qualifying", c["qualifying_idx"])]
            cov[i, j] = cov[j, i] = c["cov"]
        value, vector = np.linalg.eigh(cov)       # the cross terms are estimated apart: tiny negative values are cut
        self.where = where
        self.dev = (rng.standard_normal((draws, len(value))) * np.sqrt(np.clip(value, 0, None))) @ vector.T
        self.mean = np.array(mean)

    def value(self, kind, param, driver, season):
        """Draws of one skill in % (0 when the fit has none, as for a driver without a wet lap)."""
        at = self.column.get((kind, param, driver, season))
        return 0.0 if at is None else self.mean[at] + self.dev[:, at]

    def known(self, kind, driver, season):
        return (kind, "skill", driver, season) in self.column

    def deviation(self, kind, idx):
        return self.dev[:, self.where[(kind, int(idx))]]


class Replay:
    def __init__(self, rules, inputs, retirements, penalties, noise=None):
        """`rules`: `replay_rules.SeasonRules`; `inputs`: the season's export; `retirements` and
        `penalties`: the rows of the exports of those names."""
        self.rules, self.inputs, self.season = rules, inputs, rules.season
        self.noise = noise or Noise()
        self.out = {}
        for r in retirements:
            if r["cause"] == "mechanical":
                self.out[(r["event_key"], r["session"], r["driver_id"])] = 1.0 + float(r["laps_completed"] or 0)
        self.out.update({tuple(k): 0.5 for k in rules.disqualified})
        self.penalties = {}
        for p in penalties:
            self.penalties.setdefault((p["event_key"], p["session"]), []).append(p)
        self.races = [r for r in inputs["races"] if refuse_sealed(r["event_key"]) in rules.races]
        self.traits = rules.traits
        self._lasting = {}

    def seats(self, race):
        """The cars that took the start, in the order of the race's example."""
        by = {s["driver"]: s["team"] for s in race["seats"]}
        return [Seat(d, by[d], d) if d in by else None for d in self.rules.races[race["event_key"]].example.driver_ids]

    # --- pace --------------------------------------------------------------------------
    def pace(self, kind, race, seats, skills, rng, own=()):
        """Pace draws (draws x seats, % slower than the quickest). `own`: original drivers whose
        seat uses the car's pace without its drivers even when it was measured."""
        measured = {s["driver"]: s[kind] for s in race["seats"]}
        cars = {c["team"]: c[kind] for c in race["cars"]}
        spread = self.inputs["spreads"]
        noise = rng.standard_normal((len(skills.dev), len(seats)))
        car_noise = {t: rng.standard_normal(len(skills.dev)) for t in sorted(cars)}
        out = np.empty_like(noise)
        for i, seat in enumerate(seats):
            lap = measured.get(seat.original)
            if lap is not None and not seat.changed and seat.original not in own:
                variance = spread["c"] * lap["range_var"] if kind == "race" else 0.0
                out[:, i] = lap["gap_pct"] + np.sqrt(variance) * noise[:, i]
                continue
            car = cars[seat.team]
            if car["raw_pct"] is None:
                raise ValueError(f"{race['event_key']}: no {kind} pace for {seat.team}: {car['reason']}")
            base = car["raw_pct"] + np.sqrt(car["noise_var"]) * car_noise[seat.team]
            for idx, coef in car["coef"].items():
                base = base + coef * skills.deviation(kind, idx)
            wet = car["wet_share"]
            day = spread["tau"] if kind == "race" else spread["tau_q_wet"] if wet >= 0.5 else spread["tau_q_dry"]
            year = seat.year or self.season
            if skills.known(kind, seat.driver, year):
                skill = skills.value(kind, "skill", seat.driver, year)
            elif seat.changed or seat.original in own:
                raise ValueError(f"no {kind} skill of {seat.driver} in {year} in the inputs")
            else:                    # a stand-in the fit has no lap of: an average driver
                skill = SKILL_SPREAD[kind] * rng.standard_normal(len(skills.dev))
            out[:, i] = (base + skill
                         + wet * skills.value(kind, "wet", seat.driver, year) + day / np.sqrt(2) * noise[:, i])
        return out

    def suits(self, seats, seed, draws):
        """How well each changed seat's driver suits the car, for the whole season (0 for the others)."""
        out = np.zeros((draws, len(seats)))
        for i, seat in enumerate(seats):
            if self.noise.unknown_car and seat.changed:
                out[:, i] = self.noise.unknown_car * self.lasting(f"{seat.name} in {seat.team}", seed, draws)
        return out

    def lasting(self, original, seed, draws):
        """Season-long draws named `original`: the same numbers in every race and with or without a swap."""
        if (original, seed, draws) not in self._lasting:
            number = zlib.crc32(original.encode())
            self._lasting[(original, seed, draws)] = np.random.default_rng([seed, 8, number]).standard_normal(draws)
        return self._lasting[(original, seed, draws)]

    def grid(self, event, session, slots, seats, when):
        """Starting slots after the weekend's real grid penalties: a car keeps its own, a driver's
        go when somebody else drives the car."""
        found = {}
        for p in self.penalties.get((event, session), ()):
            for i, seat in enumerate(seats):
                if seat.original == p["driver_id"] and (p["belongs_to"] == "car" or not seat.changed):
                    old = found.get(str(i), GridPenalty())
                    found[str(i)] = GridPenalty(old.places + int(p["places"] or 0), old.back or p["back_of_grid"],
                                                old.pit_lane or p["pit_lane"])
        return apply_grid_penalties(slots, [str(i) for i in range(len(seats))], found, procedure(self.season, when))

    # --- one weekend and the season --------------------------------------------------------
    def weekend(self, race, seats, skills, seed, own=(), sprint=False):
        """{"R": (places, outcomes, grid)} and "S" on a sprint weekend, draws x seats."""
        event, prepared = race["event_key"], self.rules.races[race["event_key"]]
        example, draws = prepared.example, len(skills.dev)
        base = [seed, race["round"]]
        rng = lambda k: np.random.default_rng([*base, k])  # noqa: E731
        qualifying = self.pace("qualifying", race, seats, skills, rng(1), own) + self.suits(seats, seed, draws)
        pace = self.pace("race", race, seats, skills, rng(2), own) + self.suits(seats, seed, draws)
        if self.noise.season:
            pace = pace + self.noise.season * np.stack([self.lasting(s.original, seed, draws) for s in seats], axis=1)
        wet = any(s["qualifying"] and s["qualifying"]["wet_segment"] for s in race["seats"])
        lap_noise = self.noise.wet_qualifying if wet else self.noise.qualifying
        slots = knockout_positions(qualifying, lap_noise, rng(3))
        attack, defence = (np.array([self.traits.get(s.name, (0.0, 0.0))[k] for s in seats]) for k in (0, 1))
        settings = (self.noise.lap, self.noise.score)
        parts = [(m, key, own_noise, {**context, "battles": (attack, defence)} if "strategy" in context else context)
                 for (m, key, _, context), own_noise in zip(prepared.parts, settings)]
        out = {}
        if sprint:
            first = slots if self.season in GRID_FROM_SPRINT else knockout_positions(qualifying, lap_noise, rng(4))
            grid = self.grid(event, "sprint", first, seats, example.cutoff_time)
            out["S"] = self.sprint(replace(example, session_type="S"), parts[-1], pace, grid, seats, rng(5), base)
            if self.season in GRID_FROM_SPRINT:
                slots = out["S"][0]
        grid = self.grid(event, "race", slots, seats, example.cutoff_time)
        number = int(np.random.default_rng([*base, 6]).integers(2 ** 31))
        broken = np.array([self.out.get((event, "race", s.original), 0.0) for s in seats])
        runner = RaceRunner([p[0] for p in parts])
        out["R"] = (*runner.run(Prepared(example, parts), pace, grid, number, broken), grid)
        return out

    def sprint(self, example, part, pace, grid, seats, rng, base):
        """A sprint: the score model with a third of the race's accident chance."""
        model, _, setting, context = part
        order = model.run(pace, grid, setting, context, int(rng.integers(2 ** 31)))
        broken = np.array([self.out.get((example.event_key, "sprint", s.original), 0.0) for s in seats])
        chance = by_slot(incident_chance(model.retirements, example), grid, self.season) * SPRINT_RETIREMENT_SHARE
        return (*keep_breakdowns(order, example, chance, broken, rng), grid)

    def run(self, draws, seed, change=None, own=()):
        """The season: {"races": {(event, "R" or "S"): {seats, places, outcomes, grid, points}},
        "drivers", "points", "rank"} (points and rank: draws x drivers). `change`: (race,
        seats) -> seats of a swap."""
        skills = Skills(self.inputs, draws, np.random.default_rng([seed, 0]))
        races, names = {}, []
        for race in self.races:
            seats = self.seats(race)
            keep = [s for s in seats if s is not None]
            if len(keep) != len(seats):
                raise ValueError(f"{race['event_key']}: the export lacks a car that started")
            seats = keep if change is None else change(race, keep)
            for kind, (places, outcomes, grid) in self.weekend(race, seats, skills, seed, own,
                                                               race["event_key"] in self.rules.sprints).items():
                retired = np.isin(outcomes, (INCIDENT, MECHANICAL))
                rng = np.random.default_rng([seed, race["round"], 7])
                fastest = draw_fastest(places, ~retired, self.rules.fastest, rng) if kind == "R" else np.zeros(places.shape, bool)
                points, _ = race_points(self.season, kind, places, ~retired, fastest,
                                        recorded_share(self.season, race["round"], kind))
                races[(race["event_key"], kind)] = {"seats": seats, "places": places, "retired": retired, "grid": grid,
                                                    "points": points}
                names += [s.name for s in seats if s.name not in names]
        total, counts = np.zeros((draws, len(names))), np.zeros((draws, len(names), 31))
        rows = np.arange(draws)
        for (_, kind), r in races.items():
            for i, seat in enumerate(r["seats"]):
                d = names.index(seat.name)
                total[:, d] += r["points"][:, i]
                if kind == "R":
                    counts[rows, d, np.where(r["retired"][:, i], 0, r["places"][:, i])] += 1
        return {"races": races, "drivers": names, "points": total, "rank": ranks(total, counts)}


def swap(car, replacing, driver, year=None):
    """`change` of `Replay.run`: `driver` takes the seat of `replacing` in `car`, who drives
    `driver`'s car in the same races when `driver` was in them. With `year`, the driver as good as
    in that other season: `replacing` sits out and everyone else, that driver too, keeps their seat."""
    def change(race, seats):
        if not any(s.original == replacing and s.team == car for s in seats):
            return seats
        if year is not None:
            return [replace(s, driver=driver, year=year) if s.original == replacing else s for s in seats]
        put = {replacing: driver, driver: replacing}
        return [replace(s, driver=put[s.original]) if s.original in put else s for s in seats]
    return change
