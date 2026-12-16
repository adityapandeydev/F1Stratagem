//! Undercuts and overcuts of every race and sprint from 2018 (`pits.undercuts`).
//!
//! A pair: two cars within 3 s of each other at the end of the lap before the first car's in-lap, the other car stopping
//! 1 to 5 laps later, neither stopping again before the second car's out-lap is complete, every lap from the one before
//! the first in-lap to the second out-lap green for both, and neither stop a long one (more than 10 s over the race's
//! median pit lane time). The gap (first car's lap end minus the other's, positive: the first car behind) is taken at the
//! end of the lap before the first in-lap and at the end of the second car's out-lap. The first car was behind: an
//! undercut, which worked when it came out ahead; the first car was ahead: an overcut by the other car, which worked
//! when that car came out ahead. Gain: seconds the first car's stop gained (gap before minus gap after).

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::pit_stops::{stops, Stop};
use super::session_laps::judge;
use crate::laps::{self, Lap};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
/// Cars this close (s) at the end of the lap before the first in-lap are a pair.
pub const MAX_GAP_S: f64 = 3.0;
/// The other car stops at most this many laps later.
pub const MAX_LAPS_APART: u32 = 5;
/// A stop this much over the race's median pit lane time (s) is a long stop.
pub const LONG_STOP_S: f64 = 10.0;

#[derive(Debug, Clone, PartialEq)]
pub struct Pair {
    pub first: String,
    pub second: String,
    pub first_lap: u32,
    pub second_lap: u32,
    pub gap_before_s: f64,
    pub gap_after_s: f64,
    pub first_stop: Stop,
    pub second_stop: Stop,
}

impl Pair {
    pub fn gain_s(&self) -> f64 {
        self.gap_before_s - self.gap_after_s
    }
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2.0 })
}

/// The pairs of one session from its laps and its stops.
pub fn pairs(session: &[Lap], all_stops: &[Stop]) -> Vec<Pair> {
    let end: BTreeMap<(&str, u32), f64> =
        session.iter().filter_map(|l| l.time.map(|t| ((l.driver.as_str(), l.lap_number), t))).collect();
    let status: BTreeMap<(&str, u32), &str> =
        session.iter().filter_map(|l| Some(((l.driver.as_str(), l.lap_number), l.track_status.as_deref()?))).collect();
    let green = |d: &str, from: u32, to: u32| {
        (from..=to).all(|k| !status.get(&(d, k)).is_some_and(|s| s.chars().any(|c| matches!(c, '4' | '5' | '6' | '7'))))
    };
    let lane_median = median(all_stops.iter().filter(|s| s.condition != "red").filter_map(|s| s.pit_lane_s).collect());
    let ok = |s: &Stop| s.condition == "green" && !matches!((s.pit_lane_s, lane_median), (Some(p), Some(m)) if p > m + LONG_STOP_S);
    let mut out = vec![];
    for a in all_stops.iter().filter(|s| ok(s) && s.lap >= 2) {
        let before = a.lap - 1;
        let Some(&ea) = end.get(&(a.driver.as_str(), before)) else { continue };
        for b in all_stops.iter().filter(|b| b.driver != a.driver && ok(b) && b.lap > a.lap && b.lap <= a.lap + MAX_LAPS_APART) {
            let after = b.lap + 1;
            let Some(&eb) = end.get(&(b.driver.as_str(), before)) else { continue };
            let gap_before = ea - eb;
            if gap_before.abs() > MAX_GAP_S {
                continue;
            }
            // the other car's stop is its first after the first car's in-lap; neither stops again before the out-lap ends
            let other_stops = |d: &str, skip: &Stop| all_stops.iter().any(|s| s.driver == d && s != skip && s.lap >= before && s.lap <= after);
            if other_stops(&a.driver, a) || other_stops(&b.driver, b) {
                continue;
            }
            if !green(&a.driver, before, after) || !green(&b.driver, before, after) {
                continue;
            }
            let (Some(&fa), Some(&fb)) = (end.get(&(a.driver.as_str(), after)), end.get(&(b.driver.as_str(), after))) else { continue };
            out.push(Pair {
                first: a.driver.clone(),
                second: b.driver.clone(),
                first_lap: a.lap,
                second_lap: b.lap,
                gap_before_s: gap_before,
                gap_after_s: fa - fb,
                first_stop: a.clone(),
                second_stop: b.clone(),
            });
        }
    }
    out
}

pub struct Undercuts {
    entrants: OnceCell<Entrants>,
}

