//! Places won and lost at the start and at every restart, against what is usual from there. Only cars on the same kind of tyre are
//! compared: on a wet track the choice between slicks and rain tyres moves a car by more than any driver can.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::blame::Blame;
use super::math::least_squares;
use super::{season_of, Race, LEARNED_THROUGH};

/// Cars needed on one kind of tyre to say what was usual among them.
const FEWEST: usize = 5;

/// One driver's starts in a race: places better (+) than usual.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Places {
    pub start: Option<f64>,
    /// from which place to which, among the cars on the same kind of tyre
    pub from_to: Option<(usize, usize)>,
    /// the sum over the restarts, and how many there were
    pub restarts: Option<(f64, u32)>,
}

/// A move: how far back he began (0 the first car, 1 the last) and the places he won.
struct Move {
    race: usize,
    driver: String,
    back: f64,
    won: f64,
    from_to: (usize, usize),
    /// counts for learning what is usual
    learn: bool,
    /// counts for him
    his: bool,
}

/// What is usual, as a curve of this degree over how far back a car began; every move against it.
fn against_usual(moves: &[Move], degree: i32) -> Vec<f64> {
    let row = |m: &Move| (0..=degree).map(|k| m.back.powi(k)).collect::<Vec<f64>>();
    let learn: Vec<&Move> = moves.iter().filter(|m| m.learn).collect();
    let usual = least_squares(&learn.iter().map(|m| row(m)).collect::<Vec<_>>(), &learn.iter().map(|m| m.won).collect::<Vec<_>>(), 0.0)
        .unwrap_or_else(|| vec![0.0; degree as usize + 1]);
    moves.iter().map(|m| m.won - row(m).iter().zip(&usual).map(|(x, b)| x * b).sum::<f64>()).collect()
}

/// Per race: driver code -> his starts.
pub fn places(races: &[Race]) -> Vec<BTreeMap<String, Places>> {
    let (mut starts, mut restarts) = (vec![], vec![]);
    for (k, r) in races.iter().enumerate() {
        let position: HashMap<(&str, u32), u32> = r.laps.iter().filter_map(|l| Some(((l.driver.as_str(), l.lap), l.position?))).collect();
        let rain: HashMap<(&str, u32), bool> = r.laps.iter().map(|l| ((l.driver.as_str(), l.lap), l.wet_tyre())).collect();
        let pits: BTreeSet<(&str, u32)> = r.laps.iter().filter(|l| l.pit_in || l.pit_out).map(|l| (l.driver.as_str(), l.lap)).collect();
        let at = |d: &str, lap: u32| position.get(&(d, lap)).copied();
        let on_rain = |d: &str, lap: u32| rain.get(&(d, lap)).copied().unwrap_or(false);
        let learn = season_of(&r.event) <= LEARNED_THROUGH;
        let first = r.start_lap.max(1);
        let started: Vec<_> = r.entrants.iter().filter(|e| e.started()).collect();
        for kind in [false, true] {
            // the start: his place on the grid against his place at the end of the first racing lap; a stop on an earlier lap is no
            // lost place, so then his place at the end of the lap before it
            let mut grid: Vec<(i32, &str)> = started.iter().filter(|e| on_rain(&e.code, first) == kind && at(&e.code, first).is_some())
                .map(|e| (e.grid.filter(|g| *g > 0 && !e.pit_lane).unwrap_or(i32::MAX), e.code.as_str())).collect();
            grid.sort();
            if grid.len() >= FEWEST {
                for (i, &(slot, d)) in grid.iter().enumerate() {
                    let stop = r.laps.iter().filter(|l| l.driver == d && l.pit_in).map(|l| l.lap).min().unwrap_or(u32::MAX);
                    let lap = first.min(stop.saturating_sub(1));
                    let Some(p) = at(d, lap) else { continue };
                    let to = 1 + grid.iter().filter(|(_, o)| *o != d && at(o, lap).is_some_and(|q| q < p)).count();
                    let blamed = r.blame.hit.get(d).or(r.blame.caused.get(d)).is_some_and(|l| *l <= i64::from(first));
                    starts.push(Move { race: k, driver: d.into(), back: i as f64 / (grid.len() - 1) as f64, won: i as f64 + 1.0 - to as f64,
                        from_to: (i + 1, to), learn: learn && slot != i32::MAX, his: slot != i32::MAX && !blamed });
                }
            }
            // every restart: his place when the neutralisation ended against his place two laps later, without a stop between
            for &end in r.neutral_ends.iter().filter(|&&end| end >= first) {
                let mut then: Vec<(u32, &str)> = started.iter().map(|e| e.code.as_str())
                    .filter(|d| on_rain(d, end + 1) == kind && (0..3).all(|j| at(d, end + j).is_some()) && !(1..3).any(|j| pits.contains(&(*d, end + j))))
                    .map(|d| (at(d, end).unwrap_or(0), d)).collect();
                then.sort();
                if then.len() < FEWEST {
                    continue;
                }
                let mut after = then.clone();
                after.sort_by_key(|(_, d)| at(d, end + 2));
                for (i, &(_, d)) in then.iter().enumerate() {
                    let to = after.iter().position(|(_, o)| *o == d).unwrap_or(i);
                    let hit = r.blame.hit.get(d).is_some_and(|l| (i64::from(end)..=i64::from(end) + 2).contains(l));
                    restarts.push(Move { race: k, driver: d.into(), back: i as f64 / (then.len() - 1) as f64, won: i as f64 - to as f64, from_to: (i + 1, to + 1),
                        learn: learn && !hit, his: !hit });
                }
            }
        }
    }
    let mut out: Vec<BTreeMap<String, Places>> = vec![BTreeMap::new(); races.len()];
    for (m, better) in starts.iter().zip(against_usual(&starts, 3)).filter(|(m, _)| m.his) {
        let p = out[m.race].entry(m.driver.clone()).or_default();
        (p.start, p.from_to) = (Some(better), Some(m.from_to));
    }
    for (m, better) in restarts.iter().zip(against_usual(&restarts, 2)).filter(|(m, _)| m.his) {
        let p = &mut out[m.race].entry(m.driver.clone()).or_default().restarts;
        let (sum, n) = p.unwrap_or_default();
        *p = Some((sum + better, n + 1));
    }
    out
}

/// Where a driver put out of place by somebody else was left: his place among `finishers` at the end of the lap after it, never better than
/// where he began.
pub fn left_at(r: &Race, blame: &Blame, code: &str, finishers: &[&str], began: f64) -> f64 {
    let Some(lap) = blame.hit.get(code).map(|l| *l as u32 + 1) else { return began };
    let at = |d: &str| r.laps.iter().find(|l| l.lap == lap && l.driver == d).and_then(|l| l.position);
    let Some(p) = at(code) else { return began };
    let place = 1 + finishers.iter().filter(|d| **d != code && at(d).is_some_and(|q| q < p)).count();
    began.max((place as f64).min(finishers.len() as f64))
}
