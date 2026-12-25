"""Driver swaps: what if driver X, as good as in one season, had driven car T in the races D drove it?

A swap is two replays of the season (`replay`) with the same random numbers, one with D and one
with X in the seat; both use the car's pace without its drivers plus the driver's skill, so putting
D in D's own seat changes nothing. X of the same season exchanges seats with D; X of another season
takes the seat and D sits out. X can be a driver of any season since 1996, by what was known at that
season's end and nothing after it (`with_guest`); the car, the others and an X of the same season are
read as known at the end of the replayed season. `document` is what the website imports (contracts/import/v1,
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
from .replay import KINDS, Replay, swap

SCHEMA = "f1stratagem.import.driver-swap.v1"
DRAWS, SEED = 5000, 1
PERCENTILES = (10, 50, 90)
GUEST = 1_000_000       # index of a driver of another season among the skills: beyond every fit's own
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


def write_settings(root, season):
    """Writes the saved race settings of `season` as plain numbers (`replay_rules.document`,
    data/simulations/race-settings); returns the file."""
    path = _folder(root) / "race-settings" / f"{season}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    document = replay_rules.document(replay_rules.load(_folder(root) / "rules" / f"{season}.pkl"))
    path.write_text(json.dumps(document), encoding="utf-8", newline="\n")
    return path


def with_guest(inputs, skills, driver, year):
    """`inputs` with the skill of `driver` as known at the end of `year`, from the driver skills by
    season (`skills`).

    Skills are only defined against other drivers, and each season's fit has its own middle. So the
    driver keeps their distance to the field of their own season, and that field is put where the
    later of the two seasons' fits, which knows both fields, has it."""
    row = next((r for r in skills["drivers"] if r["driver"] == driver and r["season"] == year), None)
    lacks = [kind for kind in KINDS if row is None or row[kind] is None]
    if lacks:
        raise ValueError(f"no {lacks[0]} skill of {driver} in {year}")
    season = inputs["season"]
    early, late = sorted((season, year))
    levels = {fit: skills["levels"][str(fit)][str(early)] for fit in (early, late)}
    out = {**inputs, "params": dict(inputs["params"]), "cov": dict(inputs["cov"])}
    for kind in KINDS:
        skill, params = row[kind], out["params"][kind]
        shift = (levels[late][kind] - levels[early][kind]) * (1 if year == early else -1)
        size = len(params)
        new = [{"pos": size, "idx": GUEST, "param": "skill", "driver": driver, "season": year,
                "mean_pct": skill["mean_pct"] + shift, "sd_pct": skill["sd_pct"]}]
        block = [[skill["sd_pct"] ** 2]]
        if skill["wet_mean_pct"] is not None:
            # a name of its own: the same driver of the replayed season has another one
            new.append({"pos": size + 1, "idx": GUEST + 1, "param": "wet", "driver": f"{driver}@{year}", "season": None,
                        "mean_pct": skill["wet_mean_pct"], "sd_pct": skill["wet_sd_pct"]})
            block = [[block[0][0], skill["cov"]], [skill["cov"], skill["wet_sd_pct"] ** 2]]
        cov = np.zeros((size + len(new), size + len(new)))
        cov[:size, :size], cov[size:, size:] = inputs["cov"][kind], block
        out["params"][kind], out["cov"][kind] = [*params, *new], cov.tolist()
    together = float(np.median([c["correlation"] for c in inputs["race_qualifying_cov"]]))
    out["race_qualifying_cov"] = [*inputs["race_qualifying_cov"],
                                  {"driver": driver, "season": year, "race_idx": GUEST, "qualifying_idx": GUEST,
                                   "correlation": together, "cov": together * row["race"]["sd_pct"] * row["qualifying"]["sd_pct"]}]
    return out


def load(root, season, driver=None, year=None, draws=DRAWS, seed=SEED):
    """The `Swaps` of `season` from the saved race settings and the exports. `driver`, `year`: a driver
    of another season to put in a car, whose attack and defence are that season's (known from 2019)."""
    folder = _folder(root)
    read = lambda path: json.loads(Path(path).read_text(encoding="utf-8"))  # noqa: E731
    retirements, penalties, skills = (read(folder / "inputs" / f"{name}.json")
                                      for name in ("retirements", "grid-penalties", "driver-skills"))
    ended = all(season != sealed for sealed, _ in SEALED)
    inputs = read(folder / "inputs" / ("season-end" if ended else "") / f"swap-{season}.json")
    if inputs["as_of_event"][:4] != str(season):
        raise ValueError(f"the inputs of {season} know races up to {inputs['as_of_event']}")
    rules = replay_rules.load(folder / "rules" / f"{season}.pkl")
    if year is not None and year != season:
        inputs = with_guest(inputs, skills, driver, year)
        saved = folder / "rules" / f"{year}.pkl"
        if saved.is_file():
            traits = replay_rules.load(saved).traits
            if driver in traits:
                rules.traits = {**rules.traits, f"{driver}@{year}": traits[driver]}
    return Swaps(rules, inputs, retirements["rows"], penalties["rows"],
                 None, {"code": _code(), "retirements": retirements["fingerprint"],
                        "grid_penalties": penalties["fingerprint"], "driver_skills": skills["fingerprint"]}, draws, seed)