impl Undercuts {
    pub fn new() -> Self {
        Undercuts { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Default for Undercuts {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for Undercuts {
    fn kind(&self) -> &'static str {
        "pits.undercuts"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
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
        let secs = |name: &str| -> Result<Vec<Option<f64>>> { Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / 1e9)).collect()) };
        let (pin, pout, number) = (secs("PitInTime")?, secs("PitOutTime")?, t.strings("DriverNumber")?);
        let pin: Vec<Option<f64>> = rows.iter().map(|(i, _)| pin[*i]).collect();
        let pout: Vec<Option<f64>> = rows.iter().map(|(i, _)| pout[*i]).collect();
        let num_of: BTreeMap<&str, String> =
            rows.iter().map(|(i, l)| (l.driver.as_str(), number[*i].clone().unwrap_or_default())).collect();
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let clean: Vec<bool> = judge(&session, &laps::gaps_at_timing_lines(&session)).iter().map(|v| v.is_none()).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        let who = |code: &str| {
            let num = num_of.get(code).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            (num, e.and_then(|e| e.driver_id.clone()), team_of.get(code).copied().unwrap_or("").to_string(), e.and_then(|e| e.team_id.clone()))
        };
        for p in pairs(&session, &stops(&session, &pin, &pout, &clean)) {
            let (an, ad, at, ati) = who(&p.first);
            let (bn, bd, bt, bti) = who(&p.second);
            tx.execute(
                "insert into analysis.pit_undercuts (output_id, session_id, event_key, season, round, session,
                     first_number, first_code, first_id, first_team_name, first_team_id, first_lap, first_compound, first_fresh, first_pit_lane_s,
                     second_number, second_code, second_id, second_team_name, second_team_id, second_lap, second_compound, second_fresh, second_pit_lane_s,
                     gap_before_s, gap_after_s)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name,
                  &an, &p.first, &ad, &at, &ati, &(p.first_lap as i32), &p.first_stop.compound_to, &p.first_stop.fresh_tyre, &p.first_stop.pit_lane_s,
                  &bn, &p.second, &bd, &bt, &bti, &(p.second_lap as i32), &p.second_stop.compound_to, &p.second_stop.fresh_tyre, &p.second_stop.pit_lane_s,
                  &p.gap_before_s, &p.gap_after_s],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(driver: &str, n: u32, end: f64, status: &str) -> Lap {
        Lap {
            driver: driver.into(),
            team: "T".into(),
            lap_number: n,
            lap_time: Some(90.0),
            time: Some(end),
            sector1_time: None,
            sector2_time: None,
            stint: Some(1),
            pit_in: false,
            pit_out: false,
            compound: Some("MEDIUM".into()),
            tyre_life: Some(n as f64),
            fresh_tyre: Some(true),
            track_status: Some(status.into()),
            position: None,
            deleted: false,
            accurate: true,
        }
    }

    fn stop(driver: &str, lap: u32, lane: f64) -> Stop {
        Stop {
            driver: driver.into(),
            stop: 1,
            lap,
            compound_from: Some("MEDIUM".into()),
            compound_to: Some("HARD".into()),
            fresh_tyre: Some(true),
            in_at: None,
            pit_lane_s: Some(lane),
            out_loss_s: None,
            unpriced: None,
            loss_s: Some(20.0),
            condition: "green",
            note: String::new(),
        }
    }

    /// A 1.0 s behind B; A stops on lap 10, B on lap 12; after B's out-lap A is 0.5 s ahead.
    fn race(status_lap_11: &str) -> Vec<Lap> {
        let mut laps = vec![];
        for n in 1..=20u32 {
            let b = n as f64 * 90.0;
            let a = b + if n <= 9 { 1.0 } else { -0.5 };
            laps.push(lap("A", n, a, if n == 11 { status_lap_11 } else { "1" }));
            laps.push(lap("B", n, b, if n == 11 { status_lap_11 } else { "1" }));
        }
        laps
    }

    #[test]
    fn an_undercut_that_worked() {
        let p = pairs(&race("1"), &[stop("A", 10, 22.0), stop("B", 12, 22.5)]);
        assert_eq!(p.len(), 1);
        assert_eq!((p[0].first.as_str(), p[0].second.as_str(), p[0].first_lap, p[0].second_lap), ("A", "B", 10, 12));
        assert!((p[0].gap_before_s - 1.0).abs() < 1e-9 && (p[0].gap_after_s + 0.5).abs() < 1e-9);
        assert!((p[0].gain_s() - 1.5).abs() < 1e-9);
    }

    #[test]
    fn not_a_pair() {
        // a virtual safety car in the window
        assert!(pairs(&race("6"), &[stop("A", 10, 22.0), stop("B", 12, 22.5)]).is_empty());
        // the other car stopped too late
        assert!(pairs(&race("1"), &[stop("A", 10, 22.0), stop("B", 16, 22.5)]).is_empty());
        // a long stop (median 22.5, this one 40)
        assert!(pairs(&race("1"), &[stop("A", 10, 40.0), stop("B", 12, 22.5), stop("C", 5, 22.5)]).is_empty());
        // stopped on the same lap
        assert!(pairs(&race("1"), &[stop("A", 10, 22.0), stop("B", 10, 22.5)]).is_empty());
    }
}
