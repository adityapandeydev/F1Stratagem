"""A rehearsal: past weekends raced again with a set clock, on a data root of its own.

    data/rehearsal/<name>/
      REHEARSAL.json          its sources, its season, the sealed rounds opened, what is held back
      sessions/ snapshots/    links into the sources: earlier seasons, and the season's sessions known by the clock
      external/               the outside sources: tables cut off at the clock, the rest linked
      simulations/            copies of the season's settings
      reference/ forecasts/   its own

Nothing in it is newer than the clock: a session appears when its data was available, an FIA document when it was
published, results, standings, lap charts and F1DB after the race, Open-Meteo's tables once they settle. The rain
forecast of a moment is the one issued by then: for an hour N days ahead, the run made N days before it.

The first source is the archive; others (a folder that keeps sealed rounds apart) add the season's rounds the archive
lacks. A sealed round stays closed, and the clock stops before it, until `open_event` names it.
"""
import json
import os
import shutil
from pathlib import Path

import numpy as np
import pandas as pd

from f1data import openmeteo, reference, sealed
from f1data.storage import atomic_json, write_table

from . import live
from .archive import available_at

MARK = "REHEARSAL.json"
DOCUMENTS_FROM = pd.Timedelta(days=4)               # a weekend's documents, before its first session
DOCUMENTS_UNTIL = pd.Timedelta(days=21)             # and after its race: decisions that come late
LINKED = ("schedules", "catalog", "labels", "track-layouts")
GATED = ("f1db", "fia", "jolpica", "open-meteo")    # external sources cut off at the clock
KNOWN_AFTER = {"qualifying": "Q", "sprint_results": "S"}   # Jolpica's tables of a round; the others: after the race
SESSION_COLUMNS = ["session_id", "event_key", "season", "round", "session_type", "scheduled_start_utc", "last_lap_end_utc"]
SETTINGS = ("inputs", "race-settings", "rules")


def is_rehearsal(data_root):
    return (Path(data_root) / MARK).is_file()


def mark(data_root):
    if not is_rehearsal(data_root):
        raise PermissionError(f"{data_root} is not a rehearsal data root")
    return json.loads((Path(data_root) / MARK).read_text(encoding="utf-8"))


def init(data_root, sources, season):
    """A new rehearsal of `season` that reads `sources` and never writes to them."""
    data_root, sources = Path(data_root), [Path(s).resolve() for s in sources]
    if data_root.exists() and any(data_root.iterdir()):
        raise FileExistsError(f"{data_root} is not empty")
    source = sources[0]
    data_root.mkdir(parents=True, exist_ok=True)
    for folder in LINKED:
        if (source / folder).exists():
            _junction(data_root / folder, source / folder)
    for folder in sorted((source / "external").iterdir()) if (source / "external").is_dir() else ():
        if folder.is_dir() and folder.name not in GATED:
            _junction(data_root / "external" / folder.name, folder)
    for year in sorted(p for p in (source / "sessions").iterdir() if p.is_dir() and p.name.isdigit()):
        if int(year.name) < season:
            _junction(data_root / "sessions" / year.name, year)
    (data_root / "sessions" / str(season)).mkdir(parents=True, exist_ok=True)
    for folder in (source / "snapshots").iterdir() if (source / "snapshots").is_dir() else ():
        if folder.name[:4].isdigit() and int(folder.name[:4]) < season:
            _junction(data_root / "snapshots" / folder.name, folder)
    for name in SETTINGS:
        if (source / "simulations" / name).is_dir():
            shutil.copytree(source / "simulations" / name, data_root / "simulations" / name)
    model = source / "simulations" / "models" / f"{season}.pkl"
    if model.is_file():
        (data_root / "simulations" / "models").mkdir(parents=True)
        shutil.copyfile(model, data_root / "simulations" / "models" / model.name)
    for name in ("missed-sessions.json", "inventory.json"):
        if (source / name).is_file():
            shutil.copyfile(source / name, data_root / name)
    atomic_json(data_root / MARK, {"sources": [str(s) for s in sources], "season": season, "opened": [],
                                   "created_utc": pd.Timestamp.now(tz="UTC").isoformat()})


