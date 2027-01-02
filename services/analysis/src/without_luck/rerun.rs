//! Runs a race again with luck undone. Nothing is simulated lap by lap: the finishing order is the real one, and only what luck moved is moved
//! back. What a place is worth at the flag is learned from the races up to the end of that season.

use std::collections::BTreeMap;

use super::load::{Luck, Race, Season};
use super::{BREAKDOWN, QUALIFYING, SAFETY_CAR, SLOW_STOP};
use crate::normals::Normals;

/// How often a race is run again.
pub const RUNS: usize = 2000;
/// The race in this many parts, for what usually becomes of a place.
const PARTS: usize = 20;
/// The first season with safety cars and pit stops that are measured.
pub const MEASURED: i32 = 2018;

/// What earlier races say, up to the end of one season.
pub struct Learned {
    /// part of the race -> place among the finishers then -> places at the flag
    kept: Vec<Vec<Vec<usize>>>,
    /// how much of one place from luck is gone when the whole race is still to come: kept = (1 - lost / 2) ^ (2 * share left)
    lost: f64,
    /// what a grid place is worth: place at the flag ~ grid place ^ this
    grid: f64,
}

impl Learned {
    /// `seasons` in order, up to and with the one that is run again; what has been measured since 2018 from two seasons at least, one is too few.
    pub fn of(seasons: &BTreeMap<i32, Season>, last: i32) -> Learned {
        let races = || seasons.range(..=last).flat_map(|s| &s.1.races);
        let measured = || seasons.range(MEASURED..=last.max(MEASURED + 1)).flat_map(|s| &s.1.races);
        let mut kept: Vec<Vec<Vec<usize>>> = vec![vec![]; PARTS + 1];
        for r in races().filter(|r| r.followed) {
            let finishers = finishers(r, &|i| r.cars[i].broke);
            let known: Vec<(usize, usize)> = finishers.iter().enumerate().filter(|(_, c)| r.cars[**c].home && r.cars[**c].places.len() as f64 >= f64::from(r.laps) * 0.8).map(|(i, c)| (i, *c)).collect();
            for (k, of) in kept.iter_mut().enumerate() {
                let lap = ((k as f64 / PARTS as f64 * f64::from(r.laps)).round() as i32).min(r.laps - 1);
                let mut then: Vec<(i32, usize)> = known.iter().map(|(i, c)| (r.cars[*c].places.get(lap as usize).copied().flatten().map_or(99, i32::from), *i)).collect();
                then.sort();
                of.resize(of.len().max(then.len()), vec![]);
                then.into_iter().enumerate().for_each(|(rank, (_, end))| of[rank].push(end));
            }
        }
        Learned { kept, lost: lost(measured()), grid: grid(measured()) }
    }

    /// How likely a place won or lost by luck is still there at the flag.
    pub fn stays(&self, left: f64) -> f64 {
        (1.0 - self.lost / 2.0).powf(2.0 * left.max(0.0)).min(1.0)
    }
}

/// The classified cars in order, without those left out.
fn finishers(r: &Race, out: &dyn Fn(usize) -> bool) -> Vec<usize> {
    let mut v: Vec<usize> = (0..r.cars.len()).filter(|&i| r.cars[i].finish.is_some() && !out(i)).collect();
    v.sort_by_key(|&i| r.cars[i].finish);
    v
}

/// Finish - place after = left * (a + b * place before + c * places won or lost), by least squares; -c is what is lost of a place.
fn lost<'a>(races: impl Iterator<Item = &'a Race>) -> f64 {
    let (mut a, mut b) = (nalgebra::Matrix3::<f64>::zeros(), nalgebra::Vector3::<f64>::zeros());
    for r in races {
        let order = finishers(r, &|i| r.cars[i].broke);
        for s in &r.spells {
            let among: Vec<usize> = order.iter().copied().filter(|c| s.moved.iter().any(|m| m.car == *c)).collect();
            for m in &s.moved {
                let Some(end) = among.iter().position(|c| *c == m.car) else { continue };
                let left = 1.0 - f64::from(s.to) / f64::from(r.laps);
                let x = nalgebra::Vector3::new(1.0, f64::from(m.before), f64::from(m.settled - m.before)) * left;
                a += x * x.transpose();
                b += x * (end as f64 + 1.0 - f64::from(m.settled));
            }
        }
    }
    a.lu().solve(&b).map_or(0.0, |v| (-v[2]).clamp(0.0, 1.9))
}

/// The place at the flag on the qualifying place and on how far the car was moved from it on the grid (penalties), all as logarithms.
fn grid<'a>(races: impl Iterator<Item = &'a Race>) -> f64 {
    let mut rows = vec![];
    for r in races {
        for (i, c) in finishers(r, &|i| r.cars[i].broke).into_iter().enumerate() {
            let (car, spoiled) = (&r.cars[c], r.luck.iter().any(|l| l.kind == QUALIFYING && l.car == c));
            if let (Some(q), true, false) = (car.qualified, car.grid > 0, spoiled) {
                let q = f64::from(q).ln();
                rows.push([q, f64::from(car.grid).ln() - q, (i as f64 + 1.0).ln()]);
            }
        }
    }
    if rows.is_empty() {
        return 0.0;
    }
    let mean = [0, 1, 2].map(|k| rows.iter().map(|r| r[k]).sum::<f64>() / rows.len() as f64);
    let s = |i: usize, j: usize| rows.iter().map(|r| (r[i] - mean[i]) * (r[j] - mean[j])).sum::<f64>();
    ((s(1, 2) * s(0, 0) - s(0, 2) * s(0, 1)) / (s(0, 0) * s(1, 1) - s(0, 1).powi(2))).clamp(0.0, 1.0)
}

