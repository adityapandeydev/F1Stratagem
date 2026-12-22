//! Straights and corners of every dry qualifying and sprint qualifying session from 2018 (`telemetry.corners`).
//!
//! Each driver's fastest clean lap in free air (timed, accurate, not deleted, no pit lap, dry tyres, green, no other car
//! within 2 s ahead at the start, first or second sector line) is put on distance from its telemetry. The session's
//! reference lap is the median of the five quickest drivers' laps. On it, a straight is a stretch of at least 200 m at
//! full throttle (98 % and over); everything between two straights is a corner section, named by the official numbered
//! turns that fall in it (a flat-out kink sits in its straight). A turn sits at the same fraction of the lap as on the
//! layout's map: distance from the line does not depend on the position feed's frame, which changed over the years.
//!
//! Every driver's lap is laid on the reference by its positions (each point projected onto the line of the quickest laps
//! whose positions keep time with their timing), or, where a car's feed runs off its timing (older data), by its speed
//! trace at the same fraction of the lap, slid to where its speeds best match the reference's. Each section's time is the
//! driver's time between its two ends, from the car's measured speed corrected by the positions and held to the official sector times
//! ([`Clocked`]); the sections add up to the official lap time (the last section ends at it). Per
//! section: time, lowest and highest speed; per numbered turn: the lowest speed within 60 m of it (the apex speed, at
//! most halfway to the next turn). Corner type from the reference's lowest speed: slow under 120 km/h, medium 120-200,
//! fast 200 and over. Per turn also the braking point: the highest speed before the apex (back to the previous turn, at
//! most 600 m), when the turn takes 30 km/h or more off. Stored too: each driver's lap every 10 m of the reference
//! (speed, throttle, time, gear, brake on or off, height from the position feed) with its top speed and the gear and
//! engine speed there, and the sector lines on the reference (where the placed laps crossed them, median).
//!
//! The speed feed can freeze (one value repeated while the car moves on: common in 2026). A lap with one speed repeated
//! over 4 s, or over 1 s while its positions disagree by more than 10 % (20 % for what could be a held top speed), is set
//! aside and the driver's next clean lap within 1 % of their best is tried (3 at most). A driver with none is left out
//! with the reason stored, as is a driver whose lap is over 107 % of the session's fastest (an aborted or cooling lap
//! that happened to be clean, not a qualifying lap).
//!
//! Each qualifying run's quickest lap is stored the same way (speed, throttle, time, gear, brake, height every 10 m of the
//! reference, sector times), so a driver's runs can be laid over each other. A run is the laps from leaving the pits to coming back in; its
//! lap is the quickest timed, accurate, undeleted, green lap of the run, kept when within 107 % of the driver's quickest
//! such lap in the session (an aborted run's cooling lap is not a qualifying lap). Traffic does not exclude a run lap; it
//! is marked (another car within 2 s ahead at a timing line). The part of qualifying (Q1-Q3, SQ1-SQ3) comes from the
//! session status, as for the teammate gaps; none when it cannot be established. A run lap with a frozen speed feed is
//! left out.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};
use serde_json::Value;

use crate::circuit_maps::{event_layouts, map_output, LayoutMaps, NO_MAP};
use crate::envelope::extract::{clean_all, clean_any_tyre, free_laps, read_laps, wet_running, Telemetry};
use crate::envelope::numeric::interp;
use crate::envelope::track::{reference_lap, Trace, FULL_THROTTLE};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::timing::entrants::Entrants;

const FIRST_SEASON: i64 = 2018;
/// Shortest full-throttle stretch that is a straight (m).
pub const MIN_STRAIGHT_M: f64 = 200.0;
/// The kind of a corner by its lowest speed (km/h): slow below the first, medium below the second, fast from it. Everywhere the same.
pub const MEDIUM_FROM: f64 = 120.0;
pub const FAST_FROM: f64 = 200.0;

/// 0 slow, 1 medium, 2 fast.
pub fn corner_kind(speed: f64) -> usize {
    if speed < MEDIUM_FROM { 0 } else if speed < FAST_FROM { 1 } else { 2 }
}
/// Drivers in the reference lap.
const REFERENCE: usize = 5;
/// Reference points searched ahead of a lap point's previous match (5 m apart: 60 m; lap points are about 5 m apart, so a
/// longer reach could jump to a nearby later part of the track).
const SEARCH_AHEAD: usize = 12;
/// A driver's lap counts only within 107 % of the session's fastest measured lap (F1's qualifying rule).
const WITHIN_FIELD: f64 = 1.07;
/// Furthest a lap placed by its speed is slid to match the reference (m).
const MAX_SHIFT_M: f64 = 300.0;
/// A lap whose positions reach less of the line than this is placed by its speed instead.
const MIN_COVER: f64 = 0.97;
/// A lap's positions keep time with its timing when it starts within this of the field's median start point (m).
const IN_STEP_M: f64 = 30.0;
/// Laps in step needed to draw the line the positions are placed on.
const MIN_STEPPED: usize = 3;
/// Trace sample spacing stored for the overlay (m).
const TRACE_STEP_M: f64 = 10.0;
/// Braking is looked for at most this far before the apex (m), and counts from this much speed taken off (km/h).
const BRAKE_REACH_M: f64 = 600.0;
const MIN_BRAKE_KMH: f64 = 30.0;
/// Apex search either side of a numbered turn (m).
const APEX_WINDOW_M: f64 = 60.0;
/// Sessions whose car positions run out of step with lap timing (seen in 2018-19 data): their numbered turns are moved
/// this far along the lap (m), the shift that lines the session's speed trace up with the same layout's other seasons.
const TURN_OFFSETS: &str = include_str!("../../../packages/f1data/src/f1data/config/corner-offsets.csv");

fn turn_offset(event_key: &str, session_type: &str) -> Option<f64> {
    TURN_OFFSETS.lines().skip(1).find_map(|l| {
        let c: Vec<&str> = l.splitn(4, ',').collect();
        (c.len() >= 3 && c[0] == event_key && c[1] == session_type).then(|| c[2].trim().parse().ok()).flatten()
    })
}
/// A driver's laps tried, fastest first, within 1 % of their best clean lap.
const WITHIN: f64 = 1.01;
const TRIES: usize = 3;
/// A speed repeated for longer than this (s) is checked against the car's positions.
const FROZEN_S: f64 = 1.0;
/// ...and is frozen outright beyond this: no car holds one exact speed for 4 s (over a long run the average speed the
/// positions give can match the stuck value by chance).
const FROZEN_MAX_S: f64 = 4.0;
/// ...and is a frozen feed when the positions say the car moved more than 10 % faster or slower.
const FROZEN_DIFF: f64 = 0.10;
/// A held top speed: full throttle (98-100 %), over 250 km/h, for at most 2 s. Over a second or two the positions are
/// noisy (up to about 17 % off a true held speed), so such a run is a freeze only when they disagree by over 20 %. The feed
/// marks bad throttle samples above 100.
const HELD_KMH: f64 = 250.0;
const HELD_S: f64 = 2.0;
const HELD_DIFF: f64 = 0.20;
/// A standing car: speed under 1 km/h and under 3 m of movement in the position feed over the hold.
const STANDSTILL_KMH: f64 = 1.0;
const STANDSTILL_M: f64 = 3.0;

