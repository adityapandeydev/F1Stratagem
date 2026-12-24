"""Circuit layouts, race distances and wet running.

`circuit_layouts.csv`: the layouts used from 2018 with their seasons; `event_distances.csv`: the
layout and scheduled laps of each reviewed race.
"""

from pathlib import Path

import pandas as pd

WET_COMPOUNDS = {"INTERMEDIATE", "WET"}
LAYOUTS_FILE = Path(__file__).resolve().parent / "circuit_layouts.csv"


def layouts():
    """Circuit layouts used in F1 from 2018: circuit, layout name, first and last
    season, events it was used at when that differs from its seasons (Bahrain's outer
    loop at the 2020 Sakhir GP), official turn count and its source."""
    table = pd.read_csv(LAYOUTS_FILE, dtype={"events": str}, keep_default_na=False)
    table["events"] = [tuple(e.split(";")) if e else () for e in table.events]
    return table


def _event_distances():
    import csv
    result = {}
    with LAYOUTS_FILE.with_name("event_distances.csv").open(encoding="utf8") as handle:
        for row in csv.DictReader(handle):
            key, layout = row["event"], row["layout"]
            metres, laps = int(row["metres"]), int(row["scheduled"])
            if key in result or "/" not in layout or not row["source"] or not 3000 <= metres <= 8000 or laps <= 0:
                raise ValueError(f"Invalid schedule for {key}")
            result[key] = (layout, laps)
    return result


_EVENT_DISTANCES = _event_distances()


def event_distance(circuit_id, season, event_key):
    """(layout, scheduled laps) of a reviewed event; None for another one."""
    item = _EVENT_DISTANCES.get(event_key)
    if item is not None and (str(season) != event_key[:4] or item[0].split("/")[0] != circuit_id):
        raise ValueError(f"Schedule identity mismatch for {event_key}")
    return item


def layout_of(circuit_id, season, event_key, table=None):
    """The layout an event ran on, as "circuit_id/layout"; None if the table has none."""
    if table is None:
        item = event_distance(circuit_id, season, event_key)
        if item is not None:
            return item[0]
    table = layouts() if table is None else table
    rows = table[(table.circuit_id == circuit_id) & (table.layout_from <= season) & (table.layout_to >= season)]
    named = rows[[event_key in events for events in rows.events]]
    rows = named if len(named) else rows[[not events for events in rows.events]]
    if len(rows) != 1:
        return None
    return f"{circuit_id}/{rows.layout.iloc[0]}"


def wet_running(laps):
    """Whether anyone ran intermediate or wet tyres in the session."""
    return "Compound" in laps and laps.Compound.fillna("").astype(str).str.upper().isin(WET_COMPOUNDS).any()
