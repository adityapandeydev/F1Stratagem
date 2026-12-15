//! Who each safety car, virtual safety car and red flag moved, in every dry race from 2018 (`races.safety_car_luck`).
//!
//! A car's place counts the stops it still had to make: a car that has not stopped yet is not really ahead of one that has.
//! Before: at the moment the neutralisation started, each car's gap to the first car on its last completed lap plus every
//! stop it still made afterwards, at the race's usual cost of a stop under green (the median of its green stops). After:
//! the same at the end of the first green lap after it, with only the stops it still made from then on. A stop under the
//! neutralisation that would have cost the usual green time shows as places gained.
//!
//! A car is compared when it was classified at the finish, was at most 3 laps behind the first car when it started, has a
//! time at the end of the first green lap, and made at most two more stops afterwards (more is damage, penalties or a
//! problem, and its places cannot be read this way); the others are listed with the reason. How each car took it: it stopped under it ("under"),
//! it had stopped in the 8 laps before ("just"), it stayed out while it still owed a stop ("owed": its team's choice, not
//! luck), or it had stopped earlier ("earlier").
//!
//! Not measured: wet races (stops there are for the weather), neutralisations in the first 15 % of the race (stops there are
//! mostly for damage) or the last 5 %, one that lasted to the flag, a race without a green stop to price a stop with, and
//! fewer than 8 cars to compare.

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashSet};

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::pit_stops::{stops, Stop};
use super::race_events::{race_neutrals, Neutral};
use super::session_laps::judge;
use crate::laps::{self, Lap};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
/// Neutralisations this early in the race (share of its laps) are not measured: stops there are mostly for damage.
pub const EARLY_SHARE: f64 = 0.15;
/// Nor this late: little race is left to read places from.
pub const LATE_SHARE: f64 = 0.95;
/// A car this many laps behind the first car is not compared.
pub const MAX_LAPS_DOWN: u32 = 3;
/// A stop this many laps before the neutralisation started is a stop just made.
pub const JUST_STOPPED_LAPS: u32 = 8;
/// A car that still stopped more than this many times after it is not compared.
pub const MAX_STOPS_AFTER: i32 = 2;
/// Fewer cars than this: the neutralisation is not measured.
pub const MIN_CARS: usize = 8;

/// How a car took the neutralisation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Took {
    Under,
    Just,
    Owed,
    Earlier,
}

impl Took {
    pub fn code(self) -> &'static str {
        match self {
            Took::Under => "under",
            Took::Just => "just",
            Took::Owed => "owed",
            Took::Earlier => "earlier",
        }
    }
}

/// One compared car: places from 1 among the compared cars, seconds behind the first of them.
#[derive(Debug, Clone, PartialEq)]
pub struct Moved {
    pub driver: String,
    pub before: i32,
    pub after: i32,
    pub gap_before_s: f64,
    pub gap_after_s: f64,
    pub took: Took,
    /// stops it still made after the first green lap
    pub stops_after: i32,
}

/// One neutralisation: measured with its cars, or not with the reason. Left out: cars not compared, with the reason.
#[derive(Debug, Clone, PartialEq)]
pub struct Luck {
    pub kind: &'static str,
    pub from_lap: Option<i32>,
    pub to_lap: Option<i32>,
    pub reason: String,
    /// the race's median time lost by a stop under green, and by the stops made under this neutralisation (s)
    pub green_loss_s: Option<f64>,
    pub neutral_loss_s: Option<f64>,
    pub neutral_stops: i32,
    pub cars: Vec<Moved>,
    pub left_out: Vec<(String, String)>,
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2.0 })
}

/// Places from 1 by value (ties: by driver code).
fn places(v: &[(String, f64)]) -> BTreeMap<String, i32> {
    let mut o: Vec<&(String, f64)> = v.iter().collect();
    o.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    o.into_iter().enumerate().map(|(i, (d, _))| (d.clone(), i as i32 + 1)).collect()
}