/// Whether the speed feed froze during the lap: a run of one repeated speed over FROZEN_S while the car's positions show
/// it moving at a speed more than FROZEN_DIFF away (HELD_DIFF for what could be a held top speed). The speeds of a
/// frozen stretch are wrong, so its apex speeds and the session's reference would be too.
pub fn frozen_speed(t: &Trace) -> bool {
    frozen(t, false)
}

/// [`frozen_speed`] for race laps: a car standing still (on the grid, in its pit box, under a red flag: speed 0 and the
/// position feed confirms it did not move) or held at one speed by the pit lane limiter (the position feed moves at that
/// speed) is not a frozen feed.
pub fn frozen_while_moving(t: &Trace) -> bool {
    frozen(t, true)
}

fn frozen(t: &Trace, standstill: bool) -> bool {
    let mut start = 0;
    for k in 1..=t.speed.len() {
        if k < t.speed.len() && (t.speed[k] - t.speed[start]).abs() < 1e-9 {
            continue;
        }
        let end = k - 1;
        if standstill && t.speed[start] < STANDSTILL_KMH {
            let path: f64 = (start..end).map(|i| (t.x[i + 1] - t.x[i]).hypot(t.y[i + 1] - t.y[i])).sum();
            if path < STANDSTILL_M {
                start = k;
                continue;
            }
        }
        let span = t.time[end] - t.time[start];
        let held = span <= HELD_S
            && t.speed[start] > HELD_KMH
            && t.throttle[start..=end].iter().all(|v| (FULL_THROTTLE..=100.0).contains(v));
        // a long hold is frozen outright in qualifying; in a race (the pit lane limiter holds one speed for several seconds)
        // only when the position feed disagrees with it, as below
        if end > start && span > FROZEN_MAX_S && !standstill {
            return true;
        }
        if end > start && span > FROZEN_S {
            let path: f64 = (start..end).map(|i| (t.x[i + 1] - t.x[i]).hypot(t.y[i + 1] - t.y[i])).sum();
            let moved = path / (t.time[end] - t.time[start]) * 3.6;
            let allowed = if held { HELD_DIFF } else { FROZEN_DIFF };
            if (moved - t.speed[start]).abs() > allowed * t.speed[start].max(moved) {
                return true;
            }
        }
        start = k;
    }
    false
}

#[derive(Debug, Clone, PartialEq)]
pub struct Section {
    pub straight: bool,
    pub start_m: f64,
    pub end_m: f64,
    pub turns: Vec<String>,
}

/// Straights (full throttle for at least MIN_STRAIGHT_M) and the corner sections between them, covering the lap.
pub fn sections(reference: &Trace) -> Vec<Section> {
    let d = &reference.distance;
    let n = d.len();
    let mut runs: Vec<(usize, usize)> = vec![];
    let mut i = 0;
    while i < n {
        if reference.throttle[i] >= FULL_THROTTLE {
            let j = (i..n).find(|&k| reference.throttle[k] < FULL_THROTTLE).unwrap_or(n);
            if d[j - 1] - d[i] >= MIN_STRAIGHT_M {
                runs.push((i, j - 1));
            }
            i = j;
        } else {
            i += 1;
        }
    }
    let mut out = vec![];
    let mut at = 0.0;
    for (a, b) in runs {
        if d[a] > at {
            out.push(Section { straight: false, start_m: at, end_m: d[a], turns: vec![] });
        }
        out.push(Section { straight: true, start_m: d[a], end_m: d[b], turns: vec![] });
        at = d[b];
    }
    let end = *d.last().unwrap_or(&0.0);
    if end > at {
        out.push(Section { straight: false, start_m: at, end_m: end, turns: vec![] });
    }
    out
}

/// Each lap point's distance along the session's reference line, from the car's position: projected onto the nearest
/// stretch of the reference, searching forward from the previous point (so a crossing or a nearby part of the track is
/// never taken) and never going back. Positions do not depend on the speed feed, so a frozen or noisy speed cannot shift
/// the lap along the track.
pub fn on_reference(lap: &Trace, reference: &Trace) -> Vec<f64> {
    let n = reference.x.len();
    let mut out: Vec<f64> = Vec::with_capacity(lap.x.len());
    if n < 2 {
        return lap.distance.clone();
    }
    let project = |j: usize, x: f64, y: f64| -> (f64, f64) {
        let (ax, ay) = (reference.x[j], reference.y[j]);
        let (dx, dy) = (reference.x[j + 1] - ax, reference.y[j + 1] - ay);
        let l2 = dx * dx + dy * dy;
        let u = if l2 > 0.0 { (((x - ax) * dx + (y - ay) * dy) / l2).clamp(0.0, 1.0) } else { 0.0 };
        let along = reference.distance[j] + u * (reference.distance[j + 1] - reference.distance[j]);
        (along, (x - ax - u * dx).powi(2) + (y - ay - u * dy).powi(2))
    };
    let mut j: usize = 0;
    for k in 0..lap.x.len() {
        let (lo, hi) = (j.saturating_sub(2), (j + SEARCH_AHEAD).min(n - 1));
        let mut best = (0.0, f64::INFINITY, j);
        for m in lo..hi {
            let (along, d2) = project(m, lap.x[k], lap.y[k]);
            if d2 < best.1 {
                best = (along, d2, m);
            }
        }
        out.push(best.0.max(out.last().copied().unwrap_or(0.0)));
        j = best.2;
    }
    out
}

/// A lap placed by its speed trace: at the same fraction of the lap, then slid along the reference (up to MAX_SHIFT_M
/// either way, in 5 m steps) to where its speeds best match the reference's (least squares), for a lap whose feed runs
/// off its timing; the result kept within the lap and never going back.
pub fn matched_by_speed(lap: &Trace, reference: &Trace) -> Vec<f64> {
    let length = reference.length();
    let base: Vec<f64> = lap.distance.iter().map(|d| d / lap.length() * length).collect();
    let cost = |shift: f64| -> f64 {
        let mut sum = 0.0;
        let mut n = 0.0;
        for k in (0..base.len()).step_by(2) {
            let at = base[k] + shift;
            if at >= 0.0 && at <= length {
                sum += (lap.speed[k] - interp(at, &reference.distance, &reference.speed)).powi(2);
                n += 1.0;
            }
        }
        if n > 0.0 { sum / n } else { f64::INFINITY }
    };
    let steps = (MAX_SHIFT_M / 5.0) as i64;
    let shift = (-steps..=steps).map(|i| i as f64 * 5.0).min_by(|a, b| cost(*a).total_cmp(&cost(*b))).unwrap_or(0.0);
    base.iter().map(|d| (d + shift).clamp(0.0, length)).collect()
}

