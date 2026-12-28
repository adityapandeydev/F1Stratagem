//! The pace behind the champions' cars ([`crate::champions`]): for every Grand Prix each team's pace as driven (team) and with
//! the drivers taken out (car), in qualifying from 1950 and in the race from 1996. One rule for every season: a driver's skill
//! is the one known before that weekend, from the teammate comparisons of earlier Grands Prix only.
//!
//! Qualifying.
//! - From 1996: the site's own figures, one session per Grand Prix (the dry session, before 2018 also one of undecided
//!   weather, with the most teams measured; ties: the main session): team = `pace.team_qualifying`'s achieved pace, car =
//!   `pace.car_qualifying`'s car figure.
//! - 1950-1995: each driver's best time of the weekend (f1data's `qualifying_times_early`; no Indianapolis 500; no weather
//!   record, so every Grand Prix counts); a lap 15 % or more off the quickest is not a measured lap. Team = the constructor's
//!   quickest lap. Car = the qualifying skill model of the site ([`skills::weekend_fit`], the first pinned settings) on every
//!   earlier gap between drivers of the same entrant and constructor (gaps of 5 % or more: a car in trouble, left out). The
//!   gaps' variance is measured per decade (a pair's scatter around its season mean), times n/2 where n drivers of one car
//!   give n(n-1)/2 pairs. A car's figure combines its drivers' gap - skill in the entrant that set the constructor's quickest
//!   lap (works and private teams could run one constructor's cars), weighted by certainty; a driver with no earlier teammate
//!   comparison is not used, nor one 5 % or more slower than the entrant's quickest.
//!
//! Race.
//! - From 2018: the site's own figures of every counted race: team = `pace.race`, car = `pace.car_race`.
//! - 1996-2017: lap times and stop laps only, so the times-only fit of [`race_history`] (each driver's term of one race; the
//!   team's is its quicker driver's) and the car figure of [`crate::car_race::race`] on it, with the skills that measure uses
//!   before 2018. Dry races and races of undecided weather; wet and mixed races are left out (no tyre record). On 2018-2020
//!   the times-only season figures agree with the site's; single races less so, so only season figures
//!   are used.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::GenericClient;

use crate::archive::Archive;
use crate::car_race::{self, RaceDriver};
use crate::normals::Normals;
use crate::pipeline::is_sealed;
use crate::skills::{self, Experience, GapRow, Obs};
use crate::teammates::race_history;

pub const EARLY: &str = "external/f1db/tables/qualifying_times_early.parquet";
/// A lap this far (%) or further off the quickest is not a measured lap.
pub const MAX_LAP_PCT: f64 = 15.0;
/// Pre-1996 teammate gaps this large (%) or larger are a car in trouble.
pub const MAX_PAIR_PCT: f64 = 5.0;
/// The race's skill settings of the seasons before they were pinned by season.
const FIRST_RACE_SETTINGS: &str = "1996-01";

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

