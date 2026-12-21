//! The fastest drivers: every driver of a session ranked by their speed against teammates, each season measured in steps of its
//! own era. Qualifying from 1950, race pace from 1996. One output as of the latest race.
//!
//! Comparisons. Qualifying: before 1996 the gaps between drivers of one entrant and constructor (best times of the weekend,
//! [`champion_pace::early_pairs`]), from 1996 the dry qualifying rows of the unified teammate table. Race: that table's dry races
//! and sprints. A gap of 5 % or more is a car in trouble and left out. Every pair of teammates is one observation a season: the
//! mean gap, with the variance of one weekend's gap (the pairs' scatter around their own season means, within three seasons)
//! over the number of comparisons (a car shared by n drivers gives n(n-1)/2 pairs, each counted 2/n).
//!
//! The step of an era ([`spread`]): how far apart drivers are. The variance of the season mean gaps of teammates with five or more
//! comparisons within five seasons, minus their measurement variance, is twice the variance of a driver's speed. 80 % range: 400
//! redraws of the pairs.
//!
//! Skill. gap(a, b) = step(season) x (skill b - skill a). A driver's skill in a season = their own level (prior SD 1 step, changing
//! by [`DRIFT`] steps a year) + an age curve (straight lines between [`AGES`], smooth) + an effect of the first two seasons. All
//! solved together. The settings and each part were chosen by how well they predict pairs of teammates left out
//! ([`cross_validate`], `analysis fastest-drivers-check`).
//!
//! The ranking. A season's figure is the skill against the mean of that season's drivers (those with five or more comparisons), so
//! a steady change of the whole field, which cannot be told from a steady change with age, does not enter. Best three: three
//! measured seasons in a row (one missing season allowed) with the highest mean; career: every measured season; both weighted by
//! comparisons. Drivers with four measured seasons and 40 comparisons or more. 80 % ranges of the figure and of the place from
//! 4,000 joint draws.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use nalgebra::{Cholesky, DMatrix, DVector, Dyn};
use postgres::Transaction;

use crate::car_race::percentile;
use crate::champion_pace::{self, EARLY, MAX_PAIR_PCT};
use crate::normals::Normals;
use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills::{self, GapRow, STARTED};

pub const SESSIONS: [&str; 2] = ["qualifying", "race"];
/// How far a driver's level may move in a year (SD, steps).
pub const DRIFT: f64 = 0.5;
/// Knots of the age curve.
pub const AGES: [f64; 9] = [18.0, 22.0, 26.0, 30.0, 34.0, 38.0, 42.0, 46.0, 60.0];
/// SD of the age curve's change of slope from one stretch to the next (steps).
const AGE_BEND: f64 = 0.5;
/// Prior SD of a knot of the age curve, and of a first-season effect (steps).
const AGE_SD: f64 = 2.0;
const DEBUT_SD: f64 = 1.0;
/// The step where the model gives every era the same one (the check's comparison).
const ONE_STEP: f64 = 0.375;
/// Comparisons a pair needs to count in an era's step, and a driver needs for a measured season.
const MIN_PAIR: i64 = 5;
const MIN_SEASONS: usize = 4;
const MIN_COMPARISONS: i64 = 40;
const DRAWS: usize = 4000;
const SPREAD_DRAWS: usize = 400;

/// One gap: season, driver a, driver b, b's gap to a (%), weight.
pub type Gap = (i64, String, String, f64, f64);

/// One pair of teammates over one season.
#[derive(Debug, Clone, PartialEq)]
pub struct Pair {
    pub season: i64,
    pub a: String,
    pub b: String,
    /// b's mean gap to a, % of lap time.
    pub gap: f64,
    /// Variance of that mean from the weekends' scatter.
    pub var: f64,
    pub n: i64,
}

/// Birth years (with the month as a fraction) and first seasons.
#[derive(Debug, Default)]
pub struct People {
    pub born: HashMap<String, f64>,
    pub debut: HashMap<String, i64>,
}