/// Braking into a turn: where the driver's lowest speed near it was, and the highest speed before that (back to the
/// previous turn, at most BRAKE_REACH_M), where braking begins; no braking point when that takes under MIN_BRAKE_KMH off.
pub struct Braking {
    pub apex_at: Option<f64>,
    pub brake_at: Option<f64>,
    pub entry_speed: Option<f64>,
}

pub fn braking(at_ref: &[f64], lap: &Trace, from: f64, to: f64, since: f64) -> Braking {
    let none = Braking { apex_at: None, brake_at: None, entry_speed: None };
    let Some(apex) = (0..at_ref.len()).filter(|&k| at_ref[k] >= from && at_ref[k] <= to)
        .min_by(|a, b| lap.speed[*a].total_cmp(&lap.speed[*b])) else { return none };
    let reach = (at_ref[apex] - BRAKE_REACH_M).max(since);
    // walking back from the apex: the first point at the highest speed (a held speed brakes at its end)
    let peak = (0..=apex).rev().take_while(|&k| at_ref[k] >= reach).reduce(|a, b| if lap.speed[b] > lap.speed[a] { b } else { a });
    match peak {
        Some(p) if lap.speed[p] - lap.speed[apex] >= MIN_BRAKE_KMH => {
            Braking { apex_at: Some(at_ref[apex]), brake_at: Some(at_ref[p]), entry_speed: Some(lap.speed[p]) }
        }
        _ => Braking { apex_at: Some(at_ref[apex]), ..none },
    }
}

/// A car's telemetry samples: time (ns), gear, engine speed, brake; and its position samples: time (ns), height (m).
struct CarSeries {
    date: Vec<i64>,
    gear: Vec<Option<f64>>,
    rpm: Vec<Option<f64>>,
    brake: Vec<Option<bool>>,
    pos_date: Vec<i64>,
    z: Vec<Option<f64>>,
}

/// Gear, engine speed, brake and height from a session's car and position telemetry, by car number.
pub(crate) struct Gears<'a> {
    dir: &'a std::path::Path,
    cars: HashMap<String, Option<CarSeries>>,
}

/// The lap every TRACE_STEP_M: gear, brake on (0 or 1) and height (m, the position feed's vertical axis).
pub(crate) struct Channels {
    pub gear: Vec<Option<i16>>,
    pub brake: Vec<Option<f32>>,
    pub height: Vec<Option<f32>>,
}

impl<'a> Gears<'a> {
    pub(crate) fn new(dir: &'a std::path::Path) -> Self {
        Gears { dir, cars: HashMap::new() }
    }

    fn load(&mut self, number: &str) -> Result<Option<&CarSeries>> {
        if !self.cars.contains_key(number) {
            let path = self.dir.join(format!("source/car_data/driver-{number}.parquet"));
            let data = if path.exists() {
                let t = crate::table::Table::read(&path)?;
                let ok = t.has("nGear") && t.has("RPM");
                ok.then(|| -> Result<_> {
                    let pos = self.dir.join(format!("source/pos_data/driver-{number}.parquet"));
                    let (pos_date, z) = if pos.exists() {
                        let p = crate::table::Table::read(&pos)?;
                        if p.has("Z") {
                            (p.i64s("Date")?.into_iter().map(|d| d.unwrap_or(i64::MIN)).collect(), p.f64s("Z")?)
                        } else {
                            (vec![], vec![])
                        }
                    } else {
                        (vec![], vec![])
                    };
                    Ok(CarSeries {
                        date: t.i64s("Date")?.into_iter().map(|d| d.unwrap_or(i64::MIN)).collect(),
                        gear: t.f64s("nGear")?,
                        rpm: t.f64s("RPM")?,
                        brake: if t.has("Brake") { t.bools("Brake")? } else { vec![None; t.len()] },
                        pos_date,
                        z,
                    })
                }).transpose()?
            } else {
                None
            };
            self.cars.insert(number.to_string(), data);
        }
        Ok(self.cars[number].as_ref())
    }

    /// The gear and engine speed of the sample nearest `when` (ns).
    fn at(&mut self, number: &str, when: i64) -> Result<(Option<i32>, Option<f64>)> {
        let Some(c) = self.load(number)? else { return Ok((None, None)) };
        let Some(k) = nearest(&c.date, when) else { return Ok((None, None)) };
        Ok((c.gear[k].map(|g| g as i32), c.rpm[k]))
    }

    /// Gear and brake (nearest sample within 1 s) and height (positions, linear between samples within 2 s) at each of
    /// `times` (s from `start` ns).
    pub(crate) fn channels(&mut self, number: &str, start: i64, times: &[f64]) -> Result<Channels> {
        let n = times.len();
        let Some(c) = self.load(number)? else { return Ok(Channels { gear: vec![None; n], brake: vec![None; n], height: vec![None; n] }) };
        let mut out = Channels { gear: Vec::with_capacity(n), brake: Vec::with_capacity(n), height: Vec::with_capacity(n) };
        for &t in times {
            let when = start + (t * 1e9) as i64;
            match nearest(&c.date, when) {
                Some(k) => {
                    out.gear.push(c.gear[k].map(|g| g as i16));
                    out.brake.push(c.brake[k].map(|b| if b { 1.0 } else { 0.0 }));
                }
                None => {
                    out.gear.push(None);
                    out.brake.push(None);
                }
            }
            // height: Z is in decimetres
            let j = c.pos_date.partition_point(|&d| d < when);
            let h = if j > 0 && j < c.pos_date.len() && c.pos_date[j] - c.pos_date[j - 1] <= 2_000_000_000 {
                match (c.z[j - 1], c.z[j]) {
                    (Some(a), Some(b)) => {
                        let f = (when - c.pos_date[j - 1]) as f64 / (c.pos_date[j] - c.pos_date[j - 1]).max(1) as f64;
                        Some(((a + (b - a) * f) / 10.0) as f32)
                    }
                    _ => None,
                }
            } else {
                None
            };
            out.height.push(h);
        }
        Ok(out)
    }
}

