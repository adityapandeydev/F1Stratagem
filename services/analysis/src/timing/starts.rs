//! Job `races.starts`: how quickly every car got away at each standing start, for every race and sprint from 2020.
//!
//! Each car's distance from its grid slot is read from the position feed (about four samples a second, to a decimetre),
//! counted from the moment the session starts. Its launch is the time to cover the first 50 m, against the middle car
//! of the same start: minus is quicker. Distance is read between two samples to about a hundredth of a second, where a
//! speed taken from positions is thrown by a missing sample and the speed feed can hold one value for seconds. The time
//! of the lights is not in the data, so a driver's reaction is part of his launch and is not told apart.
//!
//! A launch further than 0.3 s from the middle must be borne out by the speed feed (the same 50 m from the car's speed):
//! the positions of single cars can run early or late. A speed feed that holds a value only ever makes a car look slower,
//! so a slow launch is given up only when the speed feed has the car clearly quicker.
//!
//! A car is not read when it was not standing in a grid slot, when its positions have a gap over the launch, when they
//! jump (10 m to 50 m in under a second), or when the two feeds disagree. A start is not measured when it was behind the safety car, or when fewer than
//! ten cars or half the cars can be read. Before 2020 the positions run seconds out of step with timing.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::path::Path;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::race_events::start_lap;
use crate::laps;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2020;
/// The launch: the time to cover this distance from the grid slot (m).
const LAUNCH_M: f64 = 50.0;
/// The window before the start in which a car must stand still (s, from the session's start), and how far it may move (m).
const STANDING_S: (f64, f64) = (-5.0, -0.5);
const STANDING_M: f64 = 1.5;
/// No car covers 10 m to 50 m in under this (s): a shorter time is a jump in the positions.
const JUMP_S: f64 = 1.0;
/// Longest gap between two positions during the launch (s).
const GAP_S: f64 = 1.0;
/// A car still short of 50 m after this did not launch with the others (s): a pit lane start, or a car left on the grid.
const LATEST_S: f64 = 8.0;
/// A launch further than this from the middle (s) needs the speed feed, which may have the car at most this much slower for
/// a quick launch, or this much quicker for a slow one.
const CHECKED_S: f64 = 0.3;
const QUICK_TOLERANCE_S: f64 = 0.2;
const SLOW_TOLERANCE_S: f64 = 0.4;
/// Fewest cars read for a start to be measured (and at least half of those on the grid).
const MIN_CARS: usize = 10;

const NO_POSITIONS: &str = "no positions at the start";
const NOT_STANDING: &str = "was not standing in a grid slot";
const GAP: &str = "its positions have a gap at the start";
const JUMP: &str = "its positions jump at the start";
const NO_LAUNCH: &str = "did not leave the grid with the others";
const DISAGREE: &str = "its position and speed feeds disagree";

pub fn median(v: &mut [f64]) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 }
}

/// The first moment the distance reaches `m`, between two samples; None when it never does.
fn reaches(d: &[(f64, f64)], m: f64) -> Option<f64> {
    let k = d.iter().position(|p| p.1 >= m)?;
    if k == 0 {
        return None;
    }
    let (a, b) = (d[k - 1], d[k]);
    Some(a.0 + (m - a.1) / (b.1 - a.1) * (b.0 - a.0))
}

/// A car's time over the first 50 m from its positions (seconds from the session's start, x and y in metres, in time order).
pub fn launch(p: &[(f64, f64, f64)]) -> std::result::Result<f64, &'static str> {
    let standing: Vec<&(f64, f64, f64)> = p.iter().filter(|q| q.0 > STANDING_S.0 && q.0 < STANDING_S.1).collect();
    if standing.len() < 5 || !p.iter().any(|q| q.0 > 1.0) {
        return Err(NO_POSITIONS);
    }
    let (x0, y0) = (median(&mut standing.iter().map(|q| q.1).collect::<Vec<_>>()), median(&mut standing.iter().map(|q| q.2).collect::<Vec<_>>()));
    if standing.iter().any(|q| (q.1 - x0).hypot(q.2 - y0) > STANDING_M) {
        return Err(NOT_STANDING);
    }
    let d: Vec<(f64, f64)> = p.iter().filter(|q| q.0 >= STANDING_S.1 && q.0 <= LATEST_S).map(|q| (q.0, (q.1 - x0).hypot(q.2 - y0))).collect();
    let (Some(t10), Some(t50)) = (reaches(&d, 10.0), reaches(&d, LAUNCH_M)) else { return Err(NO_LAUNCH) };
    if t50 - t10 < JUMP_S {
        return Err(JUMP);
    }
    if d.windows(2).take_while(|w| w[0].1 < LAUNCH_M).any(|w| w[1].0 - w[0].0 > GAP_S) {
        return Err(GAP);
    }
    Ok(t50)
}

