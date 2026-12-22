//! Every pit stop of every race and sprint from 2018: the time in the pit lane and the time the stop cost.
//!
//! A stop is an in-lap followed by an out-lap of the same driver. Pit lane time = the out-lap's pit exit time minus the
//! in-lap's pit entry time, as the timing feed recorded them. Time lost = the car's time from the last sector line before
//! the pit lane to the first after it, minus that of the cars that stayed out and passed the first line at the same moment
//! ([`price`]). When the whole field went through the pit lane on a lap (the safety car led it through, or a red flag), a
//! driver who kept the same tyres did not stop and is not listed; one who changed tyres is.
//!
//! Under a safety car the time lost says what the stop cost only while the field still drives freely. Once the cars have
//! queued up behind it, a car that stops catches the queue again and seems to have gained. Such a stop, and one with no car
//! near enough to compare with, keeps its time lost here and is listed as unpriced (`pits.unpriced`), with the reason;
//! [`neutral_cost`] leaves it out.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::race_events::penalties;
use crate::laps::{self, Lap};
use crate::pipeline::{versions::SessionInfo, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
/// A stop is compared with cars that passed the line before the pits at most this long before or after it (s)...
const REACH_S: f64 = 60.0;
/// ...and under a safety car or a virtual safety car with at least one this close: the field's speed changes from moment to moment.
const REACH_NEUTRAL_S: f64 = 10.0;
/// Under green a car this much slower than those round it (a share) is in trouble itself, and is not compared with.
const IN_TROUBLE: f64 = 0.05;
/// The queue behind the safety car has formed this long after it came out (s).
const QUEUE_S: f64 = 150.0;
/// Up to this lap the field is still bunched from the start and may crawl behind the safety car.
const BUNCHED_LAPS: u32 = 3;
/// The priced stops a race's cost under a safety car needs: one or two are those cars' own story (damage, a held car).
pub const MIN_PRICED: usize = 3;
/// A stop this much over the session's median pit lane time (s) is a long stop.
pub const LONG_STOP_S: f64 = 10.0;
/// A car this long (s) in the pit lane stood in its garage: that is no stop's time.
const GARAGE_S: f64 = 600.0;

#[derive(Debug, Clone, PartialEq)]
pub struct Stop {
    pub driver: String,
    pub stop: i32,
    pub lap: u32,
    pub compound_from: Option<String>,
    pub compound_to: Option<String>,
    pub fresh_tyre: Option<bool>,
    /// session time at the pit entry
    pub in_at: Option<f64>,
    pub pit_lane_s: Option<f64>,
    pub loss_s: Option<f64>,
    /// the part of the loss that falls on the out-lap
    pub out_loss_s: Option<f64>,
    pub condition: &'static str,
    pub note: String,
    /// why a time lost under a safety car or a virtual safety car is not what the stop cost
    pub unpriced: Option<String>,
    /// more than [`LONG_STOP_S`] over the session's median pit lane time, or stood in the garage: a repair, a penalty or a problem
    pub long: bool,
    /// a penalty was served at it
    pub penalty: bool,
}

impl Stop {
    /// Neither long nor with a penalty: its time lost says what a stop costs in this race.
    pub fn usual(&self) -> bool {
        !self.long && !self.penalty
    }
}

/// What a stop cost under a neutralisation: the median time lost of its usual, priced stops; none with fewer than [`MIN_PRICED`].
pub fn neutral_cost(stops: &[&Stop]) -> Option<f64> {
    let v: Vec<f64> = stops.iter().filter(|s| s.usual() && s.unpriced.is_none()).filter_map(|s| s.loss_s).collect();
    if v.len() < MIN_PRICED { None } else { median(v) }
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2.0 })
}

fn condition(statuses: &[Option<&str>]) -> &'static str {
    let seen = |c: char| statuses.iter().any(|s| s.is_some_and(|s| s.contains(c)));
    if seen('5') {
        "red"
    } else if seen('4') {
        "sc"
    } else if seen('6') || seen('7') {
        "vsc"
    } else {
        "green"
    }
}

