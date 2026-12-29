//! The driver skill of the whole site: the driver alone, from measured speeds since 1950, in one calculation for one lap and the race
//! ([`super`]). How well a car suited a driver is followed too, but is not part of the skill: it is counted with the car.
//!
//! - A Grand Prix is measured with what was known before it ([`Weekend`]); a new race only adds to its own season.
//! - A driver of a season is as good as everything up to its end says, race by race and on average ([`Then`]).
//! - Whole careers are looked at with everything known today ([`Career`]).
//! - Figures in % of a lap: lower is quicker, 0 is the average driver of the grid. One usual gap between teammates of the time is worth the
//!   same points in every season, so a figure is given in the % of its own season.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use anyhow::{Context, Result};
use postgres::Transaction;

use super::speeds::{self, hear, usual, Hearing, Source, Stored, Years, LAP_TIMES};
use super::course::{course, Later};
use super::{look_back, season, Carry, Known, Settings, Step, M, NEW_DRIVER_SD};
use crate::all_time::contests::{self, Contest, Sheets, Upstream};
use crate::normals::Normals;
use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::DataVersions;
use crate::threads::{Kept, Once};

/// Chosen by how well the levels foretell the next race's speeds, on halves of the seasons in turn.
const SETTINGS: Settings = Settings { new_driver: NEW_DRIVER_SD, race: 0.0, winter: 20.9, lap_winter: 32.0, seat: 75.0, form: 45.0 };
const HEARING: Hearing = Hearing { own: [1.10, 1.35, 1.23], finish: 1.4, tail: 5.0 };
/// So wide that nothing is assumed about a new driver: how well a driver is tied to the others by comparisons alone.
const NOTHING_ASSUMED: f64 = 10.0 * NEW_DRIVER_SD;
/// Joint draws of all careers.
pub const DRAWS: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Kind {
    Race,
    Lap,
}

impl Kind {
    pub const ALL: [Kind; 2] = [Kind::Race, Kind::Lap];

    pub fn name(self) -> &'static str {
        if self == Kind::Race { "race" } else { "qualifying" }
    }
}

fn source(kind: Kind, y: i64) -> Source {
    match kind {
        Kind::Lap => Source::Lap,
        Kind::Race if y < LAP_TIMES => Source::Finish,
        Kind::Race => Source::Laps,
    }
}

/// % of a lap for one point in season `y`: race, one lap.
fn percent(years: &Years, y: i64) -> Result<[f64; 2]> {
    let of = |k: Kind| -> Result<f64> { Ok(usual(years, source(k, y), y)? / HEARING.points(source(k, y))) };
    Ok([of(Kind::Race)?, of(Kind::Lap)?])
}

/// The scatter of one driver's speed in season `y` (variance, % squared): what a gap between teammates varies by from one session to the
/// next, beyond their skills.
pub fn scatter(years: &Years, kind: Kind, y: i64) -> Result<f64> {
    let s = source(kind, y);
    Ok((HEARING.own[s as usize] * usual(years, s, y)?).powi(2))
}

/// Who was compared with whom so far, in either session: one skill, so either ties two drivers together.
#[derive(Debug, Clone, Default)]
pub struct Links {
    number: HashMap<String, usize>,
    names: Vec<String>,
    with: Vec<BTreeSet<usize>>,
    /// Per kind and driver: comparisons, and those in the rain.
    count: [HashMap<usize, (i32, i32)>; 2],
}

impl Links {
    fn of(&mut self, d: &str) -> usize {
        if let Some(&i) = self.number.get(d) {
            return i;
        }
        self.number.insert(d.into(), self.names.len());
        self.names.push(d.into());
        self.with.push(BTreeSet::new());
        self.names.len() - 1
    }

    pub fn add(&mut self, a: &str, b: &str, kind: Kind, wet: bool) {
        let (a, b) = (self.of(a), self.of(b));
        self.with[a].insert(b);
        self.with[b].insert(a);
        for d in [a, b] {
            let c = self.count[kind as usize].entry(d).or_default();
            c.0 += 1;
            c.1 += i32::from(wet);
        }
    }

