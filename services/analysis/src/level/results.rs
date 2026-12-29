//! What results tell about drivers and cars: the finishing order, the gap at the flag and the qualifying order, every driver against
//! every other. Only the all-time rating hears them.
//!
//! - A result against another car counts the less the further the two cars were apart: far apart, the cars decide it.
//! - Places lost before the start make the race harder.
//! - An own mistake and a collision count part of a defeat; whatever was not the driver's doing counts nothing.
//! - Who beat the teammate is forgiven part of a loss: all of it against an equal or stronger teammate, the less the weaker the
//!   teammate is.
//! - A weekend can move a newcomer only so far, and every contest adds up to zero.

use std::collections::BTreeMap;

use nalgebra::DVector;

use super::{View, LAP, M, SCALE};
use crate::all_time::contests::{median, Contest, End, Entry};

/// What a result counts: against the field (shared by all other drivers), and each teammate on top.
const FIELD: f64 = 1.34;
const TEAMMATE: f64 = 0.105;
/// Points between two cars at which a result between them counts half.
const FAR_APART: f64 = 500.0;
/// Against a race: qualifying, a sprint.
const QUALIFYING: f64 = 0.99;
const SPRINT: f64 = 0.686;
/// The part of a defeat an own mistake and a collision count.
const OWN: f64 = 0.227;
const COLLISION: f64 = 0.127;
/// How much the gap at the flag adds to a win: against a teammate, against the others.
const GAP_TEAMMATE: f64 = 0.365;
const GAP_FIELD: f64 = 0.326;
/// Points a race is harder for one place lost before the start; more places count by their square root.
const BACK: f64 = 50.0;
/// The most a weekend can move a newcomer, and for how many races.
const NEWCOMER_LIMIT: f64 = 60.0;
/// The usual gap at the flag of the first three seasons, (field, teammates), in % of the race.
const FIRST_GAPS: (f64, f64) = (5.2, 2.4);
const NEWCOMER_RACES: usize = 5;
/// Qualifying counts with this many drivers in it.
const QUALIFIED: usize = 6;

/// The gaps at the flag between every two drivers, in % of the race: by time on the winner's lap, by whole laps when lapped. NaN
/// when not known (two drivers lapped equally often).
fn gaps(f: &[Entry]) -> M {
    let win = f.iter().filter_map(|x| x.laps).max().unwrap_or(0);
    let t0 = f.iter().filter(|x| x.laps == Some(win)).filter_map(|x| x.ms).filter(|t| *t > 0).min();
    let lapped = |x: &Entry| x.laps.is_some_and(|l| l > 0 && l < win);
    let g: Vec<f64> = f.iter().map(|x| match (x.laps, x.ms, t0) {
        (Some(l), _, _) if l > 0 && l < win => 100.0 * (win - l) as f64 / win as f64,
        (Some(l), Some(ms), Some(t0)) if l > 0 && ms > 0 => 100.0 * (ms - t0) as f64 / t0 as f64,
        _ => f64::NAN,
    }).collect();
    M::from_fn(f.len(), f.len(), |i, j| {
        let d = (g[i] - g[j]).abs();
        if lapped(&f[i]) && lapped(&f[j]) && d < 1e-9 { f64::NAN } else { d }
    })
}

/// What a result against another car counts, by how far the two cars were apart before it (on the scale of the levels).
fn between(a: f64, b: f64) -> f64 {
    1.0 / (1.0 + ((a - b) / (FAR_APART * SCALE)).powi(2))
}

fn same_car(a: &Entry, b: &Entry) -> bool {
    a.team == b.team && a.entrant == b.entrant
}

/// The usual gap of a season, (field, teammates): the median of the three seasons before; the first three seasons take a fixed start, so
/// that no later season says anything about an earlier one.
fn usual_gaps(contests: &[Contest], gaps: &[Option<M>]) -> BTreeMap<i64, (f64, f64)> {
    let mut by: BTreeMap<i64, (Vec<f64>, Vec<f64>)> = BTreeMap::new();
    for (c, g) in contests.iter().zip(gaps) {
        let to = by.entry(c.season).or_default();
        let Some(g) = g else { continue };
        for i in 0..c.field.len() {
            for j in i + 1..c.field.len() {
                if g[(i, j)].is_finite() {
                    if same_car(&c.field[i], &c.field[j]) { &mut to.1 } else { &mut to.0 }.push(g[(i, j)]);
                }
            }
        }
    }
    let first = by.keys().next().copied().unwrap_or(0);
    by.keys().map(|&y| {
        if y <= first + 2 {
            return (y, FIRST_GAPS);
        }
        let of = |mates: bool| median(by.range(y - 3..y).flat_map(|(_, v)| if mates { &v.1 } else { &v.0 }).copied().collect());
        (y, (of(false), of(true)))
    }).collect()
}

