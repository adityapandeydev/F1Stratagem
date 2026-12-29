//! Driver swaps: what if driver X, as good as in one season, had driven car T in the races D drove it?
//!
//! A theoretical what-if, never a forecast: the car without its driver plus the other driver's skill, run by the lap by lap
//! simulator of the prediction engine (`predictor-race-native`, one simulator for the whole project). X of the same season exchanges
//! seats with D. X of another season since 1996 takes the seat and D sits out. X is as good at every race as they were at it, from
//! everything up to the end of their season and nothing after it; another season is brought in order, first race to last.
//!
//! [`replay`] simulates the season with [`weekend`] around each race, [`inputs`] and [`measured`] are what it knows, and [`job`]
//! stores every driver in every car. Every simulation uses the same luck ([`random`]), so two of them differ by the drivers alone.

pub mod inputs;
pub mod job;
pub mod measured;
pub mod random;
pub mod replay;
pub mod weekend;

use anyhow::{ensure, Context, Result};

use inputs::{guest_name, Guest, Settings};
use measured::Measured;
use replay::{Replay, Simulated, Swap};

/// Simulated seasons of every swap.
pub const DRAWS: usize = 5000;
pub const SEED: u64 = 1;

/// One Grand Prix of the driver.
#[derive(Debug, Clone)]
pub struct RaceOutcome {
    pub event_key: String,
    /// Chance of being classified in each place, P1 first; with `retired` they add up to 1.
    pub places: Vec<f32>,
    pub retired: f32,
    pub average_finish: Option<f32>,
    pub points: f32,
}

/// What became of a driver: the Grands Prix in the seat, and the whole season's points and championship place.
#[derive(Debug, Clone)]
pub struct Outcome {
    pub races: Vec<RaceOutcome>,
    /// Over all of them.
    pub places: Vec<f32>,
    pub retired: f64,
    pub average_finish: Option<f64>,
    /// The 10, 50 and 90 % marks of the season's points, sprints included.
    pub points: [f64; 3],
    pub title: Vec<f32>,
}

/// The value below which a share of the sorted values lies.
fn mark(sorted: &[f64], share: f64) -> f64 {
    let x = share * (sorted.len() - 1) as f64;
    let (low, high) = (sorted[x.floor() as usize], sorted[x.ceil() as usize]);
    low + (high - low) * x.fract()
}

/// `name` in the simulated season; `seat`: whether a Grand Prix and the driver who really started there are one of the seat's.
fn outcome(s: &Simulated, name: &str, seat: impl Fn(&str, &str) -> bool) -> Result<Outcome> {
    let draws = s.draws as f64;
    let (mut races, mut all, mut sum, mut classified) = (vec![], vec![], 0usize, 0usize);
    for r in s.races.iter().filter(|r| !r.sprint) {
        let Some(i) = r.seats.iter().position(|x| x.name() == name && seat(&r.event, &x.original)) else { continue };
        let n = r.seats.len();
        let mut count = vec![0usize; n];
        for d in (0..s.draws).filter(|d| !r.retired[d * n + i]) {
            count[r.places[d * n + i] - 1] += 1;
        }
        if all.len() < n {
            all.resize(n, 0usize);
        }
        count.iter().zip(&mut all).for_each(|(c, a)| *a += c);
        let (here, places): (usize, usize) = (count.iter().sum(), count.iter().enumerate().map(|(k, c)| (k + 1) * c).sum());
        (sum, classified) = (sum + places, classified + here);
        races.push(RaceOutcome {
            event_key: r.event.clone(),
            places: count.iter().map(|&c| (c as f64 / draws) as f32).collect(),
            retired: (1.0 - here as f64 / draws) as f32,
            average_finish: (here > 0).then(|| (places as f64 / here as f64) as f32),
            points: ((0..s.draws).map(|d| r.points[d * n + i]).sum::<f64>() / draws) as f32,
        });
    }
    ensure!(!races.is_empty(), "{name} has no Grand Prix in the seat");
    let n = s.drivers.len();
    let at = s.drivers.iter().position(|d| d == name).with_context(|| format!("{name} is not in the season"))?;
    let mut points: Vec<f64> = (0..s.draws).map(|d| s.points[d * n + at]).collect();
    points.sort_by(f64::total_cmp);
    let mut title = vec![0usize; n];
    (0..s.draws).for_each(|d| title[s.rank[d * n + at] - 1] += 1);
    let started = draws * races.len() as f64;
    Ok(Outcome {
        places: all.iter().map(|&c| (c as f64 / started) as f32).collect(),
        retired: 1.0 - classified as f64 / started,
        average_finish: (classified > 0).then(|| sum as f64 / classified as f64),
        points: [0.1, 0.5, 0.9].map(|share| mark(&points, share)),
        title: title.iter().map(|&c| (c as f64 / draws) as f32).collect(),
        races,
    })
}

/// The season to replay, with room for a driver of another one.
pub fn replay(m: &Measured, settings: &Settings, guest: Option<&Guest>) -> Result<Replay> {
    let season = guest.map_or_else(|| Ok(m.season.clone()), |g| m.season.with_guest(g))?;
    let mut replay = Replay::new(season, settings.clone(), &m.breakdowns, &m.penalties)?;
    if let Some(Guest { driver, year, traits: Some(t), .. }) = guest {
        replay.traits.insert(guest_name(driver, *year), *t);
    }
    Ok(replay)
}

/// Whether two swaps are one and the same season: the same drivers in the same seats of every race, as when two drivers who lead
/// their cars exchange them, seen from either side.
pub fn same_season(replay: &Replay, a: &Swap, b: &Swap) -> Result<bool> {
    if a.own() != b.own() {
        return Ok(false);
    }
    for (measured, race) in replay.races() {
        let seats = replay.seats(measured, race)?;
        if a.seats(seats.clone()) != b.seats(seats) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The driver of every swap in the seat they are put in; the swaps are one season (`same_season`), simulated once.
pub fn swapped(replay: &Replay, swaps: &[Swap], draws: usize) -> Result<Vec<Outcome>> {
    let first = swaps.first().context("a swap")?;
    let season = replay.run(draws, SEED, Some(first), &first.own())?;
    swaps.iter().map(|s| {
        let name = s.year.map_or_else(|| s.driver.clone(), |y| guest_name(&s.driver, y));
        outcome(&season, &name, |_, original| original == s.replacing)
    }).collect()
}

/// A driver's season as it was, simulated the same way: the car without its driver plus the driver's own skill.
pub fn unswapped(replay: &Replay, driver: &str, draws: usize) -> Result<Outcome> {
    outcome(&replay.run(draws, SEED, None, &[driver].into())?, driver, |_, _| true)
}