    /// The largest group of drivers tied together, and those of it who hang on a single pair of teammates: the smaller side of every such
    /// pair, both when they are the same size.
    pub fn grid(&self) -> (HashSet<String>, HashSet<String>) {
        let n = self.names.len();
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|a, b| self.names[*a].cmp(&self.names[*b]));
        let (mut at, mut low, mut size) = (vec![usize::MAX; n], vec![0usize; n], vec![1usize; n]);
        let mut best: (Vec<usize>, Vec<(usize, usize)>) = Default::default();
        for start in order {
            if at[start] != usize::MAX {
                continue;
            }
            // drivers in the order they are reached; who comes after a driver and is only reached through them lies right behind them
            let (mut reached, mut single): (Vec<usize>, Vec<(usize, usize)>) = (vec![], vec![]);
            let mut path = vec![(start, usize::MAX, self.with[start].iter().copied().collect::<Vec<_>>())];
            at[start] = 0;
            reached.push(start);
            while let Some((x, from, left)) = path.last_mut() {
                let (x, from) = (*x, *from);
                if let Some(y) = left.pop() {
                    if y == from {
                        continue;
                    }
                    if at[y] == usize::MAX {
                        at[y] = reached.len();
                        low[y] = at[y];
                        reached.push(y);
                        path.push((y, x, self.with[y].iter().copied().collect()));
                    } else {
                        low[x] = low[x].min(at[y]);
                    }
                    continue;
                }
                path.pop();
                if from != usize::MAX {
                    size[from] += size[x];
                    low[from] = low[from].min(low[x]);
                    if low[x] > at[from] {
                        single.push((at[x], size[x]));
                    }
                }
            }
            if reached.len() > best.0.len() {
                best = (reached, single);
            }
        }
        let (group, single) = best;
        let mut hangs = HashSet::new();
        for (from, size) in single {
            let rest = group.len() - size;
            if size <= rest {
                hangs.extend(group[from..from + size].iter().copied());
            }
            if rest <= size {
                hangs.extend(group[..from].iter().chain(&group[from + size..]).copied());
            }
        }
        (group.iter().map(|&i| self.names[i].clone()).collect(), hangs.into_iter().map(|i| self.names[i].clone()).collect())
    }
}

/// Every driver's skill as known before one Grand Prix.
pub struct Weekend {
    at: HashMap<String, usize>,
    /// % of a lap: race, one lap, what the rain adds to each.
    mean: Vec<[f64; 4]>,
    cov: M,
    /// The same covariance with nothing assumed about a new driver.
    free: M,
    count: [HashMap<String, (i32, i32)>; 2],
    main: Arc<HashSet<String>>,
    hangs: Arc<HashSet<String>>,
    /// For a driver who was not part of the season so far: what was known before it.
    rest: Arc<Rest>,
}

struct Rest {
    carry: [Carry; 2],
    percent: [f64; 2],
}

/// Points to % of a lap; a better driver needs less of it.
fn in_percent(points: (Vec<[f64; 4]>, M), by: [f64; 2]) -> (Vec<[f64; 4]>, M) {
    let f = [by[0], by[1], by[0], by[1]];
    (points.0.into_iter().map(|m| std::array::from_fn(|q| -m[q] * f[q])).collect(), M::from_fn(points.1.nrows(), points.1.ncols(), |i, j| points.1[(i, j)] * f[i % 4] * f[j % 4]))
}

impl Weekend {
    /// Mean and covariance of the four figures of each driver, one after the other. `free`: with nothing assumed about a new driver.
    fn of(&self, names: &[&str], free: bool) -> (Vec<[f64; 4]>, M) {
        let known: Vec<Option<usize>> = names.iter().map(|n| self.at.get(*n).copied()).collect();
        let cov = if free { &self.free } else { &self.cov };
        let mut out = M::from_fn(4 * names.len(), 4 * names.len(), |i, j| match (known[i / 4], known[j / 4]) {
            (Some(a), Some(b)) => cov[(4 * a + i % 4, 4 * b + j % 4)],
            _ => 0.0,
        });
        let mean = known.iter().enumerate().map(|(i, k)| k.map(|k| self.mean[k]).unwrap_or_else(|| {
            let (m, v) = in_percent(self.rest.carry[usize::from(free)].figures(&[names[i].to_string()]), self.rest.percent);
            out.view_mut((4 * i, 4 * i), (4, 4)).copy_from(&v);
            m[0]
        })).collect();
        (mean, out)
    }

