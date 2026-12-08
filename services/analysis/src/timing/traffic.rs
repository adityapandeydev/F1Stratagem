//! Clear air and traffic of every race and sprint from 2018 (`laps.traffic`).
//!
//! Racing laps: green, after lap 1, not a pit lap, with a lap time and a known tyre. Clear air: more than 2 s behind the
//! car ahead at all three timing lines (the clean-lap rule). Traffic: within 2 s at any line, the car ahead a rival or a
//! backmarker; close: within 1 s at any line. Time lost on a traffic lap: its time minus what the adopted race fit
//! gives for that driver on that lap and those tyres in clear air (the driver's pace from their clean laps).
//!
//! Consistency: the standard deviation, over all racing laps (clear air and traffic alike), of each lap's time minus that
//! clear-air time, so the fuel burn, the track and the tyres (shared or the driver's own) do not count as inconsistency.
//! Needs 10 racing laps the fit can place.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::session_laps::{judge, Excluded};
use crate::laps::{self, Gap, Lap};
use crate::pace::{self, Recipe};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
/// Within this many seconds of the car ahead at any timing line: close (the DRS gap).
pub const CLOSE_S: f64 = 1.0;
/// Racing laps the fit must place for a consistency figure.
pub const MIN_CONSISTENCY_LAPS: usize = 10;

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
    /// racing laps the fit could place, and the standard deviation of their time minus the clear-air time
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
    let mut residuals: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for (&i, p) in &at {
        if let (Some(p), Some(t)) = (p, session[i].lap_time) {
            residuals.entry(session[i].driver.as_str()).or_default().push(t - p);
        }
    }
    for (driver, r) in residuals {
        let Some(d) = out.get_mut(driver) else { continue };
        d.consistency_laps = r.len() as i32;
        if r.len() >= MIN_CONSISTENCY_LAPS {
            let n = r.len() as f64;
            let mean = r.iter().sum::<f64>() / n;
            d.consistency_sd_s = Some((r.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (n - 1.0)).sqrt());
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
        // 2: consistency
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
        let path = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized/laps.parquet");
        let t = Table::read(&path).with_context(|| path.display().to_string())?;
        let rows = laps::from_table(&t)?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let number = t.strings("DriverNumber")?;
        let num_of: BTreeMap<&str, String> =
            rows.iter().map(|(i, l)| (l.driver.as_str(), number[*i].clone().unwrap_or_default())).collect();
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        for (code, d) in traffic(&session, &Recipe::standard()) {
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
        // consistency: A's laps vary only by the fixed noise (sd about 0.03 s); B's six laps 0.6 s slower spread it
        let (a, b) = (out["A"].consistency_sd_s.unwrap(), out["B"].consistency_sd_s.unwrap());
        assert!(a < 0.05 && b > 0.2, "{a} {b}");
        assert_eq!(out["A"].consistency_laps, 29);
    }
}
