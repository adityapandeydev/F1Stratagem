//! Clear air and traffic of every race and sprint from 2018 (`laps.traffic`).
//!
//! Racing laps: green, after lap 1, not a pit lap, with a lap time and a known tyre. Clear air: more than 2 s behind the
//! car ahead at all three timing lines (the clean-lap rule). Traffic: within 2 s at any line, the car ahead a rival or a
//! backmarker; close: within 1 s at any line. Time lost on a traffic lap: its time minus what the adopted race fit
//! gives for that driver on that lap and those tyres in clear air (the driver's pace from their clean laps).
//!
//! Consistency ([`consistency`], owner 2026-12-10, the one method for the race story and the ratings): the scatter of a
//! driver's laps at racing speed once what the whole field felt on each lap and his own drift through each run are taken
//! out. Needs 10 counted laps.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::session_laps::{judge, Excluded};
use crate::laps::{self, Gap, Lap};
use crate::pace::{self, Recipe};
use crate::pipeline::{versions::SessionInfo, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

pub const FIRST_SEASON: i64 = 2018;
/// Within this many seconds of the car ahead at any timing line: close (the DRS gap).
pub const CLOSE_S: f64 = 1.0;
/// Counted laps (in runs of 3 or more) a driver needs for a consistency figure.
pub const MIN_CONSISTENCY_LAPS: usize = 10;
/// A lap number on which the field's median lap time is more than this times the race's median lap is not racing speed.
pub const FIELD_SLOW: f64 = 1.10;
/// Drivers with a counted lap a lap number needs for the field's effect on it.
pub const FIELD_MIN_DRIVERS: usize = 5;

/// Consistency of every driver of a race or sprint: (counted laps, lap scatter in s). `start` = the lap at whose end the
/// race is first run at racing speed (1, or later after a start behind the safety car).
///
/// 1. Counted laps: after the start lap, with a lap time, not an in-lap or out-lap, with a known track status free of
///    yellow flags, safety car, VSC and red flag (codes 2, 4-7), not his first timed lap after a lap under safety car, VSC
///    or red flag (the restart; a red-flag restart from the grid is logged green), and not on a lap number the whole field
///    ran slowly (the field's median time on it more than [`FIELD_SLOW`] x the race's median of those medians). Traffic
///    laps and mistakes count.
/// 2. The field's effect on each lap number: the median time of the counted laps on it ([`FIELD_MIN_DRIVERS`] or more
///    drivers, else the lap does not count). Each counted lap minus it: what everyone felt at once (fuel, track, wind,
///    a drying line) is gone.
/// 3. His counted laps split into runs of consecutive lap numbers; each run of 3 or more gets its own straight line
///    (least squares, against lap number): his own tyre wear and drift are gone.
/// 4. Lap scatter = sqrt(sum of squared residuals / (laps - 2 x runs)); fewer than [`MIN_CONSISTENCY_LAPS`]: none.
pub fn consistency(session: &[Lap], start: u32) -> BTreeMap<String, (usize, f64)> {
    consistency_laps(session, start).into_iter().filter_map(|(d, offs)| scatter(&offs).map(|x| (d, x))).collect()
}

/// The counted laps of [`consistency`], each with its residual (steps 1 to 3).
pub fn consistency_laps(session: &[Lap], start: u32) -> BTreeMap<String, Offsets> {
    let start = start.max(1);
    let neutral = |l: &Lap| l.track_status.as_deref().is_some_and(|t| t.contains(['4', '5', '6', '7']));
    let clear = |l: &Lap| l.track_status.as_deref().is_some_and(|t| !t.is_empty() && !t.contains(['2', '4', '5', '6', '7']));
    let mut by_driver: BTreeMap<&str, Vec<&Lap>> = BTreeMap::new();
    for l in session {
        by_driver.entry(l.driver.as_str()).or_default().push(l);
    }
    // laps the whole field ran slowly
    let mut at: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    for l in session.iter().filter(|l| !l.pit_in && !l.pit_out) {
        if let Some(t) = l.lap_time {
            at.entry(l.lap_number).or_default().push(t);
        }
    }
    let medians: BTreeMap<u32, f64> = at.into_iter().filter_map(|(n, mut v)| median(&mut v).map(|m| (n, m))).collect();
    let typical = median(&mut medians.values().copied().collect::<Vec<_>>());
    let slow = |n: u32| typical.is_some_and(|t| medians.get(&n).is_some_and(|m| *m > FIELD_SLOW * t));
    // counted laps
    let mut counted: Vec<(&str, u32, f64)> = vec![];
    for (driver, mut laps) in by_driver {
        laps.sort_by_key(|l| l.lap_number);
        let mut after_neutral = false;
        for l in laps {
            if neutral(l) {
                after_neutral = true;
                continue;
            }
            let Some(t) = l.lap_time else { continue };
            let restart = std::mem::take(&mut after_neutral);
            if l.lap_number > start && !l.pit_in && !l.pit_out && clear(l) && !restart && !slow(l.lap_number) {
                counted.push((driver, l.lap_number, t));
            }
        }
    }
    // the field's effect on each lap number
    let mut field: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    for &(_, n, t) in &counted {
        field.entry(n).or_default().push(t);
    }
    let effect: BTreeMap<u32, f64> = field.into_iter().filter(|(_, v)| v.len() >= FIELD_MIN_DRIVERS)
        .filter_map(|(n, mut v)| median(&mut v).map(|m| (n, m))).collect();
    let mut runs: BTreeMap<&str, Vec<(u32, f64)>> = BTreeMap::new();
    for (d, n, t) in counted {
        if let Some(e) = effect.get(&n) {
            runs.entry(d).or_default().push((n, t - e));
        }
    }
    runs.into_iter().map(|(d, v)| (d.to_string(), offsets(&v))).collect()
}

fn median(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { 0.5 * (v[m - 1] + v[m]) })
}

