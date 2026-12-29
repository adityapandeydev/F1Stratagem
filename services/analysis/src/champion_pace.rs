//! The pace behind the champions' cars ([`crate::champions`]) and the dominant cars ([`crate::dominant_cars`]): for every Grand Prix each
//! team's pace as driven (team) and with the drivers taken out (car), in qualifying and in the race. One rule for every season: a driver's
//! skill is the one known before that weekend ([`crate::level::skill`]).
//!
//! - Qualifying from 1996 and races from 2018: the site's own figures. Qualifying: one session per Grand Prix (the dry session, before 2018
//!   also one of undecided weather, with the most teams measured; ties: the main session), `pace.team_qualifying` and
//!   `pace.car_qualifying`. Race: every counted race, `pace.race` and `pace.car_race`.
//! - Before that the measured speeds the skill comes from ([`crate::level::speeds`]): 1950-1995 every driver's best lap of the weekend
//!   and the average lap from the finish, 1996-2017 races from lap times and stop laps ([`from_speeds`]). Team = the constructor's quickest
//!   driver. Car = gap - skill of the drivers of the entrant that was quickest (works and private teams could run one constructor's
//!   cars), weighted by certainty; a driver never compared with a teammate before is not used.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::{GenericClient, Transaction};

use crate::level::skill::{self, Kind, Weekend};
use crate::level::speeds::{Session, Source};
use crate::normals::Normals;
use crate::pipeline::{is_sealed, DataVersions};

pub const EARLY: &str = "external/f1db/tables/qualifying_times_early.parquet";
/// A lap this far (%) or further off the quickest is not a measured lap.
pub const MAX_LAP_PCT: f64 = 15.0;
/// Pre-1996 teammate gaps this large (%) or larger are a car in trouble.
pub const MAX_PAIR_PCT: f64 = 5.0;

/// One driver's quickest lap at a Grand Prix.
#[derive(Debug, Clone)]
pub struct Lap {
    pub event: String,
    pub season: i64,
    pub driver: Option<String>,
    pub team: String,
    /// The car's entrant that round (1950-1995).
    pub entrant: Option<String>,
    pub ms: f64,
}

/// One lap of a season's Grand Prix: driver, team, entrant, gap % to the event's quickest lap.
pub type EventLap = (Option<String>, String, Option<String>, f64);

/// A season's Grand Prix: per event, its laps.
#[derive(Debug, Clone, Default)]
pub struct Season {
    pub events: Vec<(String, Vec<EventLap>)>,
}

/// Groups laps by season and event, with each lap as its gap to the event's quickest; laps 15 % or more off dropped.
pub fn seasons(laps: &[Lap]) -> BTreeMap<i64, Season> {
    let mut by: BTreeMap<(i64, &str), Vec<&Lap>> = BTreeMap::new();
    for l in laps {
        by.entry((l.season, &l.event)).or_default().push(l);
    }
    let mut out: BTreeMap<i64, Season> = BTreeMap::new();
    for ((season, event), ls) in by {
        let best = ls.iter().map(|l| l.ms).fold(f64::INFINITY, f64::min);
        let ev: Vec<EventLap> = ls
            .iter()
            .map(|l| (l.driver.clone(), l.team.clone(), l.entrant.clone(), (l.ms / best - 1.0) * 100.0))
            .filter(|x| x.3 < MAX_LAP_PCT)
            .collect();
        if ev.iter().map(|x| &x.1).collect::<BTreeSet<_>>().len() >= 2 {
            out.entry(season).or_default().events.push((event.to_string(), ev));
        }
    }
    out
}

/// The early table's laps.
pub fn early_laps(root: &std::path::Path) -> Result<Vec<Lap>> {
    let t = crate::table::Table::read(&root.join(EARLY))?;
    let (ev, dr, te, en, ms) = (t.strings("event_key")?, t.strings("driver_id")?, t.strings("constructor_id")?, t.strings("entrant_id")?, t.i64s("time_ms")?);
    let mut out = Vec::new();
    for i in 0..t.len() {
        let (Some(event), Some(team), Some(ms)) = (ev[i].clone(), te[i].clone(), ms[i]) else { continue };
        out.push(Lap { season: event[..4].parse()?, event, driver: dr[i].clone(), team, entrant: en[i].clone(), ms: ms as f64 });
    }
    Ok(out)
}

/// Re-zeroed on the quickest.
pub fn rezero(m: BTreeMap<String, f64>) -> BTreeMap<String, f64> {
    let min = m.values().copied().fold(f64::INFINITY, f64::min);
    m.into_iter().map(|(t, v)| (t, v - min)).collect()
}