/// Pre-1996 teammate gaps: every pair of drivers of the same entrant and constructor at a Grand Prix, within [`MAX_PAIR_PCT`];
/// the measurement variance per decade from the pairs' scatter around their season mean, times n/2 for n drivers of one car.
/// Also the variance of one pair's gap per decade.
pub fn early_pairs(laps: &[Lap]) -> (Vec<GapRow>, BTreeMap<i64, f64>) {
    let mut cars: BTreeMap<(&str, &str, &str), BTreeMap<&str, f64>> = BTreeMap::new();
    for l in laps {
        if let (Some(d), Some(e)) = (&l.driver, &l.entrant) {
            let t = cars.entry((&l.event, &l.team, e)).or_default().entry(d).or_insert(f64::INFINITY);
            *t = t.min(l.ms);
        }
    }
    let mut rows: Vec<(GapRow, f64)> = Vec::new();
    for ((event, _, _), ds) in &cars {
        let n = ds.len();
        let v: Vec<(&&str, &f64)> = ds.iter().collect();
        for i in 0..n {
            for j in i + 1..n {
                let (a, ta) = v[i];
                let (b, tb) = v[j];
                let gap = (tb - ta) / ta * 100.0;
                if gap.abs() >= MAX_PAIR_PCT {
                    continue;
                }
                let season: i64 = event[..4].parse().unwrap_or(0);
                rows.push((
                    GapRow {
                        event: event.to_string(),
                        exp_a: skills::REFERENCE_BIN,
                        exp_b: skills::REFERENCE_BIN,
                        season,
                        session: "qualifying".into(),
                        modern: false,
                        driver_a: a.to_string(),
                        driver_b: b.to_string(),
                        gap_pct: gap,
                        wet: false,
                        uncertain: false,
                        available_ns: 0,
                        m2: 0.0,
                    },
                    n as f64 / 2.0,
                ));
            }
        }
    }
    // scatter per decade: pairs of a season with 3 or more gaps
    let mut pair: BTreeMap<(i64, &str, &str), Vec<f64>> = BTreeMap::new();
    for (r, _) in &rows {
        pair.entry((r.season, &r.driver_a, &r.driver_b)).or_default().push(r.gap_pct);
    }
    let (mut ss, mut df): (BTreeMap<i64, f64>, BTreeMap<i64, f64>) = (BTreeMap::new(), BTreeMap::new());
    for ((season, _, _), g) in &pair {
        if g.len() >= 3 {
            let m = g.iter().sum::<f64>() / g.len() as f64;
            *ss.entry(season / 10).or_default() += g.iter().map(|x| (x - m).powi(2)).sum::<f64>();
            *df.entry(season / 10).or_default() += g.len() as f64 - 1.0;
        }
    }
    let all = ss.values().sum::<f64>() / df.values().sum::<f64>().max(1.0);
    let var: BTreeMap<i64, f64> = rows.iter().map(|(r, _)| r.season / 10).collect::<BTreeSet<_>>().into_iter()
        .map(|d| (d, match (ss.get(&d), df.get(&d)) {
            (Some(s), Some(n)) if *n >= 30.0 => s / n,
            _ => all,
        })).collect();
    let rows = rows.into_iter().map(|(mut r, k)| {
        r.m2 = var[&(r.season / 10)] * k;
        r
    }).collect();
    (rows, var)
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
    /// One draw of the car figures: each driver's skill moved once for the season by its uncertainty; a car moves by minus
    /// the mean of its drivers' moves; each event re-zeroed.
    pub fn car_draw(&self, rng: &mut Normals) -> Vec<BTreeMap<String, f64>> {
        let shift: BTreeMap<&str, f64> = self.sd.iter().map(|(d, sd)| (d.as_str(), rng.normal() * sd)).collect();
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

/// One session of 1950-1995 from one time per driver and Grand Prix. `laps`: every one up to 1995; `exp`: starts since 1950;
/// `race`: they are average laps of the race, so the race's skill settings apply.
pub fn early(laps: &[Lap], exp: &Experience, race: bool) -> Result<BTreeMap<i64, Pace>> {
    let (mut rows, var) = early_pairs(laps);
    exp.apply(&mut rows);
    // time runs in Grands Prix: a fit before event i uses the gaps of the events before it
    let order: BTreeMap<&str, i64> = laps.iter().map(|l| l.event.as_str()).collect::<BTreeSet<_>>().into_iter().zip(0..).collect();
    let obs: Vec<Obs> = rows.iter().map(|r| Obs {
        season: r.season, driver_a: r.driver_a.clone(), driver_b: r.driver_b.clone(), gap_pct: r.gap_pct, wet: false,
        available_ns: order[r.event.as_str()], var: r.m2, exp_a: r.exp_a, exp_b: r.exp_b,
    }).collect();
    let seasons = seasons(laps);
    let events: Vec<(i64, &String, &Vec<EventLap>)> = seasons.iter().flat_map(|(y, s)| s.events.iter().map(move |(e, l)| (*y, e, l))).collect();
    let cars = crate::threads::in_parallel(&events, |(season, event, ls)| {
        early_event(*season, event, ls, &obs, order[event.as_str()], var.get(&(season / 10)).copied().unwrap_or(0.0) / 2.0, &|d| exp.bin(d, event), race)
    })?;
    let mut out = Seasons::default();
    for ((season, event, ls), car) in events.iter().zip(cars) {
        let mut team: BTreeMap<String, f64> = BTreeMap::new();
        for (_, t, _, g) in ls.iter() {
            let b = team.entry(t.clone()).or_insert(f64::INFINITY);
            *b = b.min(*g);
        }
        out.push(event, *season, team, car);
    }
    Ok(out.finish())
}

/// One early Grand Prix's cars. `before`: the event's place in time; `noise`: variance of one driver's lap.
fn early_event(season: i64, event: &str, laps: &[EventLap], obs: &[Obs], before: i64, noise: f64, bin: &dyn Fn(&str) -> u8, race: bool) -> Result<EventCars> {
    let known: Vec<&Obs> = obs.iter().filter(|o| o.available_ns < before).collect();
    let seen: BTreeSet<&str> = known.iter().flat_map(|o| [o.driver_a.as_str(), o.driver_b.as_str()]).collect();
    let mut works: BTreeMap<&str, (&Option<String>, f64)> = BTreeMap::new();
    for (_, t, e, g) in laps {
        let w = works.entry(t).or_insert((e, f64::INFINITY));
        if *g < w.1 {
            *w = (e, *g);
        }
    }
    let mut used: BTreeMap<&str, (&str, f64)> = BTreeMap::new(); // driver -> (team, gap)
    for (d, t, e, g) in laps {
        let (entrant, best) = works[t.as_str()];
        let Some(d) = d.as_deref().filter(|d| seen.contains(d)) else { continue };
        if entrant == e && g - best < MAX_PAIR_PCT && used.get(d).is_none_or(|u| *g < u.1) {
            used.insert(d, (t, *g));
        }
    }
    let mut out = EventCars::default();
    // as driven: every driver's best in any car, a car in trouble left out
    let mut quickest: BTreeMap<(&str, &Option<String>), f64> = BTreeMap::new();
    for (_, t, e, g) in laps {
        let q = quickest.entry((t, e)).or_insert(f64::INFINITY);
        *q = q.min(*g);
    }
    let mut own: BTreeMap<&str, (&str, &Option<String>, f64)> = BTreeMap::new();
    for (d, t, e, g) in laps {
        let Some(d) = d.as_deref() else { continue };
        if g - quickest[&(t.as_str(), e)] < MAX_PAIR_PCT && own.get(d).is_none_or(|u| *g < u.2) {
            own.insert(d, (t, e, *g));
        }
    }
    out.speeds = own.into_values().map(|(t, e, g)| Speed { team: t.to_string(), entrant: e.clone().unwrap_or_default(), gap: g }).collect();
    if used.is_empty() {
        return Ok(out);
    }
    let entries: Vec<String> = used.keys().map(|d| d.to_string()).collect();
    let fit = skills::weekend_fit(obs, before, season, &entries, bin,
        if race { &crate::calibration::race_skill(FIRST_RACE_SETTINGS).value } else { &crate::calibration::quali_skill(event).value })?;
    let at: Vec<usize> = (0..entries.len()).collect();
    let (skill, cov) = fit.terms(&at, &vec![0.0; at.len()]);
    let (main, _) = car_race::graph(&known);
    let mut teams: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, (t, _)) in used.values().enumerate() {
        teams.entry(t).or_default().push(i);
    }
    let gap: Vec<f64> = used.values().map(|x| x.1).collect();
    for (team, ii) in teams {
        let k = ii.len();
        let sig = DMatrix::from_fn(k, k, |a, b| cov[(ii[a], ii[b])] + if a == b { noise } else { 0.0 });
        let w = sig.lu().solve(&DVector::from_element(k, 1.0)).context("team weights")?;
        let total: f64 = w.iter().sum();
        out.cars.insert(team.to_string(), ii.iter().zip(w.iter()).map(|(&i, w)| w / total * (gap[i] - skill[i])).sum());
        if ii.iter().any(|&i| main.contains(&entries[i])) {
            out.linked.insert(team.to_string());
        }
        out.drivers.insert(team.to_string(), ii.iter().map(|&i| entries[i].clone()).collect());
        out.sd.extend(ii.iter().map(|&i| (entries[i].clone(), fit.drivers[i].skill_var.sqrt())));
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

/// Races 1996-2017 from lap times and stop laps. `rows`: the unified teammate rows (experience bins applied); `starts`: the
/// weekends' starts.
pub fn history_race(archive: &Archive, rows: &[GapRow], starts: &HashMap<String, i64>, exp: &Experience) -> Result<BTreeMap<i64, Pace>> {
    let set = crate::calibration::race_skill(FIRST_RACE_SETTINGS);
    let pair = crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, FIRST_RACE_SETTINGS).value;
    let obs = skills::race_observations_with(rows, pair, &set.value);
    let races: Vec<race_history::Race> = race_history::load(archive)?.into_iter().filter(|r| r.condition != race_history::WET).collect();
    // a driver's measurement variance on the model's scale: half of a times-only pair's
    let m2 = pair / 2.0 + set.value.history_extra_var / (2.0 * set.value.c);
    let done = crate::threads::in_parallel(&races, |r| {
        let Some((terms, base)) = race_history::driver_terms(&r.laps, &r.stops, race_history::THRESHOLD) else { return Ok(None) };
        let best = terms.values().filter(|x| x.0.is_some()).map(|x| x.1).fold(f64::INFINITY, f64::min);
        let mut team: BTreeMap<String, f64> = BTreeMap::new();
        let mut drivers: Vec<RaceDriver> = Vec::new();
        for (d, (t, v)) in terms {
            let Some(t) = t else { continue };
            let gap = (v - best) / base * 100.0;
            let b = team.entry(t.clone()).or_insert(f64::INFINITY);
            *b = b.min(gap);
            drivers.push(RaceDriver { driver: d, team: t, gap_pct: gap, m2, share: 0.0 });
        }
        let speeds = drivers.iter().map(|x| Speed { team: x.team.clone(), entrant: String::new(), gap: x.gap_pct }).collect();
        if drivers.is_empty() {
            return Ok(None);
        }
        let cutoff = *starts.get(&r.event).with_context(|| format!("no weekend start for {}", r.event))?;
        let (cars, ds, _) = car_race::race(&r.event, &drivers, &obs, cutoff, base, &[], &|d| exp.bin(d, &r.event))?;
        let mut ev = EventCars { cars: cars.into_iter().filter_map(|c| Some((c.team, c.car_gap_pct?))).collect(), speeds, ..Default::default() };
        for d in ds.into_iter().filter(|d| d.seen) {
            ev.sd.push((d.driver.clone(), d.dry_sd));
            if d.in_main {
                ev.linked.insert(d.team.clone());
            }
            ev.drivers.entry(d.team).or_default().push(d.driver);
        }
        Ok(Some((r.event.clone(), team, ev)))
    })?;
    let mut out = Seasons::default();
    for (e, team, ev) in done.into_iter().flatten() {
        out.push(&e, e[..4].parse()?, team, ev);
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

    fn lap(event: &str, d: &str, team: &str, entrant: Option<&str>, ms: f64) -> Lap {
        Lap { event: event.into(), season: event[..4].parse().unwrap(), driver: Some(d.into()), team: team.into(), entrant: entrant.map(Into::into), ms }
    }

    #[test]
    fn early_pairs_leave_out_big_gaps_and_weigh_cars_with_more_drivers_down() {
        let mut laps = Vec::new();
        for r in 1..=4 {
            let e = format!("1960-{r:02}");
            laps.push(lap(&e, "a", "lotus", Some("works"), 100_000.0));
            laps.push(lap(&e, "b", "lotus", Some("works"), 100_000.0 + 300.0 * r as f64));
            laps.push(lap(&e, "c", "cooper", Some("w"), 100_000.0));
            laps.push(lap(&e, "d", "cooper", Some("w"), 106_000.0));
        }
        let (rows, _) = early_pairs(&laps);
        assert!(rows.iter().all(|r| r.driver_a == "a" && r.driver_b == "b"), "the 6 % cooper gaps are out");
        assert_eq!(rows.len(), 4);
        // scatter of 0.3, 0.6, 0.9, 1.2 around 0.75, times n/2 = 1
        assert!((rows[0].m2 - 0.15).abs() < 1e-9, "{}", rows[0].m2);
    }

    /// Four Grands Prix of two teams; b is about 1 % slower than a in the same car, c and d are about level.
    fn season() -> Vec<Lap> {
        (1..=4).flat_map(|r| {
            let e = format!("1957-{r:02}");
            vec![lap(&e, "a", "maserati", Some("works"), 100_000.0), lap(&e, "b", "maserati", Some("works"), 100_900.0 + 50.0 * r as f64),
                 lap(&e, "x", "maserati", Some("privateer"), 104_000.0), lap(&e, "c", "vanwall", Some("vw"), 100_200.0),
                 lap(&e, "d", "vanwall", Some("vw"), 100_150.0 + 20.0 * r as f64)]
        }).collect()
    }

    #[test]
    fn early_skills_come_from_earlier_grand_prix_only() {
        let exp = Experience::from_pairs(Vec::new());
        let laps = season();
        let all = early(&laps, &exp, false).unwrap();
        let p = &all[&1957];
        assert_eq!(p.team.len(), 4);
        assert_eq!(p.car.len(), 3, "before the first Grand Prix no driver is known");
        // the second Grand Prix does not change when the later ones do
        let mut other = laps.clone();
        for l in other.iter_mut().filter(|l| l.event.as_str() > "1957-02" && l.driver.as_deref() == Some("b")) {
            l.ms = 103_000.0;
        }
        let again = early(&other, &exp, false).unwrap();
        assert!(again[&1957].car[0].iter().all(|(t, v)| (v - p.car[0][t]).abs() < 1e-9));
        assert!((again[&1957].car[2]["maserati"] - p.car[2]["maserati"]).abs() > 1e-3);
        // the privateer is neither in the car's figure nor in its drivers
        assert_eq!(p.drivers[0]["maserati"], ["a", "b"]);
    }

    #[test]
    fn taking_the_drivers_out_moves_the_car_towards_its_slower_driver() {
        let p = early(&season(), &Experience::from_pairs(Vec::new()), false).unwrap();
        let last = p[&1957].car.last().unwrap();
        assert!(p[&1957].team[3]["maserati"] == 0.0 && last["vanwall"] == 0.0, "the maserati was quickest only with its quicker driver");
        assert!(last["maserati"] > 0.0 && last["maserati"] < 0.5);
    }
}
