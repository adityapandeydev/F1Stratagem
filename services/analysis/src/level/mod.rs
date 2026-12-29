//! Drivers and cars solved together: every driver and every car has a level, and each Grand Prix moves them all at once. What is seen
//! of a driver is driver and car together; teammates share the car, and drivers who change teams tie the cars to each other.
//!
//! Levels are in points: 400 more is ten wins to one in the race. A driver has a lasting race level and the form they are in, an extra on
//! one lap, a part for the rain, and a part for how they get on with their team's car, which starts again in another team. A car has a
//! race level and an extra on one lap. Everything not yet known has a spread, and what a weekend moves follows from how sure each level is.
//!
//! The level driven at is lasting + form. Form fades back to 0, slowly within a season and by half over a winter. A driver who has been off
//! their usual level and keeps moving back towards it gets there sooner: a part of the way is added to the lasting level ([`Usual`]).
//!
//! One calculation, two uses:
//! - the driver skill of the whole site ([`skill`]) hears speeds only ([`speeds`]);
//! - the all-time rating ([`crate::all_time`]) hears results as well ([`results`]).
//!
//! It goes season by season. A weekend only uses what was known before it, so a later one never changes an earlier figure.
//! [`course`] looks back within one season: every race with everything up to the season's end. [`look_back`] is the other view: every
//! driver from their whole career.

pub mod course;
pub mod results;
pub mod skill;
pub mod speeds;

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};

use crate::all_time::contests::Contest;
use crate::normals::Normals;
use results::{Judge, Told};
use speeds::Heard;

pub type M = DMatrix<f64>;

/// 400 points more than the other: ten wins to one.
pub const SCALE: f64 = std::f64::consts::LN_10 / 400.0;

/// How unsure it is where a new driver will settle: at the average, give or take this (SD). A new car's start against the average.
pub const NEW_DRIVER_SD: f64 = 131.0;
/// What one usual gap is worth in the race.
pub(crate) const RACE_WORTH: f64 = speeds::POINTS[1];
const NEW_CAR: f64 = -154.0;
/// How far apart cars are taken to be before they race (SD), the same in every season: how fast a car is shows in its own races only.
pub(crate) const CARS_APART: f64 = 257.0;
/// What a new driver still has to learn: points weaker at the debut, and the races after which about a third of it is left.
const TO_LEARN: f64 = 200.0;
const LEARNING: f64 = 30.0;
/// Seasons away after which a driver is no longer followed from race to race.
const AWAY: i64 = 3;
/// A season as long as this moves the levels by the figures given per race; a longer one by less in each.
const SEASON: f64 = 16.0;
/// How far a car moves from race to race (SD), its race level and its one-lap extra.
const CAR_RACE: f64 = 45.0;
const CAR_LAP_RACE: f64 = 45.7;
/// The part of a car's level that stays over a winter.
const CAR_WINTER: f64 = 0.8;
/// One lap: a level counts this much more than in the race; how far apart the extras of drivers and of cars are (SD).
pub const LAP: f64 = 1.4;
pub const DRIVER_LAP_SD: f64 = 55.0;
const CAR_LAP_SD: f64 = 200.0;
/// In the rain: how far apart drivers' rain parts are (SD), and what a car's lead and a driver's level still count.
const RAIN_SD: f64 = 50.0;
const RAIN_CAR: f64 = 0.55;
pub const RAIN_DRIVER: f64 = 0.7;
/// What one lap and the rain count of a driver as a whole.
pub const ONE_LAP_SHARE: f64 = 0.405;
pub const RAIN_SHARE: f64 = 0.148;
/// The part of a driver's form that stays from race to race and over a winter.
const FORM_RACE: f64 = 0.995;
const FORM_WINTER: f64 = 0.5;
/// The way back to the usual level: the part of the distance added after a race, from this many races on; the usual level is the average of
/// so many races at most; how much of the surprises so far stays at each race, how large they have to be, and where one is cut.
const BACK: f64 = 0.08;
const BACK_FROM: usize = 20;
const USUAL_RACES: usize = 60;
const SURPRISE_STAYS: f64 = 0.85;
const SURPRISE_FROM: f64 = 0.5;
const SURPRISE_CUT: f64 = 3.0;
/// Steps to the solution of a weekend.
const STEPS: usize = 5;