/// One season's Grands Prix in one session.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Pace {
    /// Per Grand Prix: each team's pace as driven, % behind the quickest.
    pub team: Vec<BTreeMap<String, f64>>,
    /// Per Grand Prix with a measured car: each car's pace with its drivers taken out, % behind the quickest.
    pub car: Vec<BTreeMap<String, f64>>,
    /// Per entry of `car`, per team: the drivers whose skill was taken out.
    pub drivers: Vec<BTreeMap<String, Vec<String>>>,
    /// Per entry of `car`: the cars with a driver in the main teammate grid (linked to most of the other teams' drivers).
    pub linked: Vec<BTreeSet<String>>,
    /// Per driver: the season's typical skill uncertainty (median of their skill SDs before each weekend, %).
    pub sd: BTreeMap<String, f64>,
    /// The Grand Prix of each entry of `team` and of `car`.
    pub team_events: Vec<String>,
    pub events: Vec<String>,
    /// Per entry of `car`: every measured driver as driven.
    pub speeds: Vec<Vec<Speed>>,
}

/// One driver's pace at a Grand Prix as driven, % behind the quickest. Entrant: 1950-1995 only.
#[derive(Debug, Clone, PartialEq)]
pub struct Speed {
    pub team: String,
    pub entrant: String,
    pub gap: f64,
}

impl Pace {
    /// One draw of the car figures: each driver's skill moved once for the season by its uncertainty.
    pub fn car_draw(&self, rng: &mut Normals) -> Vec<BTreeMap<String, f64>> {
        self.car_moved(&self.sd.iter().map(|(d, sd)| (d.as_str(), rng.normal() * sd)).collect())
    }

    /// The car figures with the drivers' skills moved by these: a car moves by minus the mean of its drivers' moves; each event re-zeroed.
    pub fn car_moved(&self, shift: &HashMap<&str, f64>) -> Vec<BTreeMap<String, f64>> {
        self.car
            .iter()
            .zip(&self.drivers)
            .map(|(ev, ds)| {
                rezero(ev.iter().map(|(t, v)| {
                    let moved: Vec<f64> = ds.get(t).map(|v| v.iter().filter_map(|d| shift.get(d.as_str()).copied()).collect()).unwrap_or_default();
                    let m = if moved.is_empty() { 0.0 } else { moved.iter().sum::<f64>() / moved.len() as f64 };
                    (t.clone(), v - m)
                }).collect())
            })
            .collect()
    }
}

/// One Grand Prix's car figures: per team its gap and the drivers used, and every used driver's skill SD.
#[derive(Debug, Default)]
struct EventCars {
    cars: BTreeMap<String, f64>,
    drivers: BTreeMap<String, Vec<String>>,
    linked: BTreeSet<String>,
    sd: Vec<(String, f64)>,
    speeds: Vec<Speed>,
}

/// Collects events into seasons; events with fewer than two teams are not a comparison.
#[derive(Default)]
struct Seasons {
    out: BTreeMap<i64, Pace>,
    sd: BTreeMap<(i64, String), Vec<f64>>,
}

impl Seasons {
    fn push(&mut self, event: &str, season: i64, team: BTreeMap<String, f64>, car: EventCars) {
        let y = self.out.entry(season).or_default();
        if team.len() >= 2 {
            y.team.push(rezero(team));
            y.team_events.push(event.to_string());
        }
        if car.cars.len() >= 2 {
            y.car.push(rezero(car.cars));
            y.drivers.push(car.drivers);
            y.linked.push(car.linked);
            y.events.push(event.to_string());
            y.speeds.push(car.speeds);
            for (d, sd) in car.sd {
                self.sd.entry((season, d)).or_default().push(sd);
            }
        }
    }

    fn finish(mut self) -> BTreeMap<i64, Pace> {
        for ((season, d), mut v) in self.sd {
            if let Some(y) = self.out.get_mut(&season) {
                y.sd.insert(d, crate::pace::median(&mut v));
            }
        }
        self.out
    }
}

/// The seasons `from..=to` of one kind of measured speeds.
pub fn from_speeds(data: &DataVersions, tx: &mut Transaction, source: Source, from: i64, to: i64) -> Result<BTreeMap<i64, Pace>> {
    let years = data.skills.years(data, tx, to)?;
    let kind = if source == Source::Lap { Kind::Lap } else { Kind::Race };
    // a team's pace needs no driver: the early table names some cars without one
    let mut best: HashMap<String, BTreeMap<String, f64>> = HashMap::new();
    if source == Source::Lap {
        for (event, laps) in seasons(&early_laps(data.root())?).into_values().flat_map(|s| s.events) {
            let team = best.entry(event).or_default();
            for (_, t, _, g) in laps {
                let b = team.entry(t).or_insert(f64::INFINITY);
                *b = b.min(g);
            }
        }
    }
    let mut out = Seasons::default();
    for (&y, year) in years.range(from..=to) {
        for s in year.sessions.iter().filter(|s| s.source == source) {
            let mut team: BTreeMap<String, f64> = best.remove(&s.event).unwrap_or_default();
            for x in &s.drivers {
                let b = team.entry(x.team.clone()).or_insert(f64::INFINITY);
                *b = b.min(x.gap);
            }
            let wet = year.wet.get(&s.event).map_or(0.0, |w| w[usize::from(kind == Kind::Lap)]);
            let known = data.skills.weekend(data, tx, &s.event)?;
            out.push(&s.event, y, team, cars(s, kind, &known, wet, skill::scatter(&years, kind, y)?)?);
        }
    }
    Ok(out.finish())
}