def open_event(data_root, event_key, sources=()):
    """Opens a sealed round in this rehearsal; its sessions still appear one by one, by the clock. `sources`: folders
    that hold it, when the rehearsal does not read them yet."""
    if event_key not in sealed.ROUNDS:
        raise ValueError(f"{event_key} is not sealed")
    record = mark(data_root)
    record["opened"] = sorted({*record.get("opened", []), event_key})
    record["sources"] = list(dict.fromkeys([*record["sources"], *(str(Path(s).resolve()) for s in sources)]))
    season, race = event_key[:4], f"{event_key}-{sealed.RACE_SLOT}"
    if not any((Path(s) / "sessions" / season / race).is_dir() for s in record["sources"]):
        raise FileNotFoundError(f"none of the rehearsal's sources holds {event_key}: name its folder with --source")
    atomic_json(Path(data_root) / MARK, record)


# ----------------------------------------------------------------------------- what is known by the clock
class Known:
    """What a rehearsal's sources held at `now`."""

    def __init__(self, data_root, now):
        self.root, self.now = Path(data_root), now
        self.mark = mark(data_root)
        self.season, self.sources = int(self.mark["season"]), [Path(s) for s in self.mark["sources"]]
        self.plan = live.schedule(self.root, self.season)
        self._refuse_sealed()
        frames, held = [], set()
        for source in self.sources:
            frame = self._sessions(source)
            frame = frame[~frame.event_key.isin(held)]
            held |= set(frame.event_key)
            frames.append(frame.assign(source=str(source)))
        self.sessions = pd.concat([f for f in frames if len(f)] or frames[:1], ignore_index=True)
        self.sessions["available"] = available_at(self.sessions)

    def _closed(self):
        return sealed.ROUNDS - set(self.mark.get("opened", []))

    def _refuse_sealed(self):
        for event_key in sorted(self._closed()):
            starts = self.plan[self.plan.event_key == event_key].scheduled_start_utc
            if len(starts) and self.now >= starts.min() - DOCUMENTS_FROM:
                raise PermissionError(f"{event_key} is sealed and {self.now.isoformat()} is in its weekend or after it: "
                                      f"`predictor weekend rehearsal-open {event_key}` opens it")

    def _sessions(self, source):
        table = source / "reference" / "sessions.parquet"
        if source != self.sources[0] and not self.mark.get("opened"):
            return pd.DataFrame(columns=SESSION_COLUMNS)      # nothing in it is open: not even read
        frame = pd.read_parquet(table) if table.is_file() else reference.session_rows(source)
        frame = frame[(frame.season == self.season) & ~frame.event_key.isin(self._closed())]
        return frame[SESSION_COLUMNS]

    def due(self):
        """The sessions whose data is there; one held back ("withhold": {session ID: until}) as a failed download."""
        withheld = {s for s, until in self.mark.get("withhold", {}).items() if self.now < pd.Timestamp(until)}
        return self.sessions[(self.sessions.available <= self.now) & ~self.sessions.session_id.isin(withheld)]

    def rounds(self, session_type):
        """The rounds whose session of that type is over."""
        over = self.sessions[(self.sessions.session_type == session_type) & (self.sessions.available <= self.now)]
        return set(over["round"].astype(int))

    def table(self, name, file):
        """One table of an outside source, each round from the source that holds its sessions, cut off at the clock."""
        frames = []
        for source in self.sources:
            path = source / "external" / name / "tables" / file
            if not path.is_file():
                continue
            frame = pd.read_parquet(path)
            if source != self.sources[0]:
                frame = self._added(frame, source)
            elif {"season", "round"} <= set(frame):
                frame = frame[~((frame.season.astype(int) == self.season) & frame["round"].astype(int).isin(self._elsewhere()))]
            frames.append(frame)
        frame = pd.concat([f for f in frames if len(f)] or frames[:1], ignore_index=True)
        return self._cut(name, Path(file).stem, frame)

    def _elsewhere(self):
        return set(self.sessions[self.sessions.source != str(self.sources[0])]["round"].astype(int))

    def _added(self, frame, source):
        """The rows of the rounds another source than the archive holds."""
        mine = self.sessions[self.sessions.source == str(source)]
        if "season" not in frame or mine.empty:
            return frame.iloc[:0]
        frame = frame[frame.season.astype(int) == self.season]
        if "round" in frame:
            return frame[frame["round"].astype(int).isin(set(mine["round"].astype(int)))]
        if "published_utc" not in frame:
            return frame.iloc[:0]                     # a list of the whole season: the archive's
        published, keep = pd.to_datetime(frame.published_utc, utc=True, errors="coerce"), np.zeros(len(frame), bool)
        for _, starts in self.plan[self.plan.event_key.isin(set(mine.event_key))].groupby("event_key").scheduled_start_utc:
            keep |= published.between(starts.min() - DOCUMENTS_FROM, starts.max() + DOCUMENTS_UNTIL).to_numpy()
        return frame[keep]

    def _cut(self, name, table, frame):
        if "season" not in frame:
            return frame                              # the climate of past years
        season = frame.season.astype(int)
        past, current = season < self.season, season == self.season
        if "published_utc" in frame:
            current &= pd.to_datetime(frame.published_utc, utc=True, errors="coerce") <= self.now
        elif name == "open-meteo":                    # both tables hold a weekend once its weather has settled
            last = frame.groupby([season, frame["round"].astype(int)]).time.transform("max")
            current &= last + pd.Timedelta(days=openmeteo.SETTLE_DAYS) <= self.now
        elif "round" in frame and table != "races":   # races: the calendar
            current &= frame["round"].astype(int).isin(self.rounds(KNOWN_AFTER.get(table, "R") if name == "jolpica" else "R"))
        return frame[past | current].reset_index(drop=True)

    def documents(self):
        """The FIA's lists of documents known by now: {file: content}."""
        out, published = {}, lambda d: pd.Timestamp(d["published_utc"]) <= self.now if d.get("published_utc") else False
        index, files, trouble = [], {}, []
        for source in self.sources:
            base = source / "external" / "fia"
            read = lambda p, default: json.loads(p.read_text(encoding="utf-8")) if p.is_file() else default  # noqa: E731
            extra = source != self.sources[0]
            held = read(base / "manifest.json", {}).get("files", {})
            if extra:                                 # only what the archive has not
                held = {k: v for k, v in held.items() if k not in files and int(v["season"]) == self.season}
            files |= {k: v for k, v in held.items() if int(v["season"]) < self.season
                      or int(v["season"]) == self.season and published(v)}
            index += [d for d in read(base / "index" / f"{self.season}.json", {}).get("documents", []) if published(d)]
            trouble += read(base / "tables" / "extract-problems.json", {}).get("problems", [])
        out["manifest.json"] = {"files": files}
        out[f"index/{self.season}.json"] = {"documents": list({d["url"]: d for d in index}.values())}
        out["tables/extract-problems.json"] = {"problems": [p for p in trouble if p.get("file") in files]}
        return out


