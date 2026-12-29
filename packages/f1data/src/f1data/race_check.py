"""`f1data race check EVENT`: what one race weekend still lacks, source by source.

A race should hold whatever the last races of its kind hold: everything that all but one of the last NORMAL
weekends with the same sessions have, in the main archive, is expected of this one. The report has three lists:

  missing    not downloaded or not extracted; `f1data race download EVENT` brings it
  by hand    pages the FIA publishes as pictures (config/fia-corrections.json holds what they say), and once a season
             which tyre each of Pirelli's compounds is (config/tyres/compound-specs.csv)
  problems   documents that are listed but not downloaded, and documents a parser could not read

It names things, never what they say or how many there are. A document's title can tell what happened ("Car 1 -
causing a collision"), so documents of a sealed round go by their number only. Sealed rounds are checked with
`--data-root` the folder that holds them and `--like` the archive to compare with.
"""
import csv
import json
import unicodedata
from collections import Counter
from pathlib import Path

import pandas as pd

from . import circuits, sealed
from .fia import DOWNLOAD_CATEGORIES
from .race import CLASSIFIED
from .tyres import ALIASES, COMPOUNDS, specs

CONFIG = Path(__file__).parent / "config"
NORMAL = 5
FACTS = {"Pirelli compounds": (COMPOUNDS, "event_key"), "race length": (circuits.DISTANCES, "event"),
         "circuit facts": (CONFIG / "history" / "circuit-facts.csv", "event_key")}
# tables a quiet weekend has no row in (no collision, no grid penalty, no team without an update, no engine list at a
# season's start): missing only where the reader never looked for them
SOMETIMES = ("collision_decisions", "grid_penalties", "grid_penalty_reasons", "car_updates_none", "pu_usage")
PICTURE = "scanned image"


def _plain(name):
    return "".join(c for c in unicodedata.normalize("NFKD", str(name).lower()) if c.isalnum())


