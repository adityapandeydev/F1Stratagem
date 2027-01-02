//! Who each safety car, virtual safety car and red flag moved, in every dry race from 2018 (`races.safety_car_luck`).
//!
//! A car's place counts the stops it still had to make: a car that has not stopped yet is not really ahead of one that has.
//! Before: at the moment the neutralisation started, each car's gap to the first car on its last completed lap plus every
//! stop it still made afterwards, at the race's usual cost of a stop under green (the median of its green stops, long stops and stops with a penalty left out).
//! Three kinds of stop were never owed and are left out of that count: under the neutralisation every one after a car's first (a second red
//! flag gives free tyres again), one in the last 15 % of the race by a car that had stopped before (few stop that late under green: the tyres
//! were cheap or free), and a stop within 8 laps of fresh tyres when a red flag gave them (a problem, no plan) or a penalty was served at it. After:
//! the same at the end of the first green lap after it, with only the stops it still made from then on. A car in the pit
//! lane as either lap ended has paid only part of that stop: it still owes the part that falls on the out-lap (the median
//! of the race's green stops). A stop under the neutralisation that cost less than the usual green time shows as places
//! gained.
//!
//! A car is compared when it was classified at the finish, was at most 3 laps behind the first car when it started, has a
//! time at the end of the first green lap, and made at most two more stops afterwards (more is damage, penalties or a
//! problem, and its places cannot be read this way); the others are listed with the reason. How each car took it, by the
//! time it entered the pit lane (a car's own lap is not the leader's, and a virtual safety car can turn into a safety car):
//! it stopped under it ("under"), it stayed out while it still owed a stop ("owed": its team's choice, not luck), it had
//! stopped in the 8 laps before ("just"), or it had stopped earlier ("earlier").
//!
//! A neutralisation that runs into another before half of the cars completed a green lap (a safety car that becomes a red flag, a second
//! safety car on the restart lap) is one spell with it: compared once, from the start of the first to the first green lap after
//! the last, as its gravest kind (red flag over safety car over virtual safety car). The others are listed with that reason.
//!
//! Not measured: wet races (stops there are for the weather), neutralisations in the first 15 % of the race (stops there are
//! mostly for damage) or the last 5 %, one that lasted to the flag, a race without a green stop to price a stop with, and
//! fewer than 8 cars to compare.

use std::collections::{BTreeMap, HashSet};

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::pit_stops::{neutral_cost, read, Stop};
use super::race_events::{race_neutrals, Neutral};
use crate::laps::Lap;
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
/// A car that has stopped before owes no further stop from this share of the race on.
pub const SETTLED_SHARE: f64 = 0.85;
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
    /// the race's median time lost by a usual stop under green, and by the usual stops made under this neutralisation (s)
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

/// A neutralisation with the leader's laps it ran over, as [`race_neutrals`] gives them.
pub type Period = (Neutral, Option<i32>, Option<i32>);

/// The spells: neutralisations with no green lap completed between them, each with its members' places in `all`, the member it
/// is listed under (the last of the gravest kind) and the whole of it as one neutralisation. `half_done`: when half of the cars
/// had completed a lap (the leader's lap alone is not enough: a car that crashed on it has its end there).
pub fn spells(all: &[Period], half_done: impl Fn(i32) -> Option<f64>) -> Vec<(Vec<usize>, usize, Period)> {
    let grave = |kind: &str| ["vsc", "sc", "red"].iter().position(|k| *k == kind);
    let mut out: Vec<(Vec<usize>, usize, Period)> = vec![];
    for (i, (n, from, to)) in all.iter().enumerate() {
        // it started on the lap after the last one ended, or before half of the cars had completed that lap: not a green one
        let joins = |p: &Period| p.2.is_some_and(|b| from.is_some_and(|a| a <= b + 1) || half_done(b + 1).is_some_and(|t| n.start < t));
        match out.last_mut().filter(|s| joins(&s.2)) {
            Some((members, listed, whole)) => {
                members.push(i);
                if grave(n.kind) >= grave(whole.0.kind) {
                    (*listed, whole.0.kind) = (i, n.kind);
                }
                (whole.0.end, whole.2) = (n.end, *to);
            }
            None => out.push((vec![i], i, (n.clone(), *from, *to))),
        }
    }
    out
}

/// Places from 1 by value (ties: by driver code).
fn places(v: &[(String, f64)]) -> BTreeMap<String, i32> {
    let mut o: Vec<&(String, f64)> = v.iter().collect();
    o.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    o.into_iter().enumerate().map(|(i, (d, _))| (d.clone(), i as i32 + 1)).collect()
}