def materialise(data_root, now):
    """Brings a rehearsal to its clock: links the sessions known by `now`, unlinks later ones (a clock set back) and
    cuts the outside sources off. A session folder that is no link, a changed copy put there by hand, is left alone.
    Returns how many of the season's sessions are there."""
    data_root = Path(data_root)
    known = Known(data_root, now)
    due, season = known.due(), str(known.season)
    for kind, folder in (("sessions", data_root / "sessions" / season), ("snapshots", data_root / "snapshots")):
        folder.mkdir(parents=True, exist_ok=True)
        for entry in list(os.scandir(folder)):
            if entry.name.startswith(season) and entry.name not in set(due.session_id) and _is_link(Path(entry.path)):
                _unlink(Path(entry.path))
        for session_id, source in zip(due.session_id, due.source):
            target = Path(source) / kind / (season if kind == "sessions" else "") / session_id
            if target.is_dir():
                _junction(folder / session_id, target)
    atomic_json(data_root / sealed.OPENED, {s: now.isoformat() for s in sorted(due.session_id) if sealed.is_sealed(s)})
    outside(known)
    return sum(1 for _ in (data_root / "sessions" / season).iterdir())


def outside(known):
    """Writes the outside sources as they stood at the clock."""
    for name in GATED:
        folder, files = known.root / "external" / name, {}
        tables = sorted({p.name for s in known.sources for p in (s / "external" / name / "tables").glob("*.parquet")})
        for file in tables:
            files[Path(file).stem] = write_table(known.table(name, file), folder / "tables" / file, {})
        if files:
            atomic_json(folder / "tables" / "manifest.json", {"built_at_utc": known.now.isoformat(), "files": files})
    for file, content in known.documents().items():
        (known.root / "external" / "fia" / file).parent.mkdir(parents=True, exist_ok=True)
        atomic_json(known.root / "external" / "fia" / file, content)
    source = known.sources[0] / "external" / "open-meteo" / "manifest.json"
    if source.is_file():
        shutil.copyfile(source, known.root / "external" / "open-meteo" / "manifest.json")


