"""Quasi-steady-state lap simulator: drives a car envelope around a closed circuit.

Car (effective behaviour per unit mass, SI units):
- straights: a = power / v - drag * v^2 - loss - g * slope (drag_drs replaces drag where DRS is open);
- grip scales with the normal load per unit mass, g + aero * v^2 (aero: downforce per v^2, 1/m):
  lateral limit lat_mu * load, traction limit traction_mu * load, braking brake_mu * load
  (plus drag and losses, which also slow the car);
- combined grip (friction ellipse): cornering at a_y leaves sqrt(1 - (a_y / a_y,max)^2) of the
  longitudinal grip.

Track: a closed loop on a uniform grid (step ds metres): signed curvature (1/m), slope (sin of the
gradient, + uphill) and a DRS flag per point.

The solver takes the corner speed limits, then a forward pass (acceleration) and a backward pass
(braking) around the loop, both started from the slowest limit point, so the result does not
depend on where the lap's timing starts; the speed is the minimum of the three. Top speed on a
straight is what the forward pass reaches before braking begins."""
from dataclasses import dataclass

import numpy as np

G = 9.80665
SEGMENT_ITERATIONS = 4


@dataclass
class Car:
    power: float          # P/m, m^2/s^3
    drag: float           # 1/m (DRS closed)
    drag_drs: float       # 1/m (DRS open)
    loss: float           # m/s^2 (rolling and other speed-independent losses)
    lat_mu: float         # lateral grip coefficient
    traction_mu: float    # longitudinal grip available for acceleration
    brake_mu: float       # longitudinal grip available for braking
    aero: float           # downforce per unit mass per v^2, 1/m (load = g + aero v^2)


@dataclass
class Track:
    ds: float
    curvature: np.ndarray     # 1/m, signed
    slope: np.ndarray         # sin(gradient), + uphill
    drs: np.ndarray           # bool

    @property
    def length(self):
        return self.ds * len(self.curvature)


def _load(car, v):
    return G + car.aero * v * v


def corner_limits(car, track, v_cap=120.0, iterations=60):
    """Highest steady speed at each point: the lateral demand v^2 |k| and the longitudinal tyre
    force needed to hold speed against drag, losses and gradient must fit inside the friction
    ellipse: (v^2 |k| / (lat_mu load))^2 + (hold / (traction_mu load))^2 <= 1 (bisection)."""
    k = np.abs(track.curvature)
    drag = np.where(track.drs, car.drag_drs, car.drag)
    lo, hi = np.full(len(k), 1.0), np.full(len(k), v_cap)

    def fits(v):
        load = G + car.aero * v * v
        hold = np.maximum(drag * v * v + car.loss + G * track.slope, 0.0)
        return (v * v * k / (car.lat_mu * load)) ** 2 + (hold / (car.traction_mu * load)) ** 2 <= 1.0

    ok_cap = fits(hi)
    for _ in range(iterations):
        mid = (lo + hi) / 2
        f = fits(mid)
        lo = np.where(f, mid, lo)
        hi = np.where(f, hi, mid)
    return np.where(ok_cap, v_cap, lo)


def _ellipse(car, v, k):
    ay = v * v * abs(k)
    aymax = car.lat_mu * _load(car, v)
    return np.sqrt(max(0.0, 1.0 - (ay / aymax) ** 2)) if aymax > 0 else 0.0


def _accel(car, v, k, slope, drs):
    v = max(v, 1.0)
    drag = car.drag_drs if drs else car.drag
    power = car.power / v - drag * v * v - car.loss - G * slope
    grip = car.traction_mu * _load(car, v) * _ellipse(car, v, k) - drag * v * v - car.loss - G * slope
    return min(power, grip)


def _decel(car, v, k, slope, drs):
    drag = car.drag_drs if drs else car.drag
    return car.brake_mu * _load(car, v) * _ellipse(car, v, k) + drag * v * v + car.loss + G * slope


