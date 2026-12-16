//! Every pit stop of every race and sprint from 2018: the time in the pit lane and the time the stop cost.
//!
//! A stop is an in-lap followed by an out-lap of the same driver. Pit lane time = the out-lap's pit exit time minus the
//! in-lap's pit entry time, as the timing feed recorded them. Time lost = the in-lap plus the out-lap, minus what the
//! field ran on those same two laps (the median lap time of the cars not on a pit lap), minus twice the driver's usual
//! pace against the field (the median, over the driver's clean laps, of their lap minus the field's). Comparing with
//! the field on the same laps makes stops under a safety car or virtual safety car comparable with green-flag stops.
//! A stop is green, sc, vsc or red after the track status seen on the in-lap and the out-lap (red over sc over vsc);
//! red-flag stops have no time lost. A lap without a recorded lap time (common under a safety car) takes the time between
//! the driver's lap ends instead. When the whole field went through the pit lane on a lap (the safety car led it through,
//! or a red flag), a driver who kept the same tyres did not stop and is not listed; one who changed tyres is, without a
//! time lost (there is no field to compare with).
//!
//! Under a safety car the time lost says what the stop cost only while the field still drives freely. Once the cars have
//! queued up behind it, a car that stops catches the queue again and seems to have gained; and when nearly everyone stops
//! on the same lap, the few cars left out are no field to compare with. Such a stop keeps its time lost here and is
//! listed as unpriced (`pits.unpriced`), with the reason; [`neutral_cost`] leaves it out.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use super::session_laps::judge;
use crate::laps::{self, Lap};
use crate::pipeline::{versions::SessionInfo, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
/// Under a safety car or a virtual safety car, the cars that must stay out on both laps of a stop to price it against.
pub const MIN_FIELD: usize = 5;
/// The priced stops a race's cost under a safety car needs: one or two are those cars' own story (damage, a held car).
pub const MIN_PRICED: usize = 3;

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
}