    /// Drivers with these skills (%), each compared once and equally sure; nobody else is known.
    #[cfg(test)]
    pub fn known(of: &[(&str, f64)]) -> Weekend {
        let n = 4 * of.len();
        let names = || of.iter().map(|x| x.0.to_string());
        let cov = M::identity(n, n) * 0.01;
        let once: HashMap<String, (i32, i32)> = names().map(|d| (d, (1, 0))).collect();
        Weekend { at: names().zip(0..).collect(), mean: of.iter().map(|x| [x.1, x.1, 0.0, 0.0]).collect(), free: cov.clone(), cov, count: [once.clone(), once],
            main: Arc::new(names().collect()), hangs: Default::default(),
            rest: Arc::new(Rest { carry: [NEW_DRIVER_SD, NOTHING_ASSUMED].map(|sd| Carry::new(Settings { new_driver: sd, ..SETTINGS })), percent: [0.001; 2] }) }
    }

    /// The drivers' skill in one session and its covariance, each with the rain counted by `wet` (0 to 1).
    pub fn terms(&self, kind: Kind, names: &[&str], wet: &[f64]) -> (Vec<f64>, M) {
        let (mean, cov) = self.of(names, false);
        let k = kind as usize;
        let of = |i: usize| [(4 * i + k, 1.0), (4 * i + 2 + k, wet[i])];
        let v = M::from_fn(names.len(), names.len(), |i, j| of(i).iter().flat_map(|a| of(j).map(|b| a.1 * b.1 * cov[(a.0, b.0)])).sum());
        (mean.iter().zip(wet).map(|(m, w)| m[k] + w * m[2 + k]).collect(), v)
    }

    /// How the errors of the drivers' dry skills hang together (correlations): race and one lap of the first driver, then the next.
    pub fn together(&self, names: &[&str]) -> M {
        let (_, cov) = self.of(names, false);
        let at = |i: usize| 4 * (i / 2) + i % 2;
        M::from_fn(2 * names.len(), 2 * names.len(), |i, j| cov[(at(i), at(j))] / (cov[(at(i), at(i))] * cov[(at(j), at(j))]).sqrt())
    }

    /// A driver's skill on a dry track and what the rain adds, each with its spread (SD).
    pub fn figures(&self, kind: Kind, name: &str) -> [(f64, f64); 2] {
        let (mean, cov) = self.of(&[name], false);
        [kind as usize, 2 + kind as usize].map(|q| (mean[0][q], cov[(q, q)].max(0.0).sqrt()))
    }

    /// How unsure a driver's skill is against the average of others (SD), by comparisons alone.
    pub fn against(&self, kind: Kind, name: &str, others: &[&str]) -> f64 {
        let names: Vec<&str> = std::iter::once(name).chain(others.iter().copied()).collect();
        let (_, cov) = self.of(&names, true);
        let w = |i: usize| if i == 0 { 1.0 } else { -1.0 / others.len() as f64 };
        let k = kind as usize;
        (0..names.len()).map(|i| (0..names.len()).map(|j| w(i) * w(j) * cov[(4 * i + k, 4 * j + k)]).sum::<f64>()).sum::<f64>().max(0.0).sqrt()
    }

    /// Compared with a teammate before, in either session.
    pub fn seen(&self, name: &str) -> bool {
        self.count.iter().any(|c| c.contains_key(name))
    }

    /// Comparisons with teammates before the weekend, and those in the rain.
    pub fn comparisons(&self, kind: Kind, name: &str) -> (i32, i32) {
        self.count[kind as usize].get(name).copied().unwrap_or_default()
    }

