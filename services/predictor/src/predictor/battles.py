"""Driver battles: each driver's attack and defence in wheel-to-wheel fights, learned
from official timing of earlier races (docs/model-completion/A4, Part 4b arm E).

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
wet running) of 2019 onwards available before the cutoff (as tested; the test's catalogue
also lacked three dry races whose telemetry it could not project, 2019-08, 2020-01 and
2021-12, which official timing covers and this module uses).

In the race simulation the attack of the car behind and the defence of the car ahead are
added to the battle's log-odds (factor 1, the frozen choice of the A4 Part 4b test).
"""

import hashlib

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from .track import wet_running

BATTLE_GAP = 2.5          # s: race_sim.BATTLE_GAP
PRIOR_SD, CAP = 0.3, 0.6
BANDS = [0, 0.4, 0.8, 1.5, 2.5]
FIRST_SEASON = 2019       # the first season of the tested history (the A4 catalogue starts there)

_OPPORTUNITIES = {}       # (session id, laps fingerprint) -> (opportunities, pace factors)


def lap_table(laps):
    """Per car-lap official times (session seconds) and flags, as the A4 catalogue builds them."""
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
    rec = lt.set_index(["driver", "lap"])
    cols = {0: "prev_end", 1: "s1", 2: "s2", 3: "time_end"}
    rows = []
    for k_in in (0, 1, 2):
        k_out = k_in + 1
        x = lt[["driver", "lap", cols[k_in], cols[k_out], "green", "pit"]].rename(
            columns={cols[k_in]: "t_in", cols[k_out]: "t_out"})
        known = x[x.t_in.notna()].sort_values("t_in").reset_index(drop=True)
        missing = x[x.t_in.isna() & x.lap.ge(2)]
        for i in range(len(known) - 1):
            ahead, behind = known.iloc[i], known.iloc[i + 1]
            gap = behind.t_in - ahead.t_in
            if not (0 < gap <= BATTLE_GAP) or ahead.lap != behind.lap or ahead.lap < 2 or ahead.driver == behind.driver:
                continue
            if not (ahead.green and behind.green) or ahead.pit or behind.pit or pd.isna(ahead.t_out) or pd.isna(behind.t_out):
                continue
            unknown = False
            for m in missing.itertuples():
                r = rec.loc[(m.driver, m.lap)]
                lo = r.prev_end if pd.notna(r.prev_end) else r.time_start
                if pd.notna(lo) and pd.notna(r.time_end) and lo <= behind.t_in and r.time_end >= ahead.t_in:
                    unknown = True
                    break
            if unknown or behind.t_out == ahead.t_out:
                continue
            rows.append({"session": session_id, "sector": k_out, "lap": int(ahead.lap), "leader": ahead.driver,
                         "follower": behind.driver, "gap_in": gap, "reversed": bool(behind.t_out < ahead.t_out)})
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
    if len(set(ids)) != len(ids) or any(i is None or (isinstance(i, float) and np.isnan(i)) for i in ids):
        raise ValueError(f"{example.event_key}: driver battles need one distinct driver_id per entrant")
    pairs = [traits.get(i, (0.0, 0.0)) for i in ids]
    attack, defence = np.array([p[0] for p in pairs]), np.array([p[1] for p in pairs])
    if not (np.all(np.isfinite(attack)) and np.all(np.isfinite(defence))):
        raise ValueError(f"{example.event_key}: non-finite driver battle offsets")
    record = {**record, "cutoff": example.cutoff_time.isoformat(), "driver_ids": ids,
              "attack": attack.tolist(), "defence": defence.tolist(),
              "without_history": [i for i in ids if i not in traits]}
    return (attack, defence), record