/// What the two uses choose for themselves.
#[derive(Debug, Clone, Copy)]
pub struct Settings {
    /// How unsure it is where a new driver will settle (SD).
    pub new_driver: f64,
    /// How far a driver's lasting level moves by itself: from race to race, over a winter, and the one-lap extra over a winter (SD).
    pub race: f64,
    pub winter: f64,
    pub lap_winter: f64,
    /// How far apart drivers are in how they get on with a team's car (SD); 0: not followed.
    pub seat: f64,
    /// How far form takes a driver from the lasting level (SD).
    pub form: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Id {
    Driver(usize),
    Form(usize),
    Lap(usize),
    Rain(usize),
    Seat(usize),
    Car(usize),
    CarLap(usize),
}

impl Id {
    /// The driver or the car it belongs to.
    fn whose(self) -> Id {
        match self {
            Id::Driver(d) | Id::Form(d) | Id::Lap(d) | Id::Rain(d) | Id::Seat(d) => Id::Driver(d),
            Id::Car(c) | Id::CarLap(c) => Id::Car(c),
        }
    }

    fn is_car(self) -> bool {
        matches!(self, Id::Car(_) | Id::CarLap(_))
    }
}

/// The levels followed now, with everything known about how they move together.
#[derive(Clone)]
pub struct State {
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

    /// Only a part of each level stays.
    fn fade(&mut self, stays: impl Fn(Id) -> f64) {
        let f: Vec<f64> = self.ids.iter().map(|x| stays(*x)).collect();
        for i in 0..f.len() {
            self.level[i] *= f[i];
            for j in 0..f.len() {
                self.var[(i, j)] *= f[i] * f[j];
            }
        }
    }

    fn drift(&mut self, by: impl Fn(Id) -> f64) {
        for (i, &x) in self.ids.iter().enumerate() {
            self.var[(i, i)] += (by(x) * SCALE).powi(2);
        }
    }
}

/// A sum of levels: (place in the state, weight).
pub type Row = Vec<(usize, f64)>;

fn number<K: Clone + Eq + std::hash::Hash>(all: &mut HashMap<K, usize>, k: K) -> usize {
    let n = all.len();
    *all.entry(k).or_insert(n)
}

/// Points a new driver still lacks after so many races.
pub fn to_learn(races: usize) -> f64 {
    TO_LEARN * (-(races as f64) / LEARNING).exp()
}

/// A driver's usual level, and how the surprises of the races so far add up: above 0 when they keep beating what was expected.
#[derive(Debug, Clone, Copy)]
struct Usual {
    level: f64,
    surprise: f64,
}

impl Usual {
    /// One race more: `moved` is what it changed, in SDs of what it told; `now` the level driven at after it, `races` with this one.
    /// Returns what the lasting level gains on its way back.
    fn after(&mut self, moved: f64, now: f64, races: usize) -> f64 {
        self.surprise = SURPRISE_STAYS * self.surprise + (1.0 - SURPRISE_STAYS * SURPRISE_STAYS).sqrt() * moved.clamp(-SURPRISE_CUT, SURPRISE_CUT);
        self.level += (now - self.level) / races.min(USUAL_RACES) as f64;
        let (off, far) = (self.level - now, self.surprise.abs() - SURPRISE_FROM);
        if races >= BACK_FROM && self.surprise * off > 0.0 && far > 0.0 { BACK * off * far.min(1.0) } else { 0.0 }
    }
}

/// The drivers left as they were after their last contest: lasting race level, one-lap extra and rain part, each with its variance.
type Left = [[f64; 2]; 3];

fn unknown(new_driver: f64) -> Left {
    [new_driver, DRIVER_LAP_SD, RAIN_SD].map(|sd| [0.0, (sd * SCALE).powi(2)])
}

/// Everything that goes from one season into the next.
#[derive(Clone)]
pub struct Carry {
    set: Settings,
    pub state: State,
    drivers: HashMap<String, usize>,
    cars: HashMap<(String, String), usize>,
    left: BTreeMap<usize, Left>,
    last: HashMap<Id, i64>,
    /// Races of every driver so far, and who raced in the first season followed: how long before is not known, so nobody there is new.
    races: HashMap<usize, usize>,
    settled: HashSet<usize>,
    /// Every driver's usual level (points, as driven: with what a new driver lacks taken off).
    usual: HashMap<usize, Usual>,
    /// The starts of the last season with a race, by driver, and how many contests it had.
    starts: BTreeMap<usize, f64>,
    held: f64,
    /// The team and entrant every driver was last in.
    home: HashMap<usize, (String, String)>,
    began: bool,
}

/// A driver's race level, one-lap level and what the rain adds to each, from race level, one-lap extra and rain part.
const FIGURES: [[f64; 3]; 4] = [[1.0, 0.0, 0.0], [LAP, 1.0, 0.0], [RAIN_DRIVER - 1.0, 0.0, 1.0], [(RAIN_DRIVER - 1.0) * LAP, RAIN_DRIVER - 1.0, LAP]];

impl Carry {
    pub fn new(set: Settings) -> Carry {
        Carry {
            set, state: State { ids: vec![], at: HashMap::new(), level: DVector::zeros(0), var: M::zeros(0, 0) }, drivers: HashMap::new(), cars: HashMap::new(),
            left: BTreeMap::new(), last: HashMap::new(), races: HashMap::new(), settled: HashSet::new(), usual: HashMap::new(), starts: BTreeMap::new(), held: SEASON, home: HashMap::new(),
            began: false,
        }
    }

