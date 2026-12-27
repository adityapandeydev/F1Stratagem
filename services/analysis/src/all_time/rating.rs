//! The rating itself: every driver and every car has a level with its uncertainty, and each race moves them.

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};

use super::contests::{median, Contest, End, Entry};

/// 400 points more than the other: ten wins to one.
const SCALE: f64 = std::f64::consts::LN_10 / 400.0;
/// The average driver on the grid.
pub const AVERAGE: f64 = 1500.0;

/// A new driver is expected to settle at the average, and how unsure that is (SD). A car's start against the average, and how unsure it is.
const NEW_DRIVER_SD: f64 = 131.3378091860305;
const NEW_CAR: f64 = -153.597838859887;
const NEW_CAR_SD: f64 = 196.87187162690927;
/// What a new driver still has to learn: points weaker at the debut, and the races after which about a third of it is left.
const TO_LEARN: f64 = 200.0;
const LEARNING: f64 = 30.0;
/// How far a level may move by itself: a driver from race to race and over a winter, a car from race to race (SD).
const DRIVER_RACE: f64 = 9.409314706865132;
const DRIVER_WINTER: f64 = 59.22265842348063;
const CAR_RACE: f64 = 20.0;
/// The part of a car's level that stays over a winter.
const CAR_WINTER: f64 = 0.8171646526064602;
/// What a result counts: against the field (shared by all other drivers), and each teammate on top.
const FIELD: f64 = 6.452529760258585;
const TEAMMATE: f64 = 0.2994269425464342;
/// Points between two cars at which a result between them counts half: far apart, the cars decide it and it says little about the drivers.
const CARS_APART: f64 = 1000.0;
/// Against a race: qualifying, a sprint.
const QUALIFYING: f64 = 0.6823410812663451;
const SPRINT: f64 = 0.6858308218343915;
/// The part of a defeat an own mistake and a collision count.
const OWN: f64 = 0.227;
const COLLISION: f64 = 0.127;
/// How much the gap at the flag adds to a win: against a teammate, against the others.
const GAP_TEAMMATE: f64 = 0.3647272065983189;
const GAP_FIELD: f64 = 0.3257734644446548;
/// Points a race is harder for one place lost before the start; more places count by their square root.
const BACK: f64 = 50.0;
/// The most a weekend can move a newcomer, and for how many races.
const NEWCOMER_LIMIT: f64 = 60.0;
const NEWCOMER_RACES: usize = 5;
/// Seasons away after which a driver is no longer followed from race to race.
const AWAY: i64 = 3;
/// Steps to the solution of a race.
const STEPS: usize = 5;

type M = DMatrix<f64>;

/// Where a change came from. The parts add up to the change.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Parts {
    pub race_teammate: f64,
    pub race_field: f64,
    pub gap_teammate: f64,
    pub gap_field: f64,
    pub qualifying_teammate: f64,
    pub qualifying_field: f64,
    pub newcomer: f64,
    pub teammate_rule: f64,
}

impl Parts {
    #[cfg(test)]
    pub fn sum(&self) -> f64 {
        self.race_teammate + self.race_field + self.gap_teammate + self.gap_field + self.qualifying_teammate + self.qualifying_field + self.newcomer
            + self.teammate_rule
    }
}

/// A driver after one contest.
#[derive(Debug, Clone)]
pub struct Change {
    /// Index of the contest.
    pub contest: usize,
    pub driver: String,
    pub team: String,
    pub end: End,
    /// The level driven at right now: without what a new driver has still to learn.
    pub rating: f64,
    /// Points a new driver has still to learn.
    pub to_learn: f64,
    /// How unsure the rating is (SD).
    pub sd: f64,
    pub change: f64,
    pub parts: Parts,
}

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
    1.0 / (1.0 + ((a - b) / (CARS_APART * SCALE)).powi(2))
}

fn same_car(a: &Entry, b: &Entry) -> bool {
    a.team == b.team && a.entrant == b.entrant
}

