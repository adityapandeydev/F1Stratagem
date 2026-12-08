//! Straights and corners of every dry qualifying and sprint qualifying session from 2018 (`telemetry.corners`).
//!
//! Each driver's fastest clean lap in free air (timed, accurate, not deleted, no pit lap, dry tyres, green, no other car
//! within 2 s ahead at the start, first or second sector line) is put on distance from its telemetry. The session's
//! reference lap is the median of the five quickest drivers' laps. On it, a straight is a stretch of at least 200 m at
//! full throttle (98 % and over); everything between two straights is a corner section, named by the official numbered
//! turns that fall in it (from the layout's map; a flat-out kink sits in its straight). Every driver's lap is laid on the
//! reference by lap fraction, so each section's time is the driver's time between its two ends; the sections add up to
//! the official lap time (the last section ends at it). Per section: time, lowest and highest speed; per numbered turn: the lowest speed within 60 m of it (the apex
//! speed, at most halfway to the next turn). Corner type from the reference's lowest speed: slow under 120 km/h, medium
//! 120-200, fast 200 and over.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};
use serde_json::Value;

use crate::circuit_maps::{event_layouts, LayoutMaps};
use crate::envelope::extract::{clean_all, free_laps, read_laps, wet_running, Telemetry};
use crate::envelope::numeric::interp;
use crate::envelope::track::{reference_lap, Trace, FULL_THROTTLE};
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::timing::entrants::Entrants;

const FIRST_SEASON: i64 = 2018;
/// Shortest full-throttle stretch that is a straight (m).
pub const MIN_STRAIGHT_M: f64 = 200.0;
/// Drivers in the reference lap.
const REFERENCE: usize = 5;
/// Apex search either side of a numbered turn (m).
const APEX_WINDOW_M: f64 = 60.0;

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

/// A driver's time at each reference distance, the lap laid on the reference by lap fraction.
fn time_at(lap: &Trace, reference_length: f64, at: f64) -> f64 {
    let f: Vec<f64> = lap.distance.iter().map(|x| x / lap.length() * reference_length).collect();
    interp(at, &f, &lap.time)
}

fn speeds_between(lap: &Trace, reference_length: f64, a: f64, b: f64) -> (f64, f64) {
    let scale = reference_length / lap.length();
    lap.distance.iter().zip(&lap.speed).filter(|(x, _)| **x * scale >= a && **x * scale <= b)
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), (_, v)| (lo.min(*v), hi.max(*v)))
}

/// Nearest reference point to a turn (timing-frame decimetres): its distance (m).
fn turn_distance(reference: &Trace, x_dm: f64, y_dm: f64) -> f64 {
    let (x, y) = (x_dm / 10.0, y_dm / 10.0);
    let k = (0..reference.x.len())
        .min_by(|&a, &b| (reference.x[a] - x).hypot(reference.y[a] - y).total_cmp(&(reference.x[b] - x).hypot(reference.y[b] - y)))
        .unwrap_or(0);
    reference.distance[k]
}

pub struct Corners {
    entrants: std::cell::OnceCell<Entrants>,
    maps: std::cell::OnceCell<(BTreeMap<String, String>, HashMap<String, String>)>,
}

