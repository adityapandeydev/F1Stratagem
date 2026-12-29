"""The two forecasts of a session: the expected conditions, and the other way round.

A session is forecast dry and in rain. The rain forecast on hand says which of the two is
expected (shown as the forecast); the other is what is likely if the weather turns out
differently. Qualifying has a model for each (models.CHAMPIONS). A race has one set of
simulated races: its rain version is that forecast, its dry version the same one made
surer of itself (`version`), because over dry races under settled rules it is too cautious. At
the cutoffs before qualifying, and in a season's first races under new rules, both versions are
the same.
"""

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from .rules import REGULATION_CHANGES, points_positions, points_table

CONDITIONS = ("dry", "wet")
DRY_STRENGTH = {"last": 0.35, "after_grid": 0.35}     # race cutoff -> strength of the dry version
UNSETTLED_RACES = 11          # races of a new-rules season before its forecasts are made surer
RAIN_MM = 0.5                 # rain expected over the session's hours from which it is "wet"
HOURS = {"Q": 2, "R": 3}      # whole hours from the one the session starts in


def strength(event_key, cutoff_label):
    """How much surer the dry version of a race is: 0 at the earlier cutoffs and in the
    first races under new rules."""
    season, round_number = int(event_key[:4]), int(event_key[5:7])
    if season in REGULATION_CHANGES and round_number <= UNSETTLED_RACES:
        return 0.0
    return DRY_STRENGTH.get(cutoff_label, 0.0)


def sharpened(position_probs, by):
    """The table to the power 1 + `by`, scaled until each entrant and each place sums to 1."""
    out = np.asarray(position_probs, dtype=float) ** (1 + by)
    for _ in range(1000):
        out = out / out.sum(axis=0)
        out = out / out.sum(axis=1, keepdims=True)
        if abs(out.sum(axis=0) - 1).max() < 1e-12:
            break
    return out


def version(forecast, condition):
    """`forecast` of a race as its version for `condition`. The dry version keeps every
    entrant's retirement chances; its win, points and outside-points chances and its
    expected points follow the places. A retirement chance is lowered only where the win
    chance leaves less than that, and nobody's points chance is above that of a paying place."""
    by = strength(forecast.event_key, forecast.cutoff_label) if condition == "dry" else 0.0
    if not by or forecast.session_type != "R":
        return forecast
    before = np.asarray(forecast.position_probs, dtype=float)
    after = sharpened(before, by)
    season = int(forecast.event_key[:4])
    outcomes, points = forecast.outcome_probs, forecast.expected_points
    if outcomes is not None:
        paying = min(points_positions(season, "R"), before.shape[1])
        ratio = lambda a, b: after[:, a:b].sum(axis=1) / np.maximum(before[:, a:b].sum(axis=1), 1e-300)
        win, scoring, outside = after[:, 0], outcomes[:, 1] * ratio(1, paying), outcomes[:, 2] * ratio(paying, None)
        retired, finished = outcomes[:, 3:].sum(axis=1), outcomes[:, 1:3].sum(axis=1)
        # a tenth of what is left (at most) stays for finishing without winning, so no outcome becomes impossible
        kept = np.minimum(retired, 1 - win - np.minimum(finished, 1 - win) / 10)
        rest, placed = 1 - win - kept, after[:, 1:paying].sum(axis=1)
        other = np.minimum(rest * scoring / np.maximum(scoring + outside, 1e-300), placed)
        outcomes = np.column_stack([win, other, rest - other,
                                    outcomes[:, 3:] * (kept / np.maximum(retired, 1e-300))[:, None]])
        if points is not None:
            paid = np.asarray(points_table(season, "R")[:paying], dtype=float)
            points = paid[0] * win + after[:, 1:paying] @ paid[1:] * other / np.maximum(placed, 1e-300)
    out = replace(forecast, position_probs=after, outcome_probs=outcomes, expected_points=points,
                  metadata={**(forecast.metadata or {}), "dry_strength": by})
    out.check()
    return out


def rain(data_root, event_key, session_type, start, now):
    """What the newest rain forecast fetched by `now` expects over the session's hours
    (`f1data openmeteo capture`: one file per fetch): {expected, rain_mm, fetched_at_utc, since}.
    Dry is expected without a forecast of every hour (rain_mm None): nine of ten sessions are.
    `since`: when the forecasts changed to what they expect now (None: they never changed), so
    that rain called off is told from rain never expected."""
    found = {"expected": "dry", "rain_mm": None, "fetched_at_utc": None, "since": None}
    folder = Path(data_root) / "external" / "open-meteo" / "raw" / "live" / event_key[:4] / event_key
    first = pd.Timestamp(start).floor("h")
    hours = [first + pd.Timedelta(hours=h) for h in range(HOURS[session_type])]
    for path in sorted(folder.glob("*.json")) if folder.is_dir() else ():       # oldest first
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
            fetched = pd.Timestamp(record["fetched_at_utc"])
            hourly = record["payload"]["hourly"]
            amounts = dict(zip(pd.to_datetime(hourly["time"], utc=True), hourly["precipitation"]))
        except (OSError, ValueError, KeyError, TypeError):
            continue
        values = [amounts.get(h) for h in hours]
        if fetched > now or any(v is None or not np.isfinite(v) for v in values):
            continue
        total = round(float(sum(values)), 2)
        expected = "wet" if total >= RAIN_MM else "dry"
        found = {"expected": expected, "rain_mm": total, "fetched_at_utc": fetched.isoformat(),
                 "since": found["since"] if expected == found["expected"] else fetched.isoformat()}
    return found