/// One neutralisation of a race. `classified`: the cars classified at the finish; `total_laps`: the winner's laps.
pub fn luck(session: &[Lap], all_stops: &[Stop], classified: &HashSet<String>, total_laps: u32, wet: bool, n: &Neutral, from: Option<i32>, to: Option<i32>) -> Luck {
    let green_loss_s = median(all_stops.iter().filter(|s| s.condition == "green").filter_map(|s| s.loss_s).collect());
    let during = |s: &Stop| from.is_some_and(|a| s.lap as i32 >= a) && to.is_some_and(|b| s.lap as i32 <= b) && s.condition == n.kind;
    let under: Vec<&Stop> = all_stops.iter().filter(|s| during(s)).collect();
    let mut out = Luck {
        kind: n.kind,
        from_lap: from,
        to_lap: to,
        reason: String::new(),
        green_loss_s,
        neutral_loss_s: median(under.iter().filter_map(|s| s.loss_s).collect()),
        neutral_stops: under.len() as i32,
        cars: vec![],
        left_out: vec![],
    };
    let end: BTreeMap<(&str, u32), f64> = session.iter().filter_map(|l| l.time.map(|t| ((l.driver.as_str(), l.lap_number), t))).collect();
    let mut first: BTreeMap<u32, f64> = BTreeMap::new();
    for (&(_, k), &t) in &end {
        let e = first.entry(k).or_insert(t);
        *e = e.min(t);
    }
    // each car's last lap completed before it started
    let mut done: BTreeMap<&str, u32> = BTreeMap::new();
    for (&(d, k), &t) in &end {
        if t < n.start {
            let e = done.entry(d).or_insert(k);
            *e = (*e).max(k);
        }
    }
    let lead = done.values().copied().max().unwrap_or(0);
    let share = lead as f64 / total_laps.max(1) as f64;
    let reason = if wet {
        "a wet race: stops there are for the weather"
    } else if lead < 3 || share <= EARLY_SHARE {
        "in the first 15 % of the race: stops there are mostly for damage"
    } else if share >= LATE_SHARE {
        "in the last 5 % of the race"
    } else if to.is_none() {
        "it lasted to the flag"
    } else if green_loss_s.is_none() {
        "no stop under green in this race to price a stop with"
    } else {
        ""
    };
    if !reason.is_empty() {
        out.reason = reason.to_string();
        return out;
    }
    let g = green_loss_s.unwrap_or_default();
    let (a, b) = (from.unwrap_or_default() as u32, to.unwrap_or_default() as u32);
    let green_lap = b + 1;
    let mut rows = vec![];
    for (&d, &k) in &done {
        let why = if !classified.contains(d) {
            "retired later: the stops it still had to make are unknown".to_string()
        } else if k + MAX_LAPS_DOWN < lead {
            format!("more than {MAX_LAPS_DOWN} laps behind the first car")
        } else if !end.contains_key(&(d, green_lap)) {
            "no time at the end of the first green lap".to_string()
        } else {
            String::new()
        };
        if !why.is_empty() {
            out.left_out.push((d.to_string(), why));
            continue;
        }
        let mine: Vec<&Stop> = all_stops.iter().filter(|s| s.driver == d).collect();
        let after = mine.iter().filter(|s| s.lap > k).count() as i32;
        let took_it = mine.iter().any(|s| s.lap > k && s.lap >= a && s.lap <= b && s.condition == n.kind);
        let left = after - took_it as i32;
        if left >= MAX_STOPS_AFTER + 1 {
            out.left_out.push((d.to_string(), format!("stopped {left} more times after it, more than any race plan needs (damage, penalties or a problem): its places cannot be read this way")));
            continue;
        }
        let just = mine.iter().any(|s| s.lap <= k && s.lap + JUST_STOPPED_LAPS > k);
        let took = if took_it {
            Took::Under
        } else if after > 0 {
            Took::Owed
        } else if just {
            Took::Just
        } else {
            Took::Earlier
        };
        let gap = end[&(d, k)] - first[&k];
        let gap1 = end[&(d, green_lap)] - first[&green_lap];
        rows.push((d.to_string(), gap + after as f64 * g, gap1 + left as f64 * g, took, left));
    }
    if rows.len() < MIN_CARS {
        out.reason = format!("fewer than {MIN_CARS} cars to compare");
        out.left_out.clear();
        return out;
    }
    let before: Vec<(String, f64)> = rows.iter().map(|r| (r.0.clone(), r.1)).collect();
    let after: Vec<(String, f64)> = rows.iter().map(|r| (r.0.clone(), r.2)).collect();
    let (pb, pa) = (places(&before), places(&after));
    let (mb, ma) = (rows.iter().map(|r| r.1).fold(f64::INFINITY, f64::min), rows.iter().map(|r| r.2).fold(f64::INFINITY, f64::min));
    out.cars = rows
        .into_iter()
        .map(|(d, e0, e1, took, left)| Moved { before: pb[&d], after: pa[&d], gap_before_s: e0 - mb, gap_after_s: e1 - ma, took, stops_after: left, driver: d })
        .collect();
    out.cars.sort_by_key(|c| c.after);
    out
}

pub struct SafetyCarLuck {
    entrants: OnceCell<Entrants>,
}