/// Which luck is undone: everything of these kinds, or one piece of it.
#[derive(Clone, Copy)]
pub enum Undo {
    Kinds(u8),
    One(usize),
}

impl Undo {
    fn has(self, at: usize, l: &Luck) -> bool {
        match self {
            Undo::Kinds(k) => k & l.kind != 0,
            Undo::One(i) => i == at,
        }
    }
}

/// Points of every car in every run (car by car), and who won each.
pub struct Again {
    pub points: Vec<f32>,
    pub winner: Vec<u16>,
}

impl Again {
    pub fn of(&self, car: usize) -> &[f32] {
        &self.points[car * RUNS..(car + 1) * RUNS]
    }

    pub fn mean(&self, car: usize) -> f64 {
        self.of(car).iter().map(|p| f64::from(*p)).sum::<f64>() / RUNS as f64
    }
}

/// A race as it was.
pub fn as_it_was(r: &Race) -> Again {
    let winner = r.cars.iter().position(|c| c.finish == Some(1)).unwrap_or(0) as u16;
    Again { points: r.cars.iter().flat_map(|c| std::iter::repeat_n(c.points as f32, RUNS)).collect(), winner: vec![winner; RUNS] }
}

pub fn again(r: &Race, undo: Undo, learned: &Learned) -> Again {
    let on: Vec<&Luck> = r.luck.iter().enumerate().filter(|(i, l)| undo.has(*i, l)).map(|x| x.1).collect();
    let back: Vec<&Luck> = on.iter().copied().filter(|l| l.kind == BREAKDOWN).collect();
    let order = finishers(r, &|i| back.iter().any(|l| l.car == i));
    let left = |lap: i32| learned.stays(1.0 - f64::from(lap) / f64::from(r.laps.max(1)));

    // (places to give back, how likely each of them was still there)
    let mut moves: Vec<Vec<(i32, f64)>> = vec![vec![]; r.cars.len()];
    // without the breakdowns the field was slowed for, nothing of it happened: nobody stopped cheaply, closed up or had to restart
    let gone: Vec<bool> = r.spells.iter().map(|s| !s.caused_by.is_empty() && s.caused_by.iter().all(|c| back.iter().any(|l| l.car == *c))).collect();
    for (s, _) in r.spells.iter().zip(&gone).filter(|x| *x.1) {
        s.moved.iter().for_each(|m| moves[m.car].push((m.after - m.before, left(s.to))));
    }
    for l in &on {
        let shift = l.after.unwrap_or(0) - l.before.unwrap_or(0);
        match (l.kind, l.spell) {
            (SLOW_STOP, _) => moves[l.car].push((shift, left(l.lap))),
            (SAFETY_CAR, Some(s)) if !gone[s] => moves[l.car].push((shift, left(r.spells[s].to))),
            _ => {}
        }
    }
    let spoiled: Vec<&&Luck> = on.iter().filter(|l| l.kind == QUALIFYING && l.before.is_some() && !r.cars[l.car].usual.is_empty()).collect();
    // a car that broke down stands among the others as it did when it was still well
    let none = vec![];
    let returns: Vec<(usize, &Vec<usize>)> = back.iter().map(|l| {
        let mine = l.before.unwrap_or(99);
        let ahead = order.iter().copied().chain(back.iter().map(|o| o.car)).filter(|&c| c != l.car && r.cars[c].place(l.well) < mine).count();
        let part = ((f64::from(l.lap) / f64::from(r.laps.max(1)) * PARTS as f64).round() as usize).min(PARTS);
        let of = &learned.kept[part];
        (l.car, if of.is_empty() { &none } else { &of[ahead.min(of.len() - 1)] })
    }).collect();

    let mut out = Again { points: vec![0.0; r.cars.len() * RUNS], winner: Vec::with_capacity(RUNS) };
    let mut rng = Normals::new(&format!("luck:{}", r.event));
    let (mut field, mut ins): (Vec<(f64, f64, usize)>, Vec<(usize, f64, usize)>) = (vec![], vec![]);
    let mut now: Vec<usize> = vec![];
    for run in 0..RUNS {
        field.clear();
        for (place, &car) in order.iter().enumerate() {
            let was = place as f64;
            let mut want = was;
            for &(shift, stays) in &moves[car] {
                for _ in 0..shift.abs() {
                    if rng.uniform() < stays {
                        want -= f64::from(shift.signum());
                    }
                }
            }
            if let Some(l) = spoiled.iter().find(|l| l.car == car) {
                let (usual, was) = (f64::from(r.cars[car].usual[rng.below(r.cars[car].usual.len())]), f64::from(l.before.unwrap_or(1)));
                if usual < was {
                    want = want.min((want.max(0.0) + 1.0) * (usual / was).powf(learned.grid) - 1.0);
                }
            }
            // who moves takes the place from the car there
            let at = if want == was { was } else if want < was { want - 0.45 } else { want + 0.5 };
            field.push((at, rng.uniform(), car));
        }
        field.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
        now.clear();
        now.extend(field.iter().map(|f| f.2));
        ins.clear();
        ins.extend(returns.iter().map(|(car, ends)| (if ends.is_empty() { now.len() } else { ends[rng.below(ends.len())] }, rng.uniform(), *car)));
        ins.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
        for (at, _, car) in &ins {
            now.insert((*at).min(now.len()), *car);
        }
        for (place, &car) in now.iter().enumerate() {
            let p = r.points.get(place).copied().unwrap_or(0.0) + f64::from(place < 10 && r.cars[car].fastest);
            out.points[car * RUNS + run] = p as f32;
        }
        out.winner.push(now.first().map_or(0, |c| *c as u16));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::load::{Car, Moved, Spell};
    use super::*;

    fn car(i: usize, finish: Option<i32>, place: i16) -> Car {
        Car { driver: format!("d{i}"), team: format!("t{}", i / 2), grid: i as i32 + 1, qualified: Some(i as i32 + 1), finish, points: 0.0, laps: if finish.is_some() { 50 } else { 45 }, home: finish.is_some(),
            fastest: false, places: vec![Some(place); 51], broke: finish.is_none(), usual: vec![] }
    }

    /// The leader's tyre failed on lap 46; at the restart the second car went off and finished last.
    fn baku() -> Race {
        let mut cars = vec![car(0, None, 1), car(1, Some(4), 2), car(2, Some(1), 3), car(3, Some(2), 4), car(4, Some(3), 5)];
        let points = vec![25.0, 18.0, 15.0, 12.0, 10.0];
        for c in &mut cars {
            c.points = c.finish.map_or(0.0, |f| points[f as usize - 1]);
        }
        let moved = |car, before, after, settled| Moved { car, before, after, settled, owed: false, kind: "red:under".into() };
        Race { event: "2021-06".into(), season: 2021, laps: 50, cars, points, followed: true,
            luck: vec![Luck { car: 0, kind: BREAKDOWN, what: "Tyre".into(), lap: 45, before: Some(1), after: None, seconds: None, spell: None, well: 43 }],
            spells: vec![Spell { from: 46, to: 49, moved: vec![moved(1, 1, 4, 1), moved(2, 2, 1, 2), moved(3, 3, 2, 3), moved(4, 4, 3, 4)], caused_by: vec![0] }] }
    }

    fn sure() -> Learned {
        Learned { kept: (0..=PARTS).map(|_| (0..5).map(|p| vec![p]).collect()).collect(), lost: 0.0, grid: 0.3 }
    }

    #[test]
    fn without_the_breakdown_there_is_no_restart_either() {
        let r = baku();
        let a = again(&r, Undo::Kinds(BREAKDOWN), &sure());
        assert_eq!((0..5).map(|c| a.mean(c)).collect::<Vec<_>>(), [25.0, 18.0, 15.0, 12.0, 10.0]);
        assert!(a.winner.iter().all(|w| *w == 0));
    }

    #[test]
    fn a_mistake_at_a_restart_that_still_happens_stays() {
        let mut r = baku();
        r.spells[0].caused_by.clear();
        let a = again(&r, Undo::Kinds(BREAKDOWN), &sure());
        assert_eq!((0..5).map(|c| a.mean(c)).collect::<Vec<_>>(), [25.0, 10.0, 18.0, 15.0, 12.0]);
    }

    /// From the back of the grid to third; usually on the front row, the car would have come further.
    #[test]
    fn a_better_start_brings_the_car_further() {
        let mut r = baku();
        r.cars[4].usual = vec![1, 2];
        r.luck = vec![Luck { car: 4, kind: QUALIFYING, what: "Engine".into(), lap: 0, before: Some(20), after: None, seconds: None, spell: None, well: 0 }];
        let a = again(&r, Undo::Kinds(QUALIFYING), &sure());
        assert!(a.mean(4) > r.cars[4].points && a.mean(4) < 25.0, "{}", a.mean(4));
    }

    #[test]
    fn nothing_undone_is_the_real_race() {
        let r = baku();
        let (a, b) = (again(&r, Undo::Kinds(0), &sure()), as_it_was(&r));
        assert_eq!(a.points, b.points);
        assert_eq!(a.winner, b.winner);
    }

    #[test]
    fn what_luck_gave_early_is_less_at_the_flag() {
        let l = Learned { kept: vec![], lost: 1.1, grid: 0.3 };
        assert!(l.stays(0.0) == 1.0 && l.stays(0.02) > 0.95 && l.stays(0.5) < 0.5 && l.stays(1.0) > 0.0);
    }
}
