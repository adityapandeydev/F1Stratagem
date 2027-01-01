//! Job `races.held_off`: who was attacked on track, for how long, and how often the place was lost, in every Grand Prix from 2018. The
//! fights and their chances are those of the driver ratings ([`super::fights`]), for everybody who started.
//!
//! A car that stops counts up to the lap it stopped on. One that is breaking down is not beaten but lets everybody past: from the lap on
//! which it became [`SLOWER`] than its own pace before, and stayed so until it stopped, nothing counts for it.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};
use postgres::Transaction;

use super::fights::{each, FLap};
use super::math::median;
use super::{fight_races, load, race_field, starters, DriverRatings, Race};
use crate::fastest_drivers::named;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::rows::Rows;

const KINDS: [&str; 5] = ["laps.session", "races.events", "pace.race", "skills.weekend", "circuits.facts"];

/// A lap this much slower than the car's usual one is that of a failing car, when every lap after it is as slow. With it cars that stop
/// lose a place on 4.6 % of their last five laps with a car behind them, as over their whole race; without it on 8.5 %.
const SLOWER: f64 = 0.02;
/// A car's usual pace: its middle lap of so many before, at least so many of them. One that is slower for longer than that is not breaking
/// down: it is its pace, such as on a drying track.
const BEFORE: u32 = 12;
const AT_LEAST: usize = 3;
/// Cars needed on a lap to say how quick it was for the field.
const FIELD: usize = 5;

/// A race that went no further than this many laps is left out: Belgium 2021, three laps behind a safety car that its data does not
/// mention, so they would pass for raced ones. The next shortest went 29.
const UNRACED: u32 = 3;

/// A lap at racing speed.
fn racing(l: &FLap) -> Option<f64> {
    (!l.pit_in && !l.pit_out && !l.has(&['4', '5', '6', '7'])).then_some(l.time_s).flatten()
}

/// The field's middle lap time on every lap, so that fuel, tyres and rain do not look like a slower car.
fn field(laps: &[FLap]) -> BTreeMap<u32, f64> {
    let mut by: BTreeMap<u32, Vec<f64>> = BTreeMap::new();
    for l in laps {
        if let Some(t) = racing(l) {
            by.entry(l.lap).or_default().push(t);
        }
    }
    by.into_iter().filter(|(_, v)| v.len() >= FIELD).filter_map(|(n, v)| Some((n, median(&v)?))).collect()
}

/// The lap from which a car that stopped was failing: `laps` are its own, `completed` how many it finished.
fn failing(laps: &[&FLap], field: &BTreeMap<u32, f64>, completed: u32) -> Option<u32> {
    let pace: BTreeMap<u32, f64> = laps.iter().filter(|l| l.lap <= completed).filter_map(|l| Some((l.lap, racing(l)? / field.get(&l.lap)? - 1.0))).collect();
    let last = *pace.keys().last()?;
    pace.range(last.saturating_sub(BEFORE - 1)..).map(|x| *x.0).find(|&s| {
        let before: Vec<f64> = pace.range(s.saturating_sub(BEFORE)..s).map(|x| *x.1).collect();
        before.len() >= AT_LEAST && median(&before).is_some_and(|usual| pace.range(s..).all(|(_, p)| p - usual > SLOWER))
    })
}

/// A race with laps in which somebody could be passed.
fn raced(r: &Race) -> bool {
    r.laps.iter().any(|l| l.lap > UNRACED)
}

/// Every starter: (driver, code, last lap, failing from).
fn cars(r: &Race, completed: &HashMap<(String, String), i32>) -> Vec<(String, String, Option<u32>, Option<u32>)> {
    let field = field(&r.laps);
    r.entrants.iter().filter(|e| e.started()).map(|e| {
        let own: Vec<&FLap> = r.laps.iter().filter(|l| l.driver == e.code).collect();
        let last = own.iter().map(|l| l.lap).max();
        // a disqualified car did not break down, and its laps are taken out of the results
        let stopped = !e.classified() && e.status != "Disqualified";
        let done = completed.get(&(r.event.clone(), e.driver.clone())).map(|n| *n as u32).or(last).unwrap_or(0);
        (e.driver.clone(), e.code.clone(), last, stopped.then(|| failing(&own, &field, done)).flatten())
    }).collect()
}

pub struct HeldOff;

