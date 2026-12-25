"""The parts of a simulated season that its races share (`calendar_races`, `title_chances`).

The pace model's state at a cutoff splits into states that carry from event to event (car, driver,
session offsets: random walks with the fitted drift per 14 days) and the weekend effects, which
return to their prior at every event's start. A simulated season draws the carried states once from
the state's distribution at its first event, then adds each later event's drift; the weekend effects
are drawn afresh at each event. So the uncertainty about a car's strength is sampled once per season,
not averaged away over its races.
"""
import copy

import numpy as np
import pandas as pd

from .program import DAY_SCALE
from .targets import OUTCOMES

CARRIED = ("car", "driver", "offset", "driver_offset")
FRESH = ("weekend",)
SPRINT_RETIREMENT_SHARE = 1 / 3
CLASSIFIED = OUTCOMES.index("outside_points")     # outcome indices up to this one are finishers


class Scaled:
    """A retirement model whose rate is scaled (sprints): a shallow copy of the base with
    the scaled rates, so the base is never changed."""

    def __init__(self, base, share):
        self.base, self.share = base, share

    RATES = ("retire_rate", "incident_rate", "mechanical_rate")   # the plain and the detailed model's

    def apply(self, positions, example, rng):
        scaled = copy.copy(self.base)
        for name in self.RATES:
            if hasattr(self.base, name):
                setattr(scaled, name, getattr(self.base, name) * self.share)
        return scaled.apply(positions, example, rng)


def teams_at(driver_ids, lineage_ids, season, teams, last_team=None):
    """Driver id -> constructor id at a cutoff: the cutoff roster's seat (its car lineage,
    mapped through the season's teams table: season, lineage_id, constructor_id) first; the
    team of the driver's last result (`last_team`) only for a driver the roster cannot place."""
    out = {}
    table = teams[teams.season == season].drop_duplicates("lineage_id").set_index("lineage_id").constructor_id
    for driver, lineage in zip(driver_ids, lineage_ids):
        if lineage is not None and not pd.isna(lineage) and lineage in table.index:
            out[driver] = table[lineage]
        elif last_team and driver in last_team:
            out[driver] = last_team[driver]
    return out


def fastest_lap_table(results, before_season, first=2014):
    """P(fastest lap | finishing position) from Grands Prix of seasons [first, before_season)
    (Jolpica results: season, position, positionText, FastestLap_rank)."""
    r = results[(results.season >= first) & (results.season < before_season)]
    r = r[r.positionText.astype(str).str.fullmatch(r"\d+").fillna(False)]
    position = pd.to_numeric(r.position).astype(int)
    fastest = (r.FastestLap_rank.astype(str) == "1")
    counts = fastest.groupby(position).sum()
    total = position.value_counts().sort_index()
    rate = (counts.reindex(total.index, fill_value=0) + 0.5) / (total + 1.0)
    out = np.zeros(31)
    out[rate.index.to_numpy()[rate.index.to_numpy() < 31]] = rate.to_numpy()[rate.index.to_numpy() < 31]
    return out


def strength(pace, view, example):
    """The pace model's state at the example's cutoff, split into what carries from event to event
    and the weekend effects: mean, cov, the designs that read it as qualifying ("Q") and race
    ("R") pace, the drift per 14 days, which states are `fresh` at every event, and the settings."""
    pace._ensure_hyper(view, example.season)
    hyper = pace.hyper
    state, designs = pace.state_at(view, example, ("Q", "R"))
    used = np.flatnonzero(np.abs(np.vstack([designs["Q"], designs["R"]])).sum(axis=0) > 0)
    kinds = np.array([state.kind[i] for i in used])
    unknown = set(kinds) - set(CARRIED) - set(FRESH)
    if unknown:
        raise ValueError(f"state kinds the season simulator does not handle: {unknown}")
    drift = {"car": hyper.car_drift, "driver": hyper.driver_drift, "offset": hyper.offset_drift,
             "driver_offset": hyper.driver_offset_drift}
    return {"mean": state.mean[used], "cov": state.cov[np.ix_(used, used)], "kinds": kinds,
            "Q": designs["Q"][:, used], "R": designs["R"][:, used],
            "drift": np.array([drift.get(k, 0.0) for k in kinds]),
            "fresh": np.isin(kinds, FRESH), "hyper": hyper}


def strength_paths(s, days, draws, rng):
    """draws x events x states: the states of `strength` at each event, `days` after the state's
    own time (the first 0)."""
    k = len(s["mean"])
    fresh, carried = s["fresh"], ~s["fresh"]
    cov = s["cov"]
    if fresh.any() and np.abs(cov[np.ix_(fresh, carried)]).max() > 1e-9:
        raise ValueError("weekend effects are correlated with the carried states at an event's start")
    steps = np.array([day / DAY_SCALE for day in days])
    out = np.empty((draws, len(steps), k))
    for j, step in enumerate(steps):
        if j == 0:
            out[:, j] = s["mean"] + rng.standard_normal((draws, k)) @ np.linalg.cholesky(cov + 1e-12 * np.eye(k)).T
        else:
            previous = out[:, j - 1].copy()
            walk = np.sqrt(np.maximum(s["drift"] * (step - steps[j - 1]), 0.0))
            previous[:, carried] += rng.standard_normal((draws, carried.sum())) * walk[carried]
            if fresh.any():
                previous[:, fresh] = fresh_effects(s, draws, rng)
            out[:, j] = previous
    return out


def fresh_effects(s, draws, rng):
    """The weekend effects of one event (draws x fresh states)."""
    fresh = s["fresh"]
    chol = np.linalg.cholesky(s["cov"][np.ix_(fresh, fresh)] + 1e-12 * np.eye(fresh.sum()))
    return s["mean"][fresh] + rng.standard_normal((draws, fresh.sum())) @ chol.T