/// One session's cars. `noise`: the variance of one driver's speed on the day.
fn cars(s: &Session, kind: Kind, known: &Weekend, wet: f64, noise: f64) -> Result<EventCars> {
    let mut works: BTreeMap<&str, (&str, f64)> = BTreeMap::new();
    for x in &s.drivers {
        let w = works.entry(&x.team).or_insert((&x.entrant, f64::INFINITY));
        if x.gap < w.1 {
            *w = (&x.entrant, x.gap);
        }
    }
    let mut out = EventCars {
        speeds: s.drivers.iter().map(|x| Speed { team: x.team.clone(), entrant: x.entrant.clone(), gap: x.gap }).collect(),
        ..Default::default()
    };
    let used: Vec<_> = s.drivers.iter().filter(|x| works[x.team.as_str()].0 == x.entrant && known.seen(&x.driver)).collect();
    let names: Vec<&str> = used.iter().map(|x| x.driver.as_str()).collect();
    let (skill, cov) = known.terms(kind, &names, &vec![wet; names.len()]);
    let mut teams: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, x) in used.iter().enumerate() {
        teams.entry(&x.team).or_default().push(i);
    }
    for (team, ii) in teams {
        let k = ii.len();
        let sig = DMatrix::from_fn(k, k, |a, b| cov[(ii[a], ii[b])] + if a == b { noise } else { 0.0 });
        let w = sig.lu().solve(&DVector::from_element(k, 1.0)).context("team weights")?;
        let total: f64 = w.iter().sum();
        out.cars.insert(team.to_string(), ii.iter().zip(w.iter()).map(|(&i, w)| w / total * (used[i].gap - skill[i])).sum());
        if ii.iter().any(|&i| known.in_main(names[i])) {
            out.linked.insert(team.to_string());
        }
        out.drivers.insert(team.to_string(), ii.iter().map(|&i| names[i].to_string()).collect());
        out.sd.extend(ii.iter().map(|&i| (names[i].to_string(), known.figures(kind, names[i])[0].1)));
    }
    Ok(out)
}

/// Qualifying from 1996, from the published team and car qualifying pace outputs.
pub fn modern_qualifying<C: GenericClient>(c: &mut C, team_ids: &[i64], car_ids: &[i64]) -> Result<BTreeMap<i64, Pace>> {
    let mut team: BTreeMap<(String, String), BTreeMap<String, f64>> = BTreeMap::new();
    for r in c.query("select event_key, session, team_id, p_gap_pct from analysis.team_quali_pace where output_id = any($1)
                      and class in ('dry', 'uncertain') and p_gap_pct is not null", &[&team_ids])? {
        let (e, s, t, g): (String, String, String, f64) = (r.get(0), r.get(1), r.get(2), r.get(3));
        if !is_sealed(&e) {
            team.entry((e, s)).or_default().insert(t, g);
        }
    }
    // one session per Grand Prix: most teams measured, ties the main session ("qualifying" sorts first)
    let mut pick: BTreeMap<String, (String, BTreeMap<String, f64>)> = BTreeMap::new();
    for ((e, s), m) in team {
        if pick.get(&e).is_none_or(|p| m.len() > p.1.len()) {
            pick.insert(e, (s, m));
        }
    }
    let mut car: HashMap<(String, String), EventCars> = HashMap::new();
    for r in c.query("select event_key, session, team_id, car_gap_pct from analysis.car_quali_pace where output_id = any($1)
                      and car_gap_pct is not null", &[&car_ids])? {
        car.entry((r.get(0), r.get(1))).or_default().cars.insert(r.get(2), r.get(3));
    }
    for r in c.query("select event_key, session, team_id, driver_id, skill_sd, in_main from analysis.car_quali_drivers where output_id = any($1)
                      and car_estimate is not null and driver_id is not null order by event_key, session, team_id, driver_id", &[&car_ids])? {
        let e = car.entry((r.get(0), r.get(1))).or_default();
        let d: String = r.get(3);
        e.sd.push((d.clone(), r.get(4)));
        if r.get(5) {
            e.linked.insert(r.get(2));
        }
        e.drivers.entry(r.get(2)).or_default().push(d);
    }
    for r in c.query("select event_key, session, team_id, gap_pct from analysis.car_quali_drivers where output_id = any($1)
                      and gap_pct is not null and driver_id is not null order by event_key, session, team_id, driver_id", &[&car_ids])? {
        car.entry((r.get(0), r.get(1))).or_default().speeds.push(Speed { team: r.get(2), entrant: String::new(), gap: r.get(3) });
    }
    let mut out = Seasons::default();
    for (e, (s, m)) in pick {
        let cars = car.remove(&(e.clone(), s)).unwrap_or_default();
        out.push(&e, e[..4].parse()?, m, cars);
    }
    Ok(out.finish())
}