/// The stops of one session with what each cost. `pit_in_at` / `pit_out_at`: each lap's pit entry and exit session times (s); `status`:
/// the track status from its session times on; `penalties`: the drivers given a penalty to serve in the pit lane, with the lap.
pub fn stops(session: &[Lap], pit_in_at: &[Option<f64>], pit_out_at: &[Option<f64>], status: &[(f64, String)], penalties: &[(String, u32)]) -> Vec<Stop> {
    let mut out = found(session, pit_in_at, pit_out_at);
    price(session, pit_in_at, pit_out_at, status, &mut out);
    mark(&mut out, penalties);
    out
}

/// Marks the long stops and the stops with a penalty: it is served at the driver's first stop from the lap it was given.
fn mark(stops: &mut [Stop], penalties: &[(String, u32)]) {
    let lane = median(stops.iter().filter(|s| s.condition != "red").filter_map(|s| s.pit_lane_s).collect());
    for s in stops.iter_mut() {
        s.long |= matches!((s.pit_lane_s, lane), (Some(p), Some(m)) if p > m + LONG_STOP_S);
    }
    for (d, lap) in penalties {
        if let Some(s) = stops.iter_mut().filter(|s| s.driver == *d && s.lap >= *lap).min_by_key(|s| s.lap) {
            s.penalty = true;
        }
    }
}

/// The stops of one session, not priced; their condition is that of the in-lap and the out-lap.
fn found(session: &[Lap], pit_in_at: &[Option<f64>], pit_out_at: &[Option<f64>]) -> Vec<Stop> {
    // the laps on which at least one car stayed on the track
    let run: BTreeSet<u32> = session.iter().filter(|l| !l.is_pit_lap() && (l.lap_time.is_some() || l.time.is_some())).map(|l| l.lap_number).collect();
    let mut out = Vec::new();
    let mut count: BTreeMap<&str, i32> = BTreeMap::new();
    for (i, l) in session.iter().enumerate() {
        if !l.pit_in {
            continue;
        }
        let Some(j) = session.iter().position(|x| x.driver == l.driver && x.lap_number == l.lap_number + 1) else { continue };
        let next = &session[j];
        if !next.pit_out {
            continue;
        }
        let field_through = !run.contains(&l.lap_number) || !run.contains(&next.lap_number);
        let changed = l.compound != next.compound || next.fresh_tyre == Some(true);
        if field_through && !changed {
            continue; // driven through the pit lane with the field, no stop
        }
        let n = count.entry(l.driver.as_str()).or_insert(0);
        *n += 1;
        let condition = condition(&[l.track_status.as_deref(), next.track_status.as_deref()]);
        out.push(Stop {
            driver: l.driver.clone(),
            stop: *n,
            lap: l.lap_number,
            compound_from: l.compound.clone(),
            compound_to: next.compound.clone(),
            fresh_tyre: next.fresh_tyre,
            in_at: pit_in_at[i],
            pit_lane_s: match (pit_in_at[i], pit_out_at[j]) {
                (Some(a), Some(b)) if b > a && b - a < GARAGE_S => Some(b - a),
                _ => None,
            },
            loss_s: None,
            out_loss_s: None,
            condition,
            note: if condition == "red" { "a red flag: the cars waited in the pit lane".into() } else { String::new() },
            unpriced: None,
            long: false,
            penalty: false,
        });
    }
    out
}

/// The track's state over a time: what was shown when it began and every change until it ended.
fn shown(status: &[(f64, String)], from: f64, to: f64) -> &'static str {
    let first = status.iter().rposition(|(t, _)| *t <= from).unwrap_or(0);
    let codes: Vec<Option<&str>> = status[first.min(status.len())..].iter().take_while(|(t, _)| *t <= to).map(|(_, s)| Some(s.as_str())).collect();
    condition(&codes)
}

