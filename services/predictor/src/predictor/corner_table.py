"""Per-corner measurement table (car model v2, step 1): one row per driver, lap and corner of a dry
qualifying session, plus the lap's context and one row per straight.

Everything is measured on the RAW telemetry samples (speed channel ~4 Hz, positions interpolated at
the speed samples' times, projected onto the session's centreline), never on a resampled grid.
Every event point (braking, minimum speed, throttle pickup) keeps its bounding samples, so its
resolution (often 10-20 m at speed) stays visible. Speeds and elapsed times at FIXED track
locations relative to the apex are the robust alternative when an event point is unstable.

Corners: steady minima of the field's median path speed, at least APEX_DROP below the highest
speed of the preceding 300 m, minima closer than MERGE_M merged (chicanes keep their lowest
point). Each corner spans from the preceding speed maximum (entry) to the following one (exit).
Corner ids that are stable across sessions of a layout come from a separate catalogue stage
(`catalogue`), which matches session corners by lap fraction.

Inputs are versioned per row: the clock (targeted rule: the speed channel is re-timed by the
session's own offset tau when |tau - CLOCK_REF| > CLOCK_THRESHOLD) and the geometry (the
session's own centreline)."""
import numpy as np
import pandas as pd

from . import envelope as E
from . import track

TABLE_VERSION = "ct-v4"
CLOCK_REF, CLOCK_THRESHOLD = 0.08, 0.15
APEX_DROP, MERGE_M, BACK_M = 0.05, 40.0, 300.0
LIFT_THROTTLE, LIFT_BACK_M = 95.0, 150.0     # a corner: the field's median throttle drops below 95% within 150 m before
STRAIGHT_MIN_M, LATE_M = 300.0, (300, 200, 100, 0)
CORNER_MIN_K, CURVE_NEAR_M = 1 / 500.0, 50.0  # ... and the track turns (radius under 500 m) within 50 m of the minimum
PROMINENCE_MAX_SEP_M = 120.0                  # the prominence merge applies to minima closer than this
OFFSETS_M = (-100, -50, 0, 50, 100, 150)
MIN_WINDOW, MAX_INTERP_GAP_M = 80.0, 30.0
FEATURE_WITHIN = 1.10              # corner features for timed laps within 110% of the driver's best
PATH_LAPS = 3                      # fastest clean laps per driver for the session path
SEGMENT_MIN = {"Q": (18.0, 15.0, 12.0), "SQ": (12.0, 10.0, 8.0)}
TAUS = np.arange(-1.5, 1.5001, 0.02)


# ---------------------------------------------------------------------------------- clock

def lap_lag(car, pos, start, end):
    """tau (s) such that speed_channel(t + tau) best matches the speed implied by consecutive
    positions at t (RMS over the lap); None if too few samples."""
    car = car.drop_duplicates("Date").sort_values("Date")
    pos = pos.drop_duplicates("Date").sort_values("Date")
    if len(pos) < 2 or len(car) < 2:
        return None
    pt = (pos.Date - start).dt.total_seconds().to_numpy()
    x, y = pos.X.to_numpy(float) / 10, pos.Y.to_numpy(float) / 10
    ok = (pt > 1.0) & (pt < (end - start).total_seconds() - 1.0)
    vpos = np.hypot(np.gradient(x, pt), np.gradient(y, pt)) * 3.6
    ct = (car.Date - start).dt.total_seconds().to_numpy()
    cv = car.Speed.to_numpy(float)
    good = ok & np.isfinite(vpos) & (vpos < 400)
    if good.sum() < 100:
        return None
    err = [np.sqrt(np.mean((np.interp(pt[good] + tau, ct, cv) - vpos[good]) ** 2)) for tau in TAUS]
    return float(TAUS[int(np.argmin(err))])


def _window(frame, start, end, pad=2.0):
    return frame[(frame.Date >= start - pd.Timedelta(seconds=pad)) & (frame.Date <= end + pd.Timedelta(seconds=pad))]


def session_tau(view, sid, laps):
    """Median tau over every driver's fastest timed lap; None if none could be estimated."""
    taus = []
    for _, g in laps.groupby(laps.DriverNumber.astype(str)):
        lap = g.sort_values("LapTime").iloc[0]
        car, pos = view.telemetry(sid, lap.DriverNumber, "car_data"), view.telemetry(sid, lap.DriverNumber, "pos_data")
        if car is None or pos is None:
            continue
        s, e = lap.LapStartDate, lap.LapStartDate + lap.LapTime
        r = lap_lag(_window(car, s, e), _window(pos, s, e), s, e)
        if r is not None:
            taus.append(r)
    return float(np.median(taus)) if taus else None


def applied_shift(tau):
    return float(tau) if tau is not None and abs(tau - CLOCK_REF) > CLOCK_THRESHOLD else 0.0


class _Shifted:
    """A view whose car_data is re-timed by `shift` seconds (Date -> Date - shift)."""

    def __init__(self, view, shift):
        self._view, self._shift = view, shift

    def telemetry(self, sid, driver, kind):
        f = self._view.telemetry(sid, driver, kind)
        if f is not None and kind == "car_data" and self._shift:
            f = f.assign(Date=f.Date - pd.Timedelta(seconds=self._shift))
        return f

    def __getattr__(self, name):
        return getattr(self._view, name)