    fn lacks(&self, d: usize) -> f64 {
        if self.settled.contains(&d) { 0.0 } else { to_learn(self.races.get(&d).copied().unwrap_or(0)) }
    }

    /// What each driver still has to learn, in points of a race level.
    pub fn to_learn(&self, name: &str) -> f64 {
        self.drivers.get(name).map_or(TO_LEARN, |&d| self.lacks(d))
    }

    /// Each driver's race level, one-lap level and what the rain adds to each (points; without what is still to learn, and without
    /// how they get on with the car), and the covariance of all of them: the four figures of the first driver, then the next.
    pub fn figures(&self, names: &[String]) -> (Vec<[f64; 4]>, M) {
        let k = 4 * names.len();
        let mut mean = Vec::with_capacity(names.len());
        let mut rows: Vec<Row> = Vec::with_capacity(k);
        let mut alone = M::zeros(k, k);
        for (i, name) in names.iter().enumerate() {
            let d = self.drivers.get(name).copied();
            let lack = self.to_learn(name);
            let here = d.and_then(|d| Some([*self.state.at.get(&Id::Driver(d))?, *self.state.at.get(&Id::Lap(d))?, *self.state.at.get(&Id::Rain(d))?]));
            let left = d.and_then(|d| self.left.get(&d)).copied().unwrap_or_else(|| unknown(self.set.new_driver));
            let mut level: [f64; 3] = std::array::from_fn(|z| here.map_or(left[z][0], |h| self.state.level[h[z]]) / SCALE);
            // form counts like the lasting level
            let form = d.and_then(|d| self.state.at.get(&Id::Form(d))).copied();
            level[0] += form.map_or(0.0, |q| self.state.level[q] / SCALE);
            mean.push(std::array::from_fn(|q| (0..3).map(|z| FIGURES[q][z] * level[z]).sum::<f64>() - [lack, LAP * lack, 0.0, 0.0][q]));
            for (q, w) in FIGURES.iter().enumerate() {
                rows.push(here.map_or(vec![], |h| h.into_iter().zip(*w).chain(form.map(|q| (q, w[0]))).collect()));
                if here.is_none() {
                    for (r, v) in FIGURES.iter().enumerate() {
                        alone[(4 * i + q, 4 * i + r)] = (0..3).map(|z| w[z] * v[z] * left[z][1]).sum::<f64>() + w[0] * v[0] * (self.set.form * SCALE).powi(2);
                    }
                }
            }
        }
        let v = &self.state.var;
        let cov = M::from_fn(k, k, |i, j| (alone[(i, j)] + rows[i].iter().map(|a| rows[j].iter().map(|b| a.1 * b.1 * v[(a.0, b.0)]).sum::<f64>()).sum::<f64>()) / SCALE / SCALE);
        (mean, cov)
    }

    /// A driver's rain part alone: quicker or slower in the rain than drivers of the same level (points, SD).
    pub fn in_rain(&self, name: &str) -> (f64, f64) {
        let d = self.drivers.get(name);
        let now = d.and_then(|&d| self.state.at.get(&Id::Rain(d))).map(|&q| [self.state.level[q], self.state.var[(q, q)]]);
        let [level, var] = now.or_else(|| self.left.get(d?).map(|l| l[2])).unwrap_or_else(|| unknown(self.set.new_driver)[2]);
        (level / SCALE, var.max(0.0).sqrt() / SCALE)
    }