/// Prices every stop between two timing lines, and sets its condition by what the track showed then: the car's time from the last sector
/// line before the pit lane to the first after it, minus the time of the cars that stayed on the track and passed the first line just
/// before and just after it (between the two by its own moment; under green a car in trouble itself is passed over); under green also
/// minus the driver's usual time over that stretch against the field. A safety car catches every car at another place of its lap, so whole laps of the same number are not slow for
/// equally long; cars at the same place at the same moment are.
fn price(session: &[Lap], pit_in_at: &[Option<f64>], pit_out_at: &[Option<f64>], status: &[(f64, String)], stops: &mut [Stop]) {
    let at: BTreeMap<(&str, u32), usize> = session.iter().enumerate().map(|(i, l)| ((l.driver.as_str(), l.lap_number), i)).collect();
    let next = |i: usize| at.get(&(session[i].driver.as_str(), session[i].lap_number + 1)).copied();
    // the lines round this circuit's pit lane: the second sector's end and the next first sector's, unless the lane reaches past them
    let mut visits = (0usize, 0usize, 0usize);
    for i in 0..session.len() {
        let (Some(j), Some(entry)) = (next(i), pit_in_at[i]) else { continue };
        let Some(exit) = pit_out_at[j] else { continue };
        visits.0 += 1;
        visits.1 += usize::from(session[i].sector2_time.is_some_and(|t| t < entry));
        visits.2 += usize::from(session[j].sector1_time.is_some_and(|t| t > exit));
    }
    let (second, first) = (visits.1 * 10 > visits.0 * 9, visits.2 * 10 > visits.0 * 9);
    let lines = |i: usize, j: usize| -> Option<(f64, f64)> {
        let a = if second { session[i].sector2_time } else { session[i].sector1_time }?;
        let b = if first { session[j].sector1_time } else { session[j].sector2_time }?;
        (b > a).then_some((a, b))
    };
    // every car that stayed on the track, in the order it passed the first line: (driver, lap, when, when it passed the
    // second, and when it completed the lap between)
    let mut passed: Vec<(&str, u32, f64, f64, Option<f64>)> = (0..session.len())
        .filter_map(|i| {
            let j = next(i)?;
            let (a, b) = lines(i, j)?;
            (!session[i].pit_in && !session[j].pit_out).then_some((session[i].driver.as_str(), session[i].lap_number, a, b, session[i].time))
        })
        .collect();
    passed.sort_by(|x, y| x.2.total_cmp(&y.2).then_with(|| x.0.cmp(y.0)));
    // each driver's usual time over the stretch against the field, in green running
    let mut by_lap: BTreeMap<u32, Vec<(&str, f64)>> = BTreeMap::new();
    for &(d, lap, a, b, _) in passed.iter().filter(|p| p.1 > 1 && shown(status, p.2, p.3) == "green") {
        by_lap.entry(lap).or_default().push((d, b - a));
    }
    let mut offsets: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for v in by_lap.values() {
        let m = median(v.iter().map(|x| x.1).collect()).unwrap_or_default();
        v.iter().for_each(|(d, t)| offsets.entry(d).or_default().push(t - m));
    }
    let usual: BTreeMap<&str, f64> = offsets.into_iter().filter_map(|(d, v)| Some((d, median(v)?))).collect();

    for s in stops.iter_mut() {
        let Some(&i) = at.get(&(s.driver.as_str(), s.lap)) else { continue };
        let Some(j) = next(i) else { continue };
        let (Some(entry), Some(exit), Some((a, b))) = (pit_in_at[i], pit_out_at[j], lines(i, j)) else {
            if s.condition != "red" {
                s.note = "a time at the lines before and after the pit lane is missing".into();
            }
            continue;
        };
        let (lane, stretch) = (shown(status, entry, exit), shown(status, a, b));
        s.condition = if stretch == "red" || lane == "green" { stretch } else { lane };
        if s.condition == "red" {
            s.note = "a red flag: the cars waited in the pit lane".into();
            continue;
        }
        if exit - entry >= GARAGE_S {
            s.long = true;
            // the API knows these stops by the start of this note (stopsWithLong)
            s.note = format!("the car stood in its garage for {:.0} minutes: a repair, not the time of a stop", (exit - entry) / 60.0);
            continue;
        }
        s.note = String::new();
        let after = passed.partition_point(|p| p.2 < a);
        let near = |p: &&(&str, u32, f64, f64, Option<f64>)| p.0 != s.driver && (p.2 - a).abs() < REACH_S;
        let mut round: Vec<_> = passed[..after].iter().rev().filter(near).take(3).collect();
        round.reverse();
        round.extend(passed[after..].iter().filter(near).take(3));
        if s.condition == "green" && round.len() > 2 {
            let usual = median(round.iter().map(|p| p.3 - p.2).collect()).unwrap_or_default();
            round.retain(|p| p.3 - p.2 <= usual * (1.0 + IN_TROUBLE));
        }
        let (ahead, behind) = (round.iter().rev().find(|p| p.2 < a).copied(), round.iter().find(|p| p.2 >= a).copied());
        // the time a car passing the first line at the same moment took to a later point
        let took = |to: &dyn Fn(&(&str, u32, f64, f64, Option<f64>)) -> Option<f64>| -> Option<f64> {
            match (ahead, behind) {
                (Some(x), Some(y)) if y.2 > x.2 => {
                    let (tx, ty) = (to(x)? - x.2, to(y)? - y.2);
                    Some(tx + (ty - tx) * (a - x.2) / (y.2 - x.2))
                }
                (Some(x), _) | (_, Some(x)) => Some(to(x)? - x.2),
                _ => None,
            }
        };
        let field = match took(&|p| Some(p.3)) {
            Some(t) => t,
            None => {
                s.note = "no car that stayed out passed near it on the track, so there is nothing to compare with".into();
                continue;
            }
        };
        let own = if s.condition == "green" { usual.get(s.driver.as_str()).copied().unwrap_or_default() } else { 0.0 };
        let loss = b - a - field - own;
        if loss < 0.0 {
            s.note = "the cars near it on the track were slowed even more than the stop slowed it, so there is nothing to compare with".into();
            continue;
        }
        s.loss_s = Some(loss);
        // the part after the lap's end
        s.out_loss_s = session[i].time.filter(|m| (a..b).contains(m)).zip(took(&|p| p.4.filter(|m| *m < p.3))).map(|(m, to_line)| (b - m) - (field - to_line) - own * (1.0 - to_line / field));
        if s.condition == "green" {
            continue;
        }
        let closest = [ahead, behind].into_iter().flatten().map(|p| (p.2 - a).abs()).fold(f64::INFINITY, f64::min);
        let out_since = status.iter().rev().find(|(t, c)| *t <= exit && c == "4").map(|(t, _)| entry - t);
        let out_before = at.get(&(s.driver.as_str(), s.lap.wrapping_sub(1))).is_some_and(|&k| session[k].track_status.as_deref().is_some_and(|c| c.contains(['4', '5'])));
        s.unpriced = if s.condition == "sc" && (out_before || out_since.is_some_and(|t| t > QUEUE_S)) {
            Some("the cars were already queued behind the safety car, and catching the queue again hides what the stop cost".into())
        } else if s.lap <= BUNCHED_LAPS {
            Some(format!("in the first {BUNCHED_LAPS} laps, with the field still bunched up, a stopping car soon catches it again"))
        } else if lane == "green" {
            Some("the race was neutralised for only a part of the way round the stop".into())
        } else if closest > REACH_NEUTRAL_S {
            Some(format!("no car that stayed out was within {REACH_NEUTRAL_S:.0} s of it on the track, so there is nothing to compare with"))
        } else {
            None
        };
    }
}