/// What a stop cost under a neutralisation: the median time lost of its priced stops; none with fewer than [`MIN_PRICED`].
pub fn neutral_cost(stops: &[&Stop]) -> Option<f64> {
    let v: Vec<f64> = stops.iter().filter(|s| s.unpriced.is_none()).filter_map(|s| s.loss_s).collect();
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

/// The stops of one session. `pit_in_at` / `pit_out_at`: each lap's pit entry and exit session times (s).
pub fn stops(session: &[Lap], pit_in_at: &[Option<f64>], pit_out_at: &[Option<f64>], clean: &[bool]) -> Vec<Stop> {
    // each lap's time: as recorded, else the time since the driver's previous lap end
    let end: BTreeMap<(&str, u32), f64> =
        session.iter().filter_map(|l| l.time.map(|t| ((l.driver.as_str(), l.lap_number), t))).collect();
    let time_of = |l: &Lap| -> Option<f64> {
        l.lap_time.or_else(|| {
            let (a, b) = (end.get(&(l.driver.as_str(), l.lap_number.checked_sub(1)?))?, end.get(&(l.driver.as_str(), l.lap_number))?);
            (b > a).then(|| b - a)
        })
    };
    // the field's median lap time on each lap, from the cars not on a pit lap
    let mut by_lap: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    for l in session.iter().filter(|l| !l.is_pit_lap()) {
        if let Some(t) = time_of(l) {
            by_lap.entry(l.lap_number).or_default().push(t);
        }
    }
    let stayed_out: BTreeMap<u32, usize> = by_lap.iter().map(|(n, v)| (*n, v.len())).collect();
    let field: BTreeMap<u32, f64> = by_lap.into_iter().filter_map(|(n, v)| median(v).map(|m| (n, m))).collect();
    // each driver's usual pace against the field, over their clean laps
    let mut offsets: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for (i, l) in session.iter().enumerate() {
        if let (true, Some(t), Some(f)) = (clean[i], l.lap_time, field.get(&l.lap_number)) {
            offsets.entry(l.driver.as_str()).or_default().push(t - f);
        }
    }
    let offset: BTreeMap<&str, f64> = offsets.into_iter().filter_map(|(d, v)| median(v).map(|m| (d, m))).collect();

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
        let field_through = !field.contains_key(&l.lap_number) || !field.contains_key(&next.lap_number);
        let changed = l.compound != next.compound || next.fresh_tyre == Some(true);
        if field_through && !changed {
            continue; // driven through the pit lane with the field, no stop
        }
        let n = count.entry(l.driver.as_str()).or_insert(0);
        *n += 1;
        let cond = condition(&[l.track_status.as_deref(), next.track_status.as_deref()]);
        let pit_lane_s = match (pit_in_at[i], pit_out_at[j]) {
            (Some(a), Some(b)) if b > a && b - a < 600.0 => Some(b - a),
            _ => None,
        };
        let (loss_s, out_loss_s, note) = if cond == "red" {
            (None, None, "a red flag: the cars waited in the pit lane".to_string())
        } else {
            match (time_of(l), time_of(next), field.get(&l.lap_number), field.get(&next.lap_number), offset.get(l.driver.as_str())) {
                (Some(a), Some(b), Some(fa), Some(fb), Some(o)) => (Some(a + b - fa - fb - 2.0 * o), Some(b - fb - o), String::new()),
                (None, _, _, _, _) | (_, None, _, _, _) => (None, None, "the in-lap or the out-lap has no time".to_string()),
                (_, _, _, _, None) => (None, None, "no clean laps to set the driver's pace".to_string()),
                _ => (None, None, "the whole field came through the pit lane on these laps, so there is nothing to compare with".to_string()),
            }
        };
        // a safety car (or the red flag before it) already out on the lap before the in-lap: the queue has formed
        let queued = cond == "sc"
            && session.iter().any(|x| {
                x.driver == l.driver && x.lap_number + 1 == l.lap_number && x.track_status.as_deref().is_some_and(|s| s.contains(['4', '5']))
            });
        let cars = [l.lap_number, next.lap_number].iter().map(|n| stayed_out.get(n).copied().unwrap_or(0)).min().unwrap_or(0);
        let unpriced = match cond {
            "sc" | "vsc" if loss_s.is_none() => None,
            "sc" if queued => Some("the cars were already queued behind the safety car, and catching the queue again hides what the stop cost".to_string()),
            "sc" | "vsc" if cars < MIN_FIELD => {
                Some(format!("only {cars} {} stayed out on these laps, too few to compare with", if cars == 1 { "car" } else { "cars" }))
            }
            _ => None,
        };
        out.push(Stop {
            driver: l.driver.clone(),
            stop: *n,
            lap: l.lap_number,
            compound_from: l.compound.clone(),
            compound_to: next.compound.clone(),
            fresh_tyre: next.fresh_tyre,
            in_at: pit_in_at[i],
            pit_lane_s,
            loss_s,
            out_loss_s,
            condition: cond,
            note,
            unpriced,
        });
    }
    out
}

/// A session's laps with each lap's pit entry and exit times, whether it is clean, and the drivers' numbers.
struct Race {
    session: Vec<Lap>,
    pin: Vec<Option<f64>>,
    pout: Vec<Option<f64>>,
    clean: Vec<bool>,
    num_of: BTreeMap<String, String>,
}

fn read(data: &DataVersions, info: &SessionInfo) -> Result<Race> {
    let path = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized/laps.parquet");
    let t = Table::read(&path).with_context(|| path.display().to_string())?;
    let rows = laps::from_table(&t)?;
    let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
    let secs = |name: &str| -> Result<Vec<Option<f64>>> { Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / 1e9)).collect()) };
    let (pin, pout, number) = (secs("PitInTime")?, secs("PitOutTime")?, t.strings("DriverNumber")?);
    let clean = judge(&session, &laps::gaps_at_timing_lines(&session)).iter().map(|v| v.is_none()).collect();
    Ok(Race {
        pin: rows.iter().map(|(i, _)| pin[*i]).collect(),
        pout: rows.iter().map(|(i, _)| pout[*i]).collect(),
        num_of: rows.iter().map(|(i, l)| (l.driver.clone(), number[*i].clone().unwrap_or_default())).collect(),
        clean,
        session,
    })
}

pub struct PitStops {
    entrants: OnceCell<Entrants>,
}

