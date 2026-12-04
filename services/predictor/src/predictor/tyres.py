"""Pirelli's dry compounds per Grand Prix and the tyre each compound name stood for.

The data is f1data's (`f1data/config/tyres/`, one copy for every service; sources in its SOURCES.md):
- `compounds.csv`: the hard, medium and soft of every Grand Prix from 2018 (2018 to the first race of 2022
  researched by hand, then each event's FIA nomination document);
- `compound-specs.csv`: per season and compound name, the physical tyre ("spec") the name stood for, each row
  "stated" by a source or "assumed" (no change documented).

A race's soft, medium and hard are labels for three compounds Pirelli nominates from its range: the C3 can be the
hard at one track and the soft at another. A compound name can change tyre across seasons: the 2022 C1 and the
2023 C0 are one tyre, the 2023 C1 another, the 2025 C1, C2 and C6 are new, and every 2026 compound is a new narrower
tyre. `spec` follows the tyre, not the name; its prefix is the tyre generation ("2018", "13in", "18in", "2026")."""
import functools
from pathlib import Path

import pandas as pd

RANGE_2018 = ("superhard", "hard", "medium", "soft", "supersoft", "ultrasoft", "hypersoft")
LABELS = ("HARD", "MEDIUM", "SOFT")


def _folder():
    import f1data
    return Path(f1data.__file__).resolve().parent / "config" / "tyres"


@functools.lru_cache(maxsize=1)
def compounds():
    """The nominations: event_key, season, round, event_name, hard, medium, soft, source."""
    return pd.read_csv(_folder() / "compounds.csv")


@functools.lru_cache(maxsize=1)
def specs():
    """{(season, compound name): spec} from compound-specs.csv."""
    table = pd.read_csv(_folder() / "compound-specs.csv")
    return {(int(r.season), str(r.compound)): str(r.spec) for r in table.itertuples()}


def softness(name):
    """Place in the range, 0 = hardest (C0 is 0, C1 1 ...; 2018 names 0-6)."""
    name = str(name)
    return RANGE_2018.index(name) if name in RANGE_2018 else int(name[1:])


def spec(season, name):
    """The physical tyre a compound name stood for in `season` (compound-specs.csv); a name the table does not list
    for that season is refused rather than guessed."""
    key = (int(season), str(name))
    if key not in specs():
        raise KeyError(f"compound-specs.csv has no {name} for {season}")
    return specs()[key]


def generation(season, name):
    """The tyre generation of a compound name in `season`: the prefix of its spec."""
    return spec(season, name).split("-")[0]


def identity(event_key, label):
    """(generation, compound name, softness, specification) of a race's "HARD"/"MEDIUM"/"SOFT" label; None for another
    label or an event outside the table."""
    label = str(label).upper()
    table = compounds()
    row = table[table.event_key == event_key]
    if label not in LABELS or row.empty:
        return None
    row = row.iloc[0]
    name = row[label.lower()]
    season = int(row.season)
    return generation(season, name), name, softness(name), spec(season, name)