def simulate(car, track):
    """dict: v (m/s per point), time (s at each point from the slowest point's index order),
    lap_time (s), limit, forward, backward, start (index of the slowest limit point)."""
    n = len(track.curvature)
    ds = track.ds
    limit = corner_limits(car, track)
    start = int(np.argmin(limit))
    # two laps of each pass from the slowest point: the second lap starts from a consistent state,
    # so the solution is periodic and independent of the timing origin
    # segment a -> b: forces evaluated at the segment's mean speed and mean curvature, solved
    # implicitly (fixed point), so the trace is force-feasible under one segment convention
    k, sl, dr = track.curvature, track.slope, track.drs
    order = (start + np.arange(2 * n + 1)) % n
    fwd = limit.copy()
    for a, b in zip(order[:-1], order[1:]):
        km = 0.5 * (abs(k[a]) + abs(k[b]))
        vb = fwd[a]
        for _ in range(SEGMENT_ITERATIONS):
            acc = _accel(car, 0.5 * (fwd[a] + vb), km, sl[a], dr[a])
            vb = np.sqrt(max(fwd[a] ** 2 + 2 * ds * acc, 1.0))
        fwd[b] = min(limit[b], vb)
    bwd = limit.copy()
    rev = (start - np.arange(2 * n + 1)) % n
    for b, a in zip(rev[:-1], rev[1:]):          # a precedes b on track
        km = 0.5 * (abs(k[a]) + abs(k[b]))
        va = bwd[b]
        for _ in range(SEGMENT_ITERATIONS):
            dec = _decel(car, 0.5 * (va + bwd[b]), km, sl[a], dr[a])
            va = np.sqrt(max(bwd[b] ** 2 + 2 * ds * dec, 1.0))
        bwd[a] = min(limit[a], va)
    v = np.minimum(np.minimum(fwd, bwd), limit)
    nxt = np.roll(v, -1)
    seg = 2 * ds / (v + nxt)
    return {"v": v, "segment_time": seg, "lap_time": float(seg.sum()), "limit": limit, "forward": fwd,
            "backward": bwd, "start": start}


def corners(track, result, threshold=1.0 / 350.0, merge_m=40.0):
    """Per corner (|curvature| above threshold, merged when closer than merge_m): entry speed
    (where braking for it starts, i.e. the speed peak before it), apex (minimum) speed and exit
    speed (where the car next reaches full acceleration on the following straight: the next speed
    peak), braking point (m), the following straight's top speed and where it occurs (m)."""
    v = result["v"]
    n = len(v)
    on = np.abs(track.curvature) > threshold
    idx = np.flatnonzero(on)
    if not len(idx):
        return []
    groups, cur = [], [idx[0]]
    for i in idx[1:]:
        if (i - cur[-1]) * track.ds <= merge_m:
            cur.append(i)
        else:
            groups.append(cur)
            cur = [i]
    groups.append(cur)
    if len(groups) > 1 and (n + groups[0][0] - groups[-1][-1]) * track.ds <= merge_m:
        groups[0] = groups.pop() + groups[0]
    out = []
    braking = result["backward"] < result["forward"] - 1e-9       # braking-limited points
    for g_ in groups:
        apex = g_[int(np.argmin(v[g_]))]
        # braking point: walk back from the apex through the corner and the braking-limited run
        # before it; the braking point is where that run starts (the corner start if no braking)
        j = apex
        steps = 0
        inside = set(g_)
        while (braking[(j - 1) % n] or ((j - 1) % n) in inside) and steps < n:
            j = (j - 1) % n
            steps += 1
        brake_at = j
        # following straight: walk forward from apex while not braking-limited, take the peak
        k = apex
        steps = 0
        peak, peak_at = v[apex], apex
        while not braking[(k + 1) % n] and steps < n:
            k = (k + 1) % n
            steps += 1
            if v[k] > peak:
                peak, peak_at = v[k], k
        out.append({"start_m": g_[0] * track.ds, "end_m": g_[-1] * track.ds, "apex_m": apex * track.ds,
                    "entry_kmh": float(v[brake_at] * 3.6), "brake_point_m": brake_at * track.ds,
                    "apex_kmh": float(v[apex] * 3.6), "exit_kmh": float(v[(g_[-1] + 1) % n] * 3.6),
                    "straight_top_kmh": float(peak * 3.6), "straight_top_m": peak_at * track.ds})
    return out


def feasibility(car, track, v, tol=0.25):
    """Force check of a speed trace under the solver's segment convention: the segment
    acceleration (v_b^2 - v_a^2) / (2 ds) must lie within [-decel, +accel] evaluated at the
    segment's mean speed and curvature (+- tol m/s^2), and v within the corner limits.
    Returns (share of violating segments, largest excess m/s^2, share above the limits)."""
    n = len(v)
    nxt = np.roll(v, -1)
    a_seg = (nxt ** 2 - v ** 2) / (2 * track.ds)
    k = track.curvature
    excess = np.zeros(n)
    for i in range(n):
        j = (i + 1) % n
        vm, km = 0.5 * (v[i] + v[j]), 0.5 * (abs(k[i]) + abs(k[j]))
        up = _accel(car, vm, km, track.slope[i], track.drs[i])
        down = _decel(car, vm, km, track.slope[i], track.drs[i])
        excess[i] = max(a_seg[i] - up, -a_seg[i] - down, 0.0)
    over = v > corner_limits(car, track) + 1e-6
    return float((excess > tol).mean()), float(excess.max()), float(over.mean())


def resample(track, ds):
    """The same track on another grid spacing (linear interpolation, DRS by nearest point)."""
    s_old = np.arange(len(track.curvature)) * track.ds
    s_new = np.arange(0.0, track.length, ds)
    wrap = lambda x: np.interp(s_new, np.append(s_old, track.length), np.append(x, x[0]))
    drs = np.asarray(track.drs, float)
    return Track(ds, wrap(track.curvature), wrap(track.slope), wrap(drs) >= 0.5)
