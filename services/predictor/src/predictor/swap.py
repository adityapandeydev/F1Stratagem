"""Driver swaps: what if driver X had driven car T in the races D drove it?

A swap is two replays of the season (`replay`) with the same random numbers, one with D and one
with X in the seat; both use the car's pace without its drivers plus the driver's skill, so putting
D in D's own seat changes nothing. X of the same season exchanges seats with D; X of another season
takes the seat and D sits out. `document` is what the website imports (contracts/import/v1,
driver-swap): never a forecast, never in the ledger.
"""
import hashlib
import json
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd

from f1data.f1db import SEALED

from . import replay_rules
from .replay import Replay, swap

SCHEMA = "f1stratagem.import.driver-swap.v1"
DRAWS, SEED = 5000, 1
PERCENTILES = (10, 50, 90)
CODE = ("swap.py", "replay.py", "replay_rules.py", "race_runner.py", "season_table.py", "race.py", "race_sim.py", "race_day.py",
        "battles.py", "retirements.py", "championship.py", "rules.py", "gridrules.py", "pace.py")


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def _points(draws):
    low, middle, high = np.percentile(draws, PERCENTILES)
    return {"p10": float(low), "p50": float(middle), "p90": float(high), "mean": float(draws.mean())}


def result(season, name, seat_races, original):
    """One driver's season: every race in the seat of `original` (`seat_races`), and the whole
    season's points and championship places, their other races included."""
    races, in_seat, finishes, starts, finished = [], 0.0, 0.0, 0, 0
    for (event, kind), r in season["races"].items():
        if event not in seat_races:
            continue
        i = next((i for i, s in enumerate(r["seats"]) if s.original == original), None)
        if i is None:
            continue
        places, out, points = r["places"][:, i], r["retired"][:, i], r["points"][:, i]
        size = r["places"].shape[1]
        chance = np.bincount(places[~out], minlength=size + 1)[1:] / len(places)
        races.append({"event_key": event, "session": "race" if kind == "R" else "sprint",
                      "place_probs": chance.tolist(), "retired_prob": float(out.mean()), "win_prob": float(chance[0]),
                      "podium_prob": float(chance[:3].sum()), "expected_points": float(points.mean())})
        in_seat = in_seat + points
        if kind == "R":
            finishes, finished, starts = finishes + places[~out].sum(), finished + (~out).sum(), starts + len(out)
    d = season["drivers"].index(name)
    rank = season["rank"][:, d]
    return {"races": races, "average_finish": float(finishes / finished) if finished else None,
            "retired_rate": float(1 - finished / starts), "points_in_seat": _points(in_seat),
            "season_points": _points(season["points"][:, d]),
            "championship_probs": (np.bincount(rank, minlength=len(season["drivers"]) + 1)[1:] / len(rank)).tolist()}


