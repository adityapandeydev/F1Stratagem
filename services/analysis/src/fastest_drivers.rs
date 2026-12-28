//! The fastest drivers: every driver of a session ranked by their skill with everything known today ([`crate::level::skill::Career`]).
//! Qualifying from 1950, race pace from 1996. One output as of the latest race.
//!
//! The ranking. A season's figure is the skill against the average driver of that season's races. Best three: three measured seasons in a
//! row (one missing season allowed) with the highest mean; career: every measured season; both weighted by comparisons. A season is measured
//! from five comparisons with a teammate; ranked are drivers with four such seasons and 40 comparisons or more. 80 % ranges of the figure
//! and of the place from the joint draws of all careers.
//!
//! Steps ([`STEP`]). How far apart drivers are, the same in every season: a skill is measured in the usual gap between teammates of its time.
//!
//! How far apart drivers were in % of a lap ([`spread`]) is measured by itself. Every pair of teammates is one observation a season: the
//! mean gap, with the variance of one weekend's gap (the pairs' scatter around their own season means, within three seasons) over the
//! number of comparisons (a car shared by n drivers gives n(n-1)/2 pairs, each counted 2/n). Qualifying before 1996 from the weekend's
//! best times ([`crate::level::speeds`]), from 1996 dry qualifying, races and sprints of the unified teammate table. A gap of 5 % or more is a
//! car in trouble and left out. The variance of the season means of teammates with five or more comparisons within five seasons, minus their
//! measurement variance, is twice the variance of a driver's speed. 80 % range: 400 redraws of the pairs.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::Result;
use postgres::Transaction;

use crate::car_race::percentile;
use crate::champion_pace::MAX_PAIR_PCT;
use crate::history::results::EventTable;
use crate::level::skill::{Career, Kind};
use crate::level::speeds::{Source, Years, LAP_TIMES};
use crate::level::{DRIVER_LAP_SD, LAP, NEW_DRIVER_SD};
use crate::normals::Normals;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills;

/// Both sessions, each with its first season.
pub const SESSIONS: [(Kind, i64); 2] = [(Kind::Lap, 1950), (Kind::Race, LAP_TIMES)];
/// Comparisons a pair needs to count in an era's step, and a driver needs for a measured season.
const MIN_PAIR: i64 = 5;
const MIN_SEASONS: usize = 4;
const MIN_COMPARISONS: i64 = 40;
const SPREAD_DRAWS: usize = 400;

/// How far apart drivers are taken to be (SD, points).
fn step_of(kind: Kind) -> f64 {
    if kind == Kind::Race { NEW_DRIVER_SD } else { ((LAP * NEW_DRIVER_SD).powi(2) + DRIVER_LAP_SD.powi(2)).sqrt() }
}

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

/// One measured season of a driver: points against the average driver of the season (the answer, then the draws), and the comparisons
/// with teammates.
pub(crate) struct Year<'a> {
    pub season: i64,
    pub points: &'a [f64],
    pub n: i64,
}

