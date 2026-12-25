//! The parts of a weekend around the race: knockout qualifying, grid penalties, accidents and breakdowns, points.

use std::cmp::Ordering;

const Q3_CARS: usize = 10;
/// Cumulative grid places above which a car goes to the back, from 19 October 2022 (`art42`).
const BACK_ABOVE: i64 = 15;

/// Places after Q1, Q2 and Q3 of one draw: in each part every car left sets a lap (`lap(part, car)`), the slowest leave
/// and are placed by the lap that eliminated them, ten reach Q3.
pub fn knockout(n: usize, lap: impl Fn(usize, usize) -> f64, places: &mut [usize]) {
    let out = n.saturating_sub(Q3_CARS);
    let first = out.div_ceil(2);
    let mut left: Vec<usize> = (0..n).collect();
    for (part, leaving) in [first, out - first, 0].into_iter().enumerate() {
        let mut laps: Vec<(f64, usize)> = left.iter().map(|&car| (lap(part, car), car)).collect();
        laps.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (k, &(_, car)) in laps.iter().enumerate() {
            places[car] = k + 1;
        }
        left = laps[..laps.len() - leaving].iter().map(|&(_, car)| car).collect();
    }
}

/// A car's grid penalties of one session.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GridPenalty {
    pub places: i64,
    pub back: bool,
    pub pit_lane: bool,
}

/// The FIA's empty grid: starting slots from qualifying places (`slots`, 1 = first, one per car), in place.
/// (a) a penalised car gets its place plus its penalty, the slowest of those sharing a slot keeping it and the others just
/// ahead; (b) the others fill the free slots in qualifying order; (c) gaps close; (d) cars sent to the back, then those from the
/// pit lane, go behind in qualifying order.
pub fn apply_penalties(slots: &mut [usize], penalties: &[Option<GridPenalty>], art42: bool) {
    let n = slots.len();
    let mut by_place = vec![None; n + 1];
    for (car, &q) in slots.iter().enumerate() {
        by_place[q] = penalties[car];
    }
    let (mut drops, mut back, mut pit) = (vec![], vec![], vec![]);
    let mut free_order = vec![];
    for (q, penalty) in by_place.iter().enumerate().skip(1) {
        match penalty {
            Some(p) if p.pit_lane => pit.push(q),
            Some(p) if p.back || (art42 && p.places > BACK_ABOVE) => back.push(q),
            Some(p) if p.places > 0 => drops.push((q + p.places as usize, q)),
            _ => free_order.push(q),
        }
    }
    let mut taken: std::collections::BTreeMap<usize, usize> = Default::default();
    drops.sort_unstable_by(|a, b| b.cmp(a));
    for (mut slot, q) in drops {
        while taken.contains_key(&slot) && slot > 1 {
            slot -= 1;
        }
        while taken.contains_key(&slot) {
            slot += 1;
        }
        taken.insert(slot, q);
    }
    let mut slot = 1;
    for q in free_order {
        while taken.contains_key(&slot) {
            slot += 1;
        }
        taken.insert(slot, q);
    }
    let mut last = vec![0; n + 1];
    for (k, q) in taken.into_values().chain(back).chain(pit).enumerate() {
        last[q] = k + 1;
    }
    slots.iter_mut().for_each(|q| *q = last[*q]);
}

/// A car's accident chance from its starting slot.
pub fn accident_chance(chance: f64, slot: usize, level: f64, slope: f64) -> f64 {
    let chance = chance.clamp(1e-4, 0.95);
    let odds = chance / (1.0 - chance) * (level + slope * (slot as f64 - 10.5) / 10.0).exp();
    odds / (1.0 + odds)
}

/// Final places of one draw from the simulated order: behind the finishers come the accidents, then the cars that really
/// broke down or were disqualified (`broken`: the lap, 0 for none), the one that went furthest first.
pub fn classify(order: &[i64], accident: &[bool], broken: &[f64], places: &mut [usize]) {
    let group = |car: usize| if broken[car] > 0.0 { 2 } else { usize::from(accident[car]) };
    let mut cars: Vec<usize> = (0..order.len()).collect();
    cars.sort_by(|&a, &b| {
        group(a).cmp(&group(b)).then_with(|| match group(a) {
            2 => broken[b].total_cmp(&broken[a]),
            _ => order[a].cmp(&order[b]),
        })
    });
    for (k, car) in cars.into_iter().enumerate() {
        places[car] = k + 1;
    }
}