class Swaps:
    """The swaps of one season."""

    def __init__(self, rules, inputs, retirements, penalties, noise, versions, draws=DRAWS, seed=SEED):
        """`versions`: what the exports and saved rules are, by name (fingerprints)."""
        self.replay = Replay(rules, inputs, retirements, penalties, noise)
        self.draws, self.seed = draws, seed
        self.versions = {**versions, "inputs": inputs["fingerprint"], "inputs_as_of_event": inputs["as_of_event"],
                         "rules": rules.sources.get("sha256"), "noise": asdict(self.replay.noise)}

    def lead(self, car):
        """The driver with the most starts in `car`, who the matrix replaces."""
        count = {}
        for race in self.replay.races:
            for seat in self.replay.seats(race):
                if seat.team == car:
                    count[seat.original] = count.get(seat.original, 0) + 1
        return max(sorted(count), key=count.get)

    def cars(self):
        return sorted({s.team for race in self.replay.races for s in self.replay.seats(race)})

    def document(self, car, replacing, driver, year=None):
        """The swap's import document. `driver` = `replacing`: that driver's own season."""
        season = self.replay.season
        year = None if year == season else year
        seat_races = [race["event_key"] for race in self.replay.races
                      if any(s.original == replacing and s.team == car for s in self.replay.seats(race))]
        if not seat_races:
            raise ValueError(f"{replacing} did not start in {car} in {season}")
        own = {replacing} if year is not None else {replacing, driver}
        without = self.replay.run(self.draws, self.seed, own=own)
        same = driver == replacing and year is None
        with_swap = without if same else self.replay.run(self.draws, self.seed, swap(car, replacing, driver, year), own)
        scenario = {"season": season, "car": car, "replaced": replacing, "driver": driver, "driver_season": year or season}
        head = {"scenario": scenario, "draws": self.draws, "seed": self.seed, "versions": self.versions}
        return {"schema": SCHEMA, "scenario_id": _digest(head), **head,
                "as_of_event": self.replay.races[-1]["event_key"], "season_complete": all(season != year for year, _ in SEALED),
                "seat_races": seat_races,
                "with_swap": result(with_swap, driver if year is None else f"{driver}@{year}", seat_races, replacing),
                "without_swap": result(without, replacing, seat_races, replacing)}

    def matrix(self):
        """Every driver of the season in every car, replacing its driver with the most starts; a
        driver in the car's own lead seat is that driver's own season. Drivers without a race and a
        qualifying skill are left out."""
        known = {kind: {p["driver"] for p in self.replay.inputs["params"][kind]
                        if p["param"] == "skill" and p["season"] == self.replay.season} for kind in ("race", "qualifying")}
        raced = {s.original for race in self.replay.races for s in self.replay.seats(race)}
        drivers = sorted(raced & known["race"] & known["qualifying"])
        for car in self.cars():
            lead = self.lead(car)
            for driver in drivers if lead in drivers else ():
                yield self.document(car, lead, driver)


def _code():
    import predictor_race_native
    here = Path(__file__).resolve().parent
    parts = [(name, hashlib.sha256((here / name).read_bytes()).hexdigest()) for name in CODE]
    native = Path(predictor_race_native.__file__).resolve().parent
    parts += [(p.name, hashlib.sha256(p.read_bytes()).hexdigest()) for p in sorted(native.iterdir())
              if p.suffix in (".pyd", ".so", ".dll")]
    return _digest(parts)


def _folder(root):
    return Path(root) / "simulations"


def prepare(archive, season, fit_cache):
    """Saves the season's race settings (data/simulations/rules); returns the file."""
    from .evaluation import prepare as examples
    from .models import model_registry
    from .season import fastest_lap_table
    model = model_registry()["race_mix_partition_v2"]()
    model.fit_cache = fit_cache
    table = pd.read_parquet(Path(archive.root) / "external" / "jolpica" / "tables" / "results.parquet")
    table = table.assign(season=table.season.astype(int))
    rules = replay_rules.build(archive, season, model, examples, fastest_lap_table(table, season))
    path = _folder(archive.root) / "rules" / f"{season}.pkl"
    replay_rules.save(rules, path)
    return path


def load(root, season, year=None, inputs=None, draws=DRAWS, seed=SEED):
    """The `Swaps` of `season` from the saved race settings and the exports. `year`: the season of a
    driver from another year, whose attack and defence come from that season's settings; `inputs`: an
    export that has that driver (`manage swap-inputs <season> --with driver:year`)."""
    folder = _folder(root)
    read = lambda path: json.loads(Path(path).read_text(encoding="utf-8"))  # noqa: E731
    retirements, penalties = (read(folder / "inputs" / f"{name}.json") for name in ("retirements", "grid-penalties"))
    rules = replay_rules.load(folder / "rules" / f"{season}.pkl")
    if year is not None and year != season:
        other = replay_rules.load(folder / "rules" / f"{year}.pkl")
        rules.traits = {**rules.traits, **{f"{driver}@{year}": t for driver, t in other.traits.items()}}
    return Swaps(rules, read(inputs or folder / "inputs" / f"swap-{season}.json"), retirements["rows"], penalties["rows"],
                 None, {"code": _code(), "retirements": retirements["fingerprint"],
                        "grid_penalties": penalties["fingerprint"]}, draws, seed)