/// The sample of a sorted time series nearest `when`, if within 1 s.
fn nearest(date: &[i64], when: i64) -> Option<usize> {
    if date.is_empty() {
        return None;
    }
    let j = date.partition_point(|&d| d < when);
    let k = match (j.checked_sub(1), (j < date.len()).then_some(j)) {
        (Some(a), Some(b)) => if (when - date[a]).abs() <= (date[b] - when).abs() { a } else { b },
        (Some(a), None) => a,
        (None, Some(b)) => b,
        (None, None) => return None,
    };
    ((date[k] - when).abs() <= 1_000_000_000).then_some(k)
}

/// How far around a point its time is corrected from the positions (m), the speed under which a car's own speed says too little (km/h),
/// and how far a point may be off the lap's own clock to count (s).
const AROUND_M: f64 = 300.0;
const CRAWL_KMH: f64 = 40.0;
const MOST_OFF_S: f64 = 0.3;

/// A lap's time along the reference, every TRACE_STEP_M and at the line. The position feed comes about four times a second at uneven
/// times, so a time read from it is about 0.05 s off. The car's speed is even: the lap runs at its measured speed, and the positions
/// correct it slowly, by the mean difference around each point, with the error of the lap's own clock taken out. The lap starts at 0 and
/// ends at the official lap time; `pinned` also holds it to the official sector times.
#[derive(Debug, Clone)]
struct Clocked {
    at: Vec<f64>,
    time: Vec<f64>,
}

impl Clocked {
    fn new(at_ref: &[f64], lap: &Trace, length: f64, lap_s: f64) -> Self {
        // the points up to the line, then the line itself
        let mut at: Vec<f64> = (0..=(length / TRACE_STEP_M) as usize).map(|k| k as f64 * TRACE_STEP_M).filter(|d| *d < length - 1.0).collect();
        let mut read: Vec<f64> = at.iter().map(|d| interp(*d, at_ref, &lap.time)).collect();
        let mut speed: Vec<f64> = at.iter().map(|d| interp(*d, at_ref, &lap.speed)).collect();
        at.push(length);
        read.push(lap_s.max(read[read.len() - 1]));
        speed.push(speed[speed.len() - 1]);
        let n = at.len();
        let mut own = vec![0.0; n];
        for k in 1..n {
            own[k] = own[k - 1] + (at[k] - at[k - 1]) / (((speed[k] + speed[k - 1]) / 2.0).max(CRAWL_KMH) / 3.6);
        }
        let scale = lap_s / own[n - 1];
        own.iter_mut().for_each(|t| *t *= scale);
        let off: Vec<f64> = read.iter().zip(&own).map(|(r, o)| r - o).collect();
        let clock = crate::envelope::numeric::median(&off);
        // a point further off than the feed's unevenness (the ends of a lap whose clock is off) says nothing
        let w = AROUND_M / TRACE_STEP_M;
        let time = (0..n).map(|k| {
            let (mut sum, mut all) = (0.0, 0.0);
            for j in k.saturating_sub(w as usize)..=(k + w as usize).min(n - 1) {
                let o = off[j] - clock;
                if o.abs() <= MOST_OFF_S {
                    let g = 1.0 - j.abs_diff(k) as f64 / (w + 1.0);
                    sum += g * o;
                    all += g;
                }
            }
            own[k] + if all > 0.0 { sum / all } else { 0.0 }
        }).collect();
        Clocked { at, time }.through(&[], lap_s)
    }

    /// Moved so that the lap passes `points` (m, s), the line at 0 and the finish at the lap time; evenly in between.
    fn through(self, points: &[(f64, f64)], lap_s: f64) -> Self {
        let finish = self.at[self.at.len() - 1];
        let mut pins = vec![(0.0, 0.0)];
        for p in points {
            let before = pins[pins.len() - 1];
            if p.0 > before.0 && p.1 > before.1 && p.0 < finish && p.1 < lap_s {
                pins.push(*p);
            }
        }
        pins.push((finish, lap_s));
        let at: Vec<f64> = pins.iter().map(|p| p.0).collect();
        let shift: Vec<f64> = pins.iter().map(|p| p.1 - self.time_at(p.0)).collect();
        let time = self.at.iter().zip(&self.time).map(|(d, t)| t + interp(*d, &at, &shift)).collect();
        Clocked { at: self.at, time }
    }

    fn time_at(&self, at: f64) -> f64 {
        interp(at, &self.at, &self.time)
    }

    fn place_at(&self, time: f64) -> f64 {
        interp(time, &self.time, &self.at)
    }
}

/// A driver's lowest and highest speed between two reference distances.
fn speeds_between(at_ref: &[f64], lap: &Trace, a: f64, b: f64) -> (f64, f64) {
    at_ref.iter().zip(&lap.speed).filter(|(x, _)| **x >= a && **x <= b)
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), (_, v)| (lo.min(*v), hi.max(*v)))
}

/// Lays laps on a session's reference lap (metres along it). By positions when the lap's positions keep time with its timing
/// (the car is at the line when the lap starts: within IN_STEP_M of the field's median start point); else (older data, where
/// a car's positions can run seconds off its timing) by the speed trace, laid on the reference by lap fraction.
pub(crate) struct Placer {
    /// The median of the quickest REFERENCE laps.
    pub reference: Trace,
    /// The same from laps that start at the line, for placing by position.
    path: Option<Trace>,
    line: (f64, f64),
}

impl Placer {
    /// `laps`: the laps that define the session, quickest first.
    pub(crate) fn new(laps: &[&Trace]) -> Self {
        let reference = reference_lap(&laps.iter().take(REFERENCE).copied().collect::<Vec<_>>());
        let median = |v: Vec<f64>| crate::envelope::numeric::median(&v);
        let line = (median(laps.iter().map(|t| t.x[0]).collect()), median(laps.iter().map(|t| t.y[0]).collect()));
        let stepped: Vec<&Trace> = laps.iter().copied().filter(|t| (t.x[0] - line.0).hypot(t.y[0] - line.1) <= IN_STEP_M).take(REFERENCE).collect();
        let path = (stepped.len() >= MIN_STEPPED).then(|| reference_lap(&stepped));
        Placer { reference, path, line }
    }

    /// Each sample of `lap` in metres along the reference.
    pub(crate) fn place(&self, lap: &Trace) -> Vec<f64> {
        let length = self.reference.length();
        let in_step = (lap.x[0] - self.line.0).hypot(lap.y[0] - self.line.1) <= IN_STEP_M;
        match &self.path {
            Some(path) if in_step => {
                // positions that do not reach round the line (a gap or a jump in the feed): by speed instead
                let on = on_reference(lap, path);
                if on.last().copied().unwrap_or(0.0) < MIN_COVER * path.length() {
                    matched_by_speed(lap, &self.reference)
                } else {
                    on.into_iter().map(|d| d / path.length() * length).collect()
                }
            }
            _ => matched_by_speed(lap, &self.reference),
        }
    }
}

