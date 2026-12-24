"""Points and final tables of simulated seasons.

One row per simulated season throughout: `race_points` turns the simulated finishing places of
one session into points, `final_tables` adds a season up on the standings it started from, with
ties decided by countback (more wins, then more second places, ...; Grands Prix only).
"""
import numpy as np
import pandas as pd

from .championship import points


def draw_fastest(final, classified, table, rng):
    """The driver with the fastest lap of each simulated race (draws x entrants, one True a row):
    a classified car, picked by `table`, the chance of the fastest lap at each finishing place."""
    draws, size = final.shape
    fastest = np.zeros((draws, size), dtype=bool)
    weight = np.where(classified, table[np.clip(final, 0, len(table) - 1)], 0.0)
    total = weight.sum(axis=1, keepdims=True)
    pick = (rng.random((draws, 1)) * total > np.cumsum(weight, axis=1)).sum(axis=1)
    fastest[np.arange(draws), np.minimum(pick, size - 1)] = total[:, 0] > 0
    return fastest


def race_points(season, kind, final, classified, fastest, share=1.0):
    """(points, place counted): draws x entrants; the place is 0 for a car not classified."""
    position = np.where(classified, final, 0)
    return points(season, kind, position.ravel(), fastest.ravel(), share).reshape(final.shape), position


def ranks(total, counts):
    """Final places (1 = champion) from points and finishes (draws x names x place, place 0 not
    counted), ties by countback; a full tie keeps the order of the names."""
    keys = [-counts[:, :, place] for place in range(1, counts.shape[2])]
    order = np.lexsort([*keys[::-1], -total], axis=-1)
    out = np.empty_like(order)
    np.put_along_axis(out, order, np.arange(1, total.shape[1] + 1)[None, :], axis=1)
    return out


def empty_standings():
    """The standings before a season's first race."""
    tables = tuple(pd.DataFrame(columns=["points", "wins", "rank"], dtype=float) for _ in range(2))
    for table in tables:
        table.attrs["finishes"] = pd.DataFrame({"key": pd.Series(dtype=object), "position": pd.Series(dtype=float)})
    return tables


def _past(table, names, places):
    """Finishes so far per name and place, from a standings table."""
    out = np.zeros((len(names), places + 1))
    finishes = table.attrs["finishes"]
    finishes = finishes[(finishes.position >= 1) & (finishes.position <= places)]
    for i, name in enumerate(names):
        np.add.at(out[i], finishes.position[finishes.key == name].astype(int), 1)
    return out


def final_tables(added, finishes, drivers, carried, teams):
    """Final tables per simulated season from the points (`added`, draws x drivers) and Grand Prix
    finishes (`finishes`, draws x drivers x place) of the simulated races on the standings `carried`
    ((drivers, constructors) of `championship.standings`; None before the first race). `teams`:
    driver -> constructor. A driver of the standings who is not in `drivers` keeps his points and
    results and adds nothing."""
    drivers_so_far, teams_so_far = empty_standings() if carried is None else carried
    draws = added.shape[0]
    absent = [d for d in drivers_so_far.index if d not in set(drivers)]
    if absent:
        added = np.hstack([added, np.zeros((draws, len(absent)))])
        finishes = np.concatenate([finishes, np.zeros((draws, len(absent), finishes.shape[2]))], axis=1)
        drivers = list(drivers) + absent
    # countback reaches the deepest finish, earlier or simulated (a field that shrinks must not
    # drop an earlier P20)
    deepest = [finishes.shape[2] - 1]
    for table in (drivers_so_far, teams_so_far):
        place = table.attrs["finishes"].position
        if len(place) and place.notna().any():
            deepest.append(int(place.max()))
    places = max(deepest)
    if places + 1 > finishes.shape[2]:
        finishes = np.concatenate([finishes, np.zeros((*finishes.shape[:2], places + 1 - finishes.shape[2]))], axis=2)
    total = drivers_so_far.points.reindex(drivers).fillna(0.0).to_numpy()[None, :] + added
    rank = ranks(total, finishes + _past(drivers_so_far, drivers, places)[None])
    # constructors: their drivers' added points on the carried table
    names = sorted(set(teams_so_far.index) | {teams.get(d) for d in drivers if teams.get(d)})
    team_total = np.tile(teams_so_far.points.reindex(names).fillna(0.0).to_numpy(), (draws, 1))
    team_counts = np.tile(_past(teams_so_far, names, places)[None], (draws, 1, 1))
    for i, driver in enumerate(drivers):
        if teams.get(driver) in names:
            t = names.index(teams[driver])
            team_total[:, t] += added[:, i]
            team_counts[:, t] += finishes[:, i]
    return {"drivers": drivers, "points": total, "rank": rank, "constructors": names,
            "constructor_points": team_total, "constructor_rank": ranks(team_total, team_counts)}