impl People {
    fn age(&self, d: &str, season: i64) -> f64 {
        self.born.get(d).map_or(28.0, |b| season as f64 + 0.5 - b).clamp(AGES[0], AGES[AGES.len() - 1])
    }
}

/// What the model holds; the site uses [`Model::site`], the others are the check's comparisons.
#[derive(Debug, Clone, Copy)]
pub struct Model {
    /// Skills in steps of their era (otherwise the same step for every season).
    pub era: bool,
    pub age: bool,
    pub debut: bool,
    pub drift: f64,
}

impl Model {
    pub fn site() -> Self {
        Model { era: true, age: true, debut: true, drift: DRIFT }
    }

    fn step(&self, pairs: &[Pair], season: i64) -> f64 {
        if self.era { spread(pairs, season).unwrap_or(ONE_STEP) } else { ONE_STEP }
    }
}

/// Every pair of teammates of every season.
pub fn pairs(gaps: &[Gap]) -> Vec<Pair> {
    let mut by: BTreeMap<(i64, &str, &str), Vec<(f64, f64)>> = BTreeMap::new();
    for (s, a, b, g, w) in gaps.iter().filter(|g| g.3.abs() < MAX_PAIR_PCT) {
        let (a, b, g) = if a <= b { (a, b, *g) } else { (b, a, -*g) };
        by.entry((*s, a, b)).or_default().push((g, *w));
    }
    let mean = |v: &[(f64, f64)]| v.iter().map(|x| x.0).sum::<f64>() / v.len() as f64;
    // per season: squared scatter around the pairs' means, and its degrees of freedom
    let mut scatter: BTreeMap<i64, (f64, f64)> = BTreeMap::new();
    for ((s, _, _), v) in by.iter().filter(|(_, v)| v.len() > 1) {
        let m = mean(v);
        let e = scatter.entry(*s).or_default();
        e.0 += v.iter().map(|x| (x.0 - m).powi(2)).sum::<f64>();
        e.1 += v.len() as f64 - 1.0;
    }
    by.iter()
        .filter_map(|((s, a, b), v)| {
            let (ss, df) = scatter.range(s - 3..=s + 3).fold((0.0, 0.0), |t, (_, x)| (t.0 + x.0, t.1 + x.1));
            let weight: f64 = v.iter().map(|x| x.1).sum();
            (df > 0.0).then(|| Pair { season: *s, a: a.to_string(), b: b.to_string(), gap: mean(v), var: ss / df / weight, n: v.len() as i64 })
        })
        .collect()
}

/// The pairs' contributions to a season's step.
fn near(pairs: &[Pair], season: i64) -> Vec<f64> {
    pairs.iter().filter(|p| (p.season - season).abs() <= 5 && p.n >= MIN_PAIR).map(|p| (p.gap * p.gap - p.var) / 2.0).collect()
}

fn step(v: &[f64]) -> Option<f64> {
    (!v.is_empty()).then(|| (v.iter().sum::<f64>() / v.len() as f64).max(0.01).sqrt())
}

/// The SD of a driver's speed around a season, % of lap time: one step.
pub fn spread(pairs: &[Pair], season: i64) -> Option<f64> {
    step(&near(pairs, season))
}

fn spread_range(session: &str, pairs: &[Pair], season: i64) -> Option<(f64, f64)> {
    let v = near(pairs, season);
    let mut rng = Normals::new(&format!("fastest/{session}/{season}"));
    let mut d: Vec<f64> = (0..SPREAD_DRAWS).filter_map(|_| step(&(0..v.len()).map(|_| v[rng.below(v.len())]).collect::<Vec<_>>())).collect();
    (!d.is_empty()).then(|| (percentile(&mut d, 10.0), percentile(&mut d, 90.0)))
}

/// A driver-season as a sum of parameters: (parameter, weight).
type Terms = Vec<(usize, f64)>;

pub struct Fit {
    /// Driver-seasons in a fixed order; their place in `beta`.
    at: BTreeMap<(String, i64), usize>,
    pub(crate) beta: DVector<f64>,
    pub(crate) chol: Cholesky<f64, Dyn>,
    model: Model,
}