# ---------------------------------------------------------------------------------- context

def segments(status, session_type):
    """[(start, end)] session times of the qualifying segments (Q1-Q3 / SQ1-SQ3): a segment ends at
    "Finished", or at "Aborted" once its running time is within a minute of its length (a red flag
    that ended it); an earlier "Aborted" then "Started" stays inside it."""
    lengths = SEGMENT_MIN.get(session_type, SEGMENT_MIN["Q"])
    out, start, since, running = [], None, None, 0.0
    for t, x in zip(status.sort_values("Time").Time, status.sort_values("Time").Status.astype(str)):
        if len(out) >= len(lengths):
            break
        if x == "Started" and since is None:
            since = t
            start = t if start is None else start
        elif x in ("Aborted", "Finished") and since is not None:
            running += (t - since).total_seconds() / 60
            since = None
            if x == "Finished" or running >= lengths[len(out)] - 1.0:
                out.append((start, t))
                start, running = None, 0.0
    return out


def segment_of(t, segs):
    for i, (a, b) in enumerate(segs, start=1):
        if a <= t <= b + pd.Timedelta(seconds=150):       # a lap started before the flag may finish after it
            return i
    return None


def weather_at(weather, t):
    if weather is None or weather.empty or pd.isna(t):
        return {}
    i = int(np.argmin(np.abs((weather.Time - t).dt.total_seconds().to_numpy())))
    w = weather.iloc[i]
    return {c.lower(): (float(w[c]) if pd.notna(w[c]) else None)
            for c in ("AirTemp", "TrackTemp", "Humidity", "Pressure", "WindSpeed", "WindDirection", "Rainfall")
            if c in weather}


# ---------------------------------------------------------------------------------- geometry

def corners_of(path):
    """[{apex_m, entry_m, exit_m, field_min_kmh}] along the session path (see the module doc)."""
    v = track._smooth(path.speed.to_numpy(), 3)
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    n, back = len(v), int(BACK_M / step)
    thr = path.throttle.to_numpy() if "throttle" in path else np.zeros(n)
    lift = int(LIFT_BACK_M / step)
    k = np.abs(E.geometry(path)[0])
    near = int(CURVE_NEAR_M / step)
    # a corner needs the field to lift or brake before its minimum AND the track to turn there: a
    # speed loss at full throttle, or a lift to recharge on a straight (2026 energy management), is
    # a straight feature, not a corner
    mins = [i for i in range(n) if v[i] <= v[i - 1] and v[i] <= v[(i + 1) % n]
            and v[i] <= (1 - APEX_DROP) * v[np.arange(i - back, i) % n].max()
            and thr[np.arange(i - lift, i + 3) % n].min() < LIFT_THROTTLE
            and k[np.arange(i - near, i + near + 1) % n].max() >= CORNER_MIN_K]
    # one corner unless the speed between two minima climbs APEX_DROP above the higher of them
    # (prominence; 2026 exits show a second, shallower dip 60-90 m after the apex); keep the lower
    def same(i, j):
        between = np.arange(i, j + (n if j <= i else 0) + 1) % n
        sep = (j - i) % n * step
        return sep < MERGE_M or (sep < PROMINENCE_MAX_SEP_M and v[between].max() < (1 + APEX_DROP) * max(v[i], v[j]))
    merged = []
    for i in mins:
        if merged and same(merged[-1], i):
            if v[i] < v[merged[-1]]:
                merged[-1] = i
            continue
        merged.append(i)
    while len(merged) > 1 and same(merged[-1], merged[0]):
        if v[merged[0]] >= v[merged[-1]]:
            merged = merged[1:]
        else:
            merged = merged[:-1]
    out = []
    for j, a in enumerate(merged):
        prev, nxt = merged[j - 1], merged[(j + 1) % len(merged)]
        before = np.arange(prev + 1, a + (n if prev >= a else 0) + 1) % n
        after = np.arange(a, nxt + (n if nxt <= a else 0)) % n
        b = int(before[np.argmax(v[before])])
        c = int(after[np.argmax(v[after])])
        out.append({"apex_m": a * step, "entry_m": b * step, "exit_m": c * step, "field_min_kmh": float(v[a])})
    return out


def _rel(d, apex, length):
    return ((d - apex + length / 2) % length) - length / 2


# ---------------------------------------------------------------------------------- laps