    /// Tied to most other drivers through teammates; and only through a single pair of them.
    pub fn in_main(&self, name: &str) -> bool {
        self.main.contains(name)
    }

    pub fn on_bridge(&self, name: &str) -> bool {
        self.hangs.contains(name)
    }
}

/// One season: every Grand Prix as known before it, and everything known after its last contest.
pub struct Season {
    weekends: HashMap<String, Arc<Weekend>>,
    carry: [Carry; 2],
    links: Links,
    percent: [f64; 2],
    drivers: BTreeSet<String>,
}

impl Season {
    pub fn comparisons(&self, kind: Kind, name: &str) -> (i32, i32) {
        self.links.number.get(name).and_then(|i| self.links.count[kind as usize].get(i)).copied().unwrap_or_default()
    }

    /// Quicker or slower in the rain than drivers of the same level, in the race and on one lap: % of a lap, SD.
    pub fn in_rain(&self, name: &str) -> [(f64, f64); 2] {
        let (level, sd) = self.carry[0].in_rain(name);
        [1.0, super::LAP].into_iter().zip(self.percent).map(|(f, by)| (-level * f * by, sd * f * by)).collect::<Vec<_>>().try_into().expect("two sessions")
    }

    /// Everybody of the season compared with a teammate by its end, in the order of the alphabet.
    pub fn drivers(&self) -> Vec<String> {
        self.drivers.iter().filter(|d| Kind::ALL.iter().any(|k| self.comparisons(*k, d).0 > 0)).cloned().collect()
    }

    /// % of a lap for one point: race, one lap.
    pub fn percent(&self) -> [f64; 2] {
        self.percent
    }
}

/// The drivers of a season with everything up to its end (so far) and nothing after it, % of a lap (lower is quicker) against the average
/// driver of the season's races: race, one lap, and what the rain adds to each.
pub struct Then {
    pub drivers: Vec<String>,
    /// The average over the driver's own races.
    pub mean: Vec<[f64; 4]>,
    /// Of the averages: the four figures of the first driver, then the next.
    pub cov: M,
    /// The season's Grands Prix so far, and per driver the figures at each; none where the driver did not race.
    pub events: Vec<String>,
    pub races: Vec<Vec<Option<[f64; 4]>>>,
}

/// The season from its steps ([`super::season`]), and what the seasons before it need to look back. Second: race and one lap of every driver of
/// it against those of the seasons after ([`super::course::Course::later`]), % of a lap of this season times points.
fn then(steps: &[Step], contests: &[Contest], by: [f64; 2], later: Option<&Later>) -> Result<Option<(Then, M, Later)>> {
    let Some((c, link)) = course(steps, later)? else { return Ok(None) };
    let mut drivers = vec![String::new(); c.mean.len()];
    let mut races = vec![vec![None; c.races.len()]; c.mean.len()];
    for (k, r) in c.races.iter().enumerate() {
        for ((x, &p), f) in contests[r.contest].field.iter().zip(&r.who).zip(&r.figures) {
            drivers[p].clone_from(&x.driver);
            races[p][k].get_or_insert(std::array::from_fn(|q| -(f[q] - c.middle[q]) * by[q % 2]));
        }
    }
    let events = c.races.iter().map(|r| contests[r.contest].event.clone()).collect();
    let (mean, cov) = in_percent((c.mean, c.cov), by);
    let across = M::from_fn(c.later.nrows(), c.later.ncols(), |i, j| -c.later[(i, j)] * by[i % 2]);
    Ok(Some((Then { drivers, mean, cov, events, races }, across, link)))
}

/// One driver's season with everything known today: points against the average driver of the season's races (more is quicker), the answer
/// and then the joint draws.
#[derive(Debug, Clone)]
pub struct Driven {
    pub races: usize,
    pub race: Vec<f64>,
    pub lap: Vec<f64>,
}

