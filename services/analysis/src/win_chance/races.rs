//! The races the chances are learnt from and given for: per car, the time it crossed the line after every lap and the laps it
//! stopped on. From 2018 both come from the timing feed; before, the times are the sum of the recorded lap times and the stops
//! the recorded ones. A race of the later seasons without feed laps is read like an early one.

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::skills::STARTED;
use crate::table::Table;
use crate::teammates::race_history::lap_ms;

pub const LAPS: &str = "external/jolpica/tables/laps.parquet";
pub const STOPS: &str = "external/f1db/tables/pit_stops.parquet";
/// A Grand Prix is the fewest laps that pass this many km; Monaco's is shorter.
const DISTANCE_KM: f64 = 305.0;
const MONACO_KM: f64 = 260.0;

#[derive(Debug, Clone, Default)]
pub struct Car {
    pub driver: String,
    pub code: Option<String>,
    pub name: String,
    pub team: String,
    pub team_name: String,
    /// 0: from the pit lane.
    pub grid: i32,
    pub finish: Option<i32>,
    /// Quickest qualifying lap (ms).
    pub lap_ms: Option<f64>,
    /// When it completed lap 1, 2, ... (s); nothing once it was out.
    pub crossed: Vec<Option<f64>>,
    /// The laps it ended in the pit lane.
    pub stops: Vec<usize>,
}

impl Car {
    pub fn at(&self, lap: usize) -> Option<f64> {
        self.crossed.get(lap.checked_sub(1)?).copied()?
    }

    pub fn lap(&self, lap: usize) -> Option<f64> {
        Some(self.at(lap)? - self.at(lap.checked_sub(1)?)?)
    }
}

#[derive(Debug, Clone, Default)]
pub struct Race {
    pub event: String,
    pub season: i64,
    pub name: String,
    pub circuit: String,
    /// The laps it was to run, and those it ran.
    pub scheduled: usize,
    pub laps: usize,
    pub cars: Vec<Car>,
}

impl Race {
    pub fn winner(&self) -> Option<usize> {
        self.cars.iter().position(|c| c.finish == Some(1))
    }

    /// Why the race has no chances.
    pub fn missing(&self) -> Option<&'static str> {
        let Some(w) = self.winner() else { return Some("The race has no winner.") };
        if self.laps < 2 {
            return Some("The race ran no full lap at racing speed.");
        }
        (1..self.laps).any(|k| self.cars[w].at(k).is_none()).then_some("Not every lap of the winner was timed.")
    }
}

/// The outputs the races are read from.
pub struct Sources<'a> {
    pub results: &'a [i64],
    pub qualifying: &'a [i64],
    pub laps: &'a [i64],
    pub circuits: &'a [i64],
}