/// One comparison of the whole field: score 1 where row beat column, and how much the meeting counts. `plain`: the same without the
/// gaps at the flag.
struct Meeting {
    qualifying: bool,
    score: M,
    weight: M,
    plain: M,
}

impl Meeting {
    fn race(f: &[Entry], gap: Option<&M>, usual: (f64, f64)) -> Meeting {
        let ran = |i: usize| f[i].end == End::Ran;
        let lost = |i: usize| match f[i].end {
            End::Own => OWN,
            End::Collision => COLLISION,
            _ => 0.0,
        };
        let n = f.len();
        let weight = M::from_fn(n, n, |i, j| {
            let w = match (ran(i), ran(j)) {
                (true, true) => 1.0,
                (true, false) => lost(j),
                (false, true) => lost(i),
                (false, false) => 0.0,
            };
            if i == j { 0.0 } else { w * f[i].share * f[j].share }
        });
        let plain = M::from_fn(n, n, |i, j| match (ran(i), ran(j)) {
            (true, false) => 1.0,
            (false, true) => 0.0,
            _ => ahead(f[i].position, f[j].position),
        });
        let score = M::from_fn(n, n, |i, j| {
            let (s, mates) = (plain[(i, j)], same_car(&f[i], &f[j]));
            let x = gap.map_or(f64::NAN, |g| g[(i, j)] / if mates { usual.1 } else { usual.0 });
            // 0 a dead heat, 0.5 the usual gap, near 1 far more
            let size = if x.is_finite() { x / (1.0 + x) } else { 0.5 };
            if ran(i) && ran(j) { s + (s - 0.5) * if mates { GAP_TEAMMATE } else { GAP_FIELD } * (2.0 * size - 1.0) } else { s }
        });
        Meeting { qualifying: false, score, weight, plain }
    }

    /// Without a proper lap a driver is compared only with those already out.
    fn qualifying(f: &[Entry]) -> Meeting {
        let n = f.len();
        let apart = |a: &Entry, b: &Entry| !a.proper && b.part >= a.part;
        let weight = M::from_fn(n, n, |i, j| {
            let met = i != j && f[i].qualifying.is_some() && f[j].qualifying.is_some() && !apart(&f[i], &f[j]) && !apart(&f[j], &f[i]);
            f64::from(u8::from(met))
        });
        let score = M::from_fn(n, n, |i, j| ahead(f[i].qualifying.unwrap_or(0), f[j].qualifying.unwrap_or(0)));
        Meeting { qualifying: true, plain: score.clone(), score, weight }
    }

    fn counts(&self) -> f64 {
        if self.qualifying { QUALIFYING } else { 1.0 }
    }
}

fn ahead(a: i32, b: i32) -> f64 {
    match a.cmp(&b) {
        std::cmp::Ordering::Less => 1.0,
        std::cmp::Ordering::Equal => 0.5,
        std::cmp::Ordering::Greater => 0.0,
    }
}

/// The chance that row beats column.
fn chances(z: &DVector<f64>) -> M {
    M::from_fn(z.len(), z.len(), |i, j| 1.0 / (1.0 + (z[j] - z[i]).exp()))
}

/// Places lost before the start (a penalty, or a qualifying that did not count): from where the driver qualified, or was expected,
/// back to the start. Each makes the race harder.
fn harder(c: &Contest, z: &DVector<f64>) -> DVector<f64> {
    let n = c.field.len();
    DVector::from_fn(n, |i, _| {
        let x = &c.field[i];
        let start = if x.grid > 0 { x.grid } else if c.season >= 1996 { n as i32 + 1 } else { 0 };
        if c.sprint || start == 0 {
            return 0.0;
        }
        let place = x.qualifying.filter(|_| x.proper).map_or_else(
            || 0.5 + (0..n).map(|j| if z[j] > z[i] { 1.0 } else if z[j] == z[i] { 0.5 } else { 0.0 }).sum::<f64>(),
            f64::from,
        );
        BACK * SCALE * (f64::from(start) - place).max(0.0).sqrt()
    })
}