/// A session's laps with each lap's pit entry and exit times, the drivers' numbers by code, and the track status from its times on.
pub struct Race {
    pub session: Vec<Lap>,
    pin: Vec<Option<f64>>,
    pout: Vec<Option<f64>>,
    pub num_of: BTreeMap<String, String>,
    pub status: Vec<(f64, String)>,
    penalties: Vec<(String, u32)>,
}

impl Race {
    pub fn stops(&self) -> Vec<Stop> {
        stops(&self.session, &self.pin, &self.pout, &self.status, &self.penalties)
    }
}

pub fn read(data: &DataVersions, info: &SessionInfo) -> Result<Race> {
    let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized");
    let path = dir.join("laps.parquet");
    let t = Table::read(&path).with_context(|| path.display().to_string())?;
    let rows = laps::from_table(&t)?;
    let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
    let secs = |name: &str| -> Result<Vec<Option<f64>>> { Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / 1e9)).collect()) };
    let (pin, pout, number) = (secs("PitInTime")?, secs("PitOutTime")?, t.strings("DriverNumber")?);
    let ts = Table::read(&dir.join("track_status.parquet"))?;
    let (tt, st) = (ts.i64s("Time")?, ts.strings("Status")?);
    let mut status: Vec<(f64, String)> = (0..ts.len()).filter_map(|i| Some((tt[i]? as f64 / 1e9, st[i].clone()?))).collect();
    status.sort_by(|a, b| a.0.total_cmp(&b.0));
    let rc = Table::read(&dir.join("race_control.parquet"))?;
    let lap = rc.f64s("Lap")?;
    let code_of: BTreeMap<String, &str> = rows.iter().filter_map(|(i, l)| Some((number[*i].clone()?, l.driver.as_str()))).collect();
    let penalties = penalties(&rc.strings("Message")?)
        .into_iter()
        .filter(|(_, p)| matches!(p.kind, "time" | "drive_through" | "stop_go"))
        .filter_map(|(i, p)| Some((code_of.get(&p.number)?.to_string(), lap[i]? as u32)))
        .collect();
    Ok(Race {
        status,
        penalties,
        pin: rows.iter().map(|(i, _)| pin[*i]).collect(),
        pout: rows.iter().map(|(i, _)| pout[*i]).collect(),
        num_of: rows.iter().map(|(i, l)| (l.driver.clone(), number[*i].clone().unwrap_or_default())).collect(),
        session,
    })
}