    /// The winter before a season: drivers may have moved, a car keeps part of its lead, and the grid's average goes back to where it
    /// was. Returns what of the state is still the same thing, with its factor.
    fn winter(&mut self, season: i64) -> HashMap<Id, f64> {
        let set = self.set;
        let (s, last) = (&mut self.state, &self.last);
        s.keep(|x| x.is_car() || season - last[&x.whose()] <= AWAY);
        let stays = |x: Id| match x {
            Id::Car(_) | Id::CarLap(_) => CAR_WINTER,
            Id::Form(_) => FORM_WINTER,
            _ => 1.0,
        };
        s.fade(stays);
        // a car's spread stays what it is among the cars of its time
        let grown = (1.0 - CAR_WINTER * CAR_WINTER).sqrt();
        s.drift(|x| match x {
            Id::Car(_) => CARS_APART * grown,
            Id::CarLap(_) => CAR_LAP_SD * grown,
            Id::Driver(_) => set.winter,
            Id::Form(_) => set.form * (1.0 - FORM_WINTER * FORM_WINTER).sqrt(),
            Id::Lap(_) => set.lap_winter,
            Id::Rain(_) | Id::Seat(_) => 0.0,
        });
        s.keep(|x| !x.is_car() || season - last[&x.whose()] <= 1);
        let all = self.starts.values().sum::<f64>();
        if all > 0.0 {
            let by = -self.starts.iter().map(|(d, n)| { let l = &self.left[d]; (whole() * l[0][0] + ONE_LAP_SHARE * l[1][0] + RAIN_SHARE * whole() * l[2][0]) * n }).sum::<f64>()
                / all / whole();
            for (i, x) in s.ids.iter().enumerate() {
                if matches!(x, Id::Driver(_)) {
                    s.level[i] += by;
                }
            }
            self.left.values_mut().for_each(|v| v[0][0] += by);
            // the usual level is on the same scale
            self.usual.values_mut().for_each(|u| u.level += by / SCALE);
        }
        s.ids.iter().map(|x| (*x, stays(*x))).collect()
    }