def raw_lap(view, sid, lap, path):
    """Raw samples of one lap: t (s from the lap start), d (path metres), speed, throttle, brake,
    gear, drs; None if telemetry does not cover the lap."""
    car, pos = view.telemetry(sid, lap.DriverNumber, "car_data"), view.telemetry(sid, lap.DriverNumber, "pos_data")
    if car is None or pos is None:
        return None
    start, end = lap.LapStartDate, lap.LapStartDate + lap.LapTime
    car = car[(car.Date >= start) & (car.Date <= end)].drop_duplicates("Date").sort_values("Date")
    pos = _window(pos, start, end).drop_duplicates("Date").sort_values("Date")
    if len(car) < 50 or len(pos) < 50 or pos.Date.iloc[0] > start or pos.Date.iloc[-1] < end:
        return None
    t = (car.Date - start).dt.total_seconds().to_numpy()
    if np.diff(t).max() > track.MAX_GAP_S:
        return None
    pt = (pos.Date - start).dt.total_seconds().to_numpy()
    frame = pd.DataFrame({"t": t, "x": np.interp(t, pt, pos.X.to_numpy(float)) / 10.0,
                          "y": np.interp(t, pt, pos.Y.to_numpy(float)) / 10.0,
                          "speed": car.Speed.to_numpy(float), "throttle": car.Throttle.to_numpy(float),
                          "brake": car.Brake.to_numpy(float) > 0.5 if "Brake" in car else np.zeros(len(t), bool),
                          "gear": car.nGear.to_numpy(float) if "nGear" in car else np.full(len(t), np.nan),
                          "drs": np.isin(car.DRS.to_numpy(float), E.OPEN) if "DRS" in car else np.zeros(len(t), bool)})
    length = float(path.distance.iloc[-1] + (path.distance.iloc[1] - path.distance.iloc[0]))
    # validated projection (review 2026-12-02: envelope.project anchors in the path's first 200 m
    # and can stall for a whole lap): checked against the speed integral, else rejected with a reason
    du, method, why = project_lap(frame, path, length)
    if du is None:
        frame.attrs["rejected"] = why
        return frame
    frame["du"] = du                              # unwrapped (for time at distance)
    frame["d"] = frame.du % length
    frame.attrs["projection"] = method
    return frame


def _at(r, y, o):
    """(value at relative distance o by linear interpolation, distance to the nearest sample)."""
    if len(r) < 2 or o < r[0] or o > r[-1]:
        return np.nan, np.nan
    gap = float(np.min(np.abs(r - o)))
    return (float(np.interp(o, r, y)) if gap <= MAX_INTERP_GAP_M else np.nan), gap


def corner_rows(raw, corners, length):
    rows = []
    for k, c in enumerate(corners):
        a = c["apex_m"]
        r = _rel(raw.d.to_numpy(), a, length)
        b_r, c_r = _rel(c["entry_m"], a, length), _rel(c["exit_m"], a, length)
        lo, hi = min(b_r, -MIN_WINDOW), max(c_r, MIN_WINDOW)
        inw = (r >= lo - 50) & (r <= hi + 50)
        w = raw[inw].assign(r=r[inw])
        wraps = bool(np.any(np.abs(np.diff(w.t.to_numpy())) > 5.0)) if len(w) > 1 else False
        w = w.sort_values("t" if not wraps else "r")
        rr, sp = w.r.to_numpy(), w.speed.to_numpy()
        order = np.argsort(rr)
        rs, ss, ts = rr[order], sp[order], w.t.to_numpy()[order]
        row = {"corner_index": k, "apex_m": a, "apex_fraction": a / length, "entry_m": c["entry_m"],
               "exit_m": c["exit_m"], "field_min_kmh": c["field_min_kmh"], "n_samples": int(len(w)),
               "max_gap_m": float(np.max(np.diff(rs))) if len(rs) > 1 else np.nan, "wraps_line": wraps}
        # entry: top speed before the corner, then the first braking sample after it
        pre = (rs >= b_r - 60) & (rs <= 0)
        if pre.any():
            i_top = int(np.flatnonzero(pre)[np.argmax(ss[pre])])
            row["entry_top_kmh"], row["entry_top_r"] = float(ss[i_top]), float(rs[i_top])
            br = w.brake.to_numpy()[order]
            on = np.flatnonzero(br & (np.arange(len(rs)) > i_top) & (rs <= 0))
            if len(on):
                row["brake_on_r"] = float(rs[on[0]])
                row["brake_prev_r"] = float(rs[on[0] - 1]) if on[0] > 0 else np.nan
                row["braked"] = True
            else:
                row["braked"] = False
        # minimum speed (a sample) near the apex, with its neighbours
        near = (rs >= max(-80.0, b_r)) & (rs <= min(80.0, c_r))     # never into a neighbouring corner
        if near.any():
            i_min = int(np.flatnonzero(near)[np.argmin(ss[near])])
            row.update(min_kmh=float(ss[i_min]), min_r=float(rs[i_min]),
                       min_prev_r=float(rs[i_min - 1]) if i_min > 0 else np.nan,
                       min_next_r=float(rs[i_min + 1]) if i_min + 1 < len(rs) else np.nan,
                       min_gear=float(w.gear.to_numpy()[order][i_min]))
            thr = w.throttle.to_numpy()[order]
            for name, level in (("throttle_on", 20.0), ("throttle_full", track.FULL_THROTTLE)):
                idx = np.flatnonzero((np.arange(len(rs)) >= i_min) & (thr >= level) & (rs <= c_r + 50))
                if len(idx):
                    row[f"{name}_r"] = float(rs[idx[0]])
                    row[f"{name}_prev_r"] = float(rs[idx[0] - 1]) if idx[0] > 0 else np.nan
        # exit: highest speed up to the next maximum
        post = (rs >= 0) & (rs <= c_r + 30)
        if post.any():
            row["exit_top_kmh"] = float(ss[post].max())
        # fixed track locations
        for o in OFFSETS_M:
            v_, g_ = _at(rs, ss, o)
            row[f"v_at_{o:+d}"], row[f"gap_at_{o:+d}"] = v_, g_
        if not wraps:
            t_at = {o: _at(rs, ts, o)[0] for o in (-100, 0, 100)}
            row["time_in_s"] = t_at[0] - t_at[-100]
            row["time_out_s"] = t_at[100] - t_at[0]
            te, tx = _at(rs, ts, b_r)[0], _at(rs, ts, c_r)[0]
            row["time_corner_s"] = tx - te
        rows.append(row)
    return rows


