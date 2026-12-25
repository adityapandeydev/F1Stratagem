"""The layouts and race lengths of the circuits: hand-checked tables under config/circuits.

  layouts.csv         every layout raced on from 2018 with its seasons (`events`: the races it was used at
                      when that differs from its seasons), official turn count and its source
  race-distances.csv  every race from 2018: layout, lap length in metres, scheduled laps, source

`f1data circuits distances --seasons 2027` adds the races of a season's schedule that have no row yet: the
layout of the season, or without one the layout last raced at the circuit, with its lap length, and the laps
of the FIA's rule (the fewest that pass 305 km; 260 km in Monaco), which gives every race in the table. A
circuit that was changed needs its new layout in both tables by hand, before its row is added; a circuit
never raced at from 2018 is named, for a person to add.
"""
import csv
import math
from pathlib import Path

import pandas as pd

CONFIG = Path(__file__).parent / "config" / "circuits"
LAYOUTS, DISTANCES = CONFIG / "layouts.csv", CONFIG / "race-distances.csv"
RACE_METRES, SHORTER = 305_000, {"monaco": 260_000}


def layouts():
    """layouts.csv with `events` as tuples of event keys."""
    table = pd.read_csv(LAYOUTS, dtype={"events": str}, keep_default_na=False)
    table["events"] = [tuple(e.split(";")) if e else () for e in table.events]
    return table


def layout_name(table, circuit_id, season, event_key):
    """The one layout of `table` a circuit has at an event; None without exactly one."""
    rows = table[(table.circuit_id == circuit_id) & (table.layout_from <= season) & (table.layout_to >= season)]
    named = rows[[event_key in events for events in rows.events]]
    rows = named if len(named) else rows[[not events for events in rows.events]]
    return rows.layout.iloc[0] if len(rows) == 1 else None


def race_distances():
    """{event key: (circuit/layout, scheduled laps)} of race-distances.csv, checked."""
    out = {}
    with DISTANCES.open(encoding="utf8") as handle:
        for row in csv.DictReader(handle):
            key, layout = row["event"], row["layout"]
            metres, laps = int(row["metres"]), int(row["scheduled"])
            if key in out or "/" not in layout or not row["source"] or not 3000 <= metres <= 8000 or laps <= 0:
                raise ValueError(f"Invalid schedule for {key}")
            out[key] = (layout, laps)
    return out


def scheduled_laps(circuit_id, metres):
    return math.floor(SHORTER.get(circuit_id, RACE_METRES) / metres) + 1


def add_distances(root, seasons):
    """(rows added, races without a known layout or length) for the seasons' schedules."""
    events = pd.read_parquet(Path(root) / "reference" / "events.parquet")
    events = events[events.season.isin(seasons) & ~events.is_testing.astype(bool)].sort_values("event_key")
    have = pd.read_csv(DISTANCES)
    known, table, added, open_ = set(have.event), layouts(), [], []
    last = have.drop_duplicates("layout", keep="last").set_index("layout")
    latest = {layout.split("/")[0]: layout for layout in have.layout}
    for event in events[~events.event_key.isin(known)].itertuples():
        name = layout_name(table, event.circuit_id, event.season, event.event_key)
        layout = f"{event.circuit_id}/{name}" if name is not None else latest.get(event.circuit_id)
        if layout not in last.index:
            open_.append(f"{event.event_key} {event.event_name} ({event.circuit_id}): no layout or length known; add it to "
                         f"{LAYOUTS.name} and {DISTANCES.name}")
            continue
        metres = int(last.metres[layout])
        added.append((event.event_key, layout, metres, scheduled_laps(event.circuit_id, metres),
                      f"FIA race distance rule; lap length as in {last.event[layout]}"))
    if added:
        with DISTANCES.open("a", encoding="utf8", newline="") as handle:
            csv.writer(handle, lineterminator="\n").writerows(added)
    return added, open_


def register(commands, common):
    parser = commands.add_parser("circuits", parents=[common], help="race lengths of a season's schedule",
                                 description="Adds the races of a season's schedule to race-distances.csv")
    parser.add_argument("command", choices=["distances"])
    parser.add_argument("--seasons", nargs="+", type=int, required=True)
    parser.set_defaults(handler=run)


def run(args):
    added, open_ = add_distances(args.data_root, args.seasons)
    for row in added:
        print("ADDED", *row[:4])
    for line in open_:
        print("OPEN", line)
    return 1 if open_ else 0