    /// Everybody of a contest's field in the state, a driver new in a team without a past there. `same` loses what starts again.
    fn enter(&mut self, c: &Contest, same: &mut HashMap<Id, f64>) -> (Vec<usize>, Vec<usize>) {
        let who: Vec<usize> = c.field.iter().map(|x| number(&mut self.drivers, x.driver.clone())).collect();
        let car: Vec<usize> = c.field.iter().map(|x| number(&mut self.cars, (x.team.clone(), x.entrant.clone()))).collect();
        let seat = (self.set.seat * SCALE).powi(2);
        let s = &mut self.state;
        let mut new: Vec<(Id, f64, f64)> = vec![];
        for &d in &who {
            if !s.at.contains_key(&Id::Driver(d)) && !new.iter().any(|x| x.0 == Id::Driver(d)) {
                let l = self.left.get(&d).copied().unwrap_or_else(|| unknown(self.set.new_driver));
                new.extend([(Id::Driver(d), l[0][0], l[0][1]), (Id::Form(d), 0.0, (self.set.form * SCALE).powi(2)), (Id::Lap(d), l[1][0], l[1][1]), (Id::Rain(d), l[2][0], l[2][1])]);
                if seat > 0.0 {
                    new.push((Id::Seat(d), 0.0, seat));
                }
            }
        }
        for &x in &car {
            if !s.at.contains_key(&Id::Car(x)) && !new.iter().any(|y| y.0 == Id::Car(x)) {
                new.extend([(Id::Car(x), NEW_CAR * SCALE, (CARS_APART * SCALE).powi(2)), (Id::CarLap(x), 0.0, (CAR_LAP_SD * SCALE).powi(2))]);
            }
        }
        s.add(&new);
        for (x, &d) in c.field.iter().zip(&who) {
            let old = self.home.insert(d, (x.team.clone(), x.entrant.clone()));
            if seat > 0.0 && old.is_some_and(|o| o.0 != x.team && o.1 != x.entrant) {
                let q = s.at[&Id::Seat(d)];
                same.remove(&Id::Seat(d));
                s.level[q] = 0.0;
                s.var.row_mut(q).fill(0.0);
                s.var.column_mut(q).fill(0.0);
                s.var[(q, q)] = seat;
            }
        }
        (who, car)
    }
}

/// A driver after one contest.
#[derive(Debug, Clone)]
pub struct Change {
    /// Index of the contest among those of the season, and place in its field.
    pub contest: usize,
    pub at: usize,
    /// The driver as a whole (points, average 0): the level driven at right now, without what a new driver has still to learn.
    pub level: f64,
    pub to_learn: f64,
    /// How unsure the level is (SD).
    pub sd: f64,
    pub change: f64,
}

/// One contest for looking back: the state before it and after it (without the way back, which is on the way to the next one), what of
/// the state before the winter or a change of team is still the same thing (with its factor), who took part and what each lacked.
pub struct Step {
    before: State,
    after: State,
    same: HashMap<Id, f64>,
    contest: usize,
    race: bool,
    who: Vec<usize>,
    lack: Vec<f64>,
}

/// What a race level counts of a driver as a whole.
pub fn whole() -> f64 {
    1.0 - ONE_LAP_SHARE + ONE_LAP_SHARE * LAP
}

/// One season's contests in order. `c`: everything known from the seasons before, and afterwards from this one too. `judge`: results
/// count as well, and the index of the season's first contest among those it knows. `see`: everything known before each Grand Prix;
/// one without a field yet (its race is still to come) is only seen. `back`: with the steps to look back on.
pub fn season(c: &mut Carry, year: i64, contests: &[Contest], heard: &Heard, judge: Option<(&Judge, usize)>, see: &mut dyn FnMut(usize, &Carry) -> Result<()>,
              mut back: Option<&mut Vec<Step>>) -> Result<Vec<Change>> {
    let (unit, mix, rain) = (whole(), ONE_LAP_SHARE, RAIN_SHARE * whole());
    let set = c.set;
    let mut out = vec![];
    let mut winter = c.began.then(|| c.winter(year));
    c.starts.clear();
    if !c.began {
        for x in contests.iter().flat_map(|k| &k.field) {
            let d = number(&mut c.drivers, x.driver.clone());
            c.settled.insert(d);
        }
        c.began = true;
    }
    // by the length of the season before, which no later race can change
    let part = (SEASON / c.held).sqrt();
    let stays = FORM_RACE.powf(SEASON / c.held);
    let drift = |s: &mut State| {
        s.fade(|x| if matches!(x, Id::Form(_)) { stays } else { 1.0 });
        s.drift(|x| match x {
            Id::Driver(_) => part * set.race,
            Id::Form(_) => set.form * (1.0 - stays * stays).sqrt(),
            Id::Car(_) => part * CAR_RACE,
            Id::CarLap(_) => part * CAR_LAP_RACE,
            _ => 0.0,
        });
    };
    for (k, x) in contests.iter().enumerate() {
        if x.field.is_empty() {
            let mut then = c.clone();
            drift(&mut then.state);
            see(k, &then)?;
            continue;
        }
        let mut same: HashMap<Id, f64> = winter.take().unwrap_or_else(|| if back.is_some() { c.state.ids.iter().map(|x| (*x, 1.0)).collect() } else { HashMap::new() });
        same.iter_mut().filter(|x| matches!(x.0, Id::Form(_))).for_each(|x| *x.1 *= stays);
        drift(&mut c.state);
        let (who, car) = c.enter(x, &mut same);
        if !x.sprint {
            see(k, c)?;
        }
        let lack: Vec<f64> = who.iter().map(|&d| c.lacks(d)).collect();
        let before = c.state.clone();
        let evidence = Evidence { c: x, who: &who, car: &car, lack: &lack, heard, seats: set.seat > 0.0 };
        let view = evidence.view(&before);
        let told = judge.map(|(j, first)| j.meetings(first + k, x, &view));
        let (level, var, raw) = evidence.solve(&before, &view, told.as_ref())?;
        let races: Vec<usize> = who.iter().map(|d| c.races.get(d).copied().unwrap_or(0)).collect();
        let rules = |raw: &[f64]| told.as_ref().map_or_else(|| raw.to_vec(), |t| t.rules(&view, raw, &races));
        let mut change = rules(&raw);
        if !x.sprint {
            // the way back is part of what the contest gives, so that what some win the others still lose
            let back: Vec<f64> = who.iter().enumerate().map(|(i, &d)| {
                let q = [Id::Driver(d), Id::Form(d)].map(|x| before.at[&x]);
                let of = |v: &M| v[(q[0], q[0])] + v[(q[1], q[1])] + 2.0 * v[(q[0], q[1])];
                let moved = (level[q[0]] - before.level[q[0]] + level[q[1]] - before.level[q[1]]) / (of(&before.var) - of(&var)).max(1e-12).sqrt();
                let now = (level[q[0]] + level[q[1]] + (change[i] - raw[i]) / unit) / SCALE - lack[i];
                c.usual.entry(d).or_insert(Usual { level: now, surprise: 0.0 }).after(moved, now, races[i] + 1)
            }).collect();
            if back.iter().any(|b| *b != 0.0) {
                change = rules(&raw.iter().zip(&back).map(|(r, b)| r + unit * b * SCALE).collect::<Vec<_>>());
            }
        }
        // only those who took part move
        let s = &mut c.state;
        s.var = var;
        for (i, (&d, &x)) in who.iter().zip(&car).enumerate() {
            for id in [Id::Car(x), Id::CarLap(x), Id::Form(d), Id::Lap(d), Id::Rain(d), Id::Seat(d)] {
                if let Some(&q) = s.at.get(&id) {
                    s.level[q] = level[q];
                }
            }
            let q = s.at[&Id::Driver(d)];
            s.level[q] = level[q] + (change[i] - raw[i]) / unit;
        }
        for (i, (&d, &car)) in who.iter().zip(&car).enumerate() {
            let q = [Id::Driver(d), Id::Lap(d), Id::Rain(d)].map(|x| c.state.at[&x]);
            let l = q.map(|q| [c.state.level[q], c.state.var[(q, q)]]);
            let (f, v) = (c.state.at[&Id::Form(d)], &c.state.var);
            let both = unit * unit * (l[0][1] + v[(f, f)] + 2.0 * v[(q[0], f)]) + 2.0 * unit * mix * (v[(q[0], q[1])] + v[(f, q[1])]) + mix * mix * l[1][1];
            c.left.insert(d, l);
            c.last.insert(Id::Driver(d), year);
            c.last.insert(Id::Car(car), year);
            *c.races.entry(d).or_default() += usize::from(!x.sprint);
            *c.starts.entry(d).or_default() += 1.0;
            let to_learn = unit * c.lacks(d);
            out.push(Change { contest: k, at: i, level: (unit * (l[0][0] + c.state.level[f]) + mix * l[1][0] + rain * l[2][0]) / SCALE - to_learn, to_learn, sd: both.max(0.0).sqrt() / SCALE, change: change[i] / SCALE });
        }
        if let Some(b) = back.as_deref_mut() {
            let mut after = c.state.clone();
            who.iter().map(|&d| after.at[&Id::Driver(d)]).for_each(|q| after.level[q] = level[q]);
            b.push(Step { before, after, same, contest: k, race: !x.sprint, who, lack });
        }
    }
    let held = contests.iter().filter(|x| !x.field.is_empty()).count();
    if held > 0 {
        c.held = held as f64;
    }
    Ok(out)
}

/// One contest and everything heard at it.
struct Evidence<'a> {
    c: &'a Contest,
    who: &'a [usize],
    car: &'a [usize],
    lack: &'a [f64],
    heard: &'a Heard,
    seats: bool,
}