def rain_forecast(data_root, event_key, now):
    """Keeps the weekend's rain forecast as issued by `now`, as `f1data openmeteo capture` keeps a live one: each hour
    ahead from the run made as many whole days before it as it is away, rounded up. False without one on hand."""
    data_root, season = Path(data_root), int(event_key[:4])
    folder = data_root / "external" / "open-meteo" / "raw" / "live" / str(season) / event_key
    for path in folder.glob("*.json") if folder.is_dir() else ():
        if pd.Timestamp(path.stem) > now:
            path.unlink()                             # a clock set back
    known, frames = Known(data_root, now), []
    if event_key in known._closed():
        raise PermissionError(f"{event_key} is sealed")
    for source in known.sources:
        path = source / "external" / "open-meteo" / "tables" / "forecast_runs_hourly.parquet"
        frame = pd.read_parquet(path) if path.is_file() else pd.DataFrame(columns=["season", "round", "variable", "time"])
        frame = frame[(frame.season == season) & (frame["round"] == int(event_key[5:])) & (frame.variable == "precipitation")]
        if len(frame):
            frames.append(frame)
            break
    if not frames:
        return False
    frame = frames[0]
    frame = frame[frame.time >= now.floor("h")]
    ahead = np.ceil((frame.time - now) / pd.Timedelta(days=1)).clip(lower=0)
    frame = frame[(frame.lead_days == ahead) & frame.value.notna()].sort_values("time")
    if frame.empty:
        return False
    folder.mkdir(parents=True, exist_ok=True)
    atomic_json(folder / f"{now.strftime('%Y%m%dT%H%M%SZ')}.json", {
        "fetched_at_utc": now.isoformat(), "url": "forecast_runs_hourly",
        "payload": {"hourly": {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in frame.time],
                               "precipitation": [float(v) for v in frame.value]}}})
    return True


# ----------------------------------------------------------------------------- links
def remove(data_root):
    """Unlink a rehearsal's links (never following them) and delete its own files."""
    data_root = Path(data_root)
    if not is_rehearsal(data_root) or _is_link(data_root):
        raise PermissionError(f"{data_root} is not a rehearsal data root")
    _remove_tree(data_root)


def _junction(link, target):
    link, target = Path(link), Path(target)
    if link.exists() or link.is_symlink():
        return
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


def _remove_tree(folder):
    """Delete `folder`: a link (junction or symlink) inside is unlinked, never entered,
    so the source archive a rehearsal links is not touched."""
    for entry in os.scandir(folder):
        path = Path(entry.path)
        if _is_link(path):
            _unlink(path)
        elif entry.is_dir(follow_symlinks=False):
            _remove_tree(path)
        else:
            path.unlink()
    os.rmdir(folder)


def _unlink(link):
    """Remove a junction or symlink itself, never its target."""
    if os.name == "nt" and not Path(link).is_symlink():
        os.rmdir(link)                          # a junction: removes the link, not the folder it points to
    else:
        Path(link).unlink()


def _is_link(path):
    """A symlink or a Windows junction (a reparse point)."""
    try:
        if Path(path).is_symlink():
            return True
        return bool(getattr(os.lstat(path), "st_file_attributes", 0) & 0x400)   # FILE_ATTRIBUTE_REPARSE_POINT
    except OSError:
        return False
