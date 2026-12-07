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
    after its publication."""
    ev = events(root) if ev is None else ev
    path = Path(root) / "external" / "fia" / "tables" / "tyre_nominations.parquet"
    columns = COLUMNS + ["doc_number", "title", "published_utc", "url"]
    if not path.is_file():
        return pd.DataFrame(columns=columns)
    full = pd.read_parquet(Path(root) / "reference" / "events.parquet")
    dataset = ds.dataset(path)
    keep = ds.scalar(True)
    for season, sealed in full[full.event_key.isin(SEALED)].groupby("season"):
        # Read only the event labels to find spelling and punctuation variants.
        # Exclude their records before reading the nomination columns.
        same_year = ds.field("season") == int(season)
        names = dataset.to_table(columns=["event"], filter=same_year)["event"].unique().to_pylist()
        forbidden = {_norm(name) for name in sealed.event_name}
        variants = [name for name in names if _norm(name) in forbidden]
        if variants:
            keep = keep & ~(same_year & ds.field("event").isin(variants))
    docs = dataset.to_table(filter=keep).to_pandas()
    if docs.empty:
        return pd.DataFrame(columns=columns)
    docs["season"] = docs.season.astype(int)
    docs["published"] = pd.to_datetime(docs.published_utc, utc=True)
    by_name = {(r.season, _norm(r.event_name)): r.event_key for r in ev.itertuples()}

    def by_date(season, when):
        later = ev[(ev.season == season) & (ev.start >= when)].sort_values("start")
        return later.event_key.iloc[0] if len(later) else None

    docs["event_key"] = [by_name.get((s, _norm(e))) or by_date(s, p)
                         for s, e, p in zip(docs.season, docs.event, docs.published)]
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
    return out.sort_values("event_key").reset_index(drop=True)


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
