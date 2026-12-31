//! How far a race's winner was ahead in pure pace. Every lap is compared with the middle of the field on the same lap, so that fuel and
//! the track count for nobody. Left out: the first lap, laps on which the whole field was slowed and the lap after them, and a car's laps
//! into and out of the pits. What remains is each driver's average over the race.

use crate::all_time::contests::median;
use crate::win_chance::races::Race;

/// A lap this far (%) from the middle of the field is a spin, damage or a fault in the timing, not pace.
const LOST: f64 = 7.0;
/// Laps that must remain, and the share of them a driver must have driven to be compared.
const LAPS: usize = 15;
const SHARE: f64 = 0.5;
/// A masterclass: ahead of the next driver by this much over the whole race (s): about one stop in the pits.
const CLEAR_S: f64 = 20.0;
/// Laps on each side that the line of a race averages, and the lead (% of a lap) at which it is full.
const AROUND: usize = 4;
const FULL: f64 = 1.5;

pub struct Pace {
    laps: usize,
    /// The winner ahead of the next driver, and of the quicker teammate, s a lap; below 0 behind.
    pub ahead: f64,
    pub teammate: Option<f64>,
    /// Laps on which the winner was the quickest of all, of those compared.
    pub quickest: usize,
    pub compared: usize,
    /// Ahead of the next driver in the last third of the laps, s a lap.
    pub ahead_late: Option<f64>,
    /// After every lap, how far ahead of the next driver around it: 1 is [`FULL`] or more.
    pub line: Vec<f64>,
}

impl Pace {
    pub fn masterclass(&self) -> bool {
        self.ahead * self.laps as f64 >= CLEAR_S && self.ahead_late.is_some_and(|a| a > 0.0)
    }
}

fn mean(v: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = v.fold((0.0, 0), |(s, n), x| (s + x, n + 1));
    (n > 0).then(|| sum / n as f64)
}

/// `slow`: the laps the whole field was slowed on. Nothing when too few laps can be compared.
pub fn of(race: &Race, slow: &[i32]) -> Option<Pace> {
    let w = race.winner()?;
    let calm = |k: usize| k > 1 && !slow.contains(&(k as i32)) && !slow.contains(&(k as i32 - 1));
    // per lap: every car's distance to the middle of the field, %
    let mut middles = vec![];
    let laps: Vec<Vec<Option<f64>>> = (0..=race.laps).map(|k| {
        let times: Vec<Option<f64>> = race.cars.iter().map(|c| c.lap(k).filter(|t| calm(k) && *t > 0.0 && !c.stops.contains(&k) && !c.stops.contains(&(k - 1)))).collect();
        if times.iter().flatten().count() < 3 {
            return vec![None; race.cars.len()];
        }
        let middle = median(times.iter().flatten().copied().collect());
        middles.push(middle);
        times.into_iter().map(|t| t.map(|t| (t / middle - 1.0) * 100.0).filter(|x| x.abs() < LOST)).collect()
    }).collect();
    let counted: Vec<usize> = (0..=race.laps).filter(|k| laps[*k].iter().any(Option::is_some)).collect();
    if counted.len() < LAPS {
        return None;
    }
    let second = median(middles) / 100.0;
    // a driver's average over some of the laps, once enough of them were driven
    let over = |c: usize, of: &[usize], share: f64| {
        let v: Vec<f64> = of.iter().filter_map(|k| laps[*k][c]).collect();
        (v.len() as f64 >= share * of.len() as f64).then(|| mean(v.into_iter())).flatten()
    };
    let whole: Vec<Option<f64>> = (0..race.cars.len()).map(|c| over(c, &counted, SHARE)).collect();
    let mine = whole[w]?;
    let mut others: Vec<(f64, usize)> = whole.iter().enumerate().filter(|(c, _)| *c != w).filter_map(|(c, x)| Some(((*x)?, c))).collect();
    others.sort_by(|a, b| a.0.total_cmp(&b.0));
    let ahead = (others.first()?.0 - mine) * second;
    let teammate = others.iter().find(|o| race.cars[o.1].team == race.cars[w].team).map(|o| (o.0 - mine) * second);
    let driven: Vec<usize> = counted.iter().copied().filter(|k| laps[*k][w].is_some()).collect();
    let quickest = driven.iter().filter(|k| laps[**k].iter().flatten().all(|x| laps[**k][w].is_some_and(|m| m <= *x))).count();
    // the next driver of the whole race, or the next after it once that one was out
    let late = &counted[counted.len() * 2 / 3..];
    let ahead_late = over(w, late, SHARE).and_then(|m| others.iter().find_map(|o| over(o.1, late, SHARE)).map(|o| (o - m) * second));
    let mut line = vec![];
    for k in 0..=race.laps {
        let near: Vec<usize> = counted.iter().copied().filter(|j| j.abs_diff(k) <= AROUND).collect();
        let lead = over(w, &near, SHARE).and_then(|m| others.iter().filter_map(|o| over(o.1, &near, SHARE)).reduce(f64::min).map(|o| (o - m) / FULL));
        // behind a safety car the lead of the laps before stands
        line.push(lead.or(line.last().copied()).unwrap_or(0.0));
    }
    Some(Pace { laps: race.laps, ahead, teammate, quickest, compared: driven.len(), ahead_late, line })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win_chance::races::Car;

    /// Four cars over `n` laps at a constant pace each, the first the winner.
    fn race(paces: [f64; 4], n: usize) -> Race {
        let cars = paces.iter().enumerate().map(|(i, p)| Car { team: ["x", "y", "x", "z"][i].into(), finish: Some(i as i32 + 1), crossed: (1..=n).map(|k| Some(p * k as f64)).collect(), ..Default::default() }).collect();
        Race { laps: n, scheduled: n, cars, ..Default::default() }
    }

    #[test]
    fn a_winner_clear_of_everyone_to_the_end_is_a_masterclass() {
        let p = of(&race([90.0, 90.5, 90.6, 91.0], 60), &[]).unwrap();
        assert!((p.ahead - 0.5).abs() < 0.01 && (p.teammate.unwrap() - 0.6).abs() < 0.01);
        assert_eq!((p.quickest, p.compared), (59, 59));
        assert!(p.masterclass());
        // three tenths a lap are 18 s over the race
        assert!(!of(&race([90.0, 90.3, 90.6, 91.0], 60), &[]).unwrap().masterclass());
    }

    #[test]
    fn a_winner_who_eases_off_and_is_caught_is_none() {
        let mut r = race([89.0, 90.0, 90.6, 91.0], 60);
        for k in 40..=60 {
            r.cars[0].crossed[k - 1] = Some(39.0 * 89.0 + (k - 39) as f64 * 90.2);
        }
        let p = of(&r, &[]).unwrap();
        assert!(p.ahead * 60.0 > CLEAR_S && !p.masterclass());
    }

    #[test]
    fn stops_and_slow_laps_do_not_count() {
        let mut r = race([90.0, 90.5, 90.6, 91.0], 60);
        r.cars[0].stops = vec![20];
        let p = of(&r, &[30, 31]).unwrap();
        // the first lap, two slow ones with the one after, and the laps into and out of the pits
        assert_eq!(p.compared, 60 - 1 - 3 - 2);
        assert!(of(&race([90.0, 90.5, 90.6, 91.0], 12), &[]).is_none());
    }
}