/// How a contest looked before it (on the scale of the levels): race and one lap, drivers in the field's order.
pub struct View {
    /// Driver and car together.
    pub together: DVector<f64>,
    pub car: Vec<f64>,
    pub driver: Vec<f64>,
    pub new: DVector<f64>,
    pub mates: M,
}

impl Evidence<'_> {
    /// What the race and one lap are made of: the race of every driver first, then their one lap.
    fn rows(&self, s: &State) -> Vec<Row> {
        let [race, lap] = self.c.wet;
        let less = |part: f64, wet: f64| 1.0 - wet * (1.0 - part);
        let at = |x: Id| s.at[&x];
        let of = self.who.iter().zip(self.car);
        let mut rows: Vec<Row> = of.clone().map(|(&d, &x)| {
            let own = less(RAIN_DRIVER, race);
            vec![(at(Id::Driver(d)), own), (at(Id::Form(d)), own), (at(Id::Car(x)), less(RAIN_CAR, race)), (at(Id::Rain(d)), race)]
        }).collect();
        rows.extend(of.map(|(&d, &x)| {
            let (own, car) = (less(RAIN_DRIVER, lap), less(RAIN_CAR, lap));
            vec![(at(Id::Driver(d)), own * LAP), (at(Id::Form(d)), own * LAP), (at(Id::Lap(d)), own), (at(Id::Car(x)), car * LAP), (at(Id::CarLap(x)), car), (at(Id::Rain(d)), LAP * lap)]
        }));
        if self.seats {
            let n = self.who.len();
            for (i, &d) in self.who.iter().enumerate() {
                rows[i].push((at(Id::Seat(d)), less(RAIN_DRIVER, race)));
                rows[n + i].push((at(Id::Seat(d)), less(RAIN_DRIVER, lap) * LAP));
            }
        }
        rows
    }

    fn view(&self, s: &State) -> View {
        let n = self.who.len();
        let rows = self.rows(s);
        let race = 1.0 - self.c.wet[0] * (1.0 - RAIN_CAR);
        View {
            together: DVector::from_fn(2 * n, |i, _| read(&rows[i], &s.level)),
            car: self.car.iter().map(|&x| race * s.level[s.at[&Id::Car(x)]]).collect(),
            driver: self.who.iter().map(|&d| s.level[s.at[&Id::Driver(d)]] + s.level[s.at[&Id::Form(d)]]).collect(),
            new: DVector::from_fn(n, |i, _| self.lack[i] * SCALE),
            mates: M::from_fn(n, n, |i, j| f64::from(u8::from(self.car[i] == self.car[j]))),
        }
    }

    /// The levels that explain the contest best, given what was known before it; their covariance; and by how much every driver as a
    /// whole moves (on the scale of the levels).
    fn solve(&self, s: &State, v: &View, told: Option<&Told>) -> Result<(DVector<f64>, M, Vec<f64>)> {
        let (unit, mix, rain) = (whole(), ONE_LAP_SHARE, RAIN_SHARE * whole());
        let n = self.who.len();
        let all = 2 * n;
        let rows = self.rows(s);
        // the measured speeds: only against each other, within a session
        let (mut timed, mut pull) = (M::zeros(all, all), DVector::zeros(all));
        for (one, session) in self.heard.at.get(&self.c.event).filter(|_| !self.c.sprint).into_iter().flatten() {
            let at: Vec<(usize, &speeds::Speed)> = session.iter().filter_map(|x| Some((self.c.field.iter().position(|f| f.driver == x.driver && f.share == 1.0)?, x))).collect();
            let m = at.len();
            if m < speeds::FEWEST {
                continue;
            }
            let (o, lap) = if *one { (n, LAP) } else { (0, 1.0) };
            let r = M::from_fn(m, m, |i, j| SCALE * SCALE * (if i == j { at[i].1.own } else { 0.0 } + v.mates[(at[i].0, at[j].0)] * at[i].1.shared));
            let w = r.try_inverse().context("speeds")?;
            let by = &w * DVector::from_element(m, 1.0);
            let w = &w - &by * by.transpose() / by.sum();
            let g = &w * DVector::from_fn(m, |i, _| at[i].1.points * SCALE + v.new[at[i].0] * lap);
            for i in 0..m {
                pull[o + at[i].0] += g[i];
                for j in 0..m {
                    timed[(o + at[i].0, o + at[j].0)] += w[(i, j)];
                }
            }
        }
        let pa = M::from_fn(s.ids.len(), all, |i, j| rows[j].iter().map(|(q, w)| w * s.var[(i, *q)]).sum());
        let mut apa = M::from_fn(all, all, |i, j| rows[i].iter().map(|(q, w)| w * pa[(*q, j)]).sum());
        // the car's own weekend is shared by its drivers, and partly by race and one lap
        for i in 0..all {
            for j in 0..all {
                if v.mates[(i % n, j % n)] > 0.0 {
                    apa[(i, j)] += SCALE * SCALE * speeds::car_weekend(i < n, j < n);
                }
            }
        }
        let from = &v.together;
        let mut l = from.clone();
        let mut level = s.level.clone();
        let mut info = M::zeros(all, all);
        for _ in 0..STEPS {
            let mut g = &pull - &timed * &l;
            info.copy_from(&timed);
            if let Some(t) = told {
                t.add(&l, &mut g, &mut info);
            }
            let x = (M::identity(all, all) + &info * &apa).lu().solve(&(g + &info * (&l - from))).with_context(|| format!("levels {}", self.c.event))?;
            l = from + &apa * &x;
            level = &s.level + &pa * x;
            if told.is_none() {
                break; // speeds alone are solved in one step
            }
        }
        let x = (M::identity(all, all) + &info * &apa).lu().solve(&(&info * pa.transpose())).with_context(|| format!("levels {}", self.c.event))?;
        let var = &s.var - &pa * x;
        let moved = |x: Id| level[s.at[&x]] - s.level[s.at[&x]];
        let raw = self.who.iter().map(|&d| unit * (moved(Id::Driver(d)) + moved(Id::Form(d))) + mix * moved(Id::Lap(d)) + rain * moved(Id::Rain(d))).collect();
        Ok((level, (&var + var.transpose()) / 2.0, raw))
    }
}