/// A driver's laps in runs of 3 or more consecutive lap numbers, each with how far it lies from the straight line fitted to its
/// run (s, above nought slower), the number of runs and the sum of the squares.
#[derive(Debug, Default, Clone)]
pub struct Offsets {
    pub laps: Vec<(u32, f64)>,
    pub runs: usize,
    ss: f64,
}

/// `laps` = (lap number, time); laps in runs of fewer than 3 are left out.
pub fn offsets(laps: &[(u32, f64)]) -> Offsets {
    let mut laps = laps.to_vec();
    laps.sort_by_key(|l| l.0);
    let mut out = Offsets::default();
    let mut i = 0;
    while i < laps.len() {
        let mut j = i + 1;
        while j < laps.len() && laps[j].0 == laps[j - 1].0 + 1 {
            j += 1;
        }
        let run = &laps[i..j];
        if run.len() >= 3 {
            let k = run.len() as f64;
            let mx = run.iter().map(|l| l.0 as f64).sum::<f64>() / k;
            let my = run.iter().map(|l| l.1).sum::<f64>() / k;
            let sxx: f64 = run.iter().map(|l| (l.0 as f64 - mx).powi(2)).sum();
            let sxy: f64 = run.iter().map(|l| (l.0 as f64 - mx) * (l.1 - my)).sum();
            let b = sxy / sxx;
            let off = |l: &(u32, f64)| l.1 - my - b * (l.0 as f64 - mx);
            out.ss += run.iter().map(|l| off(l).powi(2)).sum::<f64>();
            out.laps.extend(run.iter().map(|l| (l.0, off(l))));
            out.runs += 1;
        }
        i = j;
    }
    out
}

/// Lap scatter (s): the SD of the laps around their runs' lines. Returns (laps used, scatter), or None with fewer than
/// [`MIN_CONSISTENCY_LAPS`] laps.
pub fn scatter(offs: &Offsets) -> Option<(usize, f64)> {
    let n = offs.laps.len();
    (n >= MIN_CONSISTENCY_LAPS).then(|| (n, (offs.ss / (n - 2 * offs.runs) as f64).sqrt()))
}

