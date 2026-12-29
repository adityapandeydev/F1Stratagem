"""Driver battles: each driver's attack and defence in wheel-to-wheel fights, learned
from official timing of earlier races.

An opportunity: at an official checkpoint (the timing line, S1, S2), two cars crossing
consecutively on the same lap, the follower within BATTLE_GAP, both on green non-pit
laps (lap 2 on), with official times at the sector's entry and exit. Outcome: whether
the follower is ahead at the sector's exit. A car-lap without an official entry time
whose lap spans the moment makes adjacency unknown (excluded); an exact tie at the exit
is excluded.

The fit (maximum a posteriori logistic, prior N(0, PRIOR_SD^2) on every driver term):

    logit P(reversed) = gap band + pace difference + sector + attack[follower] - defence[leader]

with the pace difference each driver's median green lap in that race relative to the
race's median (% of a lap, follower - leader, capped at +-3). Drivers are identified by
the archive's stable driver_id per (session, number): a reused number never carries
another driver's traits, and a driver keeps their own on a new number. Offsets are capped
at +-CAP; a driver without history gets 0. The races: every dry race (no intermediate or
wet running) of 2019 onwards available before the cutoff.

In the race simulation the attack of the car behind and the defence of the car ahead are
added to the battle's log-odds.
"""

import hashlib

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from .track import wet_running

BATTLE_GAP = 2.5          # s: race_sim.BATTLE_GAP
PRIOR_SD, CAP = 0.3, 0.6
BANDS = [0, 0.4, 0.8, 1.5, 2.5]
FIRST_SEASON = 2019       # the first season learnt from

_OPPORTUNITIES = {}       # (session id, laps fingerprint) -> (opportunities, pace factors)


def lap_table(laps):
    """Per car-lap official times (session seconds) and flags."""
    lt = laps.assign(driver=laps.DriverNumber.astype(str)).copy()
    lt = lt[lt.LapNumber.notna()]
    lt["lap"] = lt.LapNumber.astype(int)
    ss = lambda c: lt[c].dt.total_seconds() if c in lt else np.nan  # noqa: E731
    return pd.DataFrame({"driver": lt.driver, "lap": lt.lap, "time_end": ss("Time"), "time_start": ss("LapStartTime"),
                         "s1": ss("Sector1SessionTime"), "s2": ss("Sector2SessionTime"),
                         "green": (lt.TrackStatus.astype(str) == "1").to_numpy(),
                         "pit": (lt.PitInTime.notna() | lt.PitOutTime.notna()).to_numpy()})


def session_opportunities(session_id, lt):
    """The opportunities of one race (columns session, sector, lap, leader, follower, gap_in, reversed)."""
    lt = lt.sort_values(["driver", "lap"])
    lt["prev_end"] = lt.groupby("driver").time_end.shift(1)
    cols = {0: "prev_end", 1: "s1", 2: "s2", 3: "time_end"}
    rows = []
    for k_in in (0, 1, 2):
        k_out = k_in + 1
        t_in = lt[cols[k_in]]
        # the car-laps without an entry time: from when until when each was on track
        missing = lt[t_in.isna() & lt.lap.ge(2)]
        since, until = missing.prev_end.fillna(missing.time_start).to_numpy(float), missing.time_end.to_numpy(float)
        known = lt[t_in.notna()].sort_values(cols[k_in])
        entry, leaves = known[cols[k_in]].to_numpy(float), known[cols[k_out]].to_numpy(float)
        driver, lap = known.driver.to_numpy(), known.lap.to_numpy()
        racing = known.green.to_numpy(bool) & ~known.pit.to_numpy(bool) & ~np.isnan(leaves)
        gap = np.diff(entry)
        pairs = np.flatnonzero((gap > 0) & (gap <= BATTLE_GAP) & (lap[1:] == lap[:-1]) & (lap[:-1] >= 2) & (driver[1:] != driver[:-1])
                               & racing[1:] & racing[:-1] & (leaves[1:] != leaves[:-1]))
        for i in pairs:                                  # i ahead, i + 1 behind
            if not ((since <= entry[i + 1]) & (until >= entry[i])).any():
                rows.append({"session": session_id, "sector": k_out, "lap": int(lap[i]), "leader": driver[i],
                             "follower": driver[i + 1], "gap_in": gap[i], "reversed": bool(leaves[i + 1] < leaves[i])})
    return pd.DataFrame(rows, columns=["session", "sector", "lap", "leader", "follower", "gap_in", "reversed"])


def pace_factors(session_id, lt):
    """{(session, driver number): median green lap / the race's median, as % of a lap - 100}."""
    g = lt[lt.green & ~lt.pit & (lt.lap >= 2)].assign(lap_s=lambda d: d.time_end - d.time_start)
    med = g.lap_s.median()
    return {(session_id, str(d)): 100 * (v - 1) for d, v in (g.groupby("driver").lap_s.median() / med).items()}