impl Fit {
    fn terms(&self, level: usize, d: &str, season: i64, who: &People) -> Terms {
        terms(&self.model, self.at.len(), level, d, season, who)
    }
}

/// `n`: the driver-seasons, whose levels come first among the parameters; `level`: the place of this one's.
fn terms(m: &Model, n: usize, level: usize, d: &str, season: i64, who: &People) -> Terms {
    let mut t = vec![(level, 1.0)];
    if m.age {
        let x = who.age(d, season);
        let i = AGES.iter().rposition(|k| *k <= x).unwrap_or(0).min(AGES.len() - 2);
        let f = (x - AGES[i]) / (AGES[i + 1] - AGES[i]);
        t.push((n + i, 1.0 - f));
        t.push((n + i + 1, f));
    }
    let years = season - who.debut.get(d).copied().unwrap_or(season);
    if m.debut && (0..2).contains(&years) {
        t.push((n + AGES.len() + years as usize, 1.0));
    }
    t
}

/// The difference b - a of two driver-seasons.
fn minus(b: Terms, a: Terms) -> Terms {
    let mut t: BTreeMap<usize, f64> = BTreeMap::new();
    for (i, w) in b {
        *t.entry(i).or_default() += w;
    }
    for (i, w) in a {
        *t.entry(i).or_default() -= w;
    }
    t.into_iter().filter(|x| x.1 != 0.0).collect()
}

pub fn fit(pairs: &[Pair], who: &People, model: Model) -> Result<Fit> {
    let keys: BTreeSet<(String, i64)> = pairs.iter().flat_map(|p| [(p.a.clone(), p.season), (p.b.clone(), p.season)]).collect();
    let at: BTreeMap<(String, i64), usize> = keys.into_iter().zip(0..).collect();
    let n = at.len();
    let p = n + AGES.len() + 2;
    let seasons: BTreeSet<i64> = pairs.iter().map(|p| p.season).collect();
    let steps: BTreeMap<i64, f64> = seasons.into_iter().map(|s| (s, model.step(pairs, s))).collect();
    let mut m = DMatrix::<f64>::zeros(p, p);
    let mut b = DVector::<f64>::zeros(p);
    for x in pairs {
        let of = |d: &String| terms(&model, n, at[&(d.clone(), x.season)], d, x.season, who);
        let row = minus(of(&x.b), of(&x.a));
        let k = steps[&x.season];
        for &(i, vi) in &row {
            b[i] += k * vi * x.gap / x.var;
            for &(j, vj) in &row {
                m[(i, j)] += k * k * vi * vj / x.var;
            }
        }
    }
    // a driver's seasons, in order (the keys are sorted): the first has the level's prior, each next one moves from the last
    let mut last: Option<(&str, i64, usize)> = None;
    for ((d, s), &i) in &at {
        match last {
            Some((ld, ls, j)) if ld == d => {
                let w = 1.0 / (model.drift * model.drift * (s - ls) as f64);
                m[(i, i)] += w;
                m[(j, j)] += w;
                m[(i, j)] -= w;
                m[(j, i)] -= w;
            }
            _ => m[(i, i)] += 1.0,
        }
        last = Some((d, *s, i));
    }
    for i in 0..AGES.len() {
        m[(n + i, n + i)] += 1.0 / (AGE_SD * AGE_SD);
    }
    for i in 0..AGES.len() - 2 {
        let q = [(n + i, 1.0), (n + i + 1, -2.0), (n + i + 2, 1.0)];
        for (a, x) in q {
            for (c, y) in q {
                m[(a, c)] += x * y / (AGE_BEND * AGE_BEND);
            }
        }
    }
    for i in 0..2 {
        m[(n + AGES.len() + i, n + AGES.len() + i)] += 1.0 / (DEBUT_SD * DEBUT_SD);
    }
    let chol = m.cholesky().context("the fastest drivers' fit is not positive definite")?;
    let beta = chol.solve(&b);
    Ok(Fit { at, beta, chol, model })
}