def straight_rows(raw, corners, length):
    """One row per run from a corner's apex to the next corner's apex whose accelerating part
    (apex to the next corner's entry speed maximum, the field's braking point) is at least
    STRAIGHT_MIN_M: top speed (a sample), speed at 300/200/100/0 m before that braking point, and
    the gain over the last 200 m (late-straight acceleration; 2026 deployment)."""
    rows = []
    d = raw.d.to_numpy()
    for k, c in enumerate(corners):
        nxt = corners[(k + 1) % len(corners)]
        a, peak, end = c["apex_m"], nxt["entry_m"], nxt["apex_m"]
        run, span = (peak - a) % length, (end - a) % length
        if run < STRAIGHT_MIN_M:
            continue
        r = (d - a) % length
        sel = r <= span
        rr, ss = r[sel], raw.speed.to_numpy()[sel]
        order = np.argsort(rr)
        rr, ss = rr[order], ss[order]
        row = {"straight_index": k, "start_m": a, "braking_point_m": peak, "length_m": float(run),
               "n_samples": int(sel.sum()), "top_kmh": float(ss.max()) if len(ss) else np.nan,
               "drs_share": float(raw.drs.to_numpy()[sel & (r <= run)].mean()) if sel.any() else np.nan}
        for m in LATE_M:
            row[f"v_before_{m}"] = _at(rr, ss, run - m)[0] if run - m > 0 else np.nan
        row["gain_last_200"] = row["v_before_0"] - row["v_before_200"]
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------------- session