impl Corners {
    pub fn new() -> Self {
        Corners { entrants: std::cell::OnceCell::new(), maps: std::cell::OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }

    /// Event -> layout version, and each layout map's fingerprint.
    fn maps(&self, data: &DataVersions) -> Result<&(BTreeMap<String, String>, HashMap<String, String>)> {
        if self.maps.get().is_none() {
            let p = LayoutMaps::new();
            let fps = p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect();
            let _ = self.maps.set((event_layouts(data.root())?, fps));
        }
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

    fn algorithm_version(&self) -> i32 {
        2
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
            inputs.insert(format!("circuits.maps/{layout}"), fps.get(layout).cloned().unwrap_or_else(|| "none".into()));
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
        if wet_running(&laps) {
            return reason("wet running: corner speeds are compared in the dry only", tx);
        }
        let free = free_laps(&laps);
        let mut best: BTreeMap<&str, usize> = BTreeMap::new();
        for i in clean_all(&laps).into_iter().filter(|&i| free[i]) {
            best.entry(laps[i].driver.as_str()).or_insert(i);
        }
        let mut telemetry = Telemetry::new(&dir);
        let mut traces: Vec<(String, i64, Trace)> = vec![];
        for (driver, &i) in &best {
            if let Some(t) = telemetry.trace(&laps[i])? {
                traces.push((driver.to_string(), laps[i].lap_time.unwrap_or(0), t));
            }
        }
        traces.sort_by_key(|t| t.1);
        if traces.len() < REFERENCE {
            return reason("fewer than 5 drivers with a clean lap in free air and its telemetry", tx);
        }
        let row = tx.query_opt("select corners from analysis.layout_maps_current where layout_id = $1 and kind = 'telemetry'", &[&layout])?;
        let Some(row) = row else { return reason("no map of this layout with its numbered turns", tx) };
        let turns: Value = row.get(0);
        let reference = reference_lap(&traces.iter().take(REFERENCE).map(|t| &t.2).collect::<Vec<_>>());
        let length = reference.length();
        let mut turn_at: Vec<(String, f64)> = turns.as_array().cloned().unwrap_or_default().iter().filter_map(|t| {
            let name = format!("{}{}", t.get("number")?.as_i64()?, t.get("letter").and_then(Value::as_str).unwrap_or(""));
            Some((name, turn_distance(&reference, t.get("x")?.as_f64()?, t.get("y")?.as_f64()?)))
        }).collect();
        turn_at.sort_by(|a, b| a.1.total_cmp(&b.1));
        let mut secs = sections(&reference);
        for (name, at) in &turn_at {
            if let Some(s) = secs.iter_mut().find(|s| *at >= s.start_m && *at <= s.end_m) {
                s.turns.push(name.clone());
            }
        }
        tx.execute(
            "insert into analysis.corner_sessions (output_id, session_id, event_key, season, round, session, layout_id, length_m,
                 reference_drivers, measured)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &layout, &length,
              &(REFERENCE as i32)],
        )?;
        for (k, s) in secs.iter().enumerate() {
            let (lo, hi) = speeds_between(&reference, length, s.start_m, s.end_m);
            tx.execute(
                "insert into analysis.corner_sections (output_id, session_id, section, straight, start_m, end_m, turns, min_speed, max_speed)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                &[&output_id, &info.session_id, &(k as i32), &s.straight, &s.start_m, &s.end_m, &s.turns, &lo, &hi],
            )?;
        }
        let entrants = self.entrants(data)?.of(&info.session_id);
        // car number -> (code, team name), from the timing feed
        let names: HashMap<String, (String, String)> = {
            let t = crate::table::Table::read(&dir.join("normalized/laps.parquet"))?;
            let (num, code, team) = (t.strings("DriverNumber")?, t.strings("Driver")?, t.strings("Team")?);
            (0..t.len()).filter_map(|i| Some((num[i].clone()?, (code[i].clone().unwrap_or_default(), team[i].clone().unwrap_or_default())))).collect()
        };
        for (number, lap_ns, lap) in &traces {
            let e = entrants.get(number.as_str());
            let (code, team) = names.get(number).cloned().unwrap_or_default();
            let (driver_id, team_id) = (e.and_then(|e| e.driver_id.clone()), e.and_then(|e| e.team_id.clone()));
            let lap_s = *lap_ns as f64 / 1e9;
            for (k, s) in secs.iter().enumerate() {
                // the trace ends up to one step short of the line: the last section ends at the official lap time
                let end = if k + 1 == secs.len() { lap_s } else { time_at(lap, length, s.end_m) };
                let t = end - if k == 0 { 0.0 } else { time_at(lap, length, s.start_m) };
                let (lo, hi) = speeds_between(lap, length, s.start_m, s.end_m);
                tx.execute(
                    "insert into analysis.corner_driver_sections (output_id, session_id, driver_number, driver_code, driver_id, team_name,
                         team_id, lap_time_s, section, time_s, min_speed, max_speed)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
                    &[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, &lap_s, &(k as i32), &t, &lo, &hi],
                )?;
            }
            for (j, (name, at)) in turn_at.iter().enumerate() {
                let before = if j > 0 { (at - turn_at[j - 1].1) / 2.0 } else { APEX_WINDOW_M };
                let after = if j + 1 < turn_at.len() { (turn_at[j + 1].1 - at) / 2.0 } else { APEX_WINDOW_M };
                let (lo, _) = speeds_between(lap, length, at - before.min(APEX_WINDOW_M), at + after.min(APEX_WINDOW_M));
                if lo.is_finite() {
                    tx.execute(
                        "insert into analysis.corner_driver_turns (output_id, session_id, driver_number, driver_code, driver_id, team_name,
                             team_id, turn, turn_order, distance_m, apex_speed)
                         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
                        &[&output_id, &info.session_id, number, &code, &driver_id, &team, &team_id, name, &(j as i32), at, &lo],
                    )?;
                }
            }
        }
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
        let lap = trace(&th);
        let s = sections(&lap);
        let total: f64 = s.iter().map(|x| time_at(&lap, lap.length(), x.end_m) - time_at(&lap, lap.length(), x.start_m)).sum();
        assert!((total - *lap.time.last().unwrap()).abs() < 1e-9);
    }
}
