//! Job `season.without_luck`: the championships since 1996 run again with luck undone.
//!
//! Luck is what neither the driver nor the team's choice decided: a car that broke down (a failed tyre and a crash the car caused are that
//! too), a qualifying the car spoiled, a slow pit stop, and the places a safety car, virtual safety car or red flag gave or took. [`load`]
//! finds it, [`rerun`] takes it back. When the field was slowed for a car that broke down, undoing the breakdown undoes that as well, with the
//! restart and everything that happened at it. Crashes, the team's choice to stay out, grid penalties and sprints stay as they were.
//! The same rules for everybody; what a place is worth is learned from the races up to the end of each season, so that no season changes
//! once it is over.

mod load;
mod rerun;

use std::collections::{BTreeMap, HashMap};

use anyhow::Result;
use postgres::Transaction;
use rayon::prelude::*;

use crate::history::{reliability::Reliability, results::EventTable, standings::Standings};
use crate::pipeline::fingerprint::{fingerprint, sha256};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::ratings::held_off::HeldOff;
use crate::rewatch::Rewatch;
use crate::rows::Rows;
pub(crate) use load::{broken, FAILURES};
use load::{Season, Standing};
use rerun::{again, as_it_was, Again, Learned, Undo, MEASURED, RUNS};

pub const BREAKDOWN: u8 = 1;
pub const QUALIFYING: u8 = 2;
pub const SLOW_STOP: u8 = 4;
pub const SAFETY_CAR: u8 = 8;

/// A driver or team at the end of a season without luck.
struct Row {
    who: String,
    barred: bool,
    was: i32,
    points: f64,
    low: f64,
    high: f64,
    titles: f64,
    races: Vec<f32>,
}

/// The races of a season run again with each set of kinds that is in them, and what each piece of luck was worth alone.
struct Rerun {
    with: HashMap<u8, Again>,
    gains: Vec<f64>,
}

/// The kinds of luck that are known in a season.
fn known(s: &Season) -> u8 {
    let measured = s.races.first().is_some_and(|r| r.season >= MEASURED);
    BREAKDOWN | if measured { SLOW_STOP | SAFETY_CAR } else { 0 } | s.races.iter().flat_map(|r| &r.luck).fold(0, |a, l| a | l.kind)
}

fn rerun(s: &Season, learned: &Learned) -> Vec<Rerun> {
    s.races.par_iter().map(|r| {
        let here = r.luck.iter().fold(0, |a, l| a | l.kind);
        let with = (0..=here).filter(|k| k & !here == 0).map(|k| (k, if k == 0 { as_it_was(r) } else { again(r, Undo::Kinds(k), learned) })).collect();
        let gains = r.luck.iter().enumerate().map(|(i, l)| again(r, Undo::One(i), learned).mean(l.car) - r.cars[l.car].points).collect();
        Rerun { with, gains }
    }).collect()
}

fn part(sorted: &[f32], share: f64) -> f64 {
    f64::from(sorted[(share * (sorted.len() - 1) as f64) as usize])
}