pub fn load(root: &std::path::Path, tx: &mut Transaction, from: &Sources) -> Result<Vec<Race>> {
    let mut races: BTreeMap<String, Race> = BTreeMap::new();
    for r in tx.query(
        &format!("select event_key, coalesce(race_name, ''), coalesce(circuit_id, ''), driver_id, driver_code, concat_ws(' ', driver_given_name, driver_family_name), coalesce(constructor_id, ''),
                         coalesce(constructor_name, ''), coalesce(grid, 0), position, coalesce(laps, 0)
                  from analysis.event_results where output_id = any($1) and session = 'race' and {STARTED} order by event_key, position nulls last, driver_id"),
        &[&from.results],
    )? {
        let event: String = r.get(0);
        let race = races.entry(event.clone()).or_insert_with(|| Race { event, name: r.get(1), circuit: r.get(2), ..Default::default() });
        race.season = race.event[..4].parse()?;
        race.laps = race.laps.max(r.get::<_, i32>(10) as usize);
        race.cars.push(Car { driver: r.get(3), code: r.get(4), name: r.get(5), team: r.get(6), team_name: r.get(7), grid: r.get(8), finish: r.get(9), ..Default::default() });
    }
    let mut km: HashMap<String, f64> = HashMap::new();
    for r in tx.query("select event_key, length_km from analysis.event_circuits where output_id = any($1) and length_km > 0", &[&from.circuits])? {
        km.insert(r.get(0), r.get(1));
    }
    for race in races.values_mut() {
        let length = km.get(&race.event).with_context(|| format!("{}: no circuit length", race.event))?;
        let laps = (if race.circuit == "monaco" { MONACO_KM } else { DISTANCE_KM } / length + 1e-9).ceil() as usize;
        // one lap less is another formation lap, known before the start
        race.scheduled = if laps.abs_diff(race.laps) <= 1 { race.laps } else { laps };
    }
    for r in tx.query("select event_key, driver_id, q1, q2, q3 from analysis.qualifying_results where output_id = any($1)", &[&from.qualifying])? {
        let best = (2..5).map(|i| lap_ms(r.get::<_, Option<String>>(i).as_deref())).filter(|t| t.is_finite()).fold(f64::INFINITY, f64::min);
        if let Some(car) = races.get_mut(r.get::<_, &str>(0)).and_then(|x| x.cars.iter_mut().find(|c| c.driver == r.get::<_, &str>(1))) {
            car.lap_ms = best.is_finite().then_some(best);
        }
    }

    type PerCar<T> = HashMap<(String, String), T>;
    let (mut crossed, mut stops): (PerCar<BTreeMap<usize, f64>>, PerCar<Vec<usize>>) = Default::default();
    let mut fed: HashSet<String> = HashSet::new();
    // a lap without a position was never completed: the feed gives a car that stops a time for it
    for r in tx.query("select event_key, driver_id, lap_number, lap_end_s, pit_in from analysis.laps where output_id = any($1) and session = 'race' and driver_id is not null and position is not null
                       order by event_key, driver_id, lap_number", &[&from.laps])? {
        let (event, driver, lap): (String, String, i32) = (r.get(0), r.get(1), r.get(2));
        if let Some(t) = r.get(3) {
            crossed.entry((event.clone(), driver.clone())).or_default().insert(lap as usize, t);
        }
        if r.get(4) {
            stops.entry((event.clone(), driver)).or_default().push(lap as usize);
        }
        fed.insert(event);
    }
    let early = |event: &str| races.contains_key(event) && !fed.contains(event);
    let t = Table::read(&root.join(LAPS))?;
    let (season, round, lap, driver, time) = (t.i64s("season")?, t.i64s("round")?, t.i64s("lap")?, t.strings("driverId")?, t.strings("time")?);
    let mut timed: PerCar<BTreeMap<usize, f64>> = HashMap::new();
    for i in 0..t.len() {
        let (Some(s), Some(r), Some(l), Some(d)) = (season[i], round[i], lap[i], driver[i].clone()) else { continue };
        let event = format!("{s}-{r:02}");
        if early(&event) {
            timed.entry((event, d)).or_default().insert(l as usize, lap_ms(time[i].as_deref()) / 1000.0);
        }
    }
    for (car, laps) in timed {
        let mut sum = 0.0;
        // unknown after a missing lap
        let known = laps.into_iter().enumerate().take_while(|(n, (lap, t))| *lap == n + 1 && t.is_finite());
        crossed.insert(car, known.map(|(_, (lap, t))| { sum += t; (lap, sum) }).collect());
    }
    let t = Table::read(&root.join(STOPS))?;
    let (event, driver, lap, other) = (t.strings("event_key")?, t.strings("driver_id")?, t.i64s("lap")?, t.f64s("results_source_lap")?);
    for i in 0..t.len() {
        let (Some(e), Some(d), Some(l)) = (event[i].clone(), driver[i].clone(), lap[i].or(other[i].map(|x| x as i64))) else { continue };
        if early(&e) {
            stops.entry((e, d)).or_default().push(l as usize);
        }
    }
    for race in races.values_mut() {
        for car in &mut race.cars {
            let key = (race.event.clone(), car.driver.clone());
            if let Some(at) = crossed.get(&key) {
                car.crossed = (1..=race.laps).map(|k| at.get(&k).copied()).collect();
            }
            car.stops = stops.remove(&key).unwrap_or_default();
            car.stops.sort();
            car.stops.dedup();
        }
    }
    Ok(races.into_values().collect())
}