/// How well a model predicts teammates it has not seen: a tenth of the pair-seasons left out at a time (every tenth in their
/// fixed order). (mean log likelihood, root mean square error in %, pair-seasons predicted).
pub fn cross_validate(pairs: &[Pair], who: &People, model: Model) -> Result<(f64, f64, usize)> {
    let folds: Vec<Result<Vec<(f64, f64)>>> = std::thread::scope(|s| {
        let hs: Vec<_> = (0..10usize).map(|f| s.spawn(move || fold(pairs, who, model, f))).collect();
        hs.into_iter().map(|h| h.join().expect("a fold of the check")).collect()
    });
    let all: Vec<(f64, f64)> = folds.into_iter().collect::<Result<Vec<_>>>()?.concat();
    let n = all.len() as f64;
    Ok((all.iter().map(|x| x.0).sum::<f64>() / n, (all.iter().map(|x| x.1).sum::<f64>() / n).sqrt(), all.len()))
}

/// (log likelihood, squared error) of each pair-season of one fold whose drivers are both in the others.
fn fold(pairs: &[Pair], who: &People, model: Model, f: usize) -> Result<Vec<(f64, f64)>> {
    let train: Vec<Pair> = pairs.iter().enumerate().filter(|(i, _)| i % 10 != f).map(|(_, p)| p.clone()).collect();
    let fit = fit(&train, who, model)?;
    // the driver's nearest fitted season (the earlier of two): (distance, season, place)
    let closest = |d: &str, s: i64| fit.at.range((d.to_string(), i64::MIN)..=(d.to_string(), i64::MAX)).map(|(k, &i)| ((k.1 - s).abs(), k.1, i)).min();
    let mut out = Vec::new();
    for x in pairs.iter().skip(f).step_by(10) {
        let (Some((da, _, ia)), Some((db, _, ib))) = (closest(&x.a, x.season), closest(&x.b, x.season)) else { continue };
        let k = model.step(&train, x.season);
        let mut v = DVector::<f64>::zeros(fit.beta.len());
        for (i, w) in minus(fit.terms(ib, &x.b, x.season, who), fit.terms(ia, &x.a, x.season, who)) {
            v[i] = k * w;
        }
        let err = x.gap - v.dot(&fit.beta);
        let var = v.dot(&fit.chol.solve(&v)) + x.var + (model.drift * k).powi(2) * (da + db) as f64;
        out.push((-0.5 * ((2.0 * std::f64::consts::PI * var).ln() + err * err / var), err * err));
    }
    Ok(out)
}

/// One driver's line of a ranking. Figures in steps ahead of the average driver of their seasons.
#[derive(Debug, Clone)]
pub struct Line {
    pub driver: String,
    pub rank: i32,
    pub first: i64,
    pub last: i64,
    pub steps: f64,
    pub lo: f64,
    pub hi: f64,
    pub rank_lo: i32,
    pub rank_hi: i32,
    pub comparisons: i64,
    /// The teammates of those seasons with the most comparisons, at most three.
    pub mates: Vec<String>,
}

/// One measured season of a driver against its field: the weights of the model's parameters in "steps ahead of the average driver
/// of the season", and the driver's comparisons with teammates that season.
pub(crate) struct Year {
    pub season: i64,
    pub w: DVector<f64>,
    pub n: i64,
}

/// Every driver's measured seasons ([`MIN_PAIR`] comparisons or more), in order.
pub(crate) fn years(pairs: &[Pair], who: &People, fit: &Fit) -> BTreeMap<String, Vec<Year>> {
    let mut seen: BTreeMap<(&str, i64), i64> = BTreeMap::new();
    for p in pairs {
        *seen.entry((&p.a, p.season)).or_default() += p.n;
        *seen.entry((&p.b, p.season)).or_default() += p.n;
    }
    let p = fit.beta.len();
    let mut rows: BTreeMap<i64, Vec<(&str, DVector<f64>)>> = BTreeMap::new();
    for ((d, s), &i) in &fit.at {
        if seen[&(d.as_str(), *s)] >= MIN_PAIR {
            let mut v = DVector::<f64>::zeros(p);
            for (j, w) in fit.terms(i, d, *s, who) {
                v[j] = w;
            }
            rows.entry(*s).or_default().push((d, v));
        }
    }
    // each season against its field (the field minus the driver: a lower time is quicker)
    let mut of: BTreeMap<String, Vec<Year>> = BTreeMap::new();
    for (s, v) in rows {
        let mean = v.iter().fold(DVector::<f64>::zeros(p), |m, x| m + &x.1) / v.len() as f64;
        for (d, x) in v {
            of.entry(d.to_string()).or_default().push(Year { season: s, w: &mean - x, n: seen[&(d, s)] });
        }
    }
    of
}