impl PitStops {
    pub fn new() -> Self {
        PitStops { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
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

    fn algorithm_version(&self) -> i32 {
        // 2: a lap without a lap time takes the time between lap ends; 3: passes through the pit lane with the field are not stops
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
        let Race { session, pin, pout, clean, num_of } = read(data, info)?;
        let team_of: BTreeMap<&str, &str> = session.iter().map(|l| (l.driver.as_str(), l.team.as_str())).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        for s in stops(&session, &pin, &pout, &clean) {
            let num = num_of.get(s.driver.as_str()).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            tx.execute(
                "insert into analysis.pit_stops (output_id, session_id, event_key, season, round, session, driver_number, driver_code,
                     driver_id, team_name, team_id, stop, lap, compound_from, compound_to, fresh_tyre, pit_lane_s, loss_s, condition, note)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &num, &s.driver,
                  &e.and_then(|e| e.driver_id.clone()), &team_of.get(s.driver.as_str()).copied().unwrap_or(""),
                  &e.and_then(|e| e.team_id.clone()), &s.stop, &(s.lap as i32), &s.compound_from, &s.compound_to, &s.fresh_tyre,
                  &s.pit_lane_s, &s.loss_s, &s.condition, &s.note],
            )?;
        }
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

    fn algorithm_version(&self) -> i32 {
        1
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
        for s in stops(&r.session, &r.pin, &r.pout, &r.clean) {
            let Some(reason) = &s.unpriced else { continue };
            tx.execute(
                "insert into analysis.unpriced_stops (output_id, session_id, event_key, season, session, driver_number, driver_code, lap, reason)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &session,
                  &r.num_of.get(&s.driver).cloned().unwrap_or_default(), &s.driver, &(s.lap as i32), reason],
            )?;
        }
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

    /// Three cars, B 0.5 s a lap slower than the field; A stops on lap 3-4 under green, B under a safety car on 3-4.
    fn race(status: &str) -> (Vec<Lap>, Vec<Option<f64>>, Vec<Option<f64>>, Vec<bool>) {
        let mut laps = Vec::new();
        for n in 1..=6 {
            let s = if n == 3 || n == 4 { status } else { "1" };
            let base = if s.contains('4') { 120.0 } else { 90.0 };
            laps.push(lap("C", n, base, s));
            let mut a = lap("A", n, base, s);
            let mut b = lap("B", n, base + 0.5, s);
            if n == 3 {
                a.lap_time = Some(base + 8.0);
                a.pit_in = true;
                b.lap_time = Some(base + 0.5 + 5.0);
                b.pit_in = true;
            }
            if n == 4 {
                a.lap_time = Some(base + 14.0);
                a.pit_out = true;
                a.compound = Some("HARD".into());
                b.lap_time = Some(base + 0.5 + 6.0);
                b.pit_out = true;
            }
            laps.push(a);
            laps.push(b);
        }
        let pin = laps.iter().map(|l| l.pit_in.then_some(1000.0)).collect();
        let pout = laps.iter().map(|l| l.pit_out.then_some(1022.5)).collect();
        let clean = laps.iter().map(|l| !l.is_pit_lap() && l.lap_number > 1).collect();
        (laps, pin, pout, clean)
    }

    #[test]
    fn time_lost_is_measured_against_the_field_and_the_drivers_own_pace() {
        let (laps, pin, pout, clean) = race("1");
        let s = stops(&laps, &pin, &pout, &clean);
        assert_eq!(s.len(), 2);
        let a = s.iter().find(|x| x.driver == "A").unwrap();
        assert_eq!((a.stop, a.lap, a.condition, a.compound_to.as_deref()), (1, 3, "green", Some("HARD")));
        assert!((a.loss_s.unwrap() - 22.0).abs() < 1e-9, "{a:?}");
        assert!((a.pit_lane_s.unwrap() - 22.5).abs() < 1e-9);
        // B's slower pace is not counted as time lost in the stop
        let b = s.iter().find(|x| x.driver == "B").unwrap();
        assert!((b.loss_s.unwrap() - 11.0).abs() < 1e-9, "{b:?}");
    }

    #[test]
    fn a_stop_under_a_safety_car_is_compared_with_the_field_under_it() {
        let (laps, pin, pout, clean) = race("14");
        let s = stops(&laps, &pin, &pout, &clean);
        let a = s.iter().find(|x| x.driver == "A").unwrap();
        assert_eq!(a.condition, "sc");
        assert!((a.loss_s.unwrap() - 22.0).abs() < 1e-9, "{a:?}");
    }

    #[test]
    fn a_lap_without_a_lap_time_takes_the_time_between_lap_ends() {
        let (mut laps, pin, pout, clean) = race("14");
        let mut end = 0.0;
        for n in 1..=6u32 {
            for l in laps.iter_mut().filter(|l| l.lap_number == n && l.driver == "C") {
                end += l.lap_time.unwrap();
                l.time = Some(end);
                if n == 3 || n == 4 {
                    l.lap_time = None;
                }
            }
        }
        // the field on laps 3-4 is now car B (slower by 0.5) and car C from its lap ends: the median keeps 22.0 - 0.25 x 2
        let a = stops(&laps, &pin, &pout, &clean).into_iter().find(|x| x.driver == "A").unwrap();
        assert!(a.loss_s.is_some(), "{a:?}");
    }

    #[test]
    fn the_field_driven_through_the_pit_lane_is_not_a_stop() {
        let (mut laps, pin, pout, clean) = race("14");
        for l in laps.iter_mut().filter(|l| l.driver == "C" && (l.lap_number == 3 || l.lap_number == 4)) {
            l.pit_in = l.lap_number == 3;
            l.pit_out = l.lap_number == 4;
            l.fresh_tyre = Some(false);
        }
        let s = stops(&laps, &pin, &pout, &clean);
        // C kept its mediums: not a stop; A changed to hards: kept, without a time lost
        assert!(s.iter().all(|x| x.driver != "C"));
        let a = s.iter().find(|x| x.driver == "A").unwrap();
        assert_eq!(a.loss_s, None);
        assert!(a.note.contains("whole field"));
    }

    #[test]
    fn red_flag_stops_have_no_time_lost_and_say_why() {
        let (laps, pin, pout, clean) = race("15");
        let a = stops(&laps, &pin, &pout, &clean).into_iter().find(|x| x.driver == "A").unwrap();
        assert_eq!((a.condition, a.loss_s), ("red", None));
        assert!(!a.note.is_empty());
    }

    /// Nine cars; `out` of them stop on laps 3-4 while the safety car's status shows on `sc`.
    fn many(out: usize, sc: &[u32]) -> Vec<Stop> {
        let mut laps = Vec::new();
        for n in 1..=6 {
            for (k, d) in ["A", "B", "C", "D", "E", "F", "G", "H", "I"].into_iter().enumerate() {
                let mut l = lap(d, n, 90.0, if sc.contains(&n) { "4" } else { "1" });
                if k < out {
                    (l.pit_in, l.pit_out) = (n == 3, n == 4);
                    if n == 4 {
                        (l.lap_time, l.compound) = (Some(102.0 + k as f64), Some("HARD".into()));
                    }
                }
                laps.push(l);
            }
        }
        let none = vec![None; laps.len()];
        let clean: Vec<bool> = laps.iter().map(|l| !l.is_pit_lap() && l.lap_number > 1).collect();
        stops(&laps, &none, &none, &clean)
    }

    #[test]
    fn a_stop_is_priced_before_the_queue_forms_and_against_enough_cars() {
        let cost = |s: &[Stop]| neutral_cost(&s.iter().collect::<Vec<_>>());
        // the safety car came out on the in-lap, five and more stayed out
        let fair = many(4, &[3, 4, 5]);
        assert!(fair.iter().all(|s| s.condition == "sc" && s.unpriced.is_none()), "{fair:?}");
        assert!((cost(&fair).unwrap() - 13.5).abs() < 1e-9);
        // it was out the lap before: the queue has formed
        let queued = many(4, &[2, 3, 4]);
        assert!(queued.iter().all(|s| s.loss_s.is_some() && s.unpriced.as_ref().is_some_and(|r| r.contains("queued"))));
        assert_eq!(cost(&queued), None);
        // only four stayed out
        assert!(many(5, &[3, 4]).iter().all(|s| s.unpriced.as_ref().is_some_and(|r| r.starts_with("only 4 cars"))));
        // two stops are too few for the race's cost; a green stop is never unpriced
        assert_eq!(cost(&many(2, &[3, 4])), None);
        assert!(many(6, &[]).iter().all(|s| s.condition == "green" && s.unpriced.is_none()));
    }
}
