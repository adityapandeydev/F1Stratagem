//! Consistency with the car allowed for: a slower car is harder to drive at one pace, so its lap scatter is wider whoever drives it.
//! What a car usually adds is learned from every drive and taken off; the ratings also take off what a team's cars showed before
//! and what the teammate had that day.

use std::collections::{BTreeMap, HashMap};

use super::cars::fade;
use super::math::{least_squares, mean, median, sd, spread};
use super::{season_of, Key, LEARNED_THROUGH};

const CLIP: f64 = 3.0;
/// Scatter against the field's, as a logarithm: the range that is learned from.
const RANGE: (f64, f64) = (-1.0, 1.5);
/// The variance of ln(scatter) measured over n laps is about half of 1 / (n - 2).
const PER_LAP: f64 = 0.5;
const USUAL_LAPS: f64 = 28.0;
/// The most one race can say, before it is brought to units.
const MOST: f64 = 1.2;

/// One driver's lap scatter in a race.
pub struct Scatter {
    pub event: String,
    pub driver: String,
    pub team: Option<String>,
    pub laps: i32,
    pub sd_s: f64,
    /// how slow the car was (units of the scale, 0 = the middle car)
    pub car: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Steady {
    /// steadier (+) than usual for him in that car, in units
    pub units: f64,
    /// his scatter as it would be in the middle car, and the race's middle one of those
    pub allowed_s: f64,
    pub field_s: f64,
}

pub struct Consistency {
    /// what a car a unit slower adds to ln(scatter)
    pub per_unit: f64,
    pub drives: HashMap<Key, Steady>,
}

/// What his car does to the scatter: measured / this = in the middle car.
pub fn car_factor(per_unit: f64, car: f64) -> f64 {
    (per_unit * car.clamp(-CLIP, CLIP)).exp()
}

/// `all` in event order.
pub fn consistency(all: &[Scatter]) -> Option<Consistency> {
    let learned = |s: &Scatter| season_of(&s.event) <= LEARNED_THROUGH;
    let mut by_event: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for s in all {
        by_event.entry(&s.event).or_default().push(s.sd_s.ln());
    }
    let middle: BTreeMap<&str, f64> = by_event.iter().filter_map(|(e, v)| Some((*e, median(v)?))).collect();
    let off: Vec<f64> = all.iter().map(|s| s.sd_s.ln() - middle[s.event.as_str()]).collect();
    let old: Vec<usize> = (0..all.len()).filter(|&i| learned(&all[i])).collect();
    let line = least_squares(&old.iter().map(|&i| vec![1.0, all[i].car.clamp(-CLIP, CLIP)]).collect::<Vec<_>>(),
        &old.iter().map(|&i| off[i].clamp(RANGE.0, RANGE.1)).collect::<Vec<_>>(), 0.0)?;
    let better: Vec<f64> = all.iter().zip(&off).map(|(s, o)| line[0] + line[1] * s.car.clamp(-CLIP, CLIP) - o).collect();
    // what the team's cars showed before this race, and the teammates in it
    let mut team: BTreeMap<(&str, &str), Vec<(&str, f64)>> = BTreeMap::new();
    for (s, b) in all.iter().zip(&better) {
        if let Some(t) = &s.team {
            team.entry((t, &s.event)).or_default().push((&s.driver, *b));
        }
    }
    let mut history: BTreeMap<&str, Vec<(String, f64)>> = BTreeMap::new();
    for ((t, e), v) in &team {
        history.entry(t).or_default().push((e.to_string(), mean(&v.iter().map(|x| x.1).collect::<Vec<_>>())));
    }
    let shared: Vec<Vec<f64>> = all.iter().map(|s| {
        let Some(t) = &s.team else { return vec![0.0, 0.0] };
        let mates: Vec<f64> = team[&(t.as_str(), s.event.as_str())].iter().filter(|x| x.0 != s.driver).map(|x| x.1).collect();
        vec![fade(&history[t.as_str()], &s.event).0, if mates.is_empty() { 0.0 } else { mean(&mates) }]
    }).collect();
    // (the smallest of penalties: a field without teammates has nothing in the second column)
    let share = least_squares(&old.iter().map(|&i| shared[i].clone()).collect::<Vec<_>>(), &old.iter().map(|&i| better[i]).collect::<Vec<_>>(), 1e-9)?;
    let own: Vec<f64> = better.iter().zip(&shared).map(|(b, x)| b - share[0] * x[0] - share[1] * x[1]).collect();
    // the fewer laps, the closer to usual
    let v = (spread(&old.iter().map(|&i| own[i]).collect::<Vec<_>>())?.powi(2) - PER_LAP / USUAL_LAPS).max(1e-6);
    let sure: Vec<f64> = all.iter().zip(&own).map(|(s, o)| (o * v / (v + PER_LAP / f64::from(s.laps - 2).max(5.0))).clamp(-MOST, MOST)).collect();
    let one = sd(&old.iter().map(|&i| sure[i]).collect::<Vec<_>>());
    let allowed: Vec<f64> = all.iter().map(|s| s.sd_s / car_factor(line[1], s.car)).collect();
    let mut field: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for (s, a) in all.iter().zip(&allowed) {
        field.entry(&s.event).or_default().push(*a);
    }
    let field: BTreeMap<&str, f64> = field.into_iter().filter_map(|(e, v)| Some((e, median(&v)?))).collect();
    let drives = all.iter().enumerate().map(|(i, s)| ((s.event.clone(), s.driver.clone()),
        Steady { units: sure[i] / one, allowed_s: allowed[i], field_s: field[s.event.as_str()] })).collect();
    Some(Consistency { per_unit: line[1], drives })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slow_car_is_allowed_for() {
        // ten cars from quick to slow, each unit adding 15 % scatter; one driver in the slowest car is as steady as the quickest one's
        let mut v = vec![];
        for r in 1..=20 {
            for c in 0..10 {
                let car = c as f64 / 3.0 - 1.5;
                let steady = c == 9;
                v.push(Scatter { event: format!("2020-{r:02}"), driver: format!("d{c}"), team: Some(format!("t{c}")), laps: 40, car,
                    sd_s: 0.4 * (0.14 * if steady { -1.5 } else { car }).exp() * (1.0 + 0.01 * ((r * 7 + c * 3) % 5) as f64) });
            }
        }
        let c = consistency(&v).unwrap();
        assert!(c.per_unit > 0.05 && c.per_unit < 0.14, "{}", c.per_unit);
        let at = |d: &str| c.drives[&("2020-01".to_string(), d.to_string())];
        assert!(at("d9").units > at("d0").units && at("d9").allowed_s < at("d0").allowed_s);
        assert!((car_factor(0.14, 9.0) - car_factor(0.14, 3.0)).abs() < 1e-12);
    }
}