def build_session(archive, session, layout, maps=(), expected_turns=None, wet_check=True):
    """(laps, turns, events, straights, info) DataFrames of one qualifying session; info carries
    the status ("ok", or why not), the official map used (source event, fitted offset, residuals)
    and the input versions. maps: candidate official circuit maps, in order of preference (the
    event's own first, then other events of the same layout); the first that fits is used."""
    sid = session.session_id
    view = archive.view(session.available_at_utc)
    info = {"session_id": sid, "table_version": TABLE_VERSION, "layout": layout}
    laps = view.laps(sid)
    if laps is None or laps.empty:
        return None, None, None, None, {**info, "status": "no laps"}
    if wet_check and track.wet_running(laps):
        return None, None, None, None, {**info, "status": "wet"}
    timed = laps[laps.LapTime.notna() & laps.LapStartDate.notna()].copy()
    tau = session_tau(view, sid, timed)
    shift = applied_shift(tau)
    info.update(clock_tau=tau, clock_shift=shift, clock_rule=f"targeted |tau-{CLOCK_REF}|>{CLOCK_THRESHOLD}")
    sview = _Shifted(view, shift)
    # the session path: each driver's fastest clean laps
    # every clean lap (track.clean_laps' rules, which keep one lap per driver: give each lap its own key)
    keyed = timed.assign(DriverNumber=[f"lap{i}" for i in range(len(timed))])
    clean = timed.loc[track.clean_laps(keyed).index]
    best = timed.groupby(timed.DriverNumber.astype(str)).LapTime.transform("min")
    picks = timed[timed.index.isin(clean.index)].sort_values("LapTime").groupby("DriverNumber").head(PATH_LAPS)
    traces = [x for x in (E.lap_samples(sview, sid, lap) for lap in picks.itertuples()) if x is not None]
    if len(traces) < 10:
        return None, None, None, None, {**info, "status": "too few path laps"}
    path = E.centreline(traces)
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    length = float(path.distance.iloc[-1] + step)
    corners = corners_of(path)
    turns, fit = None, None
    for m in maps:
        fit = fit_map(m, path, expected_turns)
        if fit is not None and fit["accepted"]:
            turns = fit["turns"]
            break
    assign_turns(corners, turns or [], length)
    info.update(geometry="own session centreline", path_laps=len(traces), length_m=length, corners=len(corners),
                turns=len(turns) if turns else 0, map_event=fit["event_key"] if turns else None,
                map_offset_m=fit["offset_m"] if turns else None, map_residual_median_m=fit["residual_median_m"] if turns else None,
                map_residual_max_m=fit["residual_max_m"] if turns else None,
                map_tried=[m.get("event_key") for m in maps])
    # context
    ent = view.entrants(sid)
    team = dict(zip(ent.driver_number.astype(str), ent.lineage_id))
    segs = segments(archive._table(sid, "session_status"), session.session_type)
    weather = archive._table(sid, "weather")
    free = _free_laps(timed)
    lap_rows, turn_out, corner_out, straight_out = [], [], [], []
    for lap, is_best_ratio in zip(timed.itertuples(), (timed.LapTime / best).to_numpy()):
        num = str(lap.DriverNumber)
        ctx = {"session_id": sid, "event_key": session.event_key, "season": int(session.season), "layout": layout,
               "driver_number": num, "lineage_id": team.get(num), "lap_number": int(lap.LapNumber),
               "lap_time_s": lap.LapTime.total_seconds(), "ratio_to_driver_best": float(is_best_ratio),
               "segment": segment_of(lap.LapStartTime, segs) if pd.notna(lap.LapStartTime) else None,
               "compound": lap.Compound if pd.notna(lap.Compound) else None,
               "tyre_life": float(lap.TyreLife) if pd.notna(lap.TyreLife) else None,
               "fresh_tyre": bool(lap.FreshTyre) if pd.notna(lap.FreshTyre) else None,
               "track_status": str(lap.TrackStatus) if pd.notna(lap.TrackStatus) else None,
               "deleted": bool(lap.Deleted) if pd.notna(lap.Deleted) else None,
               "is_accurate": bool(lap.IsAccurate) if pd.notna(lap.IsAccurate) else None,
               "clean": bool(lap.Index in clean.index), "free_air": bool(free.get(lap.Index, False)),
               "lap_start_session_s": lap.LapStartTime.total_seconds() if pd.notna(lap.LapStartTime) else None,
               "lap_start_utc": str(lap.LapStartDate), "clock_shift_s": shift, "table_version": TABLE_VERSION,
               **{f"w_{k}": v for k, v in weather_at(weather, lap.LapStartTime).items()}}
        raw = raw_lap(sview, sid, lap, path) if is_best_ratio <= FEATURE_WITHIN else None
        if raw is not None and raw.attrs.get("rejected"):
            ctx["projection_rejected"] = raw.attrs["rejected"]
            raw = None
        elif raw is not None:
            ctx["projection"] = raw.attrs.get("projection")
        ctx["features"] = raw is not None
        if raw is not None:
            ctx["raw_samples"] = int(len(raw))
            ctx["sample_interval_s"] = float(np.median(np.diff(raw.t)))
            key = {k: ctx[k] for k in ("session_id", "driver_number", "lap_number")}
            if turns:
                tr = turn_rows(raw, turns, length, ctx["lap_time_s"])
                ctx["section_sum_s"] = float(sum(r["sec_in_s"] + r["sec_out_s"] + r["sec_straight_s"] for r in tr))
                turn_out += [{**key, **row} for row in tr]
            corner_out += [{**key, **row, "turns": c["turns"]} for row, c in zip(corner_rows(raw, corners, length), corners)]
            straight_out += [{**key, **row} for row in straight_rows(raw, corners, length)]
        lap_rows.append(ctx)
    return (pd.DataFrame(lap_rows), pd.DataFrame(turn_out), pd.DataFrame(corner_out), pd.DataFrame(straight_out),
            {**info, "status": "ok"})


def _free_laps(laps, free_s=2.0):
    """{lap index: no other car crossed the start, first or second sector line within free_s
    seconds before this lap did} (session times; a missing time is not free)."""
    t = lambda c: laps[c].dt.total_seconds()
    points = {"start": t("Time") - t("LapTime"), "s1": t("Sector1SessionTime"), "s2": t("Sector2SessionTime")}
    crossings = {"start": pd.concat([t("Time"), points["start"]]), "s1": points["s1"], "s2": points["s2"]}
    owner = {"start": pd.concat([laps.DriverNumber, laps.DriverNumber]), "s1": laps.DriverNumber, "s2": laps.DriverNumber}
    free = dict.fromkeys(laps.index, True)
    for k, mine in points.items():
        times, who = crossings[k].to_numpy(float), owner[k].astype(str).to_numpy()
        o = np.argsort(times)
        times, who = times[o], who[o]
        for i, when, me in zip(laps.index, mine.to_numpy(float), laps.DriverNumber.astype(str)):
            if not np.isfinite(when):
                free[i] = False
                continue
            lo, hi = np.searchsorted(times, when - free_s, "left"), np.searchsorted(times, when, "left")
            if np.any(who[lo:hi] != me):
                free[i] = False
    return free


