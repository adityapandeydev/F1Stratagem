"""The values measured once a year, on the seasons before the one they serve: season_values.csv, one row a season, and the
season's rows of qualifying_form.csv. `predictor yearly-values SEASON` (yearly.py) measures and writes them.

A season after the last row is an error, never the last row carried on: `missing` names what a season lacks, and neither its
season pack nor a forecast is made before it is measured."""
from functools import lru_cache
from pathlib import Path

import pandas as pd

TABLE = Path(__file__).with_name("season_values.csv")
WHAT = {"stint_scale": "error of a race pace (stint_scale)", "wear_scale": "tyre wear (wear_scale)",
        "exit_shift": "passes after a stop (exit_shift)", "pace_spread": "spread of the race pace (pace_spread)",
        "slot_level": "retirement by starting place (slot_level)", "slot_slope": "retirement by starting place (slot_slope)"}


@lru_cache(maxsize=1)
def table():
    return pd.read_csv(TABLE, float_precision="round_trip").set_index("season").sort_index()


def columns(*names):
    """{season: the values of `names`} of the seasons that have them all."""
    rows = table()[list(names)].dropna()
    return {int(season): tuple(float(v) for v in row) for season, row in zip(rows.index, rows.to_numpy())}


def known(rows, season, what):
    """Whether `season` has a row; False before the first one. A later season than the rows have is an error."""
    if season > max(rows):
        raise ValueError(f"no {what} for {season}: run `predictor yearly-values {season}` first")
    return season >= min(rows)


def missing(season):
    """What `season` lacks of the values measured once a year, in words ([] when all are there)."""
    from .qualifying_form import MOMENTS, weights
    row = table().loc[season] if season in table().index else pd.Series(dtype=float)
    out = [what for name, what in WHAT.items() if pd.isna(row.get(name))]
    return out + [f"weights of the qualifying correction ({moment})" for moment in ("pre_weekend", *(m for _, m in MOMENTS))
                  if season not in weights().get(moment, {})]
