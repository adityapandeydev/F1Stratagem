"""Circuit layouts, race distances and wet running, from f1data's tables (`f1data.circuits`)."""

from f1data import circuits

WET_COMPOUNDS = {"INTERMEDIATE", "WET"}
_EVENT_DISTANCES = circuits.race_distances()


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
    name = circuits.layout_name(circuits.layouts() if table is None else table, circuit_id, season, event_key)
    return None if name is None else f"{circuit_id}/{name}"


def wet_running(laps):
    """Whether anyone ran intermediate or wet tyres in the session."""
    return "Compound" in laps and laps.Compound.fillna("").astype(str).str.upper().isin(WET_COMPOUNDS).any()