pub struct PitStops {
    entrants: crate::threads::Once<Entrants>,
}

impl PitStops {
    pub fn new() -> Self {
        PitStops { entrants: crate::threads::Once::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        self.entrants.get_or_make(|| Entrants::load(data.root()))
    }
}

impl Default for PitStops {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for PitStops {
    fn kind(&self) -> &'static str {
        "pits.stops"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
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
        let race = read(data, info)?;
        let (session, num_of) = (&race.session, &race.num_of);
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        let mut pit_stops_rows = crate::rows::Rows::of(
            tx,
            "analysis.pit_stops",
            "output_id, session_id, event_key, season, round, session, driver_number, driver_code, driver_id,
             team_name, team_id, stop, lap, compound_from, compound_to, fresh_tyre, pit_lane_s, loss_s, condition,
             note",
        )?;
        for s in race.stops() {
            let num = num_of.get(s.driver.as_str()).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            pit_stops_rows.add(&[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &num, &s.driver,
                  &e.and_then(|e| e.driver_id.clone()), &team_of.get(s.driver.as_str()).copied().unwrap_or(""),
                  &e.and_then(|e| e.team_id.clone()), &s.stop, &(s.lap as i32), &s.compound_from, &s.compound_to, &s.fresh_tyre,
                  &s.pit_lane_s, &s.loss_s, &s.condition, &s.note])?;
        }
        pit_stops_rows.save(tx)?;
        Ok(())
    }
}

/// The stops under a safety car or a virtual safety car that cannot be priced (`pits.unpriced`). A job of its own: the stops
/// themselves, and all that rests on them, stay as they were measured.
pub struct UnpricedStops;

impl Product for UnpricedStops {
    fn kind(&self) -> &'static str {
        "pits.unpriced"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let r = read(data, info)?;
        let session = if info.session_type == "S" { "sprint" } else { "race" };
        let mut unpriced_stops_rows = crate::rows::Rows::of(
            tx,
            "analysis.unpriced_stops",
            "output_id, session_id, event_key, season, session, driver_number, driver_code, lap, reason",
        )?;
        for s in r.stops() {
            let Some(reason) = &s.unpriced else { continue };
            unpriced_stops_rows.add(&[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &session,
                  &r.num_of.get(&s.driver).cloned().unwrap_or_default(), &s.driver, &(s.lap as i32), reason])?;
        }
        unpriced_stops_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(driver: &str, n: u32, t: f64, status: &str) -> Lap {
        Lap {
            driver: driver.into(),
            team: "T".into(),
            lap_number: n,
            lap_time: Some(t),
            time: None,
            sector1_time: None,
            sector2_time: None,
            stint: Some(1),
            pit_in: false,
            pit_out: false,
            compound: Some("MEDIUM".into()),
            tyre_life: Some(n as f64),
            fresh_tyre: Some(true),
            track_status: Some(status.into()),
            position: Some(1),
            deleted: false,
            accurate: true,
        }
    }