def catalogue(corner_table, sessions, tolerance_m=50.0):
    """Stable corner ids per layout: session corners matched by apex lap fraction (within
    tolerance_m on the layout's median length), numbered in lap order. sessions: DataFrame with
    session_id, layout, length_m. Returns corner_table with corner_id and corner_number."""
    meta = sessions.set_index("session_id")
    ct = corner_table.drop_duplicates(["session_id", "corner_index"])[["session_id", "corner_index", "apex_fraction"]].copy()
    ct["layout"] = ct.session_id.map(meta.layout)
    ids = {}
    circ = lambda a, b: np.abs(((a - b + 0.5) % 1) - 0.5)
    for lay, g in ct.groupby("layout"):
        length = float(meta[meta.layout == lay].length_m.median())
        tol = tolerance_m / length
        # align every session to a reference session (the most common corner count, latest) by the
        # circular shift (within +-300 m) that matches the most apexes, then the smallest total distance
        counts = g.groupby("session_id").size()
        mode = counts[counts == counts.mode().max()].index.max()
        ref = g[g.session_id == mode].apex_fraction.to_numpy()
        shifts = np.arange(-300, 301, 5) / length
        g = g.copy()
        for sid, x in g.groupby("session_id"):
            f = x.apex_fraction.to_numpy()

            def score(s):
                dist = np.array([circ(fi + s, ref).min() for fi in f])
                return ((dist <= tol).sum(), -dist[dist <= tol].sum())
            best = max(shifts, key=score)
            g.loc[x.index, "apex_fraction"] = (f + best) % 1
        centres = []
        for f in sorted(g.apex_fraction):
            if not centres or min(abs(((f - c + 0.5) % 1) - 0.5) for c in centres) > tol:
                centres.append(f)
        centres.sort()
        for row in g.itertuples():
            k = int(np.argmin([abs(((row.apex_fraction - c + 0.5) % 1) - 0.5) for c in centres]))
            ids[(row.session_id, row.corner_index)] = (f"{lay}#{k + 1:02d}", k + 1)
    key = list(zip(corner_table.session_id, corner_table.corner_index))
    return corner_table.assign(corner_id=[ids.get(k, (None, None))[0] for k in key],
                               corner_number=[ids.get(k, (None, None))[1] for k in key])


# ---------------------------------------------------------------------------------- official turns

MAP_MAX_MEDIAN_M, MAP_MAX_RESIDUAL_M = 15.0, 40.0
TURN_BACK_M, TURN_AHEAD_M, FLAT_THROTTLE = 250.0, 150.0, 95.0


def fit_map(info, path, expected_turns=None, iterations=10):
    """An official circuit map (FastF1 circuit info: numbered turns in the timing frame, decimetres)
    placed on the session path: a translation fitted so each turn sits on its nearest path point
    (median of the residual vectors, iterated). {event_key, offset_m, residual_median_m,
    residual_max_m, in_sequence, accepted, turns: [{number, letter, label, turn_m, residual_m}]};
    None if the map has no turns. Accepted: as many NUMBERED turns as the layout officially has (a map of
    another layout version is refused: F1's service can return the current layout for an old
    year), median residual <= 15 m, max <= 40 m, and the turns' places around the lap rise in
    their numbered order except at the one wrap (the start line)."""
    corners = (info or {}).get("corners") or []
    if not corners:
        return None
    px, py = path.x.to_numpy(), path.y.to_numpy()
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    mx = np.array([c["x"] for c in corners]) / 10.0
    my = np.array([c["y"] for c in corners]) / 10.0
    t = np.zeros(2)
    for _ in range(iterations):
        dx = px[None, :] - (mx[:, None] + t[0])
        dy = py[None, :] - (my[:, None] + t[1])
        idx = np.argmin(dx * dx + dy * dy, axis=1)
        r = np.column_stack([px[idx] - mx - t[0], py[idx] - my - t[1]])
        t = t + np.median(r, axis=0)
    dx = px[None, :] - (mx[:, None] + t[0])
    dy = py[None, :] - (my[:, None] + t[1])
    idx = np.argmin(dx * dx + dy * dy, axis=1)
    res = np.sqrt((dx * dx + dy * dy)[np.arange(len(idx)), idx])
    at = idx * step
    drops = [j for j in range(1, len(at)) if at[j] < at[j - 1]]
    in_seq = len(drops) <= 1
    turns = [{"number": int(c["number"]), "letter": str(c.get("letter") or ""),
              "label": f"T{int(c['number'])}{c.get('letter') or ''}", "turn_m": float(a), "residual_m": float(e)}
             for c, a, e in zip(corners, at, res)]
    med, mx_ = float(np.median(res)), float(res.max())
    # the official count is of NUMBERED corners; lettered ones (Hungaroring 1A/12A, Madrid 5A/20A) are extra real turns
    count_ok = expected_turns is None or sum(1 for t in turns if not t["letter"]) == int(expected_turns)
    return {"event_key": info.get("event_key"), "offset_m": float(np.hypot(*t)), "residual_median_m": med,
            "residual_max_m": mx_, "in_sequence": in_seq,
            "count_ok": count_ok,
            "accepted": in_seq and med <= MAP_MAX_MEDIAN_M and mx_ <= MAP_MAX_RESIDUAL_M and count_ok, "turns": turns}


def assign_turns(corners, turns, length):
    """Each speed event (corners_of) gets the official turns whose markers lie between its entry
    and exit speed maxima: a chicane is one event over two turns; a dip with no turn is a
    straight-line event (turns empty)."""
    for c in corners:
        span = (c["exit_m"] - c["entry_m"]) % length
        c["turns"] = ";".join(t["label"] for t in turns if (t["turn_m"] - c["entry_m"]) % length <= span)


