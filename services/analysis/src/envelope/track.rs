//! A lap as a trace on a 5 m distance grid, a session's reference lap, and the
//! reference lap's corners, curvature and braking zones.

use super::numeric::{arange_len, gradient, interp, interp_all, median, pairwise_sum, smooth, unwrap};

pub const STEP_M: f64 = 5.0;
pub const MIN_RADIUS_M: f64 = 350.0;
pub const MIN_TURN_DEG: f64 = 20.0;
pub const MERGE_M: f64 = 40.0;
pub const RECOVERY_KMH: f64 = 5.0;
pub const FULL_THROTTLE: f64 = 98.0;
const NS: i64 = 1_000_000_000;
pub const PADDING_NS: i64 = NS;
const MAX_GAP_S: f64 = 1.5;
/// DRS codes of the timing feed: closed (and so counted as closed), and open.
const DRS_CLOSED: [f64; 3] = [0.0, 1.0, 8.0];

/// One driver's car telemetry of a session (timestamps in ns).
#[derive(Clone, Default)]
pub struct CarData {
    pub date: Vec<i64>,
    pub speed: Vec<f64>,
    pub throttle: Vec<f64>,
    pub drs: Vec<f64>,
}

/// One driver's position telemetry of a session (timestamps in ns, X/Y in decimetres).
#[derive(Clone, Default)]
pub struct PosData {
    pub date: Vec<i64>,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
}

/// A lap on distance from its start.
#[derive(Clone, Debug)]
pub struct Trace {
    pub distance: Vec<f64>,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    /// km/h
    pub speed: Vec<f64>,
    /// %
    pub throttle: Vec<f64>,
    /// s from the lap start
    pub time: Vec<f64>,
    /// DRS closed at the latest sample (reference laps: all false, unused)
    pub drs_closed: Vec<bool>,
}

impl Trace {
    pub fn length(&self) -> f64 {
        *self.distance.last().unwrap_or(&0.0)
    }
}

/// Samples within [start, end] (inclusive), duplicate timestamps dropped (first kept),
/// in time order.
fn window(date: &[i64], start: i64, end: i64) -> Vec<usize> {
    let mut idx: Vec<usize> = (0..date.len()).filter(|&i| date[i] >= start && date[i] <= end).collect();
    let mut seen = std::collections::HashSet::new();
    idx.retain(|&i| seen.insert(date[i]));
    idx.sort_by_key(|&i| date[i]);
    idx
}

fn has_gap(date: &[i64], idx: &[usize]) -> bool {
    idx.windows(2).any(|w| (date[w[1]] - date[w[0]]) as f64 / 1e9 > MAX_GAP_S)
}

/// The lap from `start` for `lap_ns`: None if the telemetry does not cover it, has a
/// gap over 1.5 s, or the lap is under 1 km.
pub fn lap_trace(car: &CarData, pos: &PosData, start: i64, lap_ns: i64) -> Option<Trace> {
    let end = start + lap_ns;
    let c = window(&car.date, start - PADDING_NS, end + PADDING_NS);
    let p = window(&pos.date, start - PADDING_NS, end + PADDING_NS);
    if c.is_empty() || p.is_empty() {
        return None;
    }
    if car.date[c[0]] > start || car.date[*c.last()?] < end || pos.date[p[0]] > start || pos.date[*p.last()?] < end {
        return None;
    }
    if has_gap(&car.date, &c) || has_gap(&pos.date, &p) {
        return None;
    }
    let t: Vec<f64> = c.iter().map(|&i| (car.date[i] - start) as f64 / 1e9).collect();
    let v: Vec<f64> = c.iter().map(|&i| car.speed[i]).collect();
    if !v.iter().all(|s| s.is_finite() && *s >= 0.0) { return None; }
    let mut d = Vec::with_capacity(t.len());
    d.push(0.0);
    let mut acc = 0.0;
    for k in 1..t.len() {
        acc += (t[k] - t[k - 1]) * (v[k] + v[k - 1]) / 2.0 / 3.6;
        d.push(acc);
    }
    let lap_end = lap_ns as f64 / 1e9;
    let (d0, d1) = (interp(0.0, &t, &d), interp(lap_end, &t, &d));
    if !(d1 - d0).is_finite() || d1 - d0 < 1000.0 {
        return None;
    }
    let n = arange_len(d1 - d0, STEP_M);
    let grid: Vec<f64> = (0..n).map(|i| i as f64 * STEP_M).collect();
    let shifted: Vec<f64> = grid.iter().map(|g| g + d0).collect();
    let time = interp_all(&shifted, &d, &t);
    let pt: Vec<f64> = p.iter().map(|&i| (pos.date[i] - start) as f64 / 1e9).collect();
    let px: Vec<f64> = p.iter().map(|&i| pos.x[i]).collect();
    let py: Vec<f64> = p.iter().map(|&i| pos.y[i]).collect();
    let throttle: Vec<f64> = c.iter().map(|&i| car.throttle[i]).collect();
    let drs: Vec<f64> = c.iter().map(|&i| car.drs[i]).collect();
    // DRS is a state: the latest sample at or before each grid time
    let drs_closed = time
        .iter()
        .map(|&x| {
            let k = t.partition_point(|&s| s <= x).saturating_sub(1).min(t.len() - 1);
            DRS_CLOSED.contains(&drs[k])
        })
        .collect();
    Some(Trace {
        x: interp_all(&time, &pt, &px).into_iter().map(|v| v / 10.0).collect(),
        y: interp_all(&time, &pt, &py).into_iter().map(|v| v / 10.0).collect(),
        speed: interp_all(&time, &t, &v),
        throttle: interp_all(&time, &t, &throttle),
        distance: grid,
        time,
        drs_closed,
    })
}