/// Positions around the start: seconds from `start`, x and y (m), in time order without repeats.
fn positions(path: &Path, start: f64) -> Result<Vec<(f64, f64, f64)>> {
    if !path.exists() {
        return Ok(vec![]);
    }
    let t = Table::read(path)?;
    let (time, x, y) = (t.i64s("SessionTime")?, t.f64s("X")?, t.f64s("Y")?);
    let mut out: Vec<(f64, f64, f64)> = vec![];
    for i in 0..t.len() {
        let (Some(s), Some(px), Some(py)) = (time[i], x[i], y[i]) else { continue };
        let at = s as f64 / 1e9 - start;
        // the feed gives decimetres
        if at > STANDING_S.0 && at < LATEST_S + 1.0 && out.last().map_or(true, |l| at > l.0) {
            out.push((at, px / 10.0, py / 10.0));
        }
    }
    Ok(out)
}

/// The time over the first 50 m from the car's speed feed (s from `start`); None when it does not get there.
fn launch_by_speed(path: &Path, start: f64) -> Result<Option<f64>> {
    if !path.exists() {
        return Ok(None);
    }
    let t = Table::read(path)?;
    let (time, speed) = (t.i64s("SessionTime")?, t.f64s("Speed")?);
    let (mut d, mut last, mut metres) = (vec![], None::<(f64, f64)>, 0.0);
    for i in 0..t.len() {
        let (Some(s), Some(v)) = (time[i], speed[i]) else { continue };
        let (at, v) = (s as f64 / 1e9 - start, v / 3.6);
        if at < -1.0 || at > LATEST_S || last.is_some_and(|l| at <= l.0) {
            continue;
        }
        if let Some((t0, v0)) = last {
            metres += (at - t0) * (v + v0) / 2.0;
        }
        d.push((at, metres));
        last = Some((at, v));
    }
    Ok(reaches(&d, LAUNCH_M))
}

/// Whether the speed feed bears out a launch this far from the middle (both against their own middle car).
fn borne_out(launch: f64, speed: Option<f64>) -> bool {
    if launch.abs() <= CHECKED_S {
        return true;
    }
    speed.is_some_and(|s| if launch < 0.0 { s <= launch + QUICK_TOLERANCE_S } else { s >= launch - SLOW_TOLERANCE_S })
}

pub struct RaceStarts {
    entrants: OnceCell<Entrants>,
}

impl Default for RaceStarts {
    fn default() -> Self {
        Self::new()
    }
}

