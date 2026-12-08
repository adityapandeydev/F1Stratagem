"""Car envelope from telemetry: per team per session, the effective parameters of lapsim.Car,
fitted from dry qualifying laps under the SAME force budget the simulator spends (lapsim: grip
scales with load g + aero v^2; a friction ellipse shares it between cornering and
accelerating or braking).

Per lap (car data ~4 Hz, position data): speed, throttle, brake, DRS, x, y, z on track.lap_trace's
5 m grid, plus the lap's identity, recorded lap time and official sector times. Each lap is placed
on the session path by a continuous, monotonic projection (nearest point searched near the
previous one), which gives the reference distance, curvature and slope at every sample.

Session path: the median of the fitting laps (centreline); curvature by a local Savitzky-Golay
fit; the curvature the simulator uses is calibrated (calibrated_curvature) so that the field car
reproduces the field's observed speed profile under combined grip.

Per team-session (both drivers pooled):
- power, drag, drag_drs: OLS of a + g*slope on [1/v, -v^2 (DRS closed), -v^2 (DRS open)] over
  full-throttle, brake-off points on near-straights above 150 km/h; loss fixed at 0 (collinear);
- lat_mu, aero: OLS of the lateral acceleration at steady apexes (local speed minima of corners
  the field brakes or lifts for), divided by the lateral share left by the force needed to hold
  speed, on [g, v^2]; anchored to the field curve by pseudo-observations;
- traction_mu, brake_mu: upper envelope (90th percentile per speed bin) of the tyre force over
  the load on LOW-LATERAL samples (lateral demand below 30% of the field's limit), so cornering
  is not counted twice; the field's value where a team has too few samples.
Across sessions: ratios to the session's field median, decayed 0.8 per weekend, shrunk to 1."""
from dataclasses import fields

import numpy as np
import pandas as pd

from . import track
from .lapsim import G, Car

PARAMS = [f.name for f in fields(Car)]
OPEN = (10, 12, 14)
STRAIGHT_K = 1.0 / 800.0
MIN_SPEED_FIT = 150.0 / 3.6
CORNER_K = 1.0 / 350.0
CURVATURE_WINDOW_M = 65.0
LOW_LATERAL = 0.30
APEX_DROP = 0.05
PRIOR_SPEEDS_KMH = (80.0, 120.0, 160.0, 200.0, 240.0, 280.0)
PRIOR_SHARE = 0.25
MIN_ENVELOPE_SAMPLES = 30
# field values for what pass 1 does not fit. The lateral grip (lat_mu, aero) and the drag are fitted in pass 1 and
# never defaulted: without the data the envelope is not built (owner 2026-12-07). Braking and traction are fitted per
# team from pass 2, but a team with too few usable speed bins (braking < 3, traction < 2) keeps the FIELD value - the
# field median, or these defaults when no team fitted it - and its fit records that (diag brake_from_field /
# traction_from_field). loss is not fitted at all: fixed at 0 (collinear with the drag).
FIRST_PASS_DEFAULTS = {"traction_mu": 1.0, "brake_mu": 1.5, "loss": 0.0}


def _interp_state(frame, column, times, start):
    t = (frame.Date - start).dt.total_seconds().to_numpy()
    idx = np.clip(np.searchsorted(t, times, side="right") - 1, 0, len(t) - 1)
    return frame[column].to_numpy()[idx]


def lap_samples(view, session_id, lap):
    """One lap on the 5 m grid (distance, x, y, z, speed km/h, throttle, brake, drs_open, time) with
    attrs: driver, lap_number, lap_time (recorded), sector_times (s from the lap start); None if
    telemetry does not cover it."""
    car = view.telemetry(session_id, lap.DriverNumber, "car_data")
    pos = view.telemetry(session_id, lap.DriverNumber, "pos_data")
    if car is None or pos is None:
        return None
    start, end = lap.LapStartDate, lap.LapStartDate + lap.LapTime
    win = lambda f: f[(f.Date >= start - track.PADDING) & (f.Date <= end + track.PADDING)]
    car, pos = win(car), win(pos)
    trace = track.lap_trace(car, pos, start, end)
    if trace is None:
        return None
    car = car.drop_duplicates("Date").sort_values("Date")
    pos = pos.drop_duplicates("Date").sort_values("Date")
    t = trace.time.to_numpy()
    trace["brake"] = _interp_state(car, "Brake", t, start).astype(float) > 0.5 if "Brake" in car else False
    trace["drs_open"] = np.isin(_interp_state(car, "DRS", t, start).astype(float), OPEN) if "DRS" in car else False
    pt = (pos.Date - start).dt.total_seconds().to_numpy()
    trace["z"] = np.interp(t, pt, pos.Z.to_numpy(dtype=float)) / 10.0 if "Z" in pos else 0.0
    lap_start = (lap.Time - lap.LapTime).total_seconds()
    sectors = [getattr(lap, f"Sector{i}SessionTime", None) for i in (1, 2)]
    trace.attrs = {"driver": str(lap.DriverNumber), "lap_number": int(lap.LapNumber),
                   "lap_time": lap.LapTime.total_seconds(),
                   "sector_times": [None if pd.isna(x) else x.total_seconds() - lap_start for x in sectors]}
    return trace