/// Every driver's measured seasons ([`MIN_PAIR`] comparisons or more) from `first` on, in order.
pub(crate) fn years(career: &Career, kind: Kind, first: i64) -> BTreeMap<&str, Vec<Year<'_>>> {
    let count: HashMap<i64, HashMap<&str, (i32, i32)>> = career.percent.keys().filter(|y| **y >= first).map(|y| (*y, career.comparisons(kind, *y))).collect();
    let mut of: BTreeMap<&str, Vec<Year>> = BTreeMap::new();
    for ((d, y), x) in &career.seasons {
        let n = count.get(y).and_then(|c| c.get(d.as_str())).map_or(0, |n| n.0 as i64);
        if n >= MIN_PAIR {
            of.entry(d).or_default().push(Year { season: *y, points: x.of(kind), n });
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

/// The ranking over each driver's best three seasons (`best`) or their whole career; `step`: points of one step; `mates`: the
/// comparisons of a season by pair.
fn board<'a>(of: &BTreeMap<&str, Vec<Year>>, step: f64, best: bool, mates: &dyn Fn(i64) -> Vec<(&'a str, &'a str, (i32, i32))>) -> Vec<Line> {
    let mut lines: Vec<(Line, Vec<f64>)> = vec![];
    for (d, v) in of.iter().filter(|x| enough(x.1)) {
        let v: &[Year] = if best {
            let Some(i) = best_three(v, &|j| v[j].points[0]) else { continue };
            &v[i..i + 3]
        } else {
            v
        };
        // the seasons' mean weighted by comparisons
        let n: i64 = v.iter().map(|y| y.n).sum();
        let mut x = vec![0.0; v[0].points.len()];
        for y in v {
            x.iter_mut().zip(y.points).for_each(|(a, p)| *a += p * (y.n as f64 / n as f64) / step);
        }
        let mut with: BTreeMap<&str, i32> = BTreeMap::new();
        for (a, b, n) in v.iter().flat_map(|y| mates(y.season)).filter(|x| x.0 == *d || x.1 == *d) {
            *with.entry(if a == *d { b } else { a }).or_default() += n.0;
        }
        let mut with: Vec<(&str, i32)> = with.into_iter().collect();
        with.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        let steps = x[0];
        let mut own = x[1..].to_vec();
        lines.push((Line {
            driver: d.to_string(), rank: 0, first: v[0].season, last: v[v.len() - 1].season, steps, lo: percentile(&mut own, 10.0), hi: percentile(&mut own, 90.0),
            rank_lo: 0, rank_hi: 0, comparisons: n, mates: with.into_iter().take(3).map(|x| x.0.to_string()).collect(),
        }, x.split_off(1)));
    }
    let mut places: Vec<Vec<f64>> = vec![vec![]; lines.len()];
    for q in 0..lines.first().map_or(0, |l| l.1.len()) {
        let mut order: Vec<usize> = (0..lines.len()).collect();
        order.sort_by(|a, b| lines[*b].1[q].total_cmp(&lines[*a].1[q]));
        for (r, i) in order.into_iter().enumerate() {
            places[i].push(r as f64 + 1.0);
        }
    }
    let mut lines: Vec<Line> = lines.into_iter().zip(places).map(|((mut l, _), mut p)| {
        (l.rank_lo, l.rank_hi) = (percentile(&mut p, 10.0).round() as i32, percentile(&mut p, 90.0).round() as i32);
        l
    }).collect();
    lines.sort_by(|a, b| b.steps.total_cmp(&a.steps).then(a.driver.cmp(&b.driver)));
    for (i, x) in lines.iter_mut().enumerate() {
        x.rank = i as i32 + 1;
    }
    lines
}

/// The outputs of a kind that a target names.
pub(crate) fn named(tx: &mut Transaction, target: &Target, kind: &str) -> Result<Vec<i64>> {
    let fps: BTreeMap<String, String> = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
    Ok(crate::champions::output_ids(tx, kind, &fps)?.into_values().collect())
}

/// The pairs of teammates of both sessions, for how far apart drivers were.
fn load(tx: &mut Transaction, years: &Years, unified: &[i64]) -> Result<[Vec<Pair>; 2]> {
    let (mut quali, mut race): (Vec<Gap>, Vec<Gap>) = (vec![], vec![]);
    for (y, s) in years.range(..LAP_TIMES).flat_map(|(y, x)| x.sessions.iter().filter(|s| s.source == Source::Lap).map(move |s| (*y, s))) {
        for (a, b, _) in s.pairs() {
            let shared = s.drivers.iter().filter(|x| x.team == a.team && x.entrant == a.entrant).count();
            quali.push((y, a.driver.clone(), b.driver.clone(), (b.gap - a.gap) / (1.0 + a.gap / 100.0), 2.0 / shared as f64));
        }
    }
    for r in tx.query(&format!("select season, session, driver_a, driver_b, gap_pct, event_key from analysis.teammate_gaps where output_id = any($1) and {} and fit_condition not in
                                ('wet or mixed', 'uncertain') order by {}", skills::GAP_FILTER, skills::GAP_ORDER), &[&unified])? {
        if is_sealed(r.get(5)) {
            continue;
        }
        let to = if r.get::<_, &str>(1).starts_with("qualifying") { &mut quali } else { &mut race };
        to.push((r.get::<_, i32>(0) as i64, r.get(2), r.get(3), r.get(4), 1.0));
    }
    Ok([pairs(&quali), pairs(&race)])
}

#[derive(Default)]
pub struct FastestDrivers;

impl FastestDrivers {
    pub fn new() -> Self {
        FastestDrivers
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
        let Some(latest) = EventTable::race().targets(data)?.into_iter().map(|t| t.scope_key).filter(|e| !is_sealed(e)).max() else { return Ok(vec![]) };
        let mut inputs = data.skills.inputs(data, latest[..4].parse()?)?;
        let unified = crate::teammates::unified::TeammatesUnified::new();
        inputs.extend(unified.targets(data)?.into_iter().map(|t| (format!("{}/{}", unified.kind(), t.scope_key), fingerprint(unified.kind(), &t.inputs))));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let last: i64 = target.as_of_event[..4].parse()?;
        let unified = named(tx, target, "teammates.unified")?;
        let speeds = data.skills.years(data, tx, last)?;
        let all = load(tx, &speeds, &unified)?;
        let career = data.skills.career(data, tx, last)?;
        let mut driver_spread_rows = crate::rows::Rows::of(tx, "analysis.driver_spread", "output_id, session, season, step_pct, step_lo, step_hi")?;
        let mut fastest_drivers_rows = crate::rows::Rows::of(
            tx,
            "analysis.fastest_drivers",
            "output_id, session, span, rank, driver_id, first_season, last_season, steps, steps_lo, steps_hi,
             rank_lo, rank_hi, comparisons, mates",
        )?;
        for ((kind, first), pairs) in SESSIONS.iter().zip(&all) {
            let session = kind.name();
            for season in pairs.iter().map(|p| p.season).collect::<BTreeSet<i64>>() {
                if let (Some(step), Some((lo, hi))) = (spread(pairs, season), spread_range(session, pairs, season)) {
                    driver_spread_rows.add(&[&out_id, &session, &(season as i32), &step, &lo, &hi])?;
                }
            }
            let of = years(&career, *kind, *first);
            for (span, best) in [("best3", true), ("career", false)] {
                for x in board(&of, step_of(*kind), best, &|y| career.compared(*kind, y)) {
                    fastest_drivers_rows.add(&[&out_id, &session, &span, &x.rank, &x.driver, &(x.first as i32), &(x.last as i32), &x.steps, &x.lo, &x.hi, &x.rank_lo, &x.rank_hi,
                          &(x.comparisons as i32), &x.mates])?;
                }
            }
        }
        driver_spread_rows.save(tx)?;
        fastest_drivers_rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pair_is_the_same_whichever_driver_comes_first() {
        let g = |a: &str, b: &str, g: f64| (2000, a.to_string(), b.to_string(), g, 1.0);
        let p = pairs(&[g("a", "b", 0.4), g("b", "a", -0.6), g("a", "b", 7.0)]);
        assert_eq!(p.len(), 1);
        assert!((p[0].gap - 0.5).abs() < 1e-12 && p[0].n == 2, "the 7 % gap is a car in trouble");
        assert!((p[0].var - 0.01).abs() < 1e-12, "scatter 0.02 over two comparisons");
    }

    #[test]
    fn the_quicker_driver_leads_and_short_careers_are_not_ranked() {
        // the answer and three draws a season
        let draws = |x: f64| vec![x, x - 1.0, x, x + 1.0];
        let v: Vec<Vec<f64>> = [100.0, 200.0, 300.0, 100.0, 50.0].map(draws).into();
        let year = |i: usize, season: i64, n: i64| Year { season, points: &v[i], n };
        let of = BTreeMap::from([("quick", vec![year(0, 2001, 10), year(1, 2002, 10), year(2, 2003, 10), year(3, 2004, 20)]),
            ("slow", (0..4).map(|k| year(4, 2001 + k, 12)).collect()), ("guest", (0..3).map(|k| year(2, 2001 + k, 45)).collect())]);
        let mates = |y: i64| if y == 2001 { vec![("quick", "slow", (10, 0))] } else { vec![] };
        let b = board(&of, 100.0, true, &mates);
        assert_eq!(b.iter().map(|x| (x.driver.as_str(), x.rank, x.first)).collect::<Vec<_>>(), [("quick", 1, 2001), ("slow", 2, 2001)]);
        assert!((b[0].steps - 2.0).abs() < 1e-12 && b[0].lo < 2.0 && b[0].hi > 2.0 && (b[0].rank_lo, b[0].rank_hi) == (1, 1));
        assert_eq!(b[0].mates, ["slow"]);
        let all = board(&of, 100.0, false, &mates);
        assert!((all[0].steps - (1.0 + 2.0 + 3.0 + 2.0) / 5.0).abs() < 1e-12, "seasons with more comparisons count more");
    }
}