def _race(archive, session_id):
    """(opportunities, pace factors) of one race, or None for a wet race or one without laps.
    Cached per laps fingerprint, so a revised timing table is read again."""
    laps = archive._table(session_id, "laps")
    if laps is None or laps.empty or wet_running(laps):
        return None
    key = (session_id, hashlib.sha256(pd.util.hash_pandas_object(laps, index=False).values.tobytes()).hexdigest()[:16])
    if key not in _OPPORTUNITIES:
        lt = lap_table(laps)
        _OPPORTUNITIES[key] = (session_opportunities(session_id, lt), pace_factors(session_id, lt))
    return _OPPORTUNITIES[key]


def history_races(view):
    """The races of FIRST_SEASON onwards available strictly before the view's cutoff, in
    session order (the order the opportunities are stacked in: it fixes the fit exactly)."""
    s = view.sessions
    s = s[(s.session_type == "R") & (s.season >= FIRST_SEASON) & (s.available_at_utc < view.cutoff)]
    return sorted(s.session_id)


def fit(view, sessions=None):
    """{driver_id: (attack, defence)} and the fit's record, from the races `view` allows
    (`sessions`: those races only, for a reproduction check). Raises when the fit fails."""
    archive = view.archive
    allowed = set(history_races(view))
    races = sorted(allowed) if sessions is None else sorted(s for s in sessions if s in allowed)
    parts, pace, used = [], {}, []
    for sid in races:
        r = _race(archive, sid)
        if r is None:
            continue
        parts.append(r[0])
        pace.update(r[1])
        used.append(sid)
    record = {"races": len(used), "last_race": used[-1] if used else None}
    if not parts:
        return {}, {**record, "drivers": 0, "success": None, "message": "no history"}
    h = pd.concat(parts, ignore_index=True)
    e = archive.entrants
    ident = {(s, str(n)): d for s, n, d in zip(e.session_id, e.driver_number, e.driver_id)}
    h["f"] = [ident.get((s, str(x))) for s, x in zip(h.session, h.follower)]
    h["l"] = [ident.get((s, str(x))) for s, x in zip(h.session, h.leader)]
    h = h.dropna(subset=["f", "l"])
    h["delta"] = [pace.get((s, str(f)), np.nan) - pace.get((s, str(l)), np.nan) for s, f, l in zip(h.session, h.follower, h.leader)]
    h = h.dropna(subset=["delta"])
    drivers = sorted(set(h.f) | set(h.l))
    di = {d: i for i, d in enumerate(drivers)}
    band = np.clip(np.digitize(h.gap_in.to_numpy(), BANDS[1:-1]), 0, 3)
    X = np.column_stack([band == k for k in range(4)] + [np.clip(h.delta.to_numpy(), -3, 3)]
                        + [h.sector.to_numpy() == k for k in (2, 3)]).astype(float)
    fi, li = h.f.map(di).to_numpy(), h.l.map(di).to_numpy()
    y = h.reversed.to_numpy(float)
    nb, nd = X.shape[1], len(drivers)
    lam = 1.0 / PRIOR_SD ** 2

    def loss(theta):
        b, att, de = theta[:nb], theta[nb:nb + nd], theta[nb + nd:]
        z = X @ b + att[fi] - de[li]
        p = 1 / (1 + np.exp(-z))
        ll = np.sum(y * z - np.logaddexp(0, z))
        r = y - p
        g_b = X.T @ r
        g_a = np.bincount(fi, weights=r, minlength=nd) - lam * att
        g_d = -np.bincount(li, weights=r, minlength=nd) - lam * de
        return -(ll - 0.5 * lam * (att @ att + de @ de)), -np.concatenate([g_b, g_a, g_d])
    res = minimize(loss, np.zeros(nb + 2 * nd), jac=True, method="L-BFGS-B")
    record.update({"drivers": nd, "opportunities": int(len(y)), "success": bool(res.success), "message": str(res.message),
                   "iterations": int(res.nit), "finite": bool(np.all(np.isfinite(res.x)))})
    if not (record["finite"] and record["success"]):
        raise RuntimeError(f"driver battle fit rejected: {record}")
    att, de = res.x[nb:nb + nd], res.x[nb + nd:]
    return {d: (float(np.clip(att[i], -CAP, CAP)), float(np.clip(de[i], -CAP, CAP))) for d, i in di.items()}, record


def offsets(view, example, sessions=None):
    """(attack, defence) per entrant of `example` (its driver_ids, in its order) and the
    record kept with the forecast."""
    traits, record = fit(view, sessions)
    ids = list(example.driver_ids)
    if any(pd.isna(i) for i in ids) or len(set(ids)) != len(ids):
        raise ValueError(f"{example.event_key}: driver battles need one distinct driver_id per entrant")
    pairs = [traits.get(i, (0.0, 0.0)) for i in ids]
    attack, defence = np.array([p[0] for p in pairs]), np.array([p[1] for p in pairs])
    if not (np.all(np.isfinite(attack)) and np.all(np.isfinite(defence))):
        raise ValueError(f"{example.event_key}: non-finite driver battle offsets")
    record = {**record, "cutoff": example.cutoff_time.isoformat(), "driver_ids": ids,
              "attack": attack.tolist(), "defence": defence.tolist(),
              "without_history": [i for i in ids if i not in traits]}
    return (attack, defence), record
