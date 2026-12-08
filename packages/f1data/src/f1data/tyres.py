"""Pirelli's dry compounds per Grand Prix: `config/tyres/compounds.csv` and the tyre each
compound name stood for (`config/tyres/compound-specs.csv`).

    f1data tyres check     compare every row from 2022 with the FIA's nomination documents
    f1data tyres update    add the events that have an FIA nomination and no row yet

A race's hard, medium and soft are labels for three compounds Pirelli nominates from its
range. From 2022 the FIA publishes the nomination before each race ("Pirelli Preview" event
notes, parsed by `f1data fia extract` into `tyre_nominations.parquet`); `update` appends a
row per new event from the last such document published before the race, with the
document as its source. Earlier rows were researched by hand (see config/tyres/SOURCES.md).
Sealed rounds are dropped by event before any nomination row is used.
"""

import argparse
import csv
import json
from pathlib import Path

import pandas as pd
import pyarrow.dataset as ds

CONFIG = Path(__file__).parent / "config" / "tyres"
COMPOUNDS = CONFIG / "compounds.csv"
SPECS = CONFIG / "compound-specs.csv"
COLUMNS = ["event_key", "season", "round", "event_name", "hard", "medium", "soft", "source"]
# rounds no process may read until the owner's sealed check opens them
SEALED = {"2026-21", "2026-22", "2026-23"}
# FIA document names that differ from the event's name, in seasons with sealed rounds (where a document is never
# placed by date): (season, FIA event name) -> event key. Never a sealed round.
ALIASES = {(2026, "Barcelona-Catalunya Grand Prix"): "2026-07"}
assert not set(ALIASES.values()) & SEALED


def _norm(name):
    return "".join(ch for ch in str(name).lower() if ch.isalnum())


def events(root):
    """Championship events with their race start (UTC), without testing and sealed rounds."""
    ev = pd.read_parquet(Path(root) / "reference" / "events.parquet")
    ev = ev[~ev.is_testing.astype(bool)].copy()
    ev["start"] = pd.to_datetime(ev.race_date.astype(str) + "T" + ev.race_time_utc.astype(str).str.rstrip("Z"),
                                 utc=True)
    return ev[~ev.event_key.isin(SEALED)]


def nominations(root, ev=None):
    """One row per event from the FIA nomination documents: the last document published
    before the race. A document is placed by its event name, else (FIA and FastF1 name some
    events differently: Mexican / Mexico City) by the first race of its season starting
    after its publication. Each document's event is resolved from its identity columns
    (season, event, number, publication) BEFORE any compound value is read: a document named
    like a sealed round is never read, and in a season with sealed rounds a document whose
    name matches no open event is left unresolved (an alias such as "Las Vegas GP" could be a
    sealed round; the date would place it on an open one). Unresolved documents are listed
    in `attrs["unresolved"]`."""
    ev = events(root) if ev is None else ev
    path = Path(root) / "external" / "fia" / "tables" / "tyre_nominations.parquet"
    columns = COLUMNS + ["doc_number", "title", "published_utc", "url"]
    if not path.is_file():
        return pd.DataFrame(columns=columns)
    full = pd.read_parquet(Path(root) / "reference" / "events.parquet")
    sealed_names = {(int(s), _norm(n)) for s, n in zip(full[full.event_key.isin(SEALED)].season,
                                                         full[full.event_key.isin(SEALED)].event_name)}
    sealed_seasons = {int(k.split("-")[0]) for k in SEALED}      # from SEALED itself, not the calendar's rows
    dataset = ds.dataset(path)
    ident = ["season", "event", "doc_number", "published_utc"]
    ids = dataset.to_table(columns=ident).to_pandas()
    if ids.empty:
        return pd.DataFrame(columns=columns)
    ids["season"] = ids.season.astype(int)
    by_name = {(r.season, _norm(r.event_name)): r.event_key for r in ev.itertuples()}
    by_name.update({(s, _norm(n)): k for (s, n), k in ALIASES.items() if k in set(ev.event_key)})

    def by_date(season, when):
        later = ev[(ev.season == season) & (ev.start >= when)].sort_values("start")
        return later.event_key.iloc[0] if len(later) else None

    keys, unresolved = [], []
    for r in ids.itertuples():
        name = (r.season, _norm(r.event))
        if name in sealed_names:
            keys.append(None)                               # a sealed round's document: never read
        elif name in by_name:
            keys.append(by_name[name])
        elif r.season in sealed_seasons:
            keys.append(None)                               # ambiguous in a sealed season: not placed by date
            unresolved.append((int(r.season), str(r.event), r.doc_number))
        else:
            keys.append(by_date(r.season, pd.to_datetime(r.published_utc, utc=True)))
    ids["event_key"] = keys
    ids = ids.dropna(subset=["event_key"])
    ids = ids[~ids.event_key.isin(SEALED)]
    if ids.empty:
        out = pd.DataFrame(columns=columns)
        out.attrs["unresolved"] = unresolved
        return out
    # only the resolved documents' rows are read, by their identity
    def same(column, value):
        if pd.isna(value):
            return ds.field(column).is_null()
        return ds.field(column) == (value.item() if hasattr(value, "item") else value)
    keep = None
    for r in ids[ident].itertuples(index=False):
        one = (same("season", r.season) & same("event", r.event) & same("doc_number", r.doc_number)
               & same("published_utc", r.published_utc))
        keep = one if keep is None else keep | one
    docs = dataset.to_table(filter=keep).to_pandas()
    docs["season"] = docs.season.astype(int)
    docs = docs.merge(ids[ident + ["event_key"]], on=ident, how="inner", validate="many_to_one")
    docs["published"] = pd.to_datetime(docs.published_utc, utc=True)
    docs = docs.dropna(subset=["event_key"])
    docs = docs[~docs.event_key.isin(SEALED)]
    start = dict(zip(ev.event_key, ev.start))
    docs = docs[docs.published < docs.event_key.map(start)]
    last = docs.sort_values("published").groupby("event_key").tail(1)
    info = ev.set_index("event_key")
    out = pd.DataFrame({
        "event_key": last.event_key,
        "season": last.season,
        "round": [int(info.loc[k, "round"]) for k in last.event_key],
        "event_name": [info.loc[k, "event_name"] for k in last.event_key],
        "hard": last.hard, "medium": last.medium, "soft": last.soft,
        "source": [f"FIA {e} document {d}: {t}, published {p[:10]}" for e, d, t, p in
                   zip(last.event, last.doc_number, last.title, last.published_utc)],
        "doc_number": last.doc_number, "title": last.title, "published_utc": last.published_utc, "url": last.url,
    })
    out = out.sort_values("event_key").reset_index(drop=True)
    out.attrs["unresolved"] = unresolved
    return out