impl Product for HeldOff {
    fn kind(&self) -> &'static str {
        "races.held_off"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        // the races are read as the ratings read them, so from the same outputs
        Ok(DriverRatings::new().targets(data)?.into_iter().map(|t| Target {
            inputs: t.inputs.into_iter().filter(|(k, _)| k.split_once('/').is_some_and(|(kind, _)| KINDS.contains(&kind))).collect::<Inputs>(), ..t
        }).collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let mut ids: HashMap<&str, Vec<i64>> = HashMap::new();
        for kind in KINDS {
            ids.insert(kind, named(tx, target, kind)?);
        }
        let races = load(tx, &DriverRatings::sessions(data), &ids, &BTreeMap::new())?;
        let completed: HashMap<(String, String), i32> = tx.query("select s.event_key, d.driver_id, d.laps from analysis.race_event_drivers d
            join analysis.race_event_sessions s using (output_id, session_id)
            where d.output_id = any($1) and s.session = 'race' and d.driver_id is not null and d.laps is not null", &[&ids["races.events"]])?
            .iter().map(|r| ((r.get(0), r.get(1)), r.get(2))).collect();
        let started = starters(&races);
        let (mut until, mut ids_of) = (HashMap::new(), HashMap::new());
        let mut out = Rows::of(tx, "analysis.race_fight_cars", "output_id, event_key, driver_id, last_lap, slowed_from")?;
        for r in races.iter().filter(|r| raced(r)) {
            for (driver, code, last, slowed) in cars(r, &completed) {
                out.add(&[&out_id, &r.event, &driver, &last.map(|n| n as i16), &slowed.map(|n| n as i16)])?;
                if let Some(n) = slowed {
                    until.insert((r.event.clone(), code.clone()), n);
                }
                ids_of.insert((r.event.clone(), code), driver);
            }
        }
        out.save(tx)?;
        let list = each(&fight_races(&races, &started, &race_field(&races)), &until).context("the fights could not be fitted")?;
        let mut out = Rows::of(tx, "analysis.race_fights", "output_id, event_key, defender_id, attacker_id, laps, gaps, likely, lost_to")?;
        for f in list {
            let of = |code: &str| ids_of.get(&(f.event.clone(), code.to_string()));
            let (Some(defender), Some(attacker)) = (of(&f.defender), of(&f.attacker)) else { continue };
            let (laps, gaps): (Vec<i16>, Vec<f32>) = f.laps.iter().map(|&(n, g)| (n as i16, g as f32)).unzip();
            out.add(&[&out_id, &f.event, defender, attacker, &laps, &gaps, &f.chance, &f.passed.map(|p| p as i16)])?;
        }
        out.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::Entrant;

    fn lap(d: &str, n: u32, t: f64) -> FLap {
        FLap { driver: d.into(), lap: n, time_s: Some(t), end_s: Some(90.0 * n as f64), position: Some(1), pit_in: false, pit_out: false, compound: None, tyre_age: None, status: None }
    }

    fn entrant(code: &str, status: &str, cause: Option<&str>) -> Entrant {
        Entrant { code: code.into(), number: "1".into(), driver: code.to_lowercase(), team: None, grid: Some(1), pit_lane: false, lap1: Some(1), finish: Some(1),
            status: status.into(), cause: cause.map(Into::into) }
    }

    /// A race of five steady cars and X, whose last `slow` of `n` laps are 5 % slower.
    fn race(x: Entrant, n: u32, slow: u32) -> Race {
        let mut r = Race { event: "2024-01".into(), entrants: vec![x], ..Default::default() };
        for c in ["A", "B", "C", "D", "E"] {
            r.laps.extend((1..=50).map(|k| lap(c, k, 90.0)));
        }
        r.laps.extend((1..=n).map(|k| lap("X", k, if k > n - slow { 95.0 } else { 90.5 })));
        r
    }

    fn slowed(r: &Race, completed: Option<i32>) -> (Option<u32>, Option<u32>) {
        let c = cars(r, &completed.map(|n| (("2024-01".to_string(), "x".to_string()), n)).into_iter().collect());
        c.first().map_or((None, None), |x| (x.2, x.3))
    }

    #[test]
    fn a_car_that_breaks_down_counts_until_it_slows() {
        assert_eq!(slowed(&race(entrant("X", "Engine", Some("Engine")), 30, 3), Some(30)), (Some(30), Some(28)));
        // stopped from one lap to the next, such as in an accident: every lap counts
        assert_eq!(slowed(&race(entrant("X", "Accident", Some("Accident")), 30, 0), Some(30)).1, None);
        // a slow lap long before the end, such as after a mistake, is no failing car
        let mut r = race(entrant("X", "Engine", Some("Engine")), 30, 0);
        r.laps.iter_mut().find(|l| l.driver == "X" && l.lap == 15).unwrap().time_s = Some(99.0);
        assert_eq!(slowed(&r, Some(30)).1, None);
        // slower for half the race is the pace of that day
        assert_eq!(slowed(&race(entrant("X", "Accident", Some("Accident")), 40, 20), Some(40)).1, None);
    }

    #[test]
    fn who_was_failing_and_who_was_not() {
        // in the results with 90 % of the distance although it stopped
        assert_eq!(slowed(&race(entrant("X", "Retired", Some("Gearbox")), 48, 2), Some(48)).1, Some(47));
        // slower at the end but at the finish, a lap down too; disqualified after the race, where the results say 0 laps
        for (status, cause, done) in [("Finished", None, 50), ("+1 Lap", None, 49), ("Disqualified", Some("Car underweight"), 0)] {
            assert_eq!(slowed(&race(entrant("X", status, cause), done.max(49) as u32, 3), Some(done)).1, None, "{status}");
        }
        // did not start: not in it at all
        let r = race(entrant("X", "Did not start", Some("Did not start")), 0, 0);
        assert!(cars(&r, &HashMap::new()).is_empty());
    }

    #[test]
    fn a_red_flag_at_the_end_is_no_failing_car() {
        // everybody slow behind the safety car and then the red flag: laps that do not count, for X neither
        let mut r = race(entrant("X", "Collision", Some("Collision")), 30, 3);
        for l in r.laps.iter_mut().filter(|l| l.lap > 27) {
            l.status = Some("45".into());
        }
        assert_eq!(slowed(&r, Some(30)).1, None);
        // the lap it did not finish says nothing either
        let mut r = race(entrant("X", "Collision", Some("Collision")), 30, 1);
        r.laps.iter_mut().find(|l| l.driver == "X" && l.lap == 30).unwrap().position = None;
        assert_eq!(slowed(&r, Some(29)), (Some(30), None));
    }
}