def turn_rows(raw, turns, length, lap_time=None):
    """One row per official turn of the lap, braked, lifted or flat. The turn's zone runs from
    halfway to the previous marker (at most 250 m before) to halfway to the next (at most 150 m
    after); positions are relative to the marker (m)."""
    rows = []
    n = len(turns)
    d = raw.d.to_numpy()
    # time at an absolute lap distance (unwrapped distance; the lap starts at 0 m, 0 s and ends at
    # length, lap_time), and the time to run forward from a to b across the line if needed
    du, tt = raw.du.to_numpy(), raw.t.to_numpy()
    T = float(lap_time) if lap_time else float(tt[-1])
    # the lap's own origin on the path (where t = 0; it may be before the path origin): the lap runs
    # over [u0, u0 + length] in unwrapped path distance
    u0 = float(du[0] - raw.speed.iloc[0] / 3.6 * tt[0])
    keep = (du > u0) & (du < u0 + length)
    du_k = np.concatenate([[u0], du[keep], [u0 + length]])
    tt_k = np.concatenate([[0.0], tt[keep], [T]])

    def t_of(x):
        return float(np.interp(u0 + ((x - u0) % length), du_k, tt_k))

    def span(a, b):
        ta, tb = t_of(a), t_of(b)
        return tb - ta if (b - a) % length == 0 or tb >= ta else (T - ta) + tb

    zones = []
    for i, t in enumerate(turns):
        m = t["turn_m"]
        gp = (m - turns[i - 1]["turn_m"]) % length if n > 1 else length
        gn = (turns[(i + 1) % n]["turn_m"] - m) % length if n > 1 else length
        zones.append((m - min(TURN_BACK_M, gp / 2), m, m + min(TURN_AHEAD_M, gn / 2)))
    for i, t in enumerate(turns):
        m = t["turn_m"]
        gap_prev = (m - turns[i - 1]["turn_m"]) % length if n > 1 else length
        gap_next = (turns[(i + 1) % n]["turn_m"] - m) % length if n > 1 else length
        lo, hi = -min(TURN_BACK_M, gap_prev / 2), min(TURN_AHEAD_M, gap_next / 2)
        r = _rel(d, m, length)
        sel = (r >= lo) & (r <= hi)
        w = raw[sel].assign(r=r[sel])
        wraps = bool(np.any(np.abs(np.diff(w.t.to_numpy())) > 5.0)) if len(w) > 1 else False
        w = w.sort_values("r")
        rs, ss, ts = w.r.to_numpy(), w.speed.to_numpy(), w.t.to_numpy()
        thr, br = w.throttle.to_numpy(), w.brake.to_numpy()
        z_lo, _, z_hi = zones[i]
        nxt_lo = zones[(i + 1) % n][0]
        row = {"turn": t["label"], "turn_number": t["number"], "turn_m": m, "map_residual_m": t["residual_m"],
               "zone_lo_r": lo, "zone_hi_r": hi, "n_samples": int(len(w)),
               # sections that tile the lap: entry half, exit half, then the straight to the next zone
               "sec_in_s": span(z_lo, m), "sec_out_s": span(m, z_hi),
               "sec_straight_s": span(z_hi, nxt_lo) if (nxt_lo - z_hi) % length < length - 1 else 0.0,
               "sec_in_m": m - z_lo, "sec_out_m": z_hi - m, "sec_straight_m": (nxt_lo - z_hi) % length if (nxt_lo - z_hi) % length < length - 1 else 0.0,
               "max_gap_m": float(np.max(np.diff(rs))) if len(rs) > 1 else np.nan, "wraps_line": wraps}
        if len(w) >= 2:
            near = (rs >= -150) & (rs <= 50)
            row["braked"] = bool(br[near].any()) if near.any() else None
            row["min_throttle"] = float(thr[near].min()) if near.any() else np.nan
            row["flat"] = bool(not row["braked"] and row["min_throttle"] >= FLAT_THROTTLE) if near.any() else None
            pre = rs <= 0
            if pre.any():
                i_top = int(np.flatnonzero(pre)[np.argmax(ss[pre])])
                row["entry_top_kmh"], row["entry_top_r"] = float(ss[i_top]), float(rs[i_top])
                on = np.flatnonzero(br & (np.arange(len(rs)) > i_top) & pre)
                if len(on):
                    row["brake_on_r"] = float(rs[on[0]])
                    row["brake_prev_r"] = float(rs[on[0] - 1])
            i_min = int(np.argmin(ss))
            row.update(min_kmh=float(ss[i_min]), min_r=float(rs[i_min]),
                       min_prev_r=float(rs[i_min - 1]) if i_min > 0 else np.nan,
                       min_next_r=float(rs[i_min + 1]) if i_min + 1 < len(rs) else np.nan,
                       min_gear=float(w.gear.to_numpy()[i_min]))
            for name, level in (("throttle_on", 20.0), ("throttle_full", track.FULL_THROTTLE)):
                idx = np.flatnonzero((np.arange(len(rs)) >= i_min) & (thr >= level))
                if len(idx):
                    row[f"{name}_r"] = float(rs[idx[0]])
                    row[f"{name}_prev_r"] = float(rs[idx[0] - 1]) if idx[0] > 0 else np.nan
            row["exit_top_kmh"] = float(ss[rs >= rs[i_min]].max())
        # fixed locations around the marker, measured on the whole lap (may extend past the zone)
        rr_all = _rel(d, m, length)
        o = np.argsort(rr_all)
        ra, sa, ta = rr_all[o], raw.speed.to_numpy()[o], raw.t.to_numpy()[o]
        for off in OFFSETS_M:
            v_, g_ = _at(ra, sa, off)
            row[f"v_at_{off:+d}"], row[f"gap_at_{off:+d}"] = v_, g_
        t_at = {off: _at(ra, ta, off)[0] for off in (-100, 0, 100)}
        if t_at[-100] < t_at[0] < t_at[100]:          # not across the start line
            row["time_in_s"] = t_at[0] - t_at[-100]
            row["time_out_s"] = t_at[100] - t_at[0]
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------------- validated projection