/// The usual gap of a season, (field, teammates): the median of the three seasons before; the first three seasons share theirs.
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
        let span = if y > first + 2 { y - 3..=y - 1 } else { first..=first + 2 };
        let of = |mates: bool| median(by.range(span.clone()).flat_map(|(_, v)| if mates { &v.1 } else { &v.0 }).copied().collect());
        (y, (of(false), of(true)))
    }).collect()
}

/// One comparison of the whole field: score 1 where row beat column, and how much the meeting counts. `plain`: the same without
/// the gaps at the flag.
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

/// Points a new driver still lacks after so many races.
fn to_learn(races: usize) -> f64 {
    TO_LEARN * (-(races as f64) / LEARNING).exp()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Id {
    Driver(usize),
    Car(usize),
}

/// The levels followed now, with everything known about how they move together.
struct State {
    ids: Vec<Id>,
    at: HashMap<Id, usize>,
    level: DVector<f64>,
    var: M,
}

impl State {
    fn keep(&mut self, stays: impl Fn(Id) -> bool) {
        let k: Vec<usize> = (0..self.ids.len()).filter(|&i| stays(self.ids[i])).collect();
        self.level = DVector::from_fn(k.len(), |i, _| self.level[k[i]]);
        self.var = M::from_fn(k.len(), k.len(), |i, j| self.var[(k[i], k[j])]);
        self.ids = k.iter().map(|&i| self.ids[i]).collect();
        self.at = self.ids.iter().enumerate().map(|(i, x)| (*x, i)).collect();
    }

    fn add(&mut self, new: &[(Id, f64, f64)]) {
        let (a, n) = (self.ids.len(), self.ids.len() + new.len());
        self.level = self.level.clone().resize_vertically(n, 0.0);
        self.var = std::mem::replace(&mut self.var, M::zeros(0, 0)).resize(n, n, 0.0);
        for (k, &(id, level, var)) in new.iter().enumerate() {
            self.at.insert(id, a + k);
            self.ids.push(id);
            self.level[a + k] = level;
            self.var[(a + k, a + k)] = var;
        }
    }

    fn drift(&mut self, by: impl Fn(Id) -> f64) {
        for (i, &x) in self.ids.iter().enumerate() {
            self.var[(i, i)] += (by(x) * SCALE).powi(2);
        }
    }
}

fn number<K: Clone + Eq + std::hash::Hash>(all: &mut HashMap<K, usize>, k: K) -> usize {
    let n = all.len();
    *all.entry(k).or_insert(n)
}

/// Rates every contest in turn. A contest only uses what was known before it, so a later one never changes an earlier rating.
pub fn rate(contests: &[Contest]) -> Result<Vec<Change>> {
    let gaps: Vec<Option<M>> = contests.iter().map(|c| (!c.sprint).then(|| gaps(&c.field))).collect();
    let usual = usual_gaps(contests, &gaps);
    let (mut drivers, mut cars) = (HashMap::new(), HashMap::new());
    let mut s = State { ids: vec![], at: HashMap::new(), level: DVector::zeros(0), var: M::zeros(0, 0) };
    // every driver's level and variance after the last contest; when each driver and car was last there; races; this season's starts
    let mut left: BTreeMap<usize, (f64, f64)> = BTreeMap::new();
    let mut last: HashMap<Id, i64> = HashMap::new();
    let mut races: HashMap<usize, usize> = HashMap::new();
    let mut starts: BTreeMap<usize, f64> = BTreeMap::new();
    // who raced in the first season followed: how long before is not known, so nobody there is new
    let first = contests.first().map(|c| c.season);
    let settled: HashSet<&str> = contests.iter().take_while(|c| Some(c.season) == first).flat_map(|c| c.field.iter().map(|x| x.driver.as_str())).collect();
    let mut year = None;
    let mut out = Vec::new();
    for (k, c) in contests.iter().enumerate() {
        if year != Some(c.season) {
            if year.is_some() {
                s.keep(|x| matches!(x, Id::Car(_)) || c.season - last[&x] <= AWAY);
                let stay: Vec<f64> = s.ids.iter().map(|x| if matches!(x, Id::Car(_)) { CAR_WINTER } else { 1.0 }).collect();
                for i in 0..stay.len() {
                    s.level[i] *= stay[i];
                    for j in 0..stay.len() {
                        s.var[(i, j)] *= stay[i] * stay[j];
                    }
                }
                s.drift(|x| if matches!(x, Id::Car(_)) { NEW_CAR_SD * (1.0 - CAR_WINTER * CAR_WINTER).sqrt() } else { DRIVER_WINTER });
                s.keep(|x| matches!(x, Id::Driver(_)) || c.season - last[&x] <= 1);
                // the grid's average goes back to where it was: every driver moves by the same amount
                let by = -starts.iter().map(|(d, n)| left[d].0 * n).sum::<f64>() / starts.values().sum::<f64>();
                for (i, x) in s.ids.iter().enumerate() {
                    if matches!(x, Id::Driver(_)) {
                        s.level[i] += by;
                    }
                }
                left.values_mut().for_each(|v| v.0 += by);
            }
            year = Some(c.season);
            starts.clear();
        }
        s.drift(|x| if matches!(x, Id::Car(_)) { CAR_RACE } else { DRIVER_RACE });
        let n = c.field.len();
        let who: Vec<usize> = c.field.iter().map(|x| number(&mut drivers, x.driver.clone())).collect();
        let car: Vec<usize> = c.field.iter().map(|x| number(&mut cars, (x.team.clone(), x.entrant.clone()))).collect();
        let mut new: Vec<(Id, f64, f64)> = Vec::new();
        for &d in &who {
            *starts.entry(d).or_default() += 1.0;
            if !s.at.contains_key(&Id::Driver(d)) {
                let (level, var) = left.get(&d).copied().unwrap_or((0.0, (NEW_DRIVER_SD * SCALE).powi(2)));
                new.push((Id::Driver(d), level, var));
            }
        }
        for &x in &car {
            if !s.at.contains_key(&Id::Car(x)) && !new.iter().any(|y| y.0 == Id::Car(x)) {
                new.push((Id::Car(x), NEW_CAR * SCALE, (NEW_CAR_SD * SCALE).powi(2)));
            }
        }
        s.add(&new);
        let di: Vec<usize> = who.iter().map(|&d| s.at[&Id::Driver(d)]).collect();
        let ci: Vec<usize> = car.iter().map(|&x| s.at[&Id::Car(x)]).collect();
        let together = |level: &DVector<f64>| DVector::from_fn(n, |i, _| level[di[i]] + level[ci[i]]);
        let before = s.level.clone();
        let z0 = together(&before);
        let back = harder(c, &z0);
        let lacks = |i: usize, races: usize| if settled.contains(c.field[i].driver.as_str()) { 0.0 } else { to_learn(races) };
        let new = DVector::from_fn(n, |i, _| lacks(i, races.get(&who[i]).copied().unwrap_or(0)) * SCALE);
        let race = Meeting::race(&c.field, gaps[k].as_ref(), usual[&c.season]);
        let mut meetings = vec![race];
        if !c.sprint && c.field.iter().filter(|x| x.qualifying.is_some()).count() >= 6 {
            meetings.push(Meeting::qualifying(&c.field));
        }
        let mates = M::from_fn(n, n, |i, j| f64::from(u8::from(car[i] == car[j])));
        // what every meeting counts in points
        let size: Vec<M> = meetings.iter().map(|m| {
            let by = m.counts() * if c.sprint { SPRINT } else { 1.0 };
            M::from_fn(n, n, |i, j| m.weight[(i, j)] * by * (FIELD / (n as f64 - 1.0).max(1.0) * between(before[ci[i]], before[ci[j]]) + TEAMMATE * mates[(i, j)]))
        }).collect();
        let expected = |m: &Meeting, z: &DVector<f64>| chances(&if m.qualifying { z - &new } else { z - &back - &new });

        // the levels that explain this contest best, given what was known before it
        let pa = M::from_fn(s.ids.len(), n, |i, j| s.var[(i, di[j])] + s.var[(i, ci[j])]);
        let apa = M::from_fn(n, n, |i, j| pa[(di[i], j)] + pa[(ci[i], j)]);
        let mut level = before.clone();
        let mut info = M::zeros(n, n);
        for _ in 0..STEPS {
            let z = together(&level);
            let mut g = DVector::zeros(n);
            info.fill(0.0);
            for (m, w) in meetings.iter().zip(&size) {
                let e = expected(m, &z);
                for i in 0..n {
                    for j in 0..n {
                        let h = w[(i, j)] * e[(i, j)] * (1.0 - e[(i, j)]);
                        g[i] += w[(i, j)] * (m.score[(i, j)] - e[(i, j)]);
                        info[(i, i)] += h;
                        info[(i, j)] -= h;
                    }
                }
            }
            let x = (M::identity(n, n) + &info * &apa).lu().solve(&(g + &info * (z - &z0))).with_context(|| format!("rating {}", c.event))?;
            level = &before + &pa * x;
        }

        // where each driver's change came from
        let z = together(&level);
        let mut parts = vec![Parts::default(); n];
        for (m, w) in meetings.iter().zip(&size) {
            let e = expected(m, &z);
            for j in 0..n {
                let (mut plain, mut gap) = ([0.0; 2], [0.0; 2]);
                for o in 0..n {
                    let (t, p) = (usize::from(mates[(j, o)] == 0.0), w[(j, o)] * (m.plain[(j, o)] - e[(j, o)]));
                    plain[t] += p;
                    gap[t] += w[(j, o)] * (m.score[(j, o)] - e[(j, o)]) - p;
                }
                for (i, x) in parts.iter_mut().enumerate() {
                    let by = pa[(di[i], j)] / SCALE;
                    if m.qualifying {
                        x.qualifying_teammate += by * plain[0];
                        x.qualifying_field += by * plain[1];
                    } else {
                        x.race_teammate += by * plain[0];
                        x.race_field += by * plain[1];
                        x.gap_teammate += by * gap[0];
                        x.gap_field += by * gap[1];
                    }
                }
            }
        }

        let raw: Vec<f64> = di.iter().map(|&i| level[i] - before[i]).collect();
        let limited: Vec<f64> = raw.iter().zip(&who).map(|(&x, d)| {
            let most = NEWCOMER_LIMIT * SCALE;
            if races.get(d).copied().unwrap_or(0) < NEWCOMER_RACES { most * (x / most).tanh() } else { x }
        }).collect();
        let forgiven = forgiven(&meetings[0], &mates, &di.iter().map(|&i| before[i]).collect::<Vec<_>>(), &new, &DVector::from_fn(n, |i, _| before[ci[i]] - back[i]));
        let change = settle(&limited, &meetings, &mates, &forgiven);
        // only those who took part move
        let fitted = std::mem::replace(&mut level, before.clone());
        for i in 0..n {
            level[ci[i]] = fitted[ci[i]];
            level[di[i]] = before[di[i]] + change[i];
            parts[i].newcomer = (limited[i] - raw[i]) / SCALE;
            parts[i].teammate_rule = (change[i] - limited[i]) / SCALE;
        }
        let x = (M::identity(n, n) + &info * &apa).lu().solve(&(&info * pa.transpose())).with_context(|| format!("rating {}", c.event))?;
        let var = &s.var - &pa * x;
        s.var = (&var + var.transpose()) / 2.0;
        s.level = level;
        for i in 0..n {
            let (l, v) = (s.level[di[i]], s.var[(di[i], di[i])]);
            left.insert(who[i], (l, v));
            last.insert(Id::Driver(who[i]), c.season);
            last.insert(Id::Car(car[i]), c.season);
            let driven = races.entry(who[i]).or_default();
            *driven += usize::from(!c.sprint);
            let (x, to_learn) = (&c.field[i], lacks(i, *driven));
            out.push(Change { contest: k, driver: x.driver.clone(), team: x.team.clone(), end: x.end, rating: AVERAGE + l / SCALE - to_learn, to_learn,
                sd: v.sqrt() / SCALE, change: change[i] / SCALE, parts: parts[i] });
        }
    }
    Ok(out)
}

/// The part of a loss that is taken away from a driver who beat the teammate: all of it when the driver finished at least where the
/// car would have with an average driver; otherwise the less likely that win was, the more (even or less: all, 90 %: a fifth). `new`:
/// what the drivers lack for being new, which counts for where the car belongs and not for the win over the teammate.
fn forgiven(race: &Meeting, mates: &M, driver: &[f64], new: &DVector<f64>, car: &DVector<f64>) -> Vec<f64> {
    let n = driver.len();
    (0..n).map(|i| {
        let others: Vec<usize> = (0..n).filter(|&j| j != i && mates[(i, j)] > 0.0).collect();
        let win = if others.is_empty() { 0.5 } else { others.iter().map(|&j| 1.0 / (1.0 + (driver[j] - driver[i]).exp())).sum::<f64>() / others.len() as f64 };
        let (mut met, mut above) = (0.0, 0.0);
        for j in (0..n).filter(|&j| mates[(i, j)] == 0.0) {
            met += race.weight[(i, j)];
            above += race.weight[(i, j)] * (race.plain[(i, j)] - 1.0 / (1.0 + (driver[j] - new[j] + car[j] - car[i]).exp()));
        }
        if met > 0.0 && above >= 0.0 { 1.0 } else { (2.0 * (1.0 - win)).min(1.0) }
    }).collect()
}

/// The teammate rule, on the whole contest: who beat the teammate (race and qualifying together) and is still below zero is forgiven
/// that part. Gains are then sized to equal the losses, so a contest adds up to zero.
fn settle(change: &[f64], meetings: &[Meeting], mates: &M, forgiven: &[f64]) -> Vec<f64> {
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
    fn who_beat_the_teammate_and_brought_the_car_where_it_belongs_loses_nothing() {
        // equal cars; C1 is far better than an average driver, so more was expected of him than of the car
        let (r, mates) = race(&["B1", "C1", "D1", "C2"]);
        let part = forgiven(&r, &mates, &[0.0, 3.0, 0.0, 0.0], &DVector::zeros(4), &DVector::zeros(4));
        assert_eq!(part[1], 1.0, "one of the two others beaten: what the car was worth");
        let out = settle(&[0.3, -0.2, -0.05, -0.05], &[r], &mates, &part);
        assert_eq!(out[1], 0.0);
        assert!(out.iter().sum::<f64>().abs() < 1e-12 && out[0] > 0.0);
    }

    #[test]
    fn below_the_car_the_loss_counts_the_more_the_surer_the_win_over_the_teammate_was() {
        let (r, mates) = race(&["B1", "D1", "C1", "C2"]);
        let part = |own: f64| forgiven(&r, &mates, &[0.0, 0.0, own, 0.0], &DVector::zeros(4), &DVector::zeros(4))[2];
        assert_eq!(part(0.0), 1.0, "an even teammate");
        assert!((part(3f64.ln()) - 0.5).abs() < 1e-12, "a win three times in four");
        assert!((part(9f64.ln()) - 0.2).abs() < 1e-12, "nine times in ten");
    }

    #[test]
    fn a_car_beaten_by_a_newcomer_did_not_finish_where_it_belongs() {
        let (r, mates) = race(&["B1", "C1", "D1", "C2"]);
        let part = |new: f64| forgiven(&r, &mates, &[0.0, 3.0, 0.0, 0.0], &DVector::from_vec(vec![new, 0.0, 0.0, 0.0]), &DVector::zeros(4))[1];
        assert!(part(0.0) == 1.0 && part(1.0) < 1.0);
    }

    #[test]
    fn whoever_the_teammate_beat_goes_up_or_down_as_earned() {
        let (r, mates) = race(&["B1", "C1", "D1", "C2"]);
        let out = settle(&[0.2, 0.0, 0.0, -0.2], &[r], &mates, &[1.0; 4]);
        assert_eq!(out[3], -0.2);
    }

    #[test]
    fn a_result_counts_the_less_the_further_the_cars_are_apart() {
        assert_eq!(between(0.3, 0.3), 1.0, "equal cars");
        assert!((between(0.0, 1000.0 * SCALE) - 0.5).abs() < 1e-12 && (between(1000.0 * SCALE, 0.0) - 0.5).abs() < 1e-12, "the same for both");
        assert!(between(0.0, 100.0 * SCALE) > 0.99);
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