def _json(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def _table(path):
    return pd.read_parquet(path) if path.is_file() else pd.DataFrame()


class Holdings:
    """What a data root holds of any weekend, as names."""

    def __init__(self, root):
        self.root, self._schedules, self._indexes = Path(root), {}, {}
        external = self.root / "external"
        self.jolpica = {p.stem: _table(p) for p in sorted((external / "jolpica" / "tables").glob("*.parquet"))}
        self.weather = {n: _table(external / "open-meteo" / "tables" / f"{n}.parquet")
                        for n in ("observed_hourly", "forecast_runs_hourly")}
        self.fia = {p.stem: _table(p) for p in sorted((external / "fia" / "tables").glob("*.parquet"))}
        self.f1db = {p.stem: _table(p) for p in sorted((external / "f1db" / "tables").glob("*.parquet"))}
        self.files = _json(external / "fia" / "manifest.json", {}).get("files", {})
        report = _json(external / "fia" / "tables" / "extract-problems.json", {})
        self.trouble, self.looked_for = report.get("problems", []), set(report.get("tables", []))

    def schedule(self, season):
        if season not in self._schedules:
            frame = pd.read_parquet(self.root / "schedules" / f"{season}.parquet")
            self._schedules[season] = frame[frame.RoundNumber >= 1].set_index("RoundNumber")
        return self._schedules[season]

    def sessions(self, season, round_):
        row = self.schedule(season).loc[round_]
        return tuple(str(row[f"Session{slot}"]) for slot in range(1, 6))

    def _is(self, season, round_, fia_name):
        alias = ALIASES.get((season, fia_name))
        return alias == f"{season}-{round_:02d}" or _plain(fia_name) == _plain(self.schedule(season).loc[round_].EventName)

    def _documents(self, season, round_):
        if season not in self._indexes:
            self._indexes[season] = _json(self.root / "external" / "fia" / "index" / f"{season}.json", {}).get("documents", [])
        return [d for d in self._indexes[season] if self._is(season, round_, d["event"])]

    def _of(self, frame, season, round_):
        if frame.empty or "season" not in frame:
            return False
        frame = frame[frame.season.astype(int) == season]
        if "round" in frame:
            return bool((frame["round"].astype(int) == round_).any())
        return "event" in frame and any(self._is(season, round_, name) for name in frame.event.unique())

    def items(self, season, round_):
        """The names of everything held of the weekend."""
        out = set()
        for slot, name in enumerate(self.sessions(season, round_), 1):
            folder = self.root / "sessions" / str(season) / f"{season}-{round_:02d}-{slot}"
            manifest = _json(folder / "manifest.json", {})
            if manifest.get("status") == "complete":
                out.add(f"FastF1: {name}")
            if manifest.get("telemetry"):
                out.add(f"FastF1: {name}, telemetry")
            out |= {f"FastF1: {name}, {Path(f).stem.replace('_', ' ')}" for f in manifest.get("files", {})
                    if f.startswith("normalized/")}
            results = folder / "normalized" / "results.parquet"
            if name in CLASSIFIED and results.is_file():      # fetched before the classification was out: no driver names
                named = pd.read_parquet(results, columns=["DriverId"]).DriverId.fillna("")
                if len(named) and (named != "").any():
                    out.add(f"FastF1: {name}, official classification")
        for source, tables in (("Jolpica", self.jolpica), ("Open-Meteo", self.weather), ("FIA table", self.fia),
                               ("F1DB", self.f1db)):
            out |= {f"{source}: {name.replace('_', ' ')}" for name, frame in tables.items()
                    if name in SOMETIMES or self._of(frame, season, round_)}
        out |= {f"FIA table: {name.replace('_', ' ')}" for name in SOMETIMES if name in self.looked_for}
        out |= {f"FIA documents: {d['category']}" for d in self._documents(season, round_) if d["category"] in DOWNLOAD_CATEGORIES}
        key = f"{season}-{round_:02d}"
        for name, (path, column) in FACTS.items():
            with path.open(encoding="utf-8") as handle:
                if any(row[column] == key for row in csv.DictReader(handle)):
                    out.add(f"facts: {name}")
        with (CONFIG / "retirements" / "retirements.csv").open(encoding="utf-8") as handle:
            if any((int(r["season"]), int(r["round"])) == (season, round_) for r in csv.DictReader(handle)):
                out.add("facts: retirement causes")
        return out

    def problems(self, season, round_):
        """(documents listed and not downloaded, documents a parser could not read, pages that are pictures)."""
        have = {f["url"] for f in self.files.values()}
        closed = sealed.is_sealed(f"{season}-{round_:02d}")
        absent = [("" if closed else f"{d['category']}: {d['title']}, ") + f"document {d['doc_number']}" for d in self._documents(season, round_)
                  if d["category"] in DOWNLOAD_CATEGORIES and d["url"] not in have]
        mine = {name for name, f in self.files.items() if f["season"] == season and self._is(season, round_, f["event"])}
        unread, pictures = [], []
        for p in self.trouble:
            if p.get("file") in mine:
                name = Path(p["file"]).name
                line = f"{p['kind']}: " + ("-".join(name.split("-")[:2]) if closed else name) + (f", page {p['page']}" if p.get("page") else "") + \
                    (f" ({p['team']})" if p.get("team") else "")
                (pictures if PICTURE in p["error"] else unread).append(line)
        return absent, unread, pictures


def normal(like, season, round_, sessions):
    """What the last NORMAL weekends with the same sessions hold in the archive `like`."""
    found, year, number = [], season, round_
    while len(found) < NORMAL and year >= 2022:
        for r in sorted(like.schedule(year).index, reverse=True):
            if (year, r) < (season, number) and len(found) < NORMAL and like.sessions(year, r) == sessions \
                    and "FastF1: Race" in (items := like.items(year, r)):
                found.append(items)
        year -= 1
    held = Counter(item for items in found for item in items)
    return {item for item, n in held.items() if n >= len(found) - 1}


def check(root, season, round_, like):
    """{missing, by_hand, problems}: lists of names, all empty for a complete weekend."""
    here = Holdings(root)
    like = here if Path(like).resolve() == Path(root).resolve() else Holdings(like)
    lacking = sorted(normal(like, season, round_, here.sessions(season, round_)) - here.items(season, round_))
    absent, unread, pictures = here.problems(season, round_)
    by_hand = [f"picture to read: {p}" for p in pictures]
    if not any(year == season for year, _ in specs()):
        by_hand.append(f"which tyre each compound of {season} is: rows in config/tyres/compound-specs.csv")
    return {"missing": lacking, "by_hand": by_hand,
            "problems": [f"not downloaded: {a}" for a in absent] + [f"not read: {u}" for u in unread]}


def run(args):
    from .paths import default_data_root
    from .race import parse_event
    try:
        season, round_ = parse_event(args.event)
    except ValueError as error:
        args.parser.error(str(error))
    result = check(args.data_root, season, round_, args.like or default_data_root())
    for name, title in (("missing", "Missing"), ("by_hand", "To do by hand"), ("problems", "Problems")):
        print(f"{title}: " + ("nothing" if not result[name] else ""), flush=True)
        for line in result[name]:
            print(f"  {line}", flush=True)
    return 1 if any(result.values()) else 0