impl SafetyCarLuck {
    pub fn new() -> Self {
        SafetyCarLuck { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Default for SafetyCarLuck {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for SafetyCarLuck {
    fn kind(&self) -> &'static str {
        "races.safety_car_luck"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: a car is left out from three more stops after it (two are often a plan)
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && s.session_type == "R") {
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
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized");
        let t = Table::read(&dir.join("laps.parquet")).with_context(|| dir.display().to_string())?;
        let rows = laps::from_table(&t)?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let secs = |name: &str| -> Result<Vec<Option<f64>>> { Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / 1e9)).collect()) };
        let (pin, pout, number) = (secs("PitInTime")?, secs("PitOutTime")?, t.strings("DriverNumber")?);
        let pin: Vec<Option<f64>> = rows.iter().map(|(i, _)| pin[*i]).collect();
        let pout: Vec<Option<f64>> = rows.iter().map(|(i, _)| pout[*i]).collect();
        let num_of: BTreeMap<&str, String> = rows.iter().map(|(i, l)| (l.driver.as_str(), number[*i].clone().unwrap_or_default())).collect();
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let clean: Vec<bool> = judge(&session, &laps::gaps_at_timing_lines(&session)).iter().map(|v| v.is_none()).collect();
        let all_stops = stops(&session, &pin, &pout, &clean);
        let wet = session.iter().any(|l| matches!(l.compound.as_deref(), Some("INTERMEDIATE" | "WET")));
        // classified at the finish, and the winner's laps
        let res = Table::read(&dir.join("results.parquet"))?;
        let (rnum, rcode, rclass, rlaps) = (res.strings("DriverNumber")?, res.strings("Abbreviation")?, res.strings("ClassifiedPosition")?, res.f64s("Laps")?);
        let code_of_num: BTreeMap<&str, &str> = num_of.iter().map(|(c, n)| (n.as_str(), *c)).collect();
        let classified: HashSet<String> = (0..res.len())
            .filter(|&i| rclass[i].as_deref().is_some_and(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit())))
            .filter_map(|i| rcode[i].clone().or_else(|| rnum[i].as_deref().and_then(|n| code_of_num.get(n)).map(|c| c.to_string())))
            .collect();
        let total_laps = rlaps.iter().flatten().fold(0.0f64, |a, &b| a.max(b)) as u32;
        let ts = Table::read(&dir.join("track_status.parquet"))?;
        let (tt, st) = (ts.i64s("Time")?, ts.strings("Status")?);
        let status: Vec<(f64, String)> = (0..ts.len()).filter_map(|i| Some((tt[i]? as f64 / 1e9, st[i].clone()?))).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let who = |code: &str| {
            let num = num_of.get(code).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            (num, e.and_then(|e| e.driver_id.clone()), team_of.get(code).copied().unwrap_or("").to_string(), e.and_then(|e| e.team_id.clone()))
        };
        for (seq, (n, from, to)) in race_neutrals(&session, &status).into_iter().enumerate() {
            let l = luck(&session, &all_stops, &classified, total_laps, wet, &n, from, to);
            let seq = seq as i32 + 1;
            tx.execute(
                "insert into analysis.race_sc_luck (output_id, session_id, event_key, season, round, seq, kind, from_lap, to_lap, measured, reason,
                     green_loss_s, neutral_loss_s, neutral_stops, cars)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &seq, &l.kind, &l.from_lap, &l.to_lap,
                  &l.reason.is_empty(), &l.reason, &l.green_loss_s, &l.neutral_loss_s, &l.neutral_stops, &(l.cars.len() as i32)],
            )?;
            for c in &l.cars {
                let (num, id, team, team_id) = who(&c.driver);
                tx.execute(
                    "insert into analysis.race_sc_luck_drivers (output_id, session_id, seq, driver_number, driver_code, driver_id, team_name, team_id,
                         place_before, place_after, gap_before_s, gap_after_s, took, stops_after, reason)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, '')",
                    &[&output_id, &info.session_id, &seq, &num, &c.driver, &id, &team, &team_id, &c.before, &c.after, &c.gap_before_s,
                      &c.gap_after_s, &c.took.code(), &c.stops_after],
                )?;
            }
            for (d, why) in &l.left_out {
                let (num, id, team, team_id) = who(d);
                tx.execute(
                    "insert into analysis.race_sc_luck_drivers (output_id, session_id, seq, driver_number, driver_code, driver_id, team_name, team_id, reason)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                    &[&output_id, &info.session_id, &seq, &num, d, &id, &team, &team_id, why],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(driver: &str, n: u32, end: f64) -> Lap {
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
            track_status: Some("1".into()),
            position: None,
            deleted: false,
            accurate: true,
        }
    }

    fn stop(driver: &str, lap: u32, condition: &'static str, loss: f64) -> Stop {
        Stop {
            driver: driver.into(),
            stop: 1,
            lap,
            compound_from: Some("MEDIUM".into()),
            compound_to: Some("HARD".into()),
            fresh_tyre: Some(true),
            pit_lane_s: Some(20.0),
            loss_s: Some(loss),
            condition,
            note: String::new(),
        }
    }

    /// Ten cars 2 s apart on the road (A first). B stopped on lap 15 under green (20 s); A and C stop under the safety car on
    /// lap 21 (10 s); the rest still owe a stop and make it after lap 34. The safety car (laps 20-23) closes the field up
    /// to 0.5 s apart in road order.
    fn race() -> (Vec<Lap>, Vec<Stop>) {
        let cars = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
        let mut stops = vec![stop("B", 15, "green", 20.0), stop("A", 21, "sc", 10.0), stop("C", 21, "sc", 10.0)];
        for (k, c) in cars[3..].iter().enumerate() {
            stops.push(stop(c, 35 + k as u32, "green", 20.0));
        }
        let lost = |c: &str, n: u32| stops.iter().filter(|s| s.driver == c && s.lap <= n).filter_map(|s| s.loss_s).sum::<f64>();
        // road order once the safety car has closed them up (losses up to lap 23)
        let mut road: Vec<(f64, &str)> = cars.iter().enumerate().map(|(i, c)| (i as f64 * 2.0 + lost(c, 23), *c)).collect();
        road.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(b.1)));
        let mut laps = vec![];
        for n in 1..=50u32 {
            for (i, c) in cars.iter().enumerate() {
                let gap = if n < 24 {
                    i as f64 * 2.0 + lost(c, n)
                } else {
                    road.iter().position(|r| r.1 == *c).unwrap() as f64 * 0.5 + lost(c, n) - lost(c, 23)
                };
                laps.push(lap(c, n, n as f64 * 90.0 + gap));
            }
        }
        (laps, stops)
    }

    fn sc() -> Neutral {
        Neutral { kind: "sc", start: 19.0 * 90.0 + 30.0, end: Some(23.0 * 90.0) }
    }

    fn all(laps: &[Lap]) -> HashSet<String> {
        laps.iter().map(|l| l.driver.clone()).collect()
    }

    #[test]
    fn places_count_the_stops_still_owed() {
        let (laps, stops) = race();
        let l = luck(&laps, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        assert_eq!(l.reason, "");
        assert_eq!((l.green_loss_s, l.neutral_loss_s, l.neutral_stops), (Some(20.0), Some(10.0), 2));
        let car = |d: &str| l.cars.iter().find(|c| c.driver == d).unwrap().clone();
        // before, counting the stops still owed: A 20, B 22 (stopped), C 24, D 26 ...
        assert_eq!((car("A").before, car("B").before, car("C").before, car("D").before), (1, 2, 3, 4));
        assert_eq!(car("A").gap_before_s, 0.0);
        assert!((car("B").gap_before_s - 2.0).abs() < 1e-9 && (car("C").gap_before_s - 4.0).abs() < 1e-9);
        // after: C's cheap stop under it puts it ahead of B, who paid a green stop
        assert_eq!((car("A").after, car("C").after, car("B").after, car("D").after), (1, 2, 3, 4));
        assert_eq!((car("A").took, car("B").took, car("C").took, car("D").took, car("J").took), (Took::Under, Took::Just, Took::Under, Took::Owed, Took::Owed));
        assert_eq!(l.cars.len(), 10);
    }

    #[test]
    fn left_out_and_not_measured() {
        let (laps, mut stops) = race();
        // J stops three times after it; E retires later
        stops.push(stop("J", 47, "green", 20.0));
        stops.push(stop("J", 48, "green", 20.0));
        let classified: HashSet<String> = all(&laps).into_iter().filter(|d| d != "E").collect();
        let l = luck(&laps, &stops, &classified, 50, false, &sc(), Some(20), Some(23));
        assert_eq!(l.cars.len(), 8);
        assert!(l.left_out.iter().any(|(d, w)| d == "E" && w.starts_with("retired later")));
        assert!(l.left_out.iter().any(|(d, w)| d == "J" && w.starts_with("stopped 3 more times")));
        // too early, wet, to the flag
        let early = Neutral { kind: "sc", start: 3.0 * 90.0 + 30.0, end: Some(5.0 * 90.0) };
        assert!(luck(&laps, &stops, &classified, 50, false, &early, Some(4), Some(5)).reason.starts_with("in the first 15 %"));
        assert!(luck(&laps, &stops, &classified, 50, true, &sc(), Some(20), Some(23)).reason.starts_with("a wet race"));
        assert_eq!(luck(&laps, &stops, &classified, 50, false, &sc(), Some(20), None).reason, "it lasted to the flag");
        // one more car left out: fewer than 8
        let fewer: HashSet<String> = classified.into_iter().filter(|d| d != "F").collect();
        let l = luck(&laps, &stops, &fewer, 50, false, &sc(), Some(20), Some(23));
        assert_eq!(l.reason, "fewer than 8 cars to compare");
        assert!(l.cars.is_empty() && l.left_out.is_empty());
    }
}