/// One neutralisation of a race. `classified`: the cars classified at the finish; `total_laps`: the winner's laps.
pub fn luck(session: &[Lap], all_stops: &[Stop], classified: &HashSet<String>, total_laps: u32, wet: bool, n: &Neutral, from: Option<i32>, to: Option<i32>) -> Luck {
    let green_loss_s = median(all_stops.iter().filter(|s| s.condition == "green" && s.usual()).filter_map(|s| s.loss_s).collect());
    let out_loss_s = median(all_stops.iter().filter(|s| s.condition == "green" && s.usual()).filter_map(|s| s.out_loss_s).collect());
    let end: BTreeMap<(&str, u32), f64> = session.iter().filter_map(|l| l.time.map(|t| ((l.driver.as_str(), l.lap_number), t))).collect();
    // when the car entered the pit lane (no record: the end of its in-lap)
    let entered = |s: &Stop| s.in_at.or_else(|| end.get(&(s.driver.as_str(), s.lap)).copied());
    let later = |s: &Stop| n.end.is_some_and(|e| entered(s).is_some_and(|t| t > e));
    let during = |s: &Stop| entered(s).is_some_and(|t| t >= n.start) && !later(s);
    let under: Vec<&Stop> = all_stops.iter().filter(|s| during(s)).collect();
    let mut out = Luck {
        kind: n.kind,
        from_lap: from,
        to_lap: to,
        reason: String::new(),
        green_loss_s,
        neutral_loss_s: neutral_cost(&under),
        neutral_stops: under.len() as i32,
        cars: vec![],
        left_out: vec![],
    };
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
    } else if to.is_none_or(|b| b as u32 >= total_laps) {
        "it lasted to the flag"
    } else if green_loss_s.is_none() {
        "no usual stop under green in this race to price a stop with"
    } else {
        ""
    };
    if !reason.is_empty() {
        out.reason = reason.to_string();
        return out;
    }
    let (g, rest) = (green_loss_s.unwrap_or_default(), out_loss_s.unwrap_or_default());
    let green_lap = to.unwrap_or_default() as u32 + 1;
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
        let stopped_later = mine.iter().filter(|s| later(s)).count() as i32;
        if stopped_later > MAX_STOPS_AFTER {
            out.left_out.push((d.to_string(), format!("stopped {stopped_later} more times after it, more than any race plan needs (damage, penalties or a problem): its places cannot be read this way")));
            continue;
        }
        let just = mine.iter().any(|s| !later(s) && s.lap + JUST_STOPPED_LAPS > k);
        let took = if mine.iter().any(|s| during(s)) {
            Took::Under
        } else if stopped_later > 0 {
            Took::Owed
        } else if just {
            Took::Just
        } else {
            Took::Earlier
        };
        let first_under = mine.iter().filter(|s| during(s)).map(|s| s.lap).min();
        let settled = share >= SETTLED_SHARE && mine.iter().any(|s| !later(s) && !during(s));
        let was_owed = |s: &&&Stop| match first_under {
            Some(f) if during(s) => s.lap == f && !settled,
            Some(_) => !later(s) || s.lap >= green_lap + JUST_STOPPED_LAPS || n.kind != "red" && !s.penalty,
            None => true,
        };
        // the time still to lose in the pits at the end of a lap: whole stops after it, the out-lap's part of one on it
        let owed = |lap: u32| mine.iter().filter(was_owed).map(|s| if s.lap > lap { g } else if s.lap == lap { rest } else { 0.0 }).sum::<f64>();
        let gap = end[&(d, k)] - first[&k];
        let gap1 = end[&(d, green_lap)] - first[&green_lap];
        let left = mine.iter().filter(|s| s.lap > green_lap).count() as i32;
        rows.push((d.to_string(), gap + owed(k), gap1 + owed(green_lap), took, left));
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
    entrants: crate::threads::Once<Entrants>,
}