/// Every driver's career with everything known today.
pub struct Career {
    pub seasons: BTreeMap<(String, i64), Driven>,
    /// Every season with what was known at its end.
    pub then: BTreeMap<i64, Then>,
    /// From 1996, race and one lap: the seasons' averages against each other. Per season its first row; two a driver.
    first: BTreeMap<i64, usize>,
    together: M,
    /// Quicker or slower in the rain than drivers of the same level (points of a race level; one lap: [`super::LAP`] times that): the answer
    /// and the draws.
    pub rain: BTreeMap<String, Vec<f64>>,
    /// % of a lap for one point in each season: race, one lap.
    pub percent: BTreeMap<i64, [f64; 2]>,
    /// Season, first and second driver in the alphabet, race -> comparisons and those in the rain.
    links: BTreeMap<(Kind, i64, String, String), (i32, i32)>,
}

impl Career {
    /// How the errors of two drivers' averages hang together (% of a lap, squared), each as known at the end of their own season, from 1996.
    pub fn covariance(&self, kind: Kind, a: (i64, usize), b: (i64, usize)) -> f64 {
        let at = |x: (i64, usize)| self.first[&x.0] + 2 * x.1 + kind as usize;
        self.together[(at(a), at(b))]
    }

    /// Every two teammates compared in a season, the first in the alphabet first: how often, and in the rain. Qualifying of 2003-2005 is not
    /// heard ([`speeds`]): there the skill comes from the race, and so do these.
    pub fn compared(&self, kind: Kind, y: i64) -> Vec<(&str, &str, (i32, i32))> {
        let kind = if crate::champions::weak(kind.name(), y) { Kind::Race } else { kind };
        self.links.range((kind, y, String::new(), String::new())..(kind, y + 1, String::new(), String::new())).map(|(k, n)| (k.2.as_str(), k.3.as_str(), *n)).collect()
    }

    /// Every driver's comparisons in a season, and those in the rain.
    pub fn comparisons(&self, kind: Kind, y: i64) -> HashMap<&str, (i32, i32)> {
        let mut out: HashMap<&str, (i32, i32)> = HashMap::new();
        for (a, b, n) in self.compared(kind, y) {
            for d in [a, b] {
                let x = out.entry(d).or_default();
                (x.0, x.1) = (x.0 + n.0, x.1 + n.1);
            }
        }
        out
    }

    /// Points of a season in % of a lap: lower is quicker.
    pub fn in_percent(&self, kind: Kind, y: i64, points: f64) -> f64 {
        -points * self.percent[&y][kind as usize]
    }
}

impl Career {
    /// The seasons' own covariances and those between them (`across`: per season against the ones after it) in one.
    fn join(&mut self, across: Vec<(i64, M)>) {
        let mut n = 0;
        for (y, t) in self.then.range(LAP_TIMES..) {
            self.first.insert(*y, n);
            n += 2 * t.drivers.len();
        }
        let mut all = M::zeros(n, n);
        for (y, m) in across.iter().filter(|x| x.0 >= LAP_TIMES) {
            let (from, own) = (self.first[y], &self.then[y]);
            let mut column = 0;
            for i in 0..2 * own.drivers.len() {
                let a = 4 * (i / 2) + i % 2;
                for j in 0..2 * own.drivers.len() {
                    all[(from + i, from + j)] = own.cov[(a, 4 * (j / 2) + j % 2)];
                }
            }
            for (z, t) in self.then.range(y + 1..) {
                for j in 0..2 * t.drivers.len() {
                    for i in 0..2 * own.drivers.len() {
                        let v = -m[(4 * (i / 2) + i % 2, column)] * self.percent[z][j % 2];
                        all[(from + i, self.first[z] + j)] = v;
                        all[(self.first[z] + j, from + i)] = v;
                    }
                    column += 1;
                }
            }
        }
        self.together = all;
    }
}

impl Driven {
    pub fn of(&self, kind: Kind) -> &[f64] {
        if kind == Kind::Race { &self.race } else { &self.lap }
    }
}

/// The skills of a run, made once and shared by every output that needs them.
#[derive(Default)]
pub struct Skills {
    pub stored: Stored,
    sheets: Once<Sheets>,
    contests: Kept<i64, Vec<Contest>>,
    seasons: Kept<i64, Season>,
    then: Kept<i64, Then>,
    career: Kept<i64, Career>,
}