def table(path=COMPOUNDS):
    return pd.read_csv(path, dtype={"event_key": str})


def check(root, path=COMPOUNDS):
    """Rows from 2022 compared with the FIA documents: (agree, differ, no_document)."""
    rows = table(path)
    fia = nominations(root).set_index("event_key")
    agree, differ, missing = [], [], []
    for r in rows[rows.season >= 2022].itertuples():
        if r.event_key not in fia.index:
            missing.append(r.event_key)
            continue
        f = fia.loc[r.event_key]
        same = (r.hard, r.medium, r.soft) == (f.hard, f.medium, f.soft)
        (agree if same else differ).append(r.event_key)
    return agree, differ, missing


def update(root, path=COMPOUNDS, only=None):
    """Append a row for every event (or every event in `only`) that has an FIA nomination
    and no row yet; existing rows are never changed. Returns the added event keys."""
    rows = table(path)
    fia = nominations(root)
    new = fia[~fia.event_key.isin(set(rows.event_key))]
    if only:
        new = new[new.event_key.isin(set(only))]
    if new.empty:
        return []
    merged = pd.concat([rows, new[COLUMNS]], ignore_index=True).sort_values("event_key")
    with open(path, "w", newline="", encoding="utf-8") as f:
        merged[COLUMNS].to_csv(f, index=False, lineterminator="\n")
    return list(new.event_key)


def specs(path=SPECS):
    """(season, compound) -> the tyre specification that compound name stood for."""
    with open(path, newline="", encoding="utf-8") as f:
        return {(int(r["season"]), r["compound"]): r["spec"] for r in csv.DictReader(f)}


def register(commands, common):
    parser = commands.add_parser("tyres", parents=[common], help="Pirelli compounds per Grand Prix",
                                 description=__doc__.splitlines()[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    parser.add_argument("command", choices=["check", "update"])
    parser.add_argument("--events", nargs="+", metavar="KEY", help="update: only these events (e.g. 2027-01)")
    parser.set_defaults(handler=run)


def run(args):
    if args.command == "check":
        agree, differ, missing = check(args.data_root)
        print(json.dumps({"agree": len(agree), "differ": differ, "no_fia_document": missing}, indent=2), flush=True)
        return 1 if differ else 0
    added = update(args.data_root, only=args.events)
    print(json.dumps({"added": added}), flush=True)
    return 0