pub struct Corners {
    entrants: crate::threads::Once<Entrants>,
    maps: crate::threads::Once<(BTreeMap<String, String>, HashMap<String, String>)>,
}

impl Corners {
    pub fn new() -> Self {
        Corners { entrants: crate::threads::Once::new(), maps: crate::threads::Once::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        self.entrants.get_or_make(|| Entrants::load(data.root()))
    }

    /// Event -> layout version, and each layout map's fingerprint.
    fn maps(&self, data: &DataVersions) -> Result<&(BTreeMap<String, String>, HashMap<String, String>)> {
        self.maps.get_or_make(|| {
            let p = LayoutMaps::new();
            let fps = p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs))).collect();
            Ok((event_layouts(data.root())?, fps))
        })?;
        Ok(self.maps.get().unwrap())
    }
}

impl Default for Corners {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for Corners {
    fn kind(&self) -> &'static str {
        "telemetry.corners"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let (layouts, fps) = self.maps(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "Q" | "SQ")) {
            let (Some(v), Some(layout)) = (data.session_versions.get(&s.session_id), layouts.get(&s.event_key)) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("entrants/{}", s.session_id), entrants.version(&s.session_id));
            inputs.insert(format!("circuits.maps/{layout}"), fps.get(layout).cloned().unwrap_or_else(|| NO_MAP.into()));
            if let Some(o) = turn_offset(&s.event_key, &s.session_type) {
                inputs.insert(format!("corner-offset/{}", s.session_id), o.to_string());
            }
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let layout = self.maps(data)?.0.get(&info.event_key).context("no layout")?.clone();
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "SQ" { "sprint_qualifying" } else { "qualifying" };
        let reason = |why: &str, tx: &mut postgres::Transaction| -> Result<()> {
            tx.execute(
                "insert into analysis.corner_sessions (output_id, session_id, event_key, season, round, session, layout_id, reason)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &layout, &why],
            )?;
            Ok(())
        };
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let laps = read_laps(&dir.join("normalized/laps.parquet"))?;
        if laps.is_empty() {
            return reason("no laps", tx);
        }
        // in a session with wet running the laps are still laid on the reference (any tyre), but the corner speeds and
        // sections are not compared: the session stays unmeasured with its reason
        let wet = wet_running(&laps);
        const WET_REASON: &str = "wet running: corner speeds are compared in the dry only";
        let free = free_laps(&laps);
        // car number -> (code, team name), from the timing feed
        let names: HashMap<String, (String, String)> = {
            let t = crate::table::Table::read(&dir.join("normalized/laps.parquet"))?;
            let (num, code, team) = (t.strings("DriverNumber")?, t.strings("Driver")?, t.strings("Team")?);
            (0..t.len()).filter_map(|i| Some((num[i].clone()?, (code[i].clone().unwrap_or_default(), team[i].clone().unwrap_or_default())))).collect()
        };
        // per driver: clean laps in free air, fastest first
        let mut clean: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
        for i in (if wet { clean_any_tyre(&laps) } else { clean_all(&laps) }).into_iter().filter(|&i| free[i]) {
            clean.entry(laps[i].driver.as_str()).or_default().push(i);
        }
        let mut telemetry = Telemetry::new(&dir);
        let mut traces: Vec<(String, i64, Trace)> = vec![];
        let mut left_out: Vec<String> = vec![];
        let mut lap_of: HashMap<String, usize> = HashMap::new();
        for (driver, rows) in &clean {
            let best = laps[rows[0]].lap_time.unwrap_or(0) as f64;
            let (mut frozen, mut missing) = (0, 0);
            let mut found = None;
            for &i in rows.iter().filter(|&&i| laps[i].lap_time.unwrap_or(0) as f64 <= best * WITHIN).take(TRIES) {
                match telemetry.trace(&laps[i])? {
                    None => missing += 1,
                    Some(t) if frozen_speed(&t) => frozen += 1,
                    Some(t) => {
                        found = Some((laps[i].lap_time.unwrap_or(0), t));
                        lap_of.insert(driver.to_string(), i);
                        break;
                    }
                }
            }
            match found {
                Some((ns, t)) => traces.push((driver.to_string(), ns, t)),
                None => {
                    let code = names.get(*driver).map(|n| n.0.clone()).unwrap_or_else(|| driver.to_string());
                    left_out.push(if frozen > 0 {
                        format!("{code}: the car's speed feed froze on {} within 1 % of their best", if frozen + missing == 1 { "the only clean lap".to_string() } else { format!("all {} clean laps", frozen + missing) })
                    } else {
                        format!("{code}: no car telemetry for their clean laps")
                    });
                }
            }
        }
        traces.sort_by_key(|t| t.1);
        if let Some(fastest) = traces.first().map(|t| t.1 as f64) {
            let (keep, slow): (Vec<_>, Vec<_>) = traces.into_iter().partition(|t| t.1 as f64 <= fastest * WITHIN_FIELD);
            for (number, _, _) in slow {
                let code = names.get(&number).map(|n| n.0.clone()).unwrap_or_else(|| number.clone());
                left_out.push(format!("{code}: their best clean lap in free air was over 107 % of the session's fastest"));
            }
            traces = keep;
        }
        if traces.len() < REFERENCE {
            return reason(if wet { WET_REASON } else { "fewer than 5 drivers with a clean lap in free air and its telemetry" }, tx);
        }
        let map = map_output(tx, target, &layout)?;
        let row = tx.query_opt("select corners, length_m from analysis.layout_maps where output_id = $1 and kind = 'telemetry'", &[&map])?;
        let Some(row) = row else { return reason("no map of this layout with its numbered turns", tx) };
        let (turns, map_length): (Value, f64) = (row.get(0), row.get(1));
        let placer = Placer::new(&traces.iter().map(|t| &t.2).collect::<Vec<_>>());
        let reference = &placer.reference;
        let length = reference.length();
        let mut turn_at: Vec<(String, f64)> = turns.as_array().cloned().unwrap_or_default().iter().filter_map(|t| {
            let name = format!("{}{}", t.get("number")?.as_i64()?, t.get("letter").and_then(Value::as_str).unwrap_or(""));
            Some((name, t.get("distance_m")?.as_f64()? / map_length * length))
        }).collect();
        if let Some(o) = turn_offset(&info.event_key, &info.session_type) {
            for t in &mut turn_at {
                t.1 = (t.1 + o).clamp(0.0, length);
            }
        }
        turn_at.sort_by(|a, b| a.1.total_cmp(&b.1));
        let mut secs = sections(reference);
        for (name, at) in &turn_at {
            if let Some(s) = secs.iter_mut().find(|s| *at >= s.start_m && *at <= s.end_m) {
                s.turns.push(name.clone());
            }
        }
        let place = |lap: &Trace| placer.place(lap);
        let mut placed: Vec<(String, i64, Trace, Vec<f64>)> = vec![];
        for (number, ns, lap) in traces {
            let at_ref = place(&lap);
            placed.push((number, ns, lap, at_ref));
        }
        let clocked: Vec<Clocked> = placed.iter().map(|(_, ns, lap, at_ref)| Clocked::new(at_ref, lap, length, *ns as f64 / 1e9)).collect();
        // when each lap crossed a sector line, by the official timing
        let crossed = |number: &str, which: usize| -> Option<f64> {
            let l = &laps[*lap_of.get(number)?];
            let start = l.time? - l.lap_time?;
            Some((if which == 1 { l.s1? } else { l.s2? } - start) as f64 / 1e9)
        };
        // the sector lines on the reference: where the laps were at that moment (median over the laps)
        let sector_at = |which: usize| -> Option<f64> {
            let at: Vec<f64> = placed.iter().zip(&clocked).filter_map(|(p, c)| Some(c.place_at(crossed(&p.0, which)?))).collect();
            (!at.is_empty()).then(|| crate::envelope::numeric::median(&at))
        };
        let (sector1, sector2) = (sector_at(1), sector_at(2));
        let clocked: Vec<Clocked> = placed.iter().zip(clocked).map(|(p, c)| {
            let points: Vec<(f64, f64)> = [(sector1, 1), (sector2, 2)].into_iter().filter_map(|(at, which)| Some((at?, crossed(&p.0, which)?))).collect();
            c.through(&points, p.1 as f64 / 1e9)
        }).collect();
        tx.execute(
            "insert into analysis.corner_sessions (output_id, session_id, event_key, season, round, session, layout_id, length_m,
                 reference_drivers, measured, left_out, sector1_m, sector2_m, reason)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &layout, &length,
              &(REFERENCE as i32), &!wet, &left_out, &sector1, &sector2, &(if wet { WET_REASON } else { "" })],
        )?;
        let mut corner_sections_rows = crate::rows::Rows::of(
            tx,
            "analysis.corner_sections",
            "output_id, session_id, section, straight, start_m, end_m, turns, min_speed, max_speed",
        )?;
        for (k, s) in secs.iter().enumerate().filter(|_| !wet) {
            let (lo, hi) = speeds_between(&reference.distance, &reference, s.start_m, s.end_m);
            corner_sections_rows.add(&[&output_id, &info.session_id, &(k as i32), &s.straight, &s.start_m, &s.end_m, &s.turns, &lo, &hi])?;
        }
        corner_sections_rows.save(tx)?;
        let entrants = self.entrants(data)?.of(&info.session_id);
        let mut gears = Gears::new(&dir);
        let mut corner_driver_sections_rows = crate::rows::Rows::of(
            tx,
            "analysis.corner_driver_sections",
            "output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, lap_time_s,
             section, time_s, min_speed, max_speed",
        )?;
        let mut corner_driver_traces_rows = crate::rows::Rows::of(
            tx,
            "analysis.corner_driver_traces",
            "output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, lap_time_s, step_m,
             speed, throttle, time_s, top_speed, top_gear, top_rpm, gear, brake, height_m",
        )?;
        let mut corner_driver_turns_rows = crate::rows::Rows::of(
            tx,
            "analysis.corner_driver_turns",
            "output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, turn, turn_order,
             distance_m, apex_speed, apex_at_m, brake_at_m, entry_speed",
        )?;
        for ((number, lap_ns, lap, at_ref), clocked) in placed.iter().zip(&clocked) {
            let e = entrants.get(number.as_str());
            let (code, team) = names.get(number).cloned().unwrap_or_default();
            let (driver_id, team_id) = (e.and_then(|e| e.driver_id.clone()), e.and_then(|e| e.team_id.clone()));
            let lap_s = *lap_ns as f64 / 1e9;
            for (k, s) in secs.iter().enumerate().filter(|_| !wet) {
                let end = if k + 1 == secs.len() { lap_s } else { clocked.time_at(s.end_m) };
                let t = end - if k == 0 { 0.0 } else { clocked.time_at(s.start_m) };
                let (lo, hi) = speeds_between(&at_ref, lap, s.start_m, s.end_m);
                corner_driver_sections_rows.add(&[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, &lap_s, &(k as i32), &t, &lo, &hi])?;
            }
            // the lap every TRACE_STEP_M of the reference, and its top speed with the gear and engine speed there
            let grid: Vec<f64> = (0..=(length / TRACE_STEP_M) as usize).map(|k| k as f64 * TRACE_STEP_M).collect();
            let on = |v: &[f64]| -> Vec<f64> { grid.iter().map(|g| interp(*g, at_ref, v)).collect() };
            let top = (0..lap.speed.len()).max_by(|a, b| lap.speed[*a].total_cmp(&lap.speed[*b])).unwrap_or(0);
            let (gear, rpm) = match lap_of.get(number) {
                Some(&i) => gears.at(number, laps[i].start_date.unwrap_or(0) + (lap.time[top] * 1e9) as i64)?,
                None => (None, None),
            };
            let times = on(&lap.time);
            let ch = match lap_of.get(number).and_then(|&i| laps[i].start_date) {
                Some(start) => gears.channels(number, start, &times)?,
                None => Channels { gear: vec![None; times.len()], brake: vec![None; times.len()], height: vec![None; times.len()] },
            };
            corner_driver_traces_rows.add(&[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, &lap_s, &TRACE_STEP_M,
                  &on(&lap.speed), &on(&lap.throttle), &times, &lap.speed[top], &gear, &rpm, &ch.gear, &ch.brake, &ch.height])?;
            for (j, (name, at)) in turn_at.iter().enumerate().filter(|_| !wet) {
                let before = if j > 0 { (at - turn_at[j - 1].1) / 2.0 } else { APEX_WINDOW_M };
                let after = if j + 1 < turn_at.len() { (turn_at[j + 1].1 - at) / 2.0 } else { APEX_WINDOW_M };
                let (lo, _) = speeds_between(&at_ref, lap, at - before.min(APEX_WINDOW_M), at + after.min(APEX_WINDOW_M));
                if lo.is_finite() {
                    let since = if j > 0 { turn_at[j - 1].1 } else { 0.0 };
                    let b = braking(at_ref, lap, at - before.min(APEX_WINDOW_M), at + after.min(APEX_WINDOW_M), since);
                    corner_driver_turns_rows.add(&[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, name, &(j as i32), at, &lo,
                          &b.apex_at, &b.brake_at, &b.entry_speed])?;
                }
            }
        }
        corner_driver_sections_rows.save(tx)?;
        corner_driver_traces_rows.save(tx)?;
        corner_driver_turns_rows.save(tx)?;
        // each run's quickest lap, on the same reference
        let segments = crate::teammates::qualifying::lap_segments(&dir.join("normalized"))?;
        let prefix = if info.session_type == "SQ" { "S" } else { "" };
        let grid: Vec<f64> = (0..=(length / TRACE_STEP_M) as usize).map(|k| k as f64 * TRACE_STEP_M).collect();
        let push = |l: &crate::envelope::extract::TimedLap| {
            l.lap_time.is_some() && l.start_date.is_some() && l.time.is_some() && !l.pit_in && !l.pit_out && l.accurate && !l.deleted
                && !l.compound.is_empty() && l.compound != "UNKNOWN" && l.track_status == "1"
        };
        let mut by_driver: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
        for (i, l) in laps.iter().enumerate() {
            by_driver.entry(l.driver.as_str()).or_default().push(i);
        }
        let mut run_left_out: Vec<String> = vec![];
        let mut corner_run_laps_rows = crate::rows::Rows::of(
            tx,
            "analysis.corner_run_laps",
            "output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, segment, run,
             started_s, lap_time_s, s1_s, s2_s, s3_s, compound, free, step_m, speed, throttle, time_s, gear,
             brake, height_m",
        )?;
        for (number, rows) in &by_driver {
            let Some(best) = rows.iter().filter(|&&i| push(&laps[i])).filter_map(|&i| laps[i].lap_time).min() else { continue };
            // a new run at every lap out of the pits; each run's quickest lap within 107 % of the driver's best
            let mut runs: BTreeMap<usize, usize> = BTreeMap::new();
            let mut run = 0;
            for (k, &i) in rows.iter().enumerate() {
                if k == 0 || laps[i].pit_out {
                    run += 1;
                }
                let t = laps[i].lap_time.unwrap_or(i64::MAX);
                if push(&laps[i]) && t as f64 <= best as f64 * WITHIN_FIELD {
                    let e = runs.entry(run).or_insert(i);
                    if t < laps[*e].lap_time.unwrap_or(i64::MAX) {
                        *e = i;
                    }
                }
            }
            let e = entrants.get(*number);
            let (code, team) = names.get(*number).cloned().unwrap_or_default();
            let (driver_id, team_id) = (e.and_then(|e| e.driver_id.clone()), e.and_then(|e| e.team_id.clone()));
            let mut count: HashMap<Option<String>, i32> = HashMap::new();
            for i in runs.into_values() {
                let l = &laps[i];
                let segment = segments.as_ref().and_then(|s| s[i].clone()).map(|s| format!("{prefix}{s}"));
                let n = count.entry(segment.clone()).or_insert(0);
                *n += 1;
                let name = format!("{code} {}run {}", segment.as_ref().map(|s| format!("{s} ")).unwrap_or_default(), n);
                let lap = match telemetry.trace(l)? {
                    None => {
                        run_left_out.push(format!("{name}: no car telemetry for its lap"));
                        continue;
                    }
                    Some(t) if frozen_speed(&t) => {
                        run_left_out.push(format!("{name}: the car's speed feed froze on its lap"));
                        continue;
                    }
                    Some(t) => t,
                };
                let at_ref = place(&lap);
                let (lt, end) = (l.lap_time.unwrap(), l.time.unwrap());
                let start = end - lt;
                let secs = |ns: i64| ns as f64 / 1e9;
                let s1 = l.s1.map(|a| secs(a - start));
                let s2 = l.s1.zip(l.s2).map(|(a, b)| secs(b - a));
                let s3 = l.s2.map(|b| secs(end - b));
                let on = |v: &[f64]| -> Vec<f32> { grid.iter().map(|g| interp(*g, &at_ref, v) as f32).collect() };
                let times = on(&lap.time);
                let ch = match l.start_date {
                    Some(sd) => gears.channels(number, sd, &times.iter().map(|&t| t as f64).collect::<Vec<_>>())?,
                    None => Channels { gear: vec![None; times.len()], brake: vec![None; times.len()], height: vec![None; times.len()] },
                };
                corner_run_laps_rows.add(&[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, &segment, &*n, &secs(start), &secs(lt),
                      &s1, &s2, &s3, &l.compound, &free[i], &TRACE_STEP_M, &on(&lap.speed), &on(&lap.throttle), &times, &ch.gear, &ch.brake, &ch.height])?;
            }
        }
        corner_run_laps_rows.save(tx)?;
        tx.execute("update analysis.corner_sessions set run_left_out = $3 where output_id = $1 and session_id = $2",
                   &[&output_id, &info.session_id, &run_left_out])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trace(throttle: &[f64]) -> Trace {
        let n = throttle.len();
        Trace {
            distance: (0..n).map(|i| i as f64 * 10.0).collect(),
            x: vec![0.0; n],
            y: vec![0.0; n],
            speed: vec![200.0; n],
            throttle: throttle.to_vec(),
            time: (0..n).map(|i| i as f64 * 0.18).collect(),
            drs_closed: vec![false; n],
        }
    }

    #[test]
    fn a_frozen_speed_is_caught_and_a_held_top_speed_is_not() {
        // 60 points 5 m apart along x, 0.06 s each (300 km/h), the speed varying by 1 km/h: positions agree
        let mut t = trace(&vec![100.0; 60]);
        t.x = (0..60).map(|i| i as f64 * 5.0).collect();
        t.time = (0..60).map(|i| i as f64 * 0.06).collect();
        t.speed = (0..60).map(|i| 300.0 + (i / 10 % 2) as f64).collect();
        assert!(!frozen_speed(&t));
        // the feed stuck at 200 for 2.4 s while the car kept doing 300
        for v in t.speed.iter_mut().take(60).skip(20) { *v = 200.0; }
        assert!(frozen_speed(&t));
        // a held 320 km/h at full throttle for 1.8 s whose noisy positions read 360 (11 % off): a top speed, not a freeze
        let mut t = trace(&vec![100.0; 40]);
        t.x = (0..40).map(|i| i as f64 * 5.0).collect();
        t.time = (0..40).map(|i| i as f64 * 0.05).collect();
        t.speed = vec![320.0; 40];
        assert!(!frozen_speed(&t));
        // the same with the feed's bad throttle samples (104): judged at 10 %
        t.throttle = vec![104.0; 40];
        assert!(frozen_speed(&t));
        // a held-looking 280 while the positions say 200 (a stuck value through a corner): a freeze
        let mut t = trace(&vec![100.0; 40]);
        t.x = (0..40).map(|i| i as f64 * 5.0).collect();
        t.time = (0..40).map(|i| i as f64 * 0.09).collect();
        t.speed = vec![280.0; 40];
        assert!(frozen_speed(&t));
        // one speed for 5 s is frozen even when the positions average out to it
        let mut t = trace(&vec![100.0; 100]);
        t.x = (0..100).map(|i| i as f64 * 5.0).collect();
        t.time = (0..100).map(|i| i as f64 * 0.06).collect();
        t.speed = vec![300.0; 100];
        assert!(frozen_speed(&t));
    }

    #[test]
    fn braking_starts_at_the_last_high_speed_before_the_apex() {
        // 310 km/h, braking from 400 m to the 90 km/h apex at 520 m, back up after
        let mut lap = trace(&vec![100.0; 100]);
        lap.speed = lap.distance.iter().map(|d| if *d <= 400.0 { 310.0 } else if *d <= 520.0 { 310.0 - (d - 400.0) / 120.0 * 220.0 } else { 90.0 + (d - 520.0) }).collect();
        lap.speed[20] = 312.0; // the peak, 200 m before the braking: it is still the highest speed within 600 m
        let at_ref = lap.distance.clone();
        let b = braking(&at_ref, &lap, 480.0, 560.0, 0.0);
        assert_eq!(b.apex_at, Some(520.0));
        assert_eq!(b.brake_at, Some(200.0));
        // from the previous turn at 300 m on: the braking starts at the end of the straight (the first 310 after 300 m)
        let b = braking(&at_ref, &lap, 480.0, 560.0, 300.0);
        assert_eq!((b.brake_at, b.entry_speed), (Some(400.0), Some(310.0)));
        // a turn taking less than 30 km/h off has no braking point
        lap.speed = vec![300.0; 100];
        lap.speed[52] = 280.0;
        assert_eq!(braking(&at_ref, &lap, 480.0, 560.0, 0.0).brake_at, None);
    }

    #[test]
    fn straights_and_corners_cover_the_lap() {
        // 0-300 m flat (straight), 310-390 lifting (corner), 400-450 flat but only 50 m (stays in the corner), 460-990 flat
        let mut th = vec![100.0; 100];
        for v in th.iter_mut().take(40).skip(31) { *v = 30.0; }
        th[45] = 50.0;
        let s = sections(&trace(&th));
        assert_eq!(s.iter().map(|x| x.straight).collect::<Vec<_>>(), vec![true, false, true]);
        assert_eq!((s[0].start_m, s[0].end_m), (0.0, 300.0));
        assert_eq!((s[1].start_m, s[1].end_m), (300.0, 460.0));
        assert_eq!((s[2].start_m, s[2].end_m), (460.0, 990.0));
    }

    #[test]
    fn section_times_add_up_to_the_lap() {
        let mut th = vec![100.0; 100];
        for v in th.iter_mut().take(60).skip(40) { *v = 20.0; }
        let mut lap = trace(&th);
        lap.x = (0..100).map(|i| i as f64 * 10.0).collect();
        let at_ref = on_reference(&lap, &lap);
        let s = sections(&lap);
        let c = Clocked::new(&at_ref, &lap, lap.length(), *lap.time.last().unwrap());
        let total: f64 = s.iter().map(|x| c.time_at(x.end_m) - c.time_at(x.start_m)).sum();
        assert!((total - *lap.time.last().unwrap()).abs() < 1e-9);
    }

    #[test]
    fn a_lap_is_timed_by_its_speed_not_by_the_uneven_positions() {
        // 4 km with a slow corner in the middle of each kilometre; true time at every 10 m
        let speed: Vec<f64> = (0..=400).map(|k| 300.0 - 200.0 * (-(((k % 100) as f64 - 50.0) / 15.0).powi(2)).exp()).collect();
        let mut truth = vec![0.0];
        for k in 1..speed.len() {
            truth.push(truth[k - 1] + 10.0 / ((speed[k] + speed[k - 1]) / 7.2));
        }
        // the times read are up to 0.12 s early or late, and the whole clock runs 1.3 s ahead
        let read: Vec<f64> = truth.iter().enumerate().map(|(k, t)| t - 1.3 + 0.12 * (k as f64 * 1.7).sin()).collect();
        let mut lap = trace(&vec![100.0; speed.len()]);
        (lap.speed, lap.time) = (speed, read);
        let (at_ref, lap_s) = (lap.distance.clone(), truth[400]);
        let c = Clocked::new(&at_ref, &lap, 4000.0, lap_s);
        let worst = (0..=400).map(|k| (c.time_at(k as f64 * 10.0) - truth[k]).abs()).fold(0.0, f64::max);
        assert!(worst < 0.03, "{worst}");
        assert!((c.place_at(truth[130]) - 1300.0).abs() < 3.0);
        // held to a sector time it passes there exactly, and still starts at 0 and ends at the lap time
        let c = c.through(&[(1300.0, truth[130] + 0.05), (1200.0, 1.0)], lap_s);
        assert!((c.time_at(1300.0) - truth[130] - 0.05).abs() < 1e-9 && c.time_at(0.0).abs() < 1e-9 && (c.time_at(4000.0) - lap_s).abs() < 1e-9);
    }

    #[test]
    fn a_lap_whose_feed_runs_late_is_slid_back_into_place() {
        // reference: a slow corner at 400-500 m; the lap: the same, but its trace says 450-550 m (50 m late)
        let speeds = |at: f64| if (400.0..=500.0).contains(&at) { 90.0 } else { 300.0 };
        let mut reference = trace(&vec![100.0; 100]);
        reference.speed = reference.distance.iter().map(|d| speeds(*d)).collect();
        let mut lap = reference.clone();
        lap.speed = lap.distance.iter().map(|d| speeds(d - 50.0)).collect();
        let at_ref = matched_by_speed(&lap, &reference);
        assert!((at_ref[50] - 450.0).abs() < 1e-9);
    }

    #[test]
    fn a_lap_is_placed_by_its_positions_not_its_speed() {
        // reference: a straight line 0-990 m; the lap's positions are the same line, but its distances (from a frozen
        // speed) run 20 % long: each point still lands where the car really was
        let mut reference = trace(&vec![100.0; 100]);
        reference.x = (0..100).map(|i| i as f64 * 10.0).collect();
        let mut lap = reference.clone();
        lap.distance = lap.distance.iter().map(|d| d * 1.2).collect();
        let at_ref = on_reference(&lap, &reference);
        for (a, b) in at_ref.iter().zip(&reference.distance) {
            assert!((a - b).abs() < 1e-9);
        }
        // a point that drifts back (noise) never moves the lap backwards
        lap.x[50] = lap.x[49] - 3.0;
        let at_ref = on_reference(&lap, &reference);
        assert!(at_ref.windows(2).all(|w| w[1] >= w[0]));
    }
}