impl Skills {
    /// The inputs an output names to use the skills up to season `y`.
    pub fn inputs(&self, data: &DataVersions, y: i64) -> Result<Inputs> {
        Ok(self.stored.prints(data)?.range(..=speeds::reads(y)).map(|(z, (fp, _))| (format!("{}/{z}", speeds::KIND), fp.clone())).collect())
    }

    /// The seasons with speeds.
    pub fn seasons(&self, data: &DataVersions) -> Result<Vec<i64>> {
        Ok(self.stored.prints(data)?.keys().copied().collect())
    }

    /// The contests of a season; a Grand Prix with speeds but no result yet has an empty field.
    fn contests(&self, data: &DataVersions, tx: &mut Transaction, y: i64, years: &Years) -> Result<Arc<Vec<Contest>>> {
        self.contests.get_or_make(&y, || {
            let (_, target) = self.stored.prints(data)?.get(&y).with_context(|| format!("no speeds of {y}"))?;
            let mut results = vec![];
            for kind in ["results.race", "results.sprint"] {
                let fps = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
                results.extend(crate::champions::output_ids(tx, kind, &fps)?.into_values());
            }
            results.sort_unstable();
            let sheets = self.sheets.get_or_make(|| Sheets::read(data.root()))?;
            let mut all = contests::load(tx, sheets, &Upstream { results, qualifying: vec![], reliability: vec![] }, &HashSet::new())?;
            let year = &years[&y];
            let held: HashSet<String> = all.iter().filter(|c| !c.sprint).map(|c| c.event.clone()).collect();
            let coming: BTreeSet<&String> = year.sessions.iter().map(|s| &s.event).filter(|e| !held.contains(*e)).collect();
            all.extend(coming.into_iter().map(|e| Contest { event: e.clone(), season: y, sprint: false, field: vec![], wet: [0.0; 2] }));
            all.sort_by(|a, b| (&a.event, !a.sprint).cmp(&(&b.event, !b.sprint)));
            for c in all.iter_mut().filter(|c| !c.sprint) {
                c.wet = year.wet.get(&c.event).copied().unwrap_or_default();
            }
            Ok(all)
        })
    }

    pub fn season(&self, data: &DataVersions, tx: &mut Transaction, y: i64) -> Result<Arc<Season>> {
        // one after the other from the first, so that no thread waits for itself
        let first = *self.stored.prints(data)?.keys().next().context("no speeds")?;
        let mut before: Option<Arc<Season>> = None;
        for z in first..=y {
            before = Some(self.seasons.get_or_make(&z, || self.make(data, tx, z, before.as_deref()))?);
        }
        before.context("no season")
    }