/// The median of several laps on a common grid of lap fractions, scaled to the
/// median lap length; time from the median speed.
pub fn reference_lap(traces: &[&Trace]) -> Trace {
    let length = median(&traces.iter().map(|t| t.length()).collect::<Vec<_>>());
    let n = arange_len(length, STEP_M);
    let grid: Vec<f64> = (0..n).map(|i| i as f64 * STEP_M).collect();
    let fractions: Vec<f64> = grid.iter().map(|g| g / length).collect();
    let scaled: Vec<Vec<f64>> =
        traces.iter().map(|t| t.distance.iter().map(|d| d / t.length()).collect()).collect();
    let column = |pick: &dyn Fn(&Trace) -> &Vec<f64>| -> Vec<f64> {
        let per: Vec<Vec<f64>> = traces.iter().zip(&scaled).map(|(t, xp)| interp_all(&fractions, xp, pick(t))).collect();
        (0..n).map(|i| median(&per.iter().map(|p| p[i]).collect::<Vec<_>>())).collect()
    };
    let x = column(&|t| &t.x);
    let y = column(&|t| &t.y);
    let speed = column(&|t| &t.speed);
    let throttle = column(&|t| &t.throttle);
    let floor: Vec<f64> = speed.iter().map(|v| v.max(1.0)).collect();
    let mut time = Vec::with_capacity(n);
    if n > 0 {
        time.push(0.0);
    }
    let mut acc = 0.0;
    for k in 1..n {
        acc += STEP_M / ((floor[k] + floor[k - 1]) / 2.0 / 3.6);
        time.push(acc);
    }
    Trace { distance: grid, x, y, speed, throttle, time, drs_closed: vec![false; n] }
}

/// Signed curvature of a lap's smoothed path (1/m) and its unwrapped heading.
fn curvature_and_heading(trace: &Trace) -> (Vec<f64>, Vec<f64>) {
    let x = smooth(&trace.x, 7);
    let y = smooth(&trace.y, 7);
    let (dx, dy) = (gradient(&x), gradient(&y));
    let heading = unwrap(&dx.iter().zip(&dy).map(|(a, b)| b.atan2(*a)).collect::<Vec<_>>());
    let raw: Vec<f64> = gradient(&heading).iter().map(|g| g / STEP_M).collect();
    let smoothed = smooth(&raw, 5);
    let curvature = dx
        .iter()
        .zip(&dy)
        .zip(&smoothed)
        .map(|((a, b), s)| if a.hypot(*b) > 1e-6 { *s } else { 0.0 })
        .collect();
    (curvature, heading)
}