/// Seasons enough to rank a driver.
pub(crate) fn enough(v: &[Year]) -> bool {
    v.len() >= MIN_SEASONS && v.iter().map(|y| y.n).sum::<i64>() >= MIN_COMPARISONS
}

/// Three measured seasons in a row (one missing season allowed) with the highest mean, weighted by comparisons. `value`: the
/// figure of the i-th season. The place of the first.
pub(crate) fn best_three(v: &[Year], value: &dyn Fn(usize) -> f64) -> Option<usize> {
    let mut best: Option<(f64, usize)> = None;
    for i in 0..v.len().saturating_sub(2) {
        if v[i + 2].season - v[i].season > 3 {
            continue;
        }
        let n: i64 = v[i..i + 3].iter().map(|y| y.n).sum();
        let x = (i..i + 3).map(|j| value(j) * (v[j].n as f64 / n as f64)).sum::<f64>();
        if best.is_none_or(|b| x > b.0) {
            best = Some((x, i));
        }
    }
    best.map(|b| b.1)
}

/// The ranking over each driver's best three seasons (`best`) or their whole career.
pub fn board(session: &str, pairs: &[Pair], who: &People, fit: &Fit, best: bool) -> Result<Vec<Line>> {
    let of = years(pairs, who, fit);
    let p = fit.beta.len();
    // the seasons' mean weighted by comparisons, and the comparisons
    let combine = |v: &[Year]| -> (DVector<f64>, i64) {
        let n: i64 = v.iter().map(|y| y.n).sum();
        (v.iter().fold(DVector::zeros(p), |m, y| m + &y.w * (y.n as f64 / n as f64)), n)
    };
    let mut lines: Vec<Line> = Vec::new();
    let mut cols: Vec<DVector<f64>> = Vec::new();
    for (d, v) in &of {
        if !enough(v) {
            continue;
        }
        let v: &[Year] = if best {
            let Some(i) = best_three(v, &|j| v[j].w.dot(&fit.beta)) else { continue };
            &v[i..i + 3]
        } else {
            v
        };
        let (w, n) = combine(v);
        let years: BTreeSet<i64> = v.iter().map(|y| y.season).collect();
        let mut mates: BTreeMap<&str, i64> = BTreeMap::new();
        for x in pairs.iter().filter(|x| years.contains(&x.season) && (x.a == *d || x.b == *d)) {
            *mates.entry(if x.a == *d { &x.b } else { &x.a }).or_default() += x.n;
        }
        let mut mates: Vec<(&str, i64)> = mates.into_iter().collect();
        mates.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        lines.push(Line {
            driver: d.to_string(), rank: 0, first: v[0].season, last: v[v.len() - 1].season, steps: w.dot(&fit.beta), lo: 0.0, hi: 0.0, rank_lo: 0, rank_hi: 0,
            comparisons: n, mates: mates.into_iter().take(3).map(|x| x.0.to_string()).collect(),
        });
        cols.push(w);
    }
    if lines.is_empty() {
        return Ok(lines);
    }
    let a = DMatrix::from_columns(&cols);
    // joint draws of the lines from the fit's own factor (their covariance alone is singular when a whole field is ranked)
    let l = fit.chol.l().solve_lower_triangular(&a).context("the fastest drivers' draws")?.transpose();
    let k = lines.len();
    let mut rng = Normals::new(&format!("fastest/{session}/{}", if best { "best3" } else { "career" }));
    let (mut values, mut places) = (vec![Vec::with_capacity(DRAWS); k], vec![Vec::with_capacity(DRAWS); k]);
    for _ in 0..DRAWS {
        let x = &l * DVector::from_fn(p, |_, _| rng.normal());
        let mut order: Vec<(f64, usize)> = (0..k).map(|i| (lines[i].steps + x[i], i)).collect();
        order.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (r, (v, i)) in order.into_iter().enumerate() {
            values[i].push(v);
            places[i].push(r as f64 + 1.0);
        }
    }
    for (i, x) in lines.iter_mut().enumerate() {
        (x.lo, x.hi) = (percentile(&mut values[i], 10.0), percentile(&mut values[i], 90.0));
        (x.rank_lo, x.rank_hi) = (percentile(&mut places[i], 10.0).round() as i32, percentile(&mut places[i], 90.0).round() as i32);
    }
    lines.sort_by(|a, b| b.steps.total_cmp(&a.steps).then(a.driver.cmp(&b.driver)));
    for (i, x) in lines.iter_mut().enumerate() {
        x.rank = i as i32 + 1;
    }
    Ok(lines)
}