def centreline(traces, step=track.STEP_M):
    """The session's driven path: each lap on a common grid of lap fractions, the median across
    laps, on a uniform grid of the median length."""
    length = float(np.median([tr.distance.iloc[-1] for tr in traces]))
    grid = np.arange(0.0, length, step)
    cols = {}
    for name in ("x", "y", "z", "speed", "throttle"):
        if all(name in tr for tr in traces):
            cols[name] = np.median([np.interp(grid / length, tr.distance / tr.distance.iloc[-1], tr[name])
                                    for tr in traces], axis=0)
    return pd.DataFrame({"distance": grid, **cols})


def project(trace, path, back_m=20.0, ahead_m=60.0):
    """Reference distance of each sample of a lap: the nearest path point searched within
    -back_m..+ahead_m of the previous one (continuous, monotonic), refined along the segment."""
    px, py = path.x.to_numpy(), path.y.to_numpy()
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    n = len(px)
    offs = np.arange(-int(back_m / step), int(ahead_m / step) + 1)
    x, y = trace.x.to_numpy(), trace.y.to_numpy()
    first = np.arange(0, max(2, int(200 / step)))                 # a lap starts near the line
    j = int(first[np.argmin(np.hypot(px[first] - x[0], py[first] - y[0]))])
    ui = j
    out = np.empty(len(x))
    for i in range(len(x)):
        if i:
            cand = (j + offs) % n
            k = int(np.argmin(np.hypot(px[cand] - x[i], py[cand] - y[i])))
            ui += int(offs[k])
            j = int(cand[k])
        nb = (j + 1) % n
        seg = np.array([px[nb] - px[j], py[nb] - py[j]])
        ll = float(seg @ seg)
        f = float(np.clip((np.array([x[i] - px[j], y[i] - py[j]]) @ seg) / ll, 0.0, 1.0)) if ll > 0 else 0.0
        out[i] = (ui + f) * step
    return np.maximum.accumulate(out)


def geometry(path, window_m=None):
    """Signed curvature (1/m) and slope (sin) along a closed path: a periodic Savitzky-Golay fit
    (cubic, window_m metres) of x(s), y(s) with analytic derivatives (the ~4 Hz position polygon
    otherwise gives curvature spikes, implied 7-11 g)."""
    from scipy.signal import savgol_filter
    window_m = CURVATURE_WINDOW_M if window_m is None else window_m
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    w = int(round(window_m / step)) | 1
    x, y = path.x.to_numpy(), path.y.to_numpy()
    d1x, d1y = (savgol_filter(q, w, 3, deriv=1, delta=step, mode="wrap") for q in (x, y))
    d2x, d2y = (savgol_filter(q, w, 3, deriv=2, delta=step, mode="wrap") for q in (x, y))
    curvature = (d1x * d2y - d1y * d2x) / np.power(d1x ** 2 + d1y ** 2, 1.5)
    slope = (np.clip(savgol_filter(path.z.to_numpy(), int(round(55 / step)) | 1, 2, deriv=1, delta=step, mode="wrap"),
                     -0.2, 0.2) if "z" in path else np.zeros(len(x)))
    return curvature, slope