    /// Six cars 3 s apart, a sector every 30 s (45 s for all from the moment `slow` on); B stops on lap 5 of 8 and loses 20 s in the lane.
    fn by_lines(slow: Option<f64>, code: &str, out: &str) -> Vec<Stop> {
        by_lines_with(slow, code, out, |_| {})
    }

    fn by_lines_with(slow: Option<f64>, code: &str, out: &str, change: impl Fn(&mut Lap)) -> Vec<Stop> {
        race(slow, code, out, change, &[])
    }

    fn by_lines_penalised(penalties: &[(String, u32)]) -> Vec<Stop> {
        race(None, "", "BCD", |_| {}, penalties)
    }

    fn race(slow: Option<f64>, code: &str, out: &str, change: impl Fn(&mut Lap), penalties: &[(String, u32)]) -> Vec<Stop> {
        let mut laps = vec![];
        let (mut pin, mut pout) = (vec![], vec![]);
        for (k, d) in ["A", "B", "C", "D", "E", "F"].into_iter().enumerate() {
            let mut t = k as f64 * 3.0;
            for n in 1..=8u32 {
                // a sector takes 30 s of road; from `slow` on the road goes by at two thirds of the speed
                let drive = |from: f64| slow.map_or(from + 30.0, |s| if from >= s { from + 45.0 } else if from + 30.0 <= s { from + 30.0 } else { s + (30.0 - (s - from)) * 1.5 });
                let mut l = lap(d, n, 90.0, "1");
                let stopped = |n: u32| out.contains(d) && n == 5;
                let s1 = drive(t) + if n > 1 && stopped(n - 1) { 12.0 } else { 0.0 };
                let s2 = drive(s1);
                let end = drive(s2) + if stopped(n) { 8.0 } else { 0.0 };
                (l.sector1_time, l.sector2_time, l.time, l.lap_time) = (Some(s1), Some(s2), Some(end), Some(end - t));
                (l.pit_in, l.pit_out) = (stopped(n), n > 1 && stopped(n - 1));
                if l.pit_out {
                    l.compound = Some("HARD".into());
                }
                pin.push(l.pit_in.then_some(end - 10.0));
                pout.push(l.pit_out.then_some(t + if code == "garage" { 890.0 } else { 14.0 }));
                laps.push(l);
                t = end;
            }
        }
        laps.iter_mut().for_each(change);
        let mut status = vec![(0.0, "1".to_string())];
        status.extend(slow.map(|t| (t, code.to_string())));
        stops(&laps, &pin, &pout, &status, penalties)
    }