fn read(r: &Row, l: &DVector<f64>) -> f64 {
    r.iter().map(|(i, w)| w * l[*i]).sum()
}

/// The drivers of a Grand Prix as known from their whole career, in points: race and one-lap level, without how they get on with the
/// car. One row per driver of the field; the first column is the answer, the others joint draws of it.
pub struct Back {
    pub contest: usize,
    pub race: M,
    pub lap: M,
    /// Quicker or slower in the rain than drivers of the same level.
    pub rain: M,
}

/// What looking back hands from a contest to the one before it: the answer there with its draws, the state it belongs to, and what of
/// it was the same thing before.
pub struct Known {
    known: M,
    then: State,
    same: HashMap<Id, f64>,
}

/// A season's contests again from the last to the first, each corrected by what came after it (Rauch, Tung and Striebel; the draws by
/// Matheron's rule). `next`: from the season after; afterwards for the season before.
pub fn look_back(steps: &mut Vec<Step>, next: &mut Option<Known>, draws: usize, rng: &mut Normals) -> Result<Vec<Back>> {
    let mut out = vec![];
    while let Some(step) = steps.pop() {
        let State { level, var, at, ids } = &step.after;
        let n = ids.len();
        let mut m = M::from_fn(n, 1 + draws, |i, _| level[i]);
        if draws > 0 {
            let l = (var + M::identity(n, n) * 1e-10).cholesky().context("draws")?.unpack();
            let z = l * M::from_fn(n, draws, |_, _| rng.normal());
            m.columns_mut(1, draws).zip_apply(&z, |a, b| *a += b);
        }
        if let Some(Known { known, then, same }) = &next {
            let both: Vec<(usize, usize, f64)> = then.ids.iter().enumerate().filter_map(|(j, x)| Some((*at.get(x)?, j, *same.get(x)?))).collect();
            let v = M::from_fn(both.len(), both.len(), |i, j| then.var[(both[i].1, both[j].1)] + if i == j { 1e-12 } else { 0.0 });
            // what the winter or the weeks between added
            let grown: Vec<f64> = both.iter().map(|b| (then.var[(b.1, b.1)] - b.2 * b.2 * var[(b.0, b.0)]).max(0.0).sqrt()).collect();
            let d = M::from_fn(both.len(), 1 + draws, |i, c| {
                let b = &both[i];
                known[(b.1, c)] - then.level[b.1] - b.2 * (m[(b.0, c)] - level[b.0]) - if c > 0 { grown[i] * rng.normal() } else { 0.0 }
            });
            let x = v.cholesky().context("look back")?.solve(&d);
            m += M::from_fn(n, both.len(), |i, j| var[(i, both[j].0)] * both[j].2) * x;
        }
        if step.race {
            let get = |x: Id, c: usize| m[(at[&x], c)] / SCALE;
            let w = &step.who;
            let race = M::from_fn(w.len(), 1 + draws, |i, c| get(Id::Driver(w[i]), c) + get(Id::Form(w[i]), c) - step.lack[i]);
            let lap = M::from_fn(w.len(), 1 + draws, |i, c| LAP * race[(i, c)] + get(Id::Lap(w[i]), c));
            let rain = M::from_fn(w.len(), 1 + draws, |i, c| get(Id::Rain(w[i]), c));
            out.push(Back { contest: step.contest, race, lap, rain });
        }
        // the contest itself only adds knowledge: the state is the same before and after it
        let ids = &step.before.ids;
        let known = M::from_fn(ids.len(), 1 + draws, |i, c| m[(at[&ids[i]], c)]);
        *next = Some(Known { known, then: step.before, same: step.same });
    }
    out.reverse();
    Ok(out)
}