/// The exact teammates.unified and results.race outputs a target names.
pub(crate) fn upstream_ids(tx: &mut Transaction, target: &Target) -> Result<(Vec<i64>, Vec<i64>)> {
    let mut ids = |kind: &str| -> Result<Vec<i64>> {
        let fps: BTreeMap<String, String> =
            target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
        Ok(crate::champions::output_ids(tx, kind, &fps)?.into_values().collect())
    };
    Ok((ids(UP[0])?, ids(UP[1])?))
}

/// The pairs of both sessions and the drivers' ages and first seasons, from exactly these outputs.
pub(crate) fn load(tx: &mut Transaction, root: &std::path::Path, unified: &[i64], results: &[i64]) -> Result<([Vec<Pair>; 2], People)> {
    let mut who = People::default();
    for r in tx.query(&format!("select driver_id, min(season), min(to_char(driver_date_of_birth, 'YYYY-MM')) from analysis.event_results
                                where output_id = any($1) and session = 'race' and {STARTED} group by 1"), &[&results])? {
        let (d, born): (String, Option<String>) = (r.get(0), r.get(2));
        who.debut.insert(d.clone(), r.get::<_, i32>(1) as i64);
        if let Some(b) = born {
            who.born.insert(d, b[..4].parse::<f64>()? + (b[5..7].parse::<f64>()? - 1.0) / 12.0);
        }
    }
    let mut laps = champion_pace::early_laps(root)?;
    laps.retain(|l| l.season < 1996);
    let (early, var) = champion_pace::early_pairs(&laps);
    // early_pairs' variance is its decade's times n/2 for a car shared by n drivers: the weight is 2/n
    let mut quali: Vec<Gap> = early.into_iter().map(|r| (r.season, r.driver_a, r.driver_b, r.gap_pct, var[&(r.season / 10)] / r.m2)).collect();
    let mut race: Vec<Gap> = Vec::new();
    for r in tx.query(&format!("select {} from analysis.teammate_gaps where output_id = any($1) and {} order by {}", skills::GAP_COLUMNS, skills::GAP_FILTER,
                               skills::GAP_ORDER), &[&unified])? {
        let r = GapRow::from_row(&r);
        if r.wet || r.uncertain || is_sealed(&r.event) {
            continue;
        }
        let to = if r.session.starts_with("qualifying") { &mut quali } else { &mut race };
        to.push((r.season, r.driver_a, r.driver_b, r.gap_pct, 1.0));
    }
    Ok(([pairs(&quali), pairs(&race)], who))
}

/// Prints how well the site's model and its alternatives predict teammates left out (reads the current outputs).
pub fn check(client: &mut postgres::Client, root: &std::path::Path) -> Result<()> {
    let mut tx = client.transaction()?;
    let mut current = |kind: &str| -> Result<Vec<i64>> {
        Ok(tx.query("select id from analysis.outputs where kind = $1 and current order by id", &[&kind])?.iter().map(|r| r.get(0)).collect())
    };
    let (uni, results) = (current("teammates.unified")?, current("results.race")?);
    let (all, who) = load(&mut tx, root, &uni, &results)?;
    let site = Model::site();
    let plain = Model { era: false, age: false, debut: false, drift: 0.27 };
    for (session, pairs) in SESSIONS.iter().zip(&all) {
        println!("{session}: {} pairs of teammates over a season, each left out once", pairs.len());
        for (label, m) in [
            ("one step for every era, no age", plain),
            ("+ first seasons", Model { debut: true, ..plain }),
            ("+ the era's own step", Model { age: false, drift: 0.25, ..site }),
            ("+ age", Model { drift: 0.25, ..site }),
            ("yearly change 0.35", Model { drift: 0.35, ..site }),
            ("yearly change 0.5 (the site's)", site),
            ("yearly change 0.7", Model { drift: 0.7, ..site }),
            ("yearly change 1.0", Model { drift: 1.0, ..site }),
        ] {
            let (ll, e, n) = cross_validate(pairs, &who, m)?;
            println!("  {label:34} log likelihood {ll:8.4}   error {e:.3} %   {n} predicted");
        }
    }
    Ok(())
}

pub struct FastestDrivers {
    /// teammates.unified (season), results.race (event)
    up: crate::threads::Once<[BTreeMap<String, String>; 2]>,
}

const UP: [&str; 2] = ["teammates.unified", "results.race"];

impl FastestDrivers {
    pub fn new() -> Self {
        FastestDrivers { up: crate::threads::Once::new() }
    }

    fn upstream(&self, data: &DataVersions) -> Result<&[BTreeMap<String, String>; 2]> {
        self.up.get_or_make(|| {
            let fp = |p: &dyn Product| -> Result<BTreeMap<String, String>> {
                Ok(p.targets(data)?
                    .into_iter()
                    .filter(|t| !is_sealed(&t.scope_key))
                    .map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs)))
                    .collect())
            };
            Ok([fp(&crate::teammates::unified::TeammatesUnified::new())?, fp(&crate::history::results::EventTable::race())?])
        })?;
        Ok(self.up.get().unwrap())
    }
}