/// The classified car with the fastest lap: `table` has the chance by finishing place, `u` is a uniform random number.
pub fn fastest_lap(places: &[usize], retired: &[bool], table: &[f64], u: f64) -> Option<usize> {
    let weight = |car: usize| if retired[car] { 0.0 } else { table[places[car].min(table.len() - 1)] };
    let total: f64 = (0..places.len()).map(weight).sum();
    if total <= 0.0 {
        return None;
    }
    let mut sum = 0.0;
    (0..places.len()).find(|&car| {
        sum += weight(car);
        u * total <= sum
    })
}

/// Final places in a championship from points and Grand Prix finishes by place; ties by countback, a full tie by the
/// order of the names.
pub fn championship(points: &[f64], finishes: &[Vec<u16>]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..points.len()).collect();
    order.sort_by(|&a, &b| match points[b].total_cmp(&points[a]) {
        Ordering::Equal => finishes[b][1..].cmp(&finishes[a][1..]),
        other => other,
    });
    let mut rank = vec![0; points.len()];
    for (k, d) in order.into_iter().enumerate() {
        rank[d] = k + 1;
    }
    rank
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_slowest_leave_after_each_part_and_the_last_lap_counts() {
        let mut places = vec![0; 12];
        // car 0 is quickest until Q3, where it has a bad lap; cars 10 and 11 leave after Q1 and Q2
        knockout(12, |part, car| car as f64 + if part == 2 && car == 0 { 5.5 } else { 0.0 }, &mut places);
        assert_eq!(places, [6, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12]);
    }

    fn grid(penalties: &[(usize, GridPenalty)], art42: bool) -> Vec<usize> {
        let mut slots: Vec<usize> = (1..=6).collect();
        let mut all = vec![None; 6];
        penalties.iter().for_each(|&(car, p)| all[car] = Some(p));
        apply_penalties(&mut slots, &all, art42);
        slots
    }

    fn places(places: i64) -> GridPenalty {
        GridPenalty { places, ..Default::default() }
    }

    #[test]
    fn grid_penalties_follow_the_empty_grid() {
        assert_eq!(grid(&[(0, places(3))], true), [4, 1, 2, 3, 5, 6]);
        assert_eq!(grid(&[(0, places(4)), (1, places(3))], true), [4, 5, 1, 2, 3, 6]); // both on slot 5: the slower keeps it
        assert_eq!(grid(&[(4, places(5))], true), [1, 2, 3, 4, 6, 5]); // gaps close
        assert_eq!(grid(&[(0, places(20)), (5, places(3))], true), [6, 1, 2, 3, 4, 5]); // over 15: the back
        assert_eq!(grid(&[(0, places(20)), (5, places(3))], false), [6, 1, 2, 3, 4, 5]);
        let (pit, back) = (GridPenalty { pit_lane: true, ..Default::default() }, GridPenalty { back: true, ..Default::default() });
        assert_eq!(grid(&[(0, pit), (1, back), (2, back)], true), [6, 4, 5, 1, 2, 3]);
    }

    #[test]
    fn retired_cars_are_classified_behind_the_finishers() {
        let mut out = vec![0; 5];
        classify(&[1, 2, 3, 4, 5], &[true, false, false, false, false], &[0.0, 10.0, 0.0, 30.0, 0.0], &mut out);
        assert_eq!(out, [3, 5, 1, 4, 2]);
    }

    #[test]
    fn a_tie_goes_to_the_better_finishes() {
        assert_eq!(championship(&[10.0, 10.0, 12.0], &[vec![0, 0, 2], vec![0, 1, 0], vec![0, 0, 0]]), [3, 2, 1]);
    }

    #[test]
    fn a_retired_car_never_has_the_fastest_lap() {
        let (places, retired, table) = ([1, 2, 3], [true, false, false], [0.0, 0.6, 0.2, 0.2]);
        assert_eq!(fastest_lap(&places, &retired, &table, 0.49), Some(1));
        assert_eq!(fastest_lap(&places, &retired, &table, 0.51), Some(2));
    }
}