    fn make(&self, data: &DataVersions, tx: &mut Transaction, y: i64, before: Option<&Season>) -> Result<Season> {
        let years = self.stored.years(data, tx, speeds::reads(y))?;
        let contests = self.contests(data, tx, y, &years)?;
        let (heard, percent) = (hear(&years, y, &HEARING)?, percent(&years, y)?);
        let start = before.map_or_else(|| [NEW_DRIVER_SD, NOTHING_ASSUMED].map(|sd| Carry::new(Settings { new_driver: sd, ..SETTINGS })), |b| b.carry.clone());
        let rest = Arc::new(Rest { carry: start.clone(), percent });
        let mut links = before.map(|b| b.links.clone()).unwrap_or_default();
        // per Grand Prix the drivers to know about: its own, or while the race is still to come everybody of the season so far
        let mut so_far: BTreeSet<String> = BTreeSet::new();
        let mut names: Vec<Vec<String>> = vec![];
        for c in contests.iter() {
            let field = c.field.iter().map(|x| x.driver.clone());
            so_far.extend(field.clone());
            let mut of: BTreeSet<String> = if c.field.is_empty() { so_far.clone() } else { field.collect() };
            of.extend(years[&y].sessions.iter().filter(|s| s.event == c.event).flat_map(|s| s.drivers.iter().map(|d| d.driver.clone())));
            names.push(of.into_iter().collect());
        }
        let mut carry = start;
        let mut told: [HashMap<usize, (Vec<[f64; 4]>, M)>; 2] = Default::default();
        for (carry, told) in carry.iter_mut().zip(&mut told) {
            season(carry, y, &contests, &heard, None, &mut |k, c| {
                told.insert(k, in_percent(c.figures(&names[k]), percent));
                Ok(())
            }, None)?;
        }
        let mut weekends = HashMap::new();
        for (k, c) in contests.iter().enumerate().filter(|(_, c)| !c.sprint) {
            let (main, hangs) = links.grid();
            let (mean, cov) = told[0].remove(&k).context("weekend")?;
            let (_, free) = told[1].remove(&k).context("weekend")?;
            let count = std::array::from_fn(|q| names[k].iter().filter_map(|d| Some((d.clone(), *links.count[q].get(links.number.get(d)?)?))).collect());
            weekends.insert(c.event.clone(), Arc::new(Weekend { at: names[k].iter().cloned().zip(0..).collect(), mean, cov, free, count, main: Arc::new(main),
                hangs: Arc::new(hangs), rest: rest.clone() }));
            if !c.field.is_empty() {
                compared(&years, y, &c.event, &mut |kind, a, b, wet| links.add(a, b, kind, wet));
            }
        }
        so_far.extend(names.into_iter().flatten());
        Ok(Season { weekends, carry, links, percent, drivers: so_far })
    }

    /// Everything known before a Grand Prix.
    pub fn weekend(&self, data: &DataVersions, tx: &mut Transaction, event: &str) -> Result<Arc<Weekend>> {
        let s = self.season(data, tx, event[..4].parse()?)?;
        s.weekends.get(event).cloned().with_context(|| format!("no skills before {event}"))
    }

    pub fn years(&self, data: &DataVersions, tx: &mut Transaction, y: i64) -> Result<Years> {
        self.stored.years(data, tx, speeds::reads(y))
    }

    /// A season's steps, to look back on.
    fn steps(&self, data: &DataVersions, tx: &mut Transaction, y: i64, contests: &[Contest], years: &Years) -> Result<Vec<Step>> {
        let first = *self.stored.prints(data)?.keys().next().context("no speeds")?;
        let mut carry = if y == first { Carry::new(SETTINGS) } else { self.season(data, tx, y - 1)?.carry[0].clone() };
        let mut steps = vec![];
        season(&mut carry, y, contests, &hear(years, y, &HEARING)?, None, &mut |_, _| Ok(()), Some(&mut steps))?;
        Ok(steps)
    }

    /// A season's drivers as known at its end (so far).
    pub fn then(&self, data: &DataVersions, tx: &mut Transaction, y: i64) -> Result<Arc<Then>> {
        self.then.get_or_make(&y, || {
            let years = self.stored.years(data, tx, speeds::reads(y))?;
            let contests = self.contests(data, tx, y, &years)?;
            let steps = self.steps(data, tx, y, &contests, &years)?;
            Ok(then(&steps, &contests, percent(&years, y)?, None)?.with_context(|| format!("no race in {y} yet"))?.0)
        })
    }