PROJ_TOTAL_TOL, PROJ_DRIFT_M, PROJ_STALL_S, PROJ_LATERAL_M = 0.02, 40.0, 1.0, 25.0


def _speed_integral(t, speed_kmh):
    v = speed_kmh / 3.6
    return np.concatenate([[0.0], np.cumsum(np.diff(t) * (v[1:] + v[:-1]) / 2)])


def _track_project(x, y, px, py, step, speed_ms, dt):
    """Sequential projection with a global anchor for the first sample (a lap may start before the
    path origin: negative distance) and a search window ahead that scales with speed."""
    n = len(px)
    j = int(np.argmin(np.hypot(px - x[0], py - y[0])))
    ui = j if j < n / 2 else j - n
    out = np.empty(len(x))
    for i in range(len(x)):
        if i:
            ahead = max(60.0, 1.5 * speed_ms[i] * dt[i] + 20.0)
            offs = np.arange(-int(20 / step), int(ahead / step) + 1)
            cand = (j + offs) % n
            k = int(np.argmin(np.hypot(px[cand] - x[i], py[cand] - y[i])))
            ui += int(offs[k])
            j = int(cand[k])
        nb = (j + 1) % n
        seg = np.array([px[nb] - px[j], py[nb] - py[j]])
        ll = float(seg @ seg)
        f = float(np.clip((np.array([x[i] - px[j], y[i] - py[j]]) @ seg) / ll, 0.0, 1.0)) if ll > 0 else 0.0
        out[i] = (ui + f) * step
    return out


def _global_project(x, y, px, py, step, length):
    """Independent nearest-point projection of every sample, unwrapped to rise around the lap."""
    d2 = (x[:, None] - px[None, :]) ** 2 + (y[:, None] - py[None, :]) ** 2
    d = np.argmin(d2, axis=1) * step
    d = np.where(d > length / 2, d - length, d) if d[0] > length / 2 else d
    out = [d[0]]
    for v in d[1:]:
        cand = v + length * np.round((out[-1] - v) / length)
        out.append(cand if cand >= out[-1] - 20 else cand + length)
    return np.array(out)


def check_projection(du, t, speed_kmh, lateral_m, length):
    """'' if the projected distance agrees with the speed integral, else the reason."""
    integ = _speed_integral(t, speed_kmh)
    prog = du - du[0]
    if integ[-1] <= 0 or abs(prog[-1] / integ[-1] - 1) > PROJ_TOTAL_TOL:
        return f"total progression {prog[-1]:.0f} m vs speed integral {integ[-1]:.0f} m"
    drift = np.abs(prog - integ * prog[-1] / integ[-1]).max()
    if drift > PROJ_DRIFT_M:
        return f"local drift {drift:.0f} m"
    moving = speed_kmh > 50
    stuck, run = 0.0, 0.0
    for i in range(1, len(du)):
        run = run + (t[i] - t[i - 1]) if (du[i] - du[i - 1] < 1.0 and moving[i]) else 0.0
        stuck = max(stuck, run)
    if stuck > PROJ_STALL_S:
        return f"stalled {stuck:.1f} s"
    if np.percentile(lateral_m, 99) > PROJ_LATERAL_M:
        return f"off the path (p99 {np.percentile(lateral_m, 99):.0f} m)"
    return ""


def project_lap(frame, path, length):
    """(unwrapped distance, method, reason): the sequential projection if it validates against the
    speed integral, else the global one if that validates, else (None, None, reason)."""
    px, py = path.x.to_numpy(), path.y.to_numpy()
    step = float(path.distance.iloc[1] - path.distance.iloc[0])
    x, y, t, v = (frame[c].to_numpy() for c in ("x", "y", "t", "speed"))
    dt = np.concatenate([[0.0], np.diff(t)])
    lateral = np.sqrt(((x[:, None] - px[None, :]) ** 2 + (y[:, None] - py[None, :]) ** 2).min(1))
    reasons = []
    for method, fn in (("sequential", lambda: _track_project(x, y, px, py, step, v / 3.6, dt)),
                       ("global", lambda: _global_project(x, y, px, py, step, length))):
        du = fn()
        why = check_projection(du, t, v, lateral, length)
        if not why:
            return du, method, ""
        reasons.append(f"{method}: {why}")
    return None, None, "; ".join(reasons)