def steady_apexes(path, curvature):
    """Indices of steady apexes: local minima of the path speed inside corners, at least
    APEX_DROP below the highest speed of the preceding 300 m (the field brakes or lifts there;
    flat-out kinks are not grip-limited)."""
    v = path.speed.to_numpy()
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    back = int(300 / step)
    n = len(v)
    out = []
    for i in range(n):
        if abs(curvature[i]) <= CORNER_K or not (v[i] <= v[i - 1] and v[i] <= v[(i + 1) % n]):
            continue
        before = v[np.arange(i - back, i) % n].max()
        if v[i] <= (1 - APEX_DROP) * before:
            out.append(i)
    return np.array(out, dtype=int)


# physical bounds (M1 V0, 2026-12-02: at Monza and Baku the unbounded lateral fit put all grip into
# aero, 1.77 and 0.026 1/m against ~0.0035 elsewhere, and collapsed traction and braking)
AERO = (0.0015, 0.007)
LAT_MU = (0.8, 2.5)
TRACTION_MU = (0.3, 2.5)
BRAKE_MU = (0.8, 3.5)


def _bounded_lateral(X, y, grid=60):
    """(lat_mu, aero) minimising the squared error of y = lat_mu (g + aero v^2) with aero on a grid
    within AERO and lat_mu solved in closed form, clipped to LAT_MU. X columns: [g, v^2] (rows may
    be weighted pseudo-observations, as built by fit_session)."""
    best = None
    for aero in np.linspace(*AERO, grid):
        z = X[:, 0] + aero * X[:, 1]                     # (weighted) load per row
        mu = float(np.clip((z @ y) / (z @ z), *LAT_MU))
        sse = float(np.sum((y - mu * z) ** 2))
        if best is None or sse < best[0]:
            best = (sse, mu, float(aero))
    return best[1], best[2]


def _ellipse_share(fx, cap):
    return np.sqrt(np.clip(1 - (fx / cap) ** 2, 0.02, 1.0))


def calibrated_curvature(path, curvature, slope, field):
    """The curvature the simulator uses: the field car (median lat_mu, aero, traction_mu, brake_mu,
    drag, loss) must take the observed path speed while producing the observed longitudinal
    acceleration (plus drag, losses and gradient) inside one friction ellipse. At steady apexes the
    curvature is set to that limit; elsewhere it is capped by it (never limits the field car)."""
    v = np.maximum(track._smooth(path.speed.to_numpy() / 3.6, 5), 5.0)
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    ax = v * np.gradient(v) / step
    load = G + field["aero"] * v * v
    fx = ax + field["drag"] * v * v + field["loss"] + G * slope         # tyre longitudinal force per mass
    cap = np.where(fx >= 0, field["traction_mu"] * load, field["brake_mu"] * load)
    share = _ellipse_share(np.minimum(np.abs(fx), 0.99 * cap), cap)
    k_lim = field["lat_mu"] * load * share / (v * v)
    k = np.abs(curvature)
    out = np.minimum(k, k_lim)
    apex = steady_apexes(path, curvature)
    out[apex] = k_lim[apex]
    return np.sign(curvature) * out


def _accel(trace):
    v = track._smooth(trace.speed.to_numpy() / 3.6, 3)
    t = trace.time.to_numpy()
    dt = np.gradient(t)
    return v, np.where(dt > 0, np.gradient(v) / np.where(dt > 0, dt, 1), np.nan)


def _envelope(v, y, bin_kmh, pct=90, min_n=5):
    env = pd.DataFrame({"bin": np.floor(v * 3.6 / bin_kmh), "v": v, "y": y}).groupby("bin").agg(
        v=("v", "median"), y=("y", lambda s: np.percentile(s, pct)), n=("y", "size"))
    return env[env.n >= min_n]