/// The results of every contest, and the usual gap of every season.
pub struct Judge {
    gaps: Vec<Option<M>>,
    usual: BTreeMap<i64, (f64, f64)>,
}

/// One contest's results: what each meeting counts, and what makes the race harder or a driver weaker in it.
pub struct Told {
    meetings: Vec<(Meeting, M)>,
    back: DVector<f64>,
    new: DVector<f64>,
}

impl Judge {
    pub fn new(contests: &[Contest]) -> Judge {
        let gaps: Vec<Option<M>> = contests.iter().map(|c| (!c.sprint).then(|| gaps(&c.field))).collect();
        Judge { usual: usual_gaps(contests, &gaps), gaps }
    }

    /// The meetings of contest `k`, sized by how it looked before.
    pub fn meetings(&self, k: usize, c: &Contest, v: &View) -> Told {
        let n = c.field.len();
        let mut meetings = vec![Meeting::race(&c.field, self.gaps[k].as_ref(), self.usual[&c.season])];
        if !c.sprint && c.field.iter().filter(|x| x.qualifying.is_some()).count() >= QUALIFIED {
            meetings.push(Meeting::qualifying(&c.field));
        }
        let sized = meetings.into_iter().map(|m| {
            let by = m.counts() * if c.sprint { SPRINT } else { 1.0 };
            let w = M::from_fn(n, n, |i, j| m.weight[(i, j)] * by * (FIELD / (n as f64 - 1.0).max(1.0) * between(v.car[i], v.car[j]) + TEAMMATE * v.mates[(i, j)]));
            (m, w)
        }).collect();
        Told { meetings: sized, back: harder(c, &v.together), new: v.new.clone() }
    }
}

impl Told {
    /// The pull of the results on the levels `l` (the race of every driver, then their one lap), and how sharp it is.
    pub fn add(&self, l: &DVector<f64>, g: &mut DVector<f64>, info: &mut M) {
        let n = self.new.len();
        for (m, w) in &self.meetings {
            let o = if m.qualifying { n } else { 0 };
            let z = l.rows(o, n).into_owned();
            let e = chances(&if m.qualifying { z - &self.new * LAP } else { z - &self.back - &self.new });
            for i in 0..n {
                for j in 0..n {
                    let h = w[(i, j)] * e[(i, j)] * (1.0 - e[(i, j)]);
                    g[o + i] += w[(i, j)] * (m.score[(i, j)] - e[(i, j)]);
                    info[(o + i, o + i)] += h;
                    info[(o + i, o + j)] -= h;
                }
            }
        }
    }

    /// The change of every driver after the limit for newcomers and the teammate rule. `raw`: what the contest made of them;
    /// `races`: how many each had before.
    pub fn rules(&self, v: &View, raw: &[f64], races: &[usize]) -> Vec<f64> {
        let most = NEWCOMER_LIMIT * SCALE;
        let limited: Vec<f64> = raw.iter().zip(races).map(|(&x, &n)| if n < NEWCOMER_RACES { most * (x / most).tanh() } else { x }).collect();
        settle(&limited, &self.meetings.iter().map(|m| &m.0).collect::<Vec<_>>(), &v.mates, &forgiven(&v.mates, &v.driver))
    }
}

/// The part of a loss that is taken away from a driver who beat the teammate: the less likely that win was, the more (even or less:
/// all, 90 %: a fifth).
fn forgiven(mates: &M, driver: &[f64]) -> Vec<f64> {
    let n = driver.len();
    (0..n).map(|i| {
        let others: Vec<usize> = (0..n).filter(|&j| j != i && mates[(i, j)] > 0.0).collect();
        let win = if others.is_empty() { 0.5 } else { others.iter().map(|&j| 1.0 / (1.0 + (driver[j] - driver[i]).exp())).sum::<f64>() / others.len() as f64 };
        (2.0 * (1.0 - win)).min(1.0)
    }).collect()
}