/// A race or sprint as the archive has it: its laps, each driver's number, and the lap at whose end it is first run at racing
/// speed (a start behind the safety car counts from the standing start), from race control.
pub struct RaceSession {
    pub laps: Vec<Lap>,
    pub number_of: BTreeMap<String, String>,
    pub start: u32,
}

impl RaceSession {
    pub fn read(data: &DataVersions, info: &SessionInfo) -> Result<Self> {
        let path = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized/laps.parquet");
        let t = Table::read(&path).with_context(|| path.display().to_string())?;
        let rows = laps::from_table(&t)?;
        let number = t.strings("DriverNumber")?;
        let number_of = rows.iter().map(|(i, l)| (l.driver.clone(), number[*i].clone().unwrap_or_default())).collect();
        let rc = Table::read(&path.with_file_name("race_control.parquet"))?;
        let (msg, lap) = (rc.strings("Message")?, rc.f64s("Lap")?);
        let mut order: Vec<usize> = (0..rc.len()).collect();
        if rc.has("Time") {
            let t = rc.i64s("Time")?;
            order.sort_by_key(|&i| (t[i].unwrap_or(i64::MAX), i));
        }
        let start = super::race_events::start_lap(&order.iter().filter_map(|&i| Some((lap[i], msg[i].as_deref()?))).collect::<Vec<_>>());
        Ok(RaceSession { laps: rows.into_iter().map(|(_, l)| l).collect(), number_of, start })
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct DriverTraffic {
    pub racing_laps: i32,
    pub clear_laps: i32,
    pub traffic_laps: i32,
    pub close_laps: i32,
    /// traffic laps the fit could place, and the seconds lost on them (all, and the close ones)
    pub measured_laps: i32,
    pub lost_s: f64,
    pub measured_close_laps: i32,
    pub lost_close_s: f64,
    /// consistency ([`consistency`]): counted laps and the lap scatter (s); set by the job
    pub consistency_laps: i32,
    pub consistency_sd_s: Option<f64>,
}

/// Per driver: racing laps, clear air, traffic and the time lost in it.
pub fn traffic(session: &[Lap], recipe: &Recipe) -> BTreeMap<String, DriverTraffic> {
    let gaps = laps::gaps_at_timing_lines(session);
    let judged = judge(session, &gaps);
    let closest = |g: &[Gap; 3]| g.iter().filter_map(|g| if let Gap::Behind(s) = g { Some(*s) } else { None }).fold(f64::INFINITY, f64::min);
    let racing = |i: usize| match judged[i] {
        None => true,
        Some(Excluded::Traffic) | Some(Excluded::UnknownTraffic) => session[i].tyre_life.is_some(),
        _ => false,
    };
    let placed: Vec<usize> = (0..session.len()).filter(|&i| racing(i)).collect();
    let refs: Vec<&Lap> = placed.iter().map(|&i| &session[i]).collect();
    let predicted = pace::clear_air_times(session, recipe, &refs);
    let at: BTreeMap<usize, Option<f64>> = placed.iter().copied().zip(predicted).collect();
    let in_traffic: Vec<usize> = (0..session.len()).filter(|&i| judged[i] == Some(Excluded::Traffic) && session[i].tyre_life.is_some()).collect();
    let clear_air: Vec<Option<f64>> = in_traffic.iter().map(|i| at[i]).collect();
    let mut out: BTreeMap<String, DriverTraffic> = BTreeMap::new();
    for (i, l) in session.iter().enumerate() {
        let d = out.entry(l.driver.clone()).or_default();
        match judged[i] {
            None => {
                d.racing_laps += 1;
                d.clear_laps += 1;
            }
            Some(Excluded::Traffic) if l.tyre_life.is_some() => {
                d.racing_laps += 1;
                d.traffic_laps += 1;
                if closest(&gaps[i]) <= CLOSE_S {
                    d.close_laps += 1;
                }
            }
            _ => {}
        }
    }
    for (k, &i) in in_traffic.iter().enumerate() {
        let (Some(pred), Some(t)) = (clear_air[k], session[i].lap_time) else { continue };
        let d = out.get_mut(&session[i].driver).expect("counted above");
        d.measured_laps += 1;
        d.lost_s += t - pred;
        if closest(&gaps[i]) <= CLOSE_S {
            d.measured_close_laps += 1;
            d.lost_close_s += t - pred;
        }
    }
    out.retain(|_, d| d.racing_laps > 0);
    out
}

pub struct Traffic {
    entrants: OnceCell<Entrants>,
}

impl Traffic {
    pub fn new() -> Self {
        Traffic { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Default for Traffic {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for Traffic {
    fn kind(&self) -> &'static str {
        "laps.traffic"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: consistency; 3: consistency from the driver's own laps (field effect and each run's drift out; no yellow,
        //    neutralised, restart or field-slow laps), the one method for the race story and the ratings
        3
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
        let RaceSession { laps: session, number_of: num_of, start } = RaceSession::read(data, info)?;
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        let steady = consistency(&session, start);
        for (code, mut d) in traffic(&session, &Recipe::standard()) {
            if let Some(&(n, sd)) = steady.get(&code) {
                (d.consistency_laps, d.consistency_sd_s) = (n as i32, Some(sd));
            }
            let num = num_of.get(code.as_str()).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            tx.execute(
                "insert into analysis.traffic_drivers (output_id, session_id, event_key, season, round, session, driver_number, driver_code,
                     driver_id, team_name, team_id, racing_laps, clear_laps, traffic_laps, close_laps, measured_laps, lost_s,
                     measured_close_laps, lost_close_s, consistency_laps, consistency_sd_s)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &num, &code,
                  &e.and_then(|e| e.driver_id.clone()), &team_of.get(code.as_str()).copied().unwrap_or(""), &e.and_then(|e| e.team_id.clone()),
                  &d.racing_laps, &d.clear_laps, &d.traffic_laps, &d.close_laps, &d.measured_laps, &d.lost_s, &d.measured_close_laps, &d.lost_close_s,
                  &d.consistency_laps, &d.consistency_sd_s],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap_scatter(laps: &[(u32, f64)]) -> Option<(usize, f64)> {
        scatter(&offsets(laps))
    }

    /// Ten cars of equal pace on one tyre, 8 s apart: B follows A within 0.5 s from lap 10 to 15 and loses 0.6 s a lap
    /// there. Small fixed noise so the trim has a scale.
    #[test]
    fn time_lost_behind_another_car() {
        let mut laps = vec![];
        for (k, d) in ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].into_iter().enumerate() {
            let mut end = k as f64 * 8.0;
            for n in 1..=30u32 {
                let stuck = d == "B" && (10..=15).contains(&n);
                let noise = (((n * 7 + k as u32 * 3) % 5) as f64 - 2.0) * 0.02;
                let t = 90.0 - 0.01 * n as f64 + noise + if stuck { 0.6 } else { 0.0 };
                end += t;
                laps.push(Lap {
                    driver: d.into(),
                    team: format!("T{d}"),
                    lap_number: n,
                    lap_time: Some(t),
                    time: Some(end),
                    sector1_time: Some(end - t * 2.0 / 3.0),
                    sector2_time: Some(end - t / 3.0),
                    stint: Some(1),
                    pit_in: false,
                    pit_out: false,
                    compound: Some("MEDIUM".into()),
                    tyre_life: Some(n as f64),
                    fresh_tyre: Some(true),
                    track_status: Some("1".into()),
                    position: None,
                    deleted: false,
                    accurate: true,
                });
            }
        }
        // put B 0.5 s behind A on laps 10-15
        let a: BTreeMap<u32, (f64, f64, f64)> = laps.iter().filter(|l| l.driver == "A")
            .map(|l| (l.lap_number, (l.sector1_time.unwrap(), l.sector2_time.unwrap(), l.time.unwrap()))).collect();
        for l in laps.iter_mut().filter(|l| l.driver == "B" && (10..=15).contains(&l.lap_number)) {
            let (s1, s2, f) = a[&l.lap_number];
            l.sector1_time = Some(s1 + 0.5);
            l.sector2_time = Some(s2 + 0.5);
            l.time = Some(f + 0.5);
        }
        let recipe = Recipe::standard();
        let out = traffic(&laps, &recipe);
        let b = &out["B"];
        assert_eq!((b.traffic_laps, b.close_laps, b.racing_laps), (6, 6, 29));
        assert_eq!(b.measured_laps, 6);
        assert!((b.lost_s / 6.0 - 0.6).abs() < 0.05, "{}", b.lost_s / 6.0);
        assert_eq!(out["A"].traffic_laps, 0);
        // consistency: A's laps vary only by the fixed noise; B's six laps 0.6 s slower mid-run spread his
        let c = consistency(&laps, 1);
        let (a, b) = (c["A"], c["B"]);
        assert!(a.1 < 0.05 && b.1 > 0.2, "{a:?} {b:?}");
        assert_eq!(a.0, 29);
    }

    fn lap(driver: &str, n: u32, t: f64, status: &str) -> Lap {
        Lap { driver: driver.into(), team: String::new(), lap_number: n, lap_time: Some(t), time: None, sector1_time: None,
            sector2_time: None, stint: Some(1), pit_in: false, pit_out: false, compound: None, tyre_life: None, fresh_tyre: None,
            track_status: Some(status.into()), position: None, deleted: false, accurate: true }
    }

    /// Everyone slows together (a drying track), one driver has a restart lap logged green and a yellow-flag lap.
    #[test]
    fn consistency_takes_out_the_field_and_neutral_laps() {
        let mut laps = vec![];
        for (k, d) in ["A", "B", "C", "D", "E", "F"].into_iter().enumerate() {
            for n in 1..=30u32 {
                // shared: quicker by 0.1 s a lap until lap 15, then a 3 s jump (rain) on lap 16-30; own: tiny wobble
                let shared = if n <= 15 { 100.0 - 0.1 * n as f64 } else { 103.0 };
                let own = if (n + k as u32) % 2 == 0 { 0.02 } else { -0.02 };
                let status = if n == 10 { "4" } else { "1" };
                laps.push(lap(d, n, shared + own + k as f64 * 0.3, status));
            }
        }
        // A's lap 11 (first timed lap after the safety car) is a 160 s restart; lap 20 under a yellow is 8 s slow
        for l in laps.iter_mut().filter(|l| l.driver == "A") {
            if l.lap_number == 11 { l.lap_time = Some(160.0); }
            if l.lap_number == 20 { l.lap_time = Some(111.0); l.track_status = Some("12".into()); }
        }
        let c = consistency(&laps, 1);
        for d in ["A", "B", "F"] {
            assert!(c[d].1 < 0.1, "{d}: {:?}", c[d]);
        }
        // A loses lap 1 (start), 10 (safety car), 11 (restart) and 20 (yellow); B only 1, 10, 11 (lap 11 is the field's restart too)
        assert_eq!(c["A"].0, 26);
    }

    #[test]
    fn scatter_takes_out_each_runs_drift() {
        let mut laps: Vec<(u32, f64)> = (2..20).map(|l| (l, 100.0 - 0.05 * l as f64)).collect();
        laps.extend((23..40).map(|l| (l, 98.0 + 0.03 * l as f64)));
        assert!(lap_scatter(&laps).unwrap().1 < 1e-9);
        let laps: Vec<(u32, f64)> = (2..22).map(|l| (l, 100.0 - 0.05 * l as f64 + if l % 2 == 0 { 0.2 } else { -0.2 })).collect();
        let (n, sd) = lap_scatter(&laps).unwrap();
        assert_eq!(n, 20);
        // the laps it rests on: one a lap, slower laps above nought, adding up to nought in each run
        let offs = offsets(&laps).laps;
        assert_eq!((offs.len(), offs[0].0), (20, 2));
        assert!(offs[0].1 > 0.1 && offs[1].1 < -0.1 && offs.iter().map(|l| l.1).sum::<f64>().abs() < 1e-9);
        assert!((sd - 0.2).abs() < 0.02, "{sd}");
        assert!(lap_scatter(&[(2, 100.0), (3, 100.1), (5, 99.0), (6, 99.2), (7, 99.1)]).is_none());
    }
}