def fit_session(laps_by_team, path, curv, slope, field=None, lat_prior=None):
    """{team: {param: value}} absolute effective parameters for one session (None where unfitted).
    field: the field's parameters (low-lateral selection, apex share, fallbacks); None on the
    first pass (measured curvature, no anchors)."""
    rd = path.distance.to_numpy()
    apexes = steady_apexes(path, curv)
    out = {}
    for team, traces in laps_by_team.items():
        rows_p, rows_lat, rows_b, rows_t = [], [], [], []
        for tr in traces:
            d = project(tr, path)
            k = np.interp(d, rd, curv)
            sl = np.interp(d, rd, slope)
            v, a = _accel(tr)
            thr = tr.throttle.to_numpy()
            full = (thr >= track.FULL_THROTTLE) & np.roll(thr >= track.FULL_THROTTLE, 1) & np.roll(thr >= track.FULL_THROTTLE, -1)
            brk = tr.brake.to_numpy().astype(bool)
            drs = tr.drs_open.to_numpy().astype(bool)
            ok = np.isfinite(a)
            sel = ok & full & ~brk & (np.abs(k) < STRAIGHT_K) & (v > MIN_SPEED_FIT)
            rows_p.append(np.column_stack([1 / v[sel], -(v[sel] ** 2) * ~drs[sel], -(v[sel] ** 2) * drs[sel],
                                           a[sel] + G * sl[sel]]))
            for i in apexes:
                vi = float(np.interp(rd[i], d, v))
                rows_lat.append((vi, vi * vi * abs(curv[i])))
            if field is not None:
                aymax = field["lat_mu"] * (G + field["aero"] * v * v)
                low = np.abs(v * v * k) < LOW_LATERAL * aymax
                selb = ok & brk & (a < 0) & low
                selt = ok & ~brk & (thr > 20) & (a > 0) & low & (v > 60 / 3.6) & (v < 200 / 3.6)
                rows_b.append(np.column_stack([v[selb], -a[selb] - G * sl[selb]]))
                rows_t.append(np.column_stack([v[selt], a[selt] + G * sl[selt]]))
        p = np.vstack(rows_p) if rows_p else np.empty((0, 4))
        res = {k_: None for k_ in PARAMS}
        # diagnostics (never used by the physics): evidence behind each fit
        drs_col = p[:, 2] != 0 if len(p) else np.array([], bool)
        diag = {"n_power": int(len(p)), "n_power_drs_open": int(drs_col.sum()),
                "v_power_min_kmh": float(3.6 / p[:, 0].max()) if len(p) else None,
                "v_power_max_kmh": float(3.6 / p[:, 0].min()) if len(p) else None,
                "n_apex": int(len(rows_lat)), "laps": len(traces)}
        if len(p) > 50:
            coef, *_ = np.linalg.lstsq(p[:, :3], p[:, 3], rcond=None)
            res.update(power=float(coef[0]), drag=float(coef[1]), drag_drs=float(coef[2]), loss=0.0)
        lat = np.array(rows_lat)
        if len(lat) > 10:
            y = lat[:, 1].copy()
            if field is not None:                     # the lateral share left by the force holding speed
                vv = lat[:, 0]
                load = G + field["aero"] * vv * vv
                y = y / _ellipse_share(np.minimum(field["drag"] * vv * vv, 0.99 * field["traction_mu"] * load),
                                       field["traction_mu"] * load)
            X = np.column_stack([np.full(len(lat), G), lat[:, 0] ** 2])
            if lat_prior is not None:
                mu0, ae0 = lat_prior
                vp = np.array(PRIOR_SPEEDS_KMH) / 3.6
                w = np.sqrt(PRIOR_SHARE * len(lat) / len(vp))
                X = np.vstack([X, w * np.column_stack([np.full(len(vp), G), vp ** 2])])
                y = np.concatenate([y, w * mu0 * (G + ae0 * vp ** 2)])
            res.update(zip(("lat_mu", "aero"), _bounded_lateral(X, y)))
        if field is not None and res["drag"] is not None and res["aero"] is not None:
            load = lambda vv: G + res["aero"] * vv * vv
            b = np.vstack(rows_b) if rows_b else np.empty((0, 2))
            env = _envelope(b[:, 0], b[:, 1] - res["drag"] * b[:, 0] ** 2, 30) if len(b) >= MIN_ENVELOPE_SAMPLES else []
            res["brake_mu"] = float(np.clip(np.median(env.y / load(env.v)), *BRAKE_MU)) if len(env) >= 3 else field["brake_mu"]
            diag["brake_from_field"] = bool(len(env) < 3)
            t_ = np.vstack(rows_t) if rows_t else np.empty((0, 2))
            env = _envelope(t_[:, 0], t_[:, 1] + res["drag"] * t_[:, 0] ** 2, 20) if len(t_) >= MIN_ENVELOPE_SAMPLES else []
            res["traction_mu"] = float(np.clip(np.median(env.y / load(env.v)), *TRACTION_MU)) if len(env) >= 2 else field["traction_mu"]
            diag["traction_from_field"] = bool(len(env) < 2)
        diag["n_brake"] = int(sum(len(x) for x in rows_b))
        diag["n_traction"] = int(sum(len(x) for x in rows_t))
        diag["at_bound"] = [k_ for k_, (lo, hi) in (("aero", AERO), ("lat_mu", LAT_MU), ("traction_mu", TRACTION_MU),
                                                    ("brake_mu", BRAKE_MU))
                            if res.get(k_) is not None and (abs(res[k_] - lo) < 1e-9 or abs(res[k_] - hi) < 1e-9)]
        res["diag"] = diag
        out[team] = res
    return out