    #[test]
    fn a_stop_costs_its_time_between_the_lines_against_the_cars_round_it() {
        let s = by_lines(None, "", "B");
        assert_eq!((s.len(), s[0].condition), (1, "green"));
        assert!((s[0].loss_s.unwrap() - 20.0).abs() < 1e-9 && (s[0].out_loss_s.unwrap() - 12.0).abs() < 1e-9, "{s:?}");
        // the car just ahead limps through that stretch: it does not set the price
        let limping = by_lines_with(None, "", "B", |l| if l.driver == "A" && l.lap_number == 6 { l.sector1_time = l.sector1_time.map(|t| t + 15.0) });
        assert!((limping[0].loss_s.unwrap() - 20.0).abs() < 1e-9, "{limping:?}");
        // the race slows in the middle of the lap: every car is caught at another place, the cost stays what the lane took
        let s = by_lines(Some(400.0), "6", "B");
        assert_eq!((s[0].condition, &s[0].unpriced), ("vsc", &None), "{s:?}");
        assert!((s[0].loss_s.unwrap() - 20.0).abs() < 2.5, "{s:?}");
        // the queue has formed, or the race was neutralised only after the car had left the lane: a figure, but no price
        assert!(by_lines(Some(200.0), "4", "B")[0].unpriced.as_ref().unwrap().contains("queued"));
        assert!(by_lines(Some(480.0), "4", "B")[0].unpriced.as_ref().unwrap().contains("only a part"));
        // everybody stopped: nobody to compare with
        assert!(by_lines(None, "", "ABCDEF").iter().all(|x| x.loss_s.is_none() && x.note.contains("nothing to compare")));
    }

    #[test]
    fn the_field_driven_through_the_pit_lane_is_not_a_stop() {
        // everybody through the lane on lap 5; only A changes its tyres
        let s = by_lines_with(None, "", "ABCDEF", |l| if l.driver != "A" { (l.compound, l.fresh_tyre) = (Some("MEDIUM".into()), Some(false)) });
        assert_eq!((s.len(), s[0].driver.as_str(), s[0].loss_s), (1, "A", None));
        assert!(!s[0].note.is_empty());
    }

    #[test]
    fn long_stops_and_stops_with_a_penalty_are_not_usual_ones() {
        let all = by_lines(None, "", "BCD");
        assert!(all.len() == 3 && all.iter().all(|s| s.usual()));
        // a penalty is served at the first stop from its lap on; one given after the last stop at none
        let served = |lap: u32| by_lines_penalised(&[("C".into(), lap)]).iter().map(|s| s.penalty).collect::<Vec<_>>();
        assert_eq!((served(5), served(6)), (vec![false, true, false], vec![false; 3]));
        // eleven seconds more in the pit lane than the others
        let mut held = all.clone();
        held[1].pit_lane_s = held[1].pit_lane_s.map(|t| t + 11.0);
        mark(&mut held, &[]);
        assert_eq!(held.iter().map(|s| s.usual()).collect::<Vec<_>>(), [true, false, true]);
    }

    #[test]
    fn a_car_that_stood_in_its_garage_has_no_cost_and_says_why() {
        let s = by_lines(None, "garage", "B");
        assert_eq!((s.len(), s[0].loss_s, s[0].pit_lane_s, s[0].usual()), (1, None, None, false));
        assert!(s[0].note.contains("garage for 15 minutes"), "{s:?}");
    }

    #[test]
    fn red_flag_stops_have_no_time_lost_and_say_why() {
        let s = by_lines(Some(400.0), "5", "B");
        assert_eq!((s[0].condition, s[0].loss_s), ("red", None));
        assert!(s[0].note.contains("red flag"));
    }

    #[test]
    fn a_safety_car_has_a_cost_from_three_priced_stops_on() {
        let cost = |s: &[Stop]| neutral_cost(&s.iter().collect::<Vec<_>>());
        // the safety car comes out as they near the pits: three stop, three stay out
        let three = by_lines(Some(400.0), "4", "BDF");
        assert!(three.len() == 3 && three.iter().all(|s| s.condition == "sc" && s.unpriced.is_none()), "{three:?}");
        assert!((cost(&three).unwrap() - 20.0).abs() < 2.5);
        assert_eq!(cost(&by_lines(Some(400.0), "4", "BD")), None);
        // the queue has formed: no price for any of them
        assert_eq!(cost(&by_lines(Some(200.0), "4", "BDF")), None);
    }
}