impl Default for FastestDrivers {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for FastestDrivers {
    fn kind(&self) -> &'static str {
        "drivers.fastest"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let up = self.upstream(data)?;
        let Some(latest) = up[1].keys().max().cloned() else { return Ok(vec![]) };
        let mut inputs = Inputs::new();
        for (kind, fps) in UP.iter().zip(up) {
            for (scope, fp) in fps {
                inputs.insert(format!("{kind}/{scope}"), fp.clone());
            }
        }
        inputs.insert(format!("table/{EARLY}"), data.table(EARLY)?);
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let (uni, results) = upstream_ids(tx, target)?;
        let (all, who) = load(tx, data.root(), &uni, &results)?;
        let mut driver_spread_rows = crate::rows::Rows::of(
            tx,
            "analysis.driver_spread",
            "output_id, session, season, step_pct, step_lo, step_hi",
        )?;
        let mut fastest_drivers_rows = crate::rows::Rows::of(
            tx,
            "analysis.fastest_drivers",
            "output_id, session, span, rank, driver_id, first_season, last_season, steps, steps_lo, steps_hi,
             rank_lo, rank_hi, comparisons, mates",
        )?;
        for (session, pairs) in SESSIONS.iter().zip(&all) {
            for season in pairs.iter().map(|p| p.season).collect::<BTreeSet<i64>>() {
                if let (Some(step), Some((lo, hi))) = (spread(pairs, season), spread_range(session, pairs, season)) {
                    driver_spread_rows.add(&[&out_id, session, &(season as i32), &step, &lo, &hi])?;
                }
            }
            let fit = fit(pairs, &who, Model::site())?;
            for (span, best) in [("best3", true), ("career", false)] {
                for x in board(session, pairs, &who, &fit, best)? {
                    fastest_drivers_rows.add(&[&out_id, session, &span, &x.rank, &x.driver, &(x.first as i32), &(x.last as i32), &x.steps, &x.lo, &x.hi, &x.rank_lo, &x.rank_hi,
                          &(x.comparisons as i32), &x.mates])?;
                }
            }
        }
        driver_spread_rows.save(tx)?;
        fastest_drivers_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Five drivers in a ring of teams over six seasons, each `size` % slower than the one before, with a small scatter.
    fn ring(from: i64, size: f64) -> Vec<Gap> {
        let mut v = Vec::new();
        for s in from..from + 6 {
            for (i, (a, b)) in [(0, 1), (1, 2), (2, 3), (3, 4), (0, 4)].into_iter().enumerate() {
                for k in 0..12 {
                    let noise = [0.02, -0.02, 0.01, -0.01][(k + i) % 4] * size;
                    v.push((s, format!("{from}-{a}"), format!("{from}-{b}"), (b - a) as f64 * size + noise, 1.0));
                }
            }
        }
        v
    }