def car_of(fit):
    """lapsim.Car from a fit (diagnostics dropped)."""
    return Car(**{p: fit[p] for p in PARAMS})


def field_of(fits, defaults=None):
    """The field's median of each parameter over teams that have it."""
    out = {}
    for p in PARAMS:
        vals = [f[p] for f in fits.values() if f.get(p) is not None and np.isfinite(f[p])]
        out[p] = float(np.median(vals)) if vals else (defaults or {}).get(p)
    return out


def fit_two_step(laps_by_team, path):
    """(fits, calibrated curvature, slope, field). Pass 1 on the measured curvature gives the
    field's power, drag and lateral curve; pass 2 adds traction and braking on low-lateral
    samples; the curvature is calibrated to that field car; pass 3 refits every team on it, and
    pass 4 anchors each team's lateral fit to the field curve."""
    curv, slope = geometry(path)
    first = fit_session(laps_by_team, path, curv, slope)
    field = field_of(first, FIRST_PASS_DEFAULTS)
    if field["drag"] is None:
        raise ValueError("insufficient full-throttle data to calibrate the field drag")
    if field["lat_mu"] is None or field["aero"] is None:
        raise ValueError("insufficient apex data to fit the field's lateral grip")
    second = fit_session(laps_by_team, path, curv, slope, field=field)
    field = field_of(second, FIRST_PASS_DEFAULTS)
    keff = calibrated_curvature(path, curv, slope, field)
    cal = fit_session(laps_by_team, path, keff, slope, field=field)
    field_k = field_of(cal, field)
    final = fit_session(laps_by_team, path, keff, slope, field=field_k, lat_prior=(field_k["lat_mu"], field_k["aero"]))
    return final, keff, slope, field_of(final, field_k)


def drs_zones(traces, path, share=0.5):
    """Points of the path where at least `share` of the laps had DRS open (projected positions)."""
    rd = path.distance.to_numpy()
    votes = np.zeros(len(rd))
    for tr in traces:
        d = project(tr, path)
        votes += np.interp(rd, d, tr.drs_open.to_numpy().astype(float))
    return votes / len(traces) >= share


def ratios(session_fits):
    """{team: {param: ratio to the session field's median}} for one session."""
    out = {}
    for p in PARAMS:
        vals = {t: f[p] for t, f in session_fits.items() if f.get(p) is not None and np.isfinite(f[p]) and f[p] != 0}
        if len(vals) < 5:
            continue
        med = float(np.median(list(vals.values())))
        if med == 0:
            continue
        for t, v in vals.items():
            out.setdefault(t, {})[p] = v / med
    return out


def combine(history, decay=0.8, prior_weight=1.0):
    """history: [(weekends_back, {team: {param: ratio}})]. {team: {param: (ratio, spread, sessions)}}."""
    acc = {}
    for back, r in history:
        w = decay ** back
        for team, ps in r.items():
            for p, v in ps.items():
                acc.setdefault(team, {}).setdefault(p, []).append((w, v))
    out = {}
    for team, ps in acc.items():
        out[team] = {}
        for p, items in ps.items():
            w = np.array([x[0] for x in items])
            v = np.array([x[1] for x in items])
            est = float((np.sum(w * v) + prior_weight * 1.0) / (np.sum(w) + prior_weight))
            spread = float(np.sqrt(np.sum(w * (v - est) ** 2) / np.sum(w))) if len(v) > 1 else np.nan
            out[team][p] = (est, spread, len(v))
    return out


def team_car(field, team_ratios):
    """lapsim.Car for one team: the field's absolute parameters times the team's ratios."""
    return Car(**{p: field[p] * (team_ratios.get(p, (1.0,))[0]) for p in PARAMS})