/// A championship with these kinds undone.
fn championship(s: &Season, races: &[Rerun], of: &'static str, kinds: u8) -> Vec<Row> {
    let who = |driver: &str, team: &str| if of == "drivers" { driver.to_string() } else { team.to_string() };
    struct Side {
        runs: Vec<f32>,
        wins: Vec<u8>,
        real: f64,
        races: Vec<f32>,
    }
    let mut all: BTreeMap<String, Side> = BTreeMap::new();
    let side = || Side { runs: vec![0.0; RUNS], wins: vec![0; RUNS], real: 0.0, races: vec![0.0; s.races.len()] };
    for (n, (r, x)) in s.races.iter().zip(races).enumerate() {
        let here = r.luck.iter().fold(0, |a, l| a | l.kind);
        let a = &x.with[&(kinds & here)];
        for (i, c) in r.cars.iter().enumerate() {
            let t = all.entry(who(&c.driver, &c.team)).or_insert_with(side);
            t.runs.iter_mut().zip(a.of(i)).for_each(|(t, p)| *t += p);
            t.real += c.points;
            t.races[n] += (a.mean(i) - c.points) as f32;
        }
        for (run, w) in a.winner.iter().enumerate() {
            let c = &r.cars[*w as usize];
            all.get_mut(&who(&c.driver, &c.team)).expect("added above").wins[run] += 1;
        }
    }
    let none = Standing { points: 0.0, place: 999, barred: false };
    // sprints stay, and so do points taken away or given by a decision
    let sides: Vec<(String, Side, &Standing)> = all.into_iter().map(|(id, mut t)| {
        let at = s.standings.get(&(of, id.clone())).unwrap_or(&none);
        let sprints: f64 = s.sprints.iter().filter(|p| who(&p.0, &p.1) == id).map(|p| p.2).sum();
        let other = if s.standings.contains_key(&(of, id.clone())) { at.points - t.real } else { sprints };
        t.runs.iter_mut().for_each(|p| *p += other as f32);
        t.real += other;
        // put out with every point taken away: nothing it did counts here either
        if at.barred && at.points == 0.0 {
            t = side();
        }
        (id, t, at)
    }).collect();
    let mut titles = vec![0usize; sides.len()];
    for run in 0..RUNS {
        // level on points: more wins, then the real order
        let best = (0..sides.len()).filter(|&i| !sides[i].2.barred).max_by(|&a, &b| {
            let (x, y) = (&sides[a], &sides[b]);
            x.1.runs[run].total_cmp(&y.1.runs[run]).then(x.1.wins[run].cmp(&y.1.wins[run])).then(y.2.place.cmp(&x.2.place))
        });
        if let Some(i) = best {
            titles[i] += 1;
        }
    }
    let mut rows: Vec<Row> = sides.into_iter().zip(titles).map(|((who, t, at), n)| {
        let gain: f64 = t.races.iter().map(|g| f64::from(*g)).sum();
        let mut runs = t.runs;
        runs.sort_by(f32::total_cmp);
        Row { who, barred: at.barred, was: at.place, points: t.real + gain, low: part(&runs, 0.1), high: part(&runs, 0.9), titles: n as f64 / RUNS as f64, races: t.races }
    }).collect();
    rows.sort_by(|a, b| a.barred.cmp(&b.barred).then(b.points.total_cmp(&a.points)).then(b.titles.total_cmp(&a.titles)).then(a.was.cmp(&b.was)).then(a.who.cmp(&b.who)));
    rows
}

pub struct WithoutLuck;

impl Product for WithoutLuck {
    fn kind(&self) -> &'static str {
        "season.without_luck"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        use crate::timing::{pit_stops::PitStops, sc_luck::SafetyCarLuck};
        // what Rewatch reads is needed here too: the results, the laps, the chances and the race events
        let Some(all) = Rewatch.targets(data)?.pop() else { return Ok(vec![]) };
        let mut inputs: Inputs = all.inputs.clone();
        for p in [Box::new(EventTable::sprint()) as Box<dyn Product>, Box::new(Reliability::new()), Box::new(Standings::new()), Box::new(PitStops::new()), Box::new(SafetyCarLuck::new()), Box::new(HeldOff)] {
            for t in p.targets(data)?.into_iter().filter(|t| t.scope_key.as_str() >= "1996" && !crate::pipeline::is_sealed(if t.as_of_event.is_empty() { &t.scope_key } else { &t.as_of_event })) {
                inputs.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
            }
        }
        inputs.insert("config/car-failures".into(), sha256(FAILURES.as_bytes()));
        Ok(vec![Target { inputs, ..all }])
    }

    fn compute(&self, target: &Target, _: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let seasons = load::seasons(tx, target)?;
        let pool = rayon::ThreadPoolBuilder::new().num_threads(crate::threads::count()).build()?;
        let mut standings = Rows::of(tx, "analysis.luckless_standings", "output_id, season, championship, undone, entity_id, place, points, low, high, titles, races")?;
        let mut events = Rows::of(tx, "analysis.luckless_events", "output_id, event_key, driver_id, kind, what, lap, laps, before, after, seconds, gain")?;
        let small = |v: Option<i32>| v.map(|v| v as i16);
        for (&year, s) in &seasons {
            let learned = Learned::of(&seasons, year);
            let races = pool.install(|| rerun(s, &learned));
            let kinds = known(s);
            let sets: Vec<(u8, &'static str)> = (1..=kinds).filter(|k| k & !kinds == 0).flat_map(|k| [(k, "drivers"), (k, "constructors")]).collect();
            for ((k, of), rows) in pool.install(|| sets.par_iter().map(|&(k, of)| ((k, of), championship(s, &races, of, k))).collect::<Vec<_>>()) {
                for (i, r) in rows.iter().enumerate() {
                    standings.add(&[&out_id, &year, &of, &i16::from(k), &r.who, &(i as i16 + 1), &r.points, &r.low, &r.high, &(r.titles as f32), &r.races])?;
                }
            }
            for (r, x) in s.races.iter().zip(&races) {
                for (l, gain) in r.luck.iter().zip(&x.gains) {
                    events.add(&[&out_id, &r.event, &r.cars[l.car].driver, &i16::from(l.kind), &l.what, &(l.lap as i16), &(r.laps as i16), &small(l.before), &small(l.after), &l.seconds.map(|v| v as f32), &(*gain as f32)])?;
                }
            }
        }
        standings.save(tx)?;
        events.save(tx)
    }
}