impl RaceStarts {
    pub fn new() -> Self {
        RaceStarts { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Product for RaceStarts {
    fn kind(&self) -> &'static str {
        "races.starts"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("entrants/{}", s.session_id), entrants.version(&s.session_id));
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let name = if info.session_type == "S" { "sprint" } else { "race" };
        // the start: the last time the session started before the cars finished lap 1
        let lap_table = Table::read(&dir.join("normalized/laps.parquet"))?;
        let mut lap1: Vec<f64> = laps::from_table(&lap_table)?.iter().filter(|(_, l)| l.lap_number == 1).filter_map(|(_, l)| l.time).collect();
        let status = Table::read(&dir.join("normalized/session_status.parquet"))?;
        let (at, what) = (status.i64s("Time")?, status.strings("Status")?);
        let end = if lap1.is_empty() { f64::MAX } else { median(&mut lap1) };
        let start = (0..status.len()).filter(|&i| what[i].as_deref() == Some("Started")).filter_map(|i| at[i]).map(|t| t as f64 / 1e9)
            .filter(|t| *t < end).fold(None, |a: Option<f64>, t| Some(a.map_or(t, |a| a.max(t))));
        // a start behind the safety car is not a standing start
        let rc = Table::read(&dir.join("normalized/race_control.parquet"))?;
        let (msg, lap) = (rc.strings("Message")?, rc.f64s("Lap")?);
        let mut order: Vec<usize> = (0..rc.len()).collect();
        if rc.has("Time") {
            let t = rc.i64s("Time")?;
            order.sort_by_key(|&i| (t[i].unwrap_or(i64::MAX), i));
        }
        let rolling = start_lap(&order.iter().filter_map(|&i| Some((lap[i], msg[i].as_deref()?))).collect::<Vec<_>>()) != 1;

        let res = Table::read(&dir.join("normalized/results.parquet"))?;
        let (num, code, team, state) = (res.strings("DriverNumber")?, res.strings("Abbreviation")?, res.strings("TeamName")?, res.strings("Status")?);
        let entrants = self.entrants(data)?.of(&info.session_id);
        let mut cars = vec![];
        for i in 0..res.len() {
            let Some(n) = num[i].clone() else { continue };
            if state[i].as_deref() == Some("Did not start") {
                continue;
            }
            let read = match start {
                Some(t0) if !rolling => launch(&positions(&dir.join(format!("source/pos_data/driver-{n}.parquet")), t0)?),
                _ => Err(NO_POSITIONS),
            };
            cars.push((n, code[i].clone().unwrap_or_default(), team[i].clone().unwrap_or_default(), read));
        }
        let mut times: Vec<f64> = cars.iter().filter_map(|c| c.3.ok()).collect();
        let reason = if start.is_none() {
            "the timing feed has no start time"
        } else if rolling {
            "it started behind the safety car"
        } else if times.len() < MIN_CARS || times.len() * 2 < cars.len() {
            "the cars' position feed broke off or jumped at the start"
        } else {
            ""
        };
        let middle = reason.is_empty().then(|| median(&mut times));
        tx.execute(
            "insert into analysis.race_starts (output_id, session_id, event_key, season, round, session, measured, reason, cars, middle_s)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &name, &middle.is_some(), &reason, &(times.len() as i32), &middle],
        )?;
        let (Some(middle), Some(t0)) = (middle, start) else { return Ok(()) };
        let mut speeds: HashMap<&str, f64> = HashMap::new();
        for c in &cars {
            if let Some(t) = launch_by_speed(&dir.join(format!("source/car_data/driver-{}.parquet", c.0)), t0)? {
                speeds.insert(&c.0, t);
            }
        }
        let by_speed = (!speeds.is_empty()).then(|| median(&mut speeds.values().copied().collect::<Vec<_>>()));
        for (n, code, team, read) in &cars {
            let e = entrants.get(n.as_str());
            let speed = speeds.get(n.as_str()).zip(by_speed).map(|(t, m)| t - m);
            let read = read.map(|t| t - middle).and_then(|l| if borne_out(l, speed) { Ok(l) } else { Err(DISAGREE) });
            tx.execute(
                "insert into analysis.race_start_drivers (output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, launch_s, reason)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                &[&output_id, &info.session_id, n, code, &e.and_then(|e| e.driver_id.clone()), team, &e.and_then(|e| e.team_id.clone()),
                  &read.ok(), &read.err().unwrap_or("")],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A car standing until `go`, then accelerating at `a` m/s² along x, sampled every 0.22 s.
    fn car(go: f64, a: f64) -> Vec<(f64, f64, f64)> {
        (0..90).map(|k| k as f64 * 0.22 - 5.0).map(|t| (t, 100.0 + if t > go { a * (t - go) * (t - go) / 2.0 } else { 0.0 }, 7.0)).collect()
    }

    #[test]
    fn launch_is_the_time_over_fifty_metres() {
        // 50 m at 10 m/s² from 0.3 s: 0.3 + sqrt(10) s
        let t = launch(&car(0.3, 10.0)).unwrap();
        assert!((t - (0.3 + 10f64.sqrt())).abs() < 0.02, "{t}");
        // a missing sample moves it by about a hundredth
        let mut p = car(0.3, 10.0);
        p.retain(|q| !(2.4..2.8).contains(&q.0));
        assert!((launch(&p).unwrap() - t).abs() < 0.03);
    }

    #[test]
    fn far_launches_need_the_speed_feed() {
        assert!(borne_out(0.2, None) && borne_out(-0.3, Some(2.0)));
        assert!(!borne_out(-0.47, Some(-0.06)) && borne_out(-0.4, Some(-0.35)));
        // a speed feed that holds a value only makes a car look slower
        assert!(borne_out(0.52, Some(2.0)) && borne_out(0.5, Some(0.3)));
        assert!(!borne_out(2.4, Some(0.1)) && !borne_out(1.0, None));
    }

    #[test]
    fn unreadable_cars_say_why() {
        assert_eq!(launch(&[]), Err(NO_POSITIONS));
        let moving: Vec<_> = car(-4.0, 1.0);
        assert_eq!(launch(&moving), Err(NOT_STANDING));
        assert_eq!(launch(&car(0.3, 0.01)), Err(NO_LAUNCH));
        // held in place, then 60 m on in one sample
        let jump: Vec<_> = car(99.0, 1.0).into_iter().map(|(t, x, y)| (t, x + if t > 2.0 { 60.0 } else { 0.0 }, y)).collect();
        assert_eq!(launch(&jump), Err(JUMP));
        let mut gap = car(0.3, 10.0);
        gap.retain(|q| !(1.0..2.5).contains(&q.0));
        assert_eq!(launch(&gap), Err(GAP));
    }
}