impl SafetyCarLuck {
    pub fn new() -> Self {
        SafetyCarLuck { entrants: crate::threads::Once::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        self.entrants.get_or_make(|| Entrants::load(data.root()))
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
        let race = read(data, info)?;
        let (all_stops, session, num_of, status) = (race.stops(), &race.session, &race.num_of, &race.status);
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let wet = session.iter().any(|l| matches!(l.compound.as_deref(), Some("INTERMEDIATE" | "WET")));
        // classified at the finish, and the winner's laps
        let res = Table::read(&dir.join("results.parquet"))?;
        let (rnum, rcode, rclass, rlaps) = (res.strings("DriverNumber")?, res.strings("Abbreviation")?, res.strings("ClassifiedPosition")?, res.f64s("Laps")?);
        let code_of_num: BTreeMap<&str, &str> = num_of.iter().map(|(c, n)| (n.as_str(), c.as_str())).collect();
        let classified: HashSet<String> = (0..res.len())
            .filter(|&i| rclass[i].as_deref().is_some_and(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_digit())))
            .filter_map(|i| rcode[i].clone().or_else(|| rnum[i].as_deref().and_then(|n| code_of_num.get(n)).map(|c| c.to_string())))
            .collect();
        let total_laps = rlaps.iter().flatten().fold(0.0f64, |a, &b| a.max(b)) as u32;
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let who = |code: &str| {
            let num = num_of.get(code).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            (num, e.and_then(|e| e.driver_id.clone()), team_of.get(code).copied().unwrap_or("").to_string(), e.and_then(|e| e.team_id.clone()))
        };
        let periods = race_neutrals(session, status);
        let mut rows: Vec<(usize, Luck)> = vec![];
        let half_done = |lap: i32| median(session.iter().filter(|l| l.lap_number as i32 == lap).filter_map(|l| l.time).collect());
        for (members, listed, (n, from, to)) in spells(&periods, half_done) {
            for &i in members.iter().filter(|i| **i != listed) {
                let name = match n.kind {
                    "red" => "red flag",
                    "vsc" => "virtual safety car",
                    _ => "safety car",
                };
                let laps = match (from, to) {
                    (Some(a), Some(b)) if a != b => format!(" of laps {a}\u{2013}{b}"),
                    (Some(a), Some(_)) => format!(" of lap {a}"),
                    (Some(a), None) => format!(" from lap {a}"),
                    _ => String::new(),
                };
                let reason = format!("no green lap was completed between it and the next one, so they are compared as one, the {name}{laps}");
                let (p, a, b) = &periods[i];
                rows.push((i, Luck { kind: p.kind, from_lap: *a, to_lap: *b, reason, green_loss_s: None, neutral_loss_s: None, neutral_stops: 0, cars: vec![], left_out: vec![] }));
            }
            rows.push((listed, luck(session, &all_stops, &classified, total_laps, wet, &n, from, to)));
        }
        rows.sort_by_key(|r| r.0);
        let mut race_sc_luck_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_sc_luck",
            "output_id, session_id, event_key, season, round, seq, kind, from_lap, to_lap, measured, reason,
             green_loss_s, neutral_loss_s, neutral_stops, cars",
        )?;
        let mut race_sc_luck_drivers_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_sc_luck_drivers",
            "output_id, session_id, seq, driver_number, driver_code, driver_id, team_name, team_id, reason",
        )?;
        for (seq, l) in rows {
            let seq = seq as i32 + 1;
            race_sc_luck_rows.add(&[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &seq, &l.kind, &l.from_lap, &l.to_lap,
                  &l.reason.is_empty(), &l.reason, &l.green_loss_s, &l.neutral_loss_s, &l.neutral_stops, &(l.cars.len() as i32)])?;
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
                race_sc_luck_drivers_rows.add(&[&output_id, &info.session_id, &seq, &num, d, &id, &team, &team_id, why])?;
            }
        }
        race_sc_luck_rows.save(tx)?;
        race_sc_luck_drivers_rows.save(tx)?;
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
            in_at: None,
            pit_lane_s: Some(20.0),
            loss_s: Some(loss),
            out_loss_s: Some(loss * 0.8),
            condition,
            note: String::new(),
            unpriced: None,
            long: false,
            penalty: false,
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
        // two stops under it: too few to say what one cost
        assert_eq!((l.green_loss_s, l.neutral_loss_s, l.neutral_stops), (Some(20.0), None, 2));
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
    fn neutralisations_without_a_green_lap_between_are_one() {
        let at = |kind: &'static str, a: i32, b: Option<i32>| (Neutral { kind, start: a as f64, end: b.map(f64::from) }, Some(a), b);
        // a safety car that became a red flag, restarted behind the safety car; one on the restart lap; one after a green lap
        let all = [at("sc", 10, Some(13)), at("red", 13, Some(14)), at("sc", 15, Some(15)), at("vsc", 17, Some(18)), at("sc", 19, None)];
        let s = spells(&all, |_| None);
        assert_eq!(s.iter().map(|x| (x.0.clone(), x.1)).collect::<Vec<_>>(), vec![(vec![0, 1, 2], 1), (vec![3, 4], 4)]);
        assert_eq!(s[0].2, (Neutral { kind: "red", start: 10.0, end: Some(15.0) }, Some(10), Some(15)));
        assert_eq!(s[1].2, (Neutral { kind: "sc", start: 17.0, end: None }, Some(17), None));
        // the leader completed lap 15 but half of the cars only after the second red flag came out
        let two = [at("red", 13, Some(14)), at("red", 16, Some(16))];
        assert_eq!(spells(&two, |lap| Some(lap as f64 + 1.5)).len(), 1);
        assert_eq!(spells(&two, |lap| Some(lap as f64 + 0.5)).len(), 2);
    }

    /// A stop on the lap measured is paid in part, one by a car a lap behind the leader is under it all the same, and so is
    /// one the virtual safety car's status hides (it turned into a safety car on the out-lap).
    #[test]
    fn stops_around_the_edges() {
        let (laps, mut stops) = race();
        let gap = |l: &Luck, d: &str| l.cars.iter().find(|c| c.driver == d).unwrap().clone();
        let usual = luck(&laps, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        // D stops on the first green lap (24): the end of that lap still lacks the out-lap's 16 s, not a whole stop of 20 s
        let at = stops.iter().position(|s| s.driver == "D").unwrap();
        stops[at].lap = 24;
        let l = luck(&laps, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        assert_eq!((gap(&l, "D").took, gap(&l, "D").stops_after), (Took::Owed, 0));
        assert!((gap(&usual, "D").gap_after_s - gap(&l, "D").gap_after_s - 4.0).abs() < 1e-9);
        assert_eq!(gap(&l, "D").gap_before_s, gap(&usual, "D").gap_before_s);
        // E entered the pit lane while it was out, on its own lap 19 (the leader was on 20), seen as another condition
        let at = stops.iter().position(|s| s.driver == "E").unwrap();
        (stops[at].lap, stops[at].condition, stops[at].in_at) = (19, "vsc", Some(19.0 * 90.0 + 31.0));
        let mut behind = laps.clone();
        for x in behind.iter_mut().filter(|x| x.driver == "E" && x.lap_number == 19) {
            x.time = Some(19.0 * 90.0 + 35.0);
        }
        let l = luck(&behind, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        assert_eq!((gap(&l, "E").took, gap(&l, "E").stops_after, l.neutral_stops), (Took::Under, 0, 3));
    }

    /// Tyres changed twice under one red flag: one stop was still owed before it, as for a car that changed them once.
    #[test]
    fn a_second_change_under_it_was_never_owed() {
        let (laps, mut stops) = race();
        let once = luck(&laps, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        let at = stops.iter().find(|s| s.driver == "C").unwrap().lap;
        stops.push(stop("C", at + 1, "red", 20.0));
        let twice = luck(&laps, &stops, &all(&laps), 50, false, &sc(), Some(20), Some(23));
        let places = |l: &Luck| l.cars.iter().map(|c| (c.driver.clone(), c.before, c.after)).collect::<Vec<_>>();
        assert_eq!(places(&once), places(&twice));
        // after a red flag a stop seven laps later is a problem, one twenty laps later a plan; after a safety car both may be one
        let again = |kind: &'static str, lap: u32| {
            let mut more = stops.clone();
            more.push(stop("C", lap, "green", 20.0));
            luck(&laps, &more, &all(&laps), 50, false, &Neutral { kind, ..sc() }, Some(20), Some(23)).cars.iter().find(|c| c.driver == "C").unwrap().gap_after_s
        };
        assert!((again("red", 44) - again("red", 31) - 20.0).abs() < 1e-9);
        assert_eq!(again("sc", 44), again("sc", 31));
    }

    /// Free tyres near the end for a car that had stopped before: it owed nothing, one that had not stopped did.
    #[test]
    fn nothing_is_owed_near_the_end() {
        let (laps, stops) = race();
        let gap = |total: u32| luck(&laps, &stops, &all(&laps), total, false, &sc(), Some(20), Some(23)).cars.iter().map(|c| (c.driver.clone(), c.gap_before_s)).collect::<BTreeMap<_, _>>();
        let mut before = stops.clone();
        before.push(stop("C", 5, "green", 20.0));
        let late = luck(&laps, &before, &all(&laps), 22, false, &sc(), Some(20), Some(21));
        let early = luck(&laps, &before, &all(&laps), 50, false, &sc(), Some(20), Some(21));
        let of = |l: &Luck, d: &str| l.cars.iter().find(|c| c.driver == d).unwrap().gap_before_s;
        assert_eq!(late.reason, "");
        assert!((of(&early, "C") - of(&early, "A") - (of(&late, "C") - of(&late, "A")) - 20.0).abs() < 1e-9);
        assert_eq!(gap(50)["A"], 0.0);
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