    /// Every driver's career, with everything known up to the end of season `last`.
    pub fn career(&self, data: &DataVersions, tx: &mut Transaction, last: i64) -> Result<Arc<Career>> {
        let end = self.season(data, tx, last)?;
        self.career.get_or_make(&last, || {
            let years = self.stored.years(data, tx, speeds::reads(last))?;
            let mut out = Career { seasons: BTreeMap::new(), then: BTreeMap::new(), first: BTreeMap::new(), together: M::zeros(0, 0), rain: BTreeMap::new(),
                percent: BTreeMap::new(), links: BTreeMap::new() };
            let mut rng = Normals::new(&format!("skills/career/{last}"));
            let mut next: Option<Known> = None;
            let (mut later, mut across): (Option<Later>, Vec<(i64, M)>) = (None, vec![]);
            let first = *self.stored.prints(data)?.keys().next().context("no speeds")?;
            drop(end);
            for y in (first..=last).rev() {
                let contests = self.contests(data, tx, y, &years)?;
                let mut steps = self.steps(data, tx, y, &contests, &years)?;
                let by = percent(&years, y)?;
                if let Some((t, m, link)) = then(&steps, &contests, by, later.as_ref().filter(|_| y >= LAP_TIMES))? {
                    later = Some(link);
                    across.push((y, m));
                    out.then.insert(y, t);
                }
                for b in look_back(&mut steps, &mut next, DRAWS, &mut rng)?.into_iter().rev() {
                    for (i, x) in contests[b.contest].field.iter().enumerate() {
                        let d = out.seasons.entry((x.driver.clone(), y)).or_insert_with(|| Driven { races: 0, race: vec![0.0; 1 + DRAWS], lap: vec![0.0; 1 + DRAWS] });
                        d.races += 1;
                        for q in 0..=DRAWS {
                            d.race[q] += b.race[(i, q)];
                            d.lap[q] += b.lap[(i, q)];
                        }
                        out.rain.entry(x.driver.clone()).or_insert_with(|| (0..=DRAWS).map(|q| b.rain[(i, q)]).collect());
                    }
                    let event = &contests[b.contest].event;
                    compared(&years, y, event, &mut |kind, a, b, wet| {
                        let (a, b) = if a <= b { (a, b) } else { (b, a) };
                        let n = out.links.entry((kind, y, a.into(), b.into())).or_default();
                        n.0 += 1;
                        n.1 += i32::from(wet);
                    });
                }
                out.percent.insert(y, by);
            }
            out.join(across);
            // against the average driver of the season's races
            let mut middle: BTreeMap<i64, (f64, [Vec<f64>; 2])> = BTreeMap::new();
            for ((_, y), d) in &out.seasons {
                let m = middle.entry(*y).or_insert_with(|| (0.0, [vec![0.0; 1 + DRAWS], vec![0.0; 1 + DRAWS]]));
                m.0 += d.races as f64;
                for (sum, own) in m.1.iter_mut().zip([&d.race, &d.lap]) {
                    sum.iter_mut().zip(own).for_each(|(a, b)| *a += b);
                }
            }
            for ((_, y), d) in &mut out.seasons {
                let ((all, m), n) = (&middle[y], d.races as f64);
                for (own, m) in [&mut d.race, &mut d.lap].into_iter().zip(m) {
                    own.iter_mut().zip(m).for_each(|(x, m)| *x = *x / n - m / all);
                }
            }
            Ok(out)
        })
    }
}

/// Every two teammates a Grand Prix compared: session, both drivers, in the rain.
fn compared(years: &Years, y: i64, event: &str, tell: &mut dyn FnMut(Kind, &str, &str, bool)) {
    for s in years.get(&y).into_iter().flat_map(|x| &x.sessions).filter(|s| s.event == event) {
        if s.source == Source::Lap && crate::champions::weak("qualifying", y) {
            continue;
        }
        let kind = if matches!(s.source, Source::Lap | Source::WetLap) { Kind::Lap } else { Kind::Race };
        let wet = matches!(s.source, Source::WetLap | Source::WetRace) || s.source == Source::Laps && years[&y].wet.get(event).is_some_and(|w| w[0] > 0.5);
        for (a, b, _) in s.pairs() {
            tell(kind, &a.driver, &b.driver, wet);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_driver_with_a_single_teammate_hangs_on_that_pair() {
        let mut l = Links::default();
        for (a, b) in [("a", "b"), ("b", "c"), ("a", "c"), ("c", "d"), ("x", "y")] {
            l.add(a, b, Kind::Race, false);
        }
        let (main, hangs) = l.grid();
        assert_eq!(main.len(), 4, "x and y are apart");
        assert_eq!(hangs.into_iter().collect::<Vec<_>>(), ["d"]);
        let mut l = Links::default();
        l.add("a", "b", Kind::Lap, false);
        assert_eq!(l.grid().1.len(), 2, "the same size: both sides");
    }
}