    #[test]
    fn a_pair_is_the_same_whichever_driver_comes_first() {
        let g = |a: &str, b: &str, g: f64| (2000, a.to_string(), b.to_string(), g, 1.0);
        let p = pairs(&[g("a", "b", 0.4), g("b", "a", -0.6), g("a", "b", 7.0)]);
        assert_eq!(p.len(), 1);
        assert!((p[0].gap - 0.5).abs() < 1e-12 && p[0].n == 2, "the 7 % gap is a car in trouble");
        assert!((p[0].var - 0.01).abs() < 1e-12, "scatter 0.02 over two comparisons");
    }

    #[test]
    fn an_era_with_bigger_gaps_counts_the_same_after_its_step() {
        let all = pairs(&[ring(1960, 0.8), ring(2010, 0.2)].concat());
        assert!(spread(&all, 1962).unwrap() / spread(&all, 2012).unwrap() > 3.9);
        let who = People::default();
        let fit = fit(&all, &who, Model::site()).unwrap();
        let b = board("test", &all, &who, &fit, false).unwrap();
        let at = |d: &str| b.iter().find(|x| x.driver == d).unwrap();
        assert!((at("1960-0").steps - at("2010-0").steps).abs() < 0.05, "{} {}", at("1960-0").steps, at("2010-0").steps);
        assert!(at("1960-0").steps > at("1960-1").steps && at("2010-4").steps < 0.0);
        assert!(b.iter().all(|x| x.rank_lo <= x.rank_hi && x.lo <= x.steps && x.steps <= x.hi));
        assert_eq!(at("2010-0").mates, ["2010-1", "2010-4"]);
    }

    #[test]
    fn short_careers_are_not_ranked() {
        let mut g = ring(2010, 0.2);
        g.extend((0..45).map(|k| (2010 + k % 3, "2010-0".to_string(), "guest".to_string(), -0.5 + 0.01 * (k % 2) as f64, 1.0)));
        let all = pairs(&g);
        let who = People::default();
        let f = fit(&all, &who, Model::site()).unwrap();
        let b = board("test", &all, &who, &f, true).unwrap();
        assert!(b.len() == 5 && b.iter().all(|x| x.driver != "guest"), "45 comparisons, but three seasons only");
    }

    #[test]
    fn age_and_the_first_seasons_enter_a_drivers_terms() {
        let who = People { born: [("a".to_string(), 1990.0)].into(), debut: [("a".to_string(), 2010)].into() };
        let t = terms(&Model::site(), 10, 4, "a", 2011, &who);
        // 21.5 years: between the knots 18 and 22; the second season
        assert_eq!(t.iter().map(|x| x.0).collect::<Vec<_>>(), [4, 10, 11, 10 + AGES.len() + 1]);
        assert!((t[2].1 - 0.875).abs() < 1e-12);
        assert_eq!(terms(&Model::site(), 10, 4, "a", 2012, &who).len(), 3);
    }
}