/// Races from 2018, from the published team and car race pace outputs (every counted race).
pub fn modern_race<C: GenericClient>(c: &mut C, team_ids: &[i64], car_ids: &[i64]) -> Result<BTreeMap<i64, Pace>> {
    let mut team: BTreeMap<String, BTreeMap<String, f64>> = BTreeMap::new();
    for r in c.query("select t.event_key, t.team_id, t.gap_pct from analysis.race_pace_teams t join analysis.race_pace p on p.output_id = t.output_id
                      and p.session_id = t.session_id where t.output_id = any($1) and p.counted and t.team_id is not null", &[&team_ids])? {
        let e: String = r.get(0);
        if !is_sealed(&e) {
            team.entry(e).or_default().insert(r.get(1), r.get(2));
        }
    }
    let mut car: HashMap<String, EventCars> = HashMap::new();
    for r in c.query("select event_key, team_id, car_gap_pct from analysis.car_race_pace where output_id = any($1) and counted_race
                      and car_gap_pct is not null", &[&car_ids])? {
        car.entry(r.get(0)).or_default().cars.insert(r.get(1), r.get(2));
    }
    for r in c.query("select event_key, team_id, driver_id, dry_skill_sd, in_main from analysis.car_race_pace_drivers where output_id = any($1) and seen
                      order by event_key, team_id, driver_id", &[&car_ids])? {
        let e = car.entry(r.get(0)).or_default();
        let d: String = r.get(2);
        e.sd.push((d.clone(), r.get(3)));
        if r.get(4) {
            e.linked.insert(r.get(1));
        }
        e.drivers.entry(r.get(1)).or_default().push(d);
    }
    for r in c.query("select d.event_key, d.team_id, d.gap_pct from analysis.race_pace_drivers d join analysis.race_pace p on p.output_id = d.output_id
                      and p.session_id = d.session_id where d.output_id = any($1) and p.counted and d.driver_id is not null and d.team_id is not null
                      and d.gap_pct is not null order by d.event_key, d.driver_id", &[&team_ids])? {
        car.entry(r.get(0)).or_default().speeds.push(Speed { team: r.get(1), entrant: String::new(), gap: r.get(2) });
    }
    let mut out = Seasons::default();
    for (e, m) in team {
        let cars = car.remove(&e).unwrap_or_default();
        out.push(&e, e[..4].parse()?, m, cars);
    }
    Ok(out.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::level::speeds::Measured;

    #[test]
    fn a_car_is_measured_by_the_entrant_that_was_quickest_and_by_drivers_known_before() {
        let x = |d: &str, team: &str, entrant: &str, gap: f64| Measured { driver: d.into(), team: team.into(), entrant: entrant.into(), gap };
        let s = Session { event: "1957-04".into(), source: Source::Lap, drivers: vec![x("a", "maserati", "works", 0.0), x("b", "maserati", "works", 1.0),
            x("p", "maserati", "private", 4.0), x("c", "vanwall", "vw", 0.2), x("n", "vanwall", "vw", 0.4)] };
        // a is .8 % quicker than b, c average, n new
        let known = Weekend::known(&[("a", -0.6), ("b", 0.2), ("c", 0.0), ("p", 0.0)]);
        let e = cars(&s, Kind::Lap, &known, 0.0, 0.04).unwrap();
        assert_eq!((e.drivers["maserati"].as_slice(), e.drivers["vanwall"].as_slice()), (["a".to_string(), "b".into()].as_slice(), ["c".to_string()].as_slice()));
        assert!((e.cars["maserati"] - 0.7).abs() < 1e-9 && (e.cars["vanwall"] - 0.2).abs() < 1e-9, "{:?}", e.cars);
        assert_eq!(e.speeds.len(), 5);
        assert!(cars(&s, Kind::Lap, &Weekend::known(&[]), 0.0, 0.04).unwrap().cars.is_empty(), "nobody known yet");
    }
}