/// The teammate rule, on the whole contest: who beat the teammate (race and qualifying together) and is still below zero is forgiven
/// that part. Gains are then sized to equal the losses, so a contest adds up to zero.
fn settle(change: &[f64], meetings: &[&Meeting], mates: &M, forgiven: &[f64]) -> Vec<f64> {
    let n = change.len();
    let out: Vec<f64> = (0..n).map(|i| {
        let (mut met, mut won) = (0.0, 0.0);
        for m in meetings {
            for j in (0..n).filter(|&j| mates[(i, j)] > 0.0) {
                met += m.weight[(i, j)] * m.counts();
                won += m.weight[(i, j)] * m.counts() * m.plain[(i, j)];
            }
        }
        if met > 0.0 && won > 0.5 * met + 1e-12 { change[i] + forgiven[i] * (-change[i]).max(0.0) } else { change[i] }
    }).collect();
    let up: f64 = out.iter().filter(|x| **x > 0.0).sum();
    let down: f64 = -out.iter().filter(|x| **x < 0.0).sum::<f64>();
    if up > 0.0 && down > 0.0 {
        out.iter().map(|&x| if x > 0.0 { x * down / up } else { x }).collect()
    } else {
        let mean = out.iter().sum::<f64>() / n as f64;
        out.iter().map(|x| x - mean).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One race in the order given; the first letter is the car.
    fn race(order: &[&str]) -> (Meeting, M) {
        let f: Vec<Entry> = order.iter().enumerate().map(|(i, d)| Entry {
            driver: d.to_string(), team: d[..1].to_string(), entrant: String::new(), position: i as i32 + 1, end: End::Ran, grid: 0, laps: None, ms: None,
            qualifying: None, part: 1, proper: true, share: 1.0,
        }).collect();
        let mates = M::from_fn(f.len(), f.len(), |i, j| f64::from(u8::from(same_car(&f[i], &f[j]))));
        (Meeting::race(&f, None, (1.0, 1.0)), mates)
    }

    #[test]
    fn a_loss_counts_the_more_the_surer_the_win_over_the_teammate_was() {
        let (_, mates) = race(&["B1", "D1", "C1", "C2"]);
        let part = |own: f64| forgiven(&mates, &[0.0, 0.0, own, 0.0])[2];
        assert_eq!(part(0.0), 1.0, "an even teammate");
        assert_eq!(part(-1.0), 1.0, "a stronger one");
        assert!((part(3f64.ln()) - 0.5).abs() < 1e-12, "a win three times in four");
        assert!((part(9f64.ln()) - 0.2).abs() < 1e-12, "nine times in ten");
    }

    #[test]
    fn who_beat_the_teammate_is_forgiven_and_the_contest_still_adds_up_to_zero() {
        let (r, mates) = race(&["B1", "C1", "D1", "C2"]);
        let out = settle(&[0.3, -0.2, -0.05, -0.05], &[&r], &mates, &[1.0; 4]);
        assert_eq!(out[1], 0.0);
        assert!(out.iter().sum::<f64>().abs() < 1e-12 && out[0] > 0.0);
    }

    #[test]
    fn whoever_the_teammate_beat_goes_up_or_down_as_earned() {
        let (r, mates) = race(&["B1", "C1", "D1", "C2"]);
        assert_eq!(settle(&[0.2, 0.0, 0.0, -0.2], &[&r], &mates, &[1.0; 4])[3], -0.2);
    }

    #[test]
    fn a_result_counts_the_less_the_further_the_cars_are_apart() {
        assert_eq!(between(0.3, 0.3), 1.0, "equal cars");
        let far = FAR_APART * SCALE;
        assert!((between(0.0, far) - 0.5).abs() < 1e-12 && (between(far, 0.0) - 0.5).abs() < 1e-12, "the same for both");
        assert!(between(0.0, 0.1 * far) > 0.98);
    }

    #[test]
    fn the_gap_at_the_flag_is_measured_in_time_on_the_same_lap_and_in_laps_otherwise() {
        let entry = |laps: i32, ms: Option<i64>| Entry { driver: String::new(), team: String::new(), entrant: String::new(), position: 1, end: End::Ran, grid: 0,
            laps: Some(laps), ms, qualifying: None, part: 1, proper: true, share: 1.0 };
        let g = gaps(&[entry(50, Some(100_000)), entry(50, Some(101_000)), entry(49, None), entry(49, None)]);
        assert!((g[(0, 1)] - 1.0).abs() < 1e-12 && (g[(0, 2)] - 2.0).abs() < 1e-12);
        assert!(g[(2, 3)].is_nan(), "both a lap down: the gap was not recorded");
    }
}