/// |curvature| along the path (1/m).
pub fn abs_curvature(trace: &Trace) -> Vec<f64> {
    curvature_and_heading(trace).0.into_iter().map(f64::abs).collect()
}

/// Corners of a lap, in lap order, as (start, end) distances: runs of one turning
/// direction tighter than MIN_RADIUS_M, joined when closer than MERGE_M, kept when
/// they turn at least MIN_TURN_DEG in total.
pub fn corners(trace: &Trace) -> Vec<(f64, f64)> {
    let (curvature, heading) = curvature_and_heading(trace);
    let distance = &trace.distance;
    let sign: Vec<f64> = curvature
        .iter()
        .map(|c| {
            let s = if *c > 0.0 {
                1.0
            } else if *c < 0.0 {
                -1.0
            } else {
                0.0
            };
            if c.abs() > 1.0 / MIN_RADIUS_M {
                s
            } else {
                0.0
            }
        })
        .collect();
    let mut pieces: Vec<(usize, usize, f64)> = Vec::new();
    let mut i = 0;
    while i < distance.len() {
        if sign[i] != 0.0 {
            let mut j = i;
            while j + 1 < distance.len() && sign[j + 1] == sign[i] {
                j += 1;
            }
            pieces.push((i, j, sign[i]));
            i = j + 1;
        } else {
            i += 1;
        }
    }
    let mut joined: Vec<(usize, usize, f64)> = Vec::new();
    for (a, b, s) in pieces {
        match joined.last_mut() {
            Some(last) if s == last.2 && distance[a] - distance[last.1] < MERGE_M => last.1 = b,
            _ => joined.push((a, b, s)),
        }
    }
    let turn: Vec<f64> =
        (0..heading.len()).map(|k| if k == 0 { 0.0 } else { (heading[k] - heading[k - 1]).abs() }).collect();
    joined
        .into_iter()
        .filter(|&(a, b, _)| pairwise_sum(&turn[a..=b]).to_degrees() >= MIN_TURN_DEG)
        .map(|(a, b, _)| (distance[a], distance[b]))
        .collect()
}

/// A braking zone of the reference lap: grid index of its peak and of its low point,
/// the entry speed (km/h at the peak) and the drop (km/h).
#[derive(Clone, Copy, Debug)]
pub struct Zone {
    pub peak: usize,
    pub low: usize,
    pub entry: f64,
    pub drop: f64,
}

/// Braking zones on the smoothed speed: from a peak to the lowest speed before the car
/// recovers RECOVERY_KMH above it; kept with a drop of at least `min_drop`.
pub fn braking_zones(trace: &Trace, min_drop: f64) -> Vec<Zone> {
    if trace.speed.is_empty() { return Vec::new(); }
    let speed = smooth(&trace.speed, 3);
    let mut zones = Vec::new();
    let (mut top, mut low, mut i_top, mut i_low) = (speed[0], speed[0], 0usize, 0usize);
    for (i, &v) in speed.iter().enumerate().skip(1) {
        if v > low + RECOVERY_KMH && low < top - RECOVERY_KMH {
            zones.push(Zone { peak: i_top, low: i_low, entry: top, drop: top - low });
            top = v;
            low = v;
            i_top = i;
            i_low = i;
        } else if v < low {
            low = v;
            i_low = i;
        } else if v > top {
            top = v;
            low = v;
            i_top = i;
            i_low = i;
        }
    }
    zones.push(Zone { peak: i_top, low: i_low, entry: top, drop: top - low });
    zones.into_iter().filter(|z| z.drop >= min_drop && z.low > z.peak).collect()
}

#[cfg(test)]
mod trace_tests {
    use super::*;

    #[test]
    fn rejects_non_finite_speed_on_an_otherwise_complete_lap() {
        let date: Vec<i64> = (0..=60).map(|s| s * NS).collect();
        let mut car = CarData { date: date.clone(), speed: vec![180.0; 61], throttle: vec![90.0; 61], drs: vec![0.0; 61] };
        let pos = PosData { date, x: vec![0.0; 61], y: vec![0.0; 61] };
        assert!(lap_trace(&car, &pos, 0, 60 * NS).is_some());
        car.speed[15] = f64::NAN;
        assert!(lap_trace(&car, &pos, 0, 60 * NS).is_none());
    }
}
