//! Rookies: every driver's first season from 1980, Grand Prix by Grand Prix, against the teammate in the same car and (from
//! 1996) against the average driver, and what the typical rookie gains over it. One output as of the latest race.
//!
//! - A rookie season is the first season with [`MIN_STARTS`] starts or more, with fewer than that before it. Its Grands Prix are
//!   numbered on from the starts before it, so the number is the Grand Prix of the driver's career.
//! - Gaps, % of lap time, plus = the rookie is slower. From 1996 the unified teammate table (main qualifying, the first session
//!   in 2003-2005, and the race). 1980-1995 qualifying only: each driver's best time of the weekend (f1data's
//!   `qualifying_times_early`) against the drivers of the same entrant and constructor.
//! - Against the average driver: the gap plus the teammate's skill that season from the full skill fit ([`crate::full_skills`]).
//! - Counted: dry sessions (no weather record before 1996: all of them) with a gap of [`APART`] % or less. With two teammates the
//!   gap is the mean of the counted ones.
//! - A season's figure is the median gap, from 8 counted qualifying sessions or 5 races. Ranges: 80 %, from the scatter of the
//!   gaps around each rookie's median (one figure per period, session and basis) and, against the average driver, the
//!   uncertainty of the teammate's skill.
//! - The line: at each Grand Prix a straight line fitted to the gaps around it (Gaussian weights, [`WIDTH`] Grands Prix), gaps far
//!   from it weighing less.
//! - The typical rookie: at each Grand Prix the median and quartiles over the rookies, each with the mean gap of that one and its
//!   neighbours. The stages (Grands Prix 1-3, 4-12, from 13) use only rookies with a counted gap in all three.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::car_race::percentile;
use crate::champion_pace::EARLY;
use crate::pace::median;
use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills::{self, STARTED};

pub const FIRST_SEASON: i64 = 1980;
/// First season with teammate gaps in races and driver skills.
const MODERN: i64 = 1996;
pub const MIN_STARTS: usize = 8;
/// A gap larger than this (%) is a car in trouble, not a pace.
pub const APART: f64 = 5.0;
const WIDTH: f64 = 2.5;
/// The typical rookie is drawn to this Grand Prix.
const CURVE_TO: i32 = 20;
const Z80: f64 = 1.2816;
/// Standard error of a median over that of a mean.
const MEDIAN_SE: f64 = 1.2533;
const SESSIONS: [&str; 2] = ["qualifying", "race"];
const BASES: [&str; 2] = ["average", "teammate"];

fn min_gaps(session: &str) -> usize {
    if session == "race" { 5 } else { 8 }
}

#[derive(Clone, Debug, PartialEq)]
pub struct RookieSeason {
    pub driver: String,
    pub season: i64,
    pub starts: usize,
    pub before: usize,
}

impl RookieSeason {
    pub fn rookie(&self) -> bool {
        self.before < MIN_STARTS
    }
}

/// Every driver's first season with [`MIN_STARTS`] starts, from (event, driver) starts; `rookie()` is false when the driver had
/// as many before it.
pub fn first_seasons(starts: &BTreeSet<(String, String)>) -> Vec<RookieSeason> {
    let mut per: BTreeMap<&str, BTreeMap<i64, usize>> = BTreeMap::new();
    for (event, driver) in starts {
        *per.entry(driver).or_default().entry(season(event)).or_default() += 1;
    }
    per.into_iter()
        .filter_map(|(d, years)| {
            let (&y, &n) = years.iter().find(|(_, n)| **n >= MIN_STARTS)?;
            (y >= FIRST_SEASON).then(|| RookieSeason { driver: d.into(), season: y, starts: n, before: years.range(..y).map(|(_, n)| n).sum() })
        })
        .collect()
}

fn season(event: &str) -> i64 {
    event[..4].parse().unwrap_or(0)
}

/// One rookie's gap to one teammate.
#[derive(Clone, Debug)]
struct Pair {
    driver: String,
    event: String,
    session: &'static str,
    teammate: String,
    gap: f64,
    left_out: Option<&'static str>,
}

/// One rookie's Grand Prix: the gaps to the teammates together.
#[derive(Clone, Debug, PartialEq)]
pub struct Gap {
    pub event: String,
    pub number: i32,
    pub teammates: Vec<String>,
    pub teammate_pct: f64,
    pub average_pct: Option<f64>,
    /// Uncertainty of the teammates' skill (standard deviation, %).
    pub skill_sd: f64,
    pub left_out: Option<&'static str>,
}

impl Gap {
    fn value(&self, basis: &str) -> Option<f64> {
        if self.left_out.is_some() {
            None
        } else if basis == "average" {
            self.average_pct
        } else {
            Some(self.teammate_pct)
        }
    }
}

/// (driver, season, session) -> skill and its standard deviation.
type Skills = HashMap<(String, i64, &'static str), (f64, f64)>;

/// The counted pairs of a Grand Prix as one gap (all of them, left out, when none counts).
fn together(pairs: &[&Pair], number: i32, skill: &Skills) -> Gap {
    let counted: Vec<&Pair> = pairs.iter().copied().filter(|p| p.left_out.is_none()).collect();
    let (used, left_out) = if counted.is_empty() { (pairs.to_vec(), pairs[0].left_out) } else { (counted, None) };
    let n = used.len() as f64;
    let skills: Vec<(f64, f64)> = used.iter().filter_map(|p| skill.get(&(p.teammate.clone(), season(&p.event), p.session)).copied()).collect();
    let gap = used.iter().map(|p| p.gap).sum::<f64>() / n;
    let known = skills.len() == used.len();
    Gap {
        event: pairs[0].event.clone(),
        number,
        teammates: used.iter().map(|p| p.teammate.clone()).collect(),
        teammate_pct: gap,
        average_pct: known.then(|| gap + skills.iter().map(|s| s.0).sum::<f64>() / n),
        skill_sd: if known { skills.iter().map(|s| s.1).sum::<f64>() / n } else { 0.0 },
        left_out,
    }
}

/// The scatter of the gaps around each rookie's own median: 1.4826 x the median absolute difference.
fn scatter(rookies: &[Vec<(i32, f64)>]) -> f64 {
    let mut away: Vec<f64> = Vec::new();
    for g in rookies.iter().filter(|g| !g.is_empty()) {
        let m = median(&mut values(g));
        away.extend(g.iter().map(|x| (x.1 - m).abs()));
    }
    if away.is_empty() { 0.0 } else { 1.4826 * median(&mut away) }
}

fn values(g: &[(i32, f64)]) -> Vec<f64> {
    g.iter().map(|x| x.1).collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Figure {
    pub counted: usize,
    pub season: f64,
    pub range: f64,
    /// The first five Grands Prix, the rest, and half the 80 % range of the difference.
    pub change: Option<(f64, f64, f64)>,
    pub from: i32,
    pub line: Vec<f64>,
}

/// A rookie's figures from the counted (Grand Prix number, gap) in order.
pub fn figure(gaps: &[(i32, f64)], scatter: f64, skill_sd: f64, at_least: usize) -> Option<Figure> {
    if gaps.len() < at_least {
        return None;
    }
    let (first, rest): (Vec<(i32, f64)>, Vec<(i32, f64)>) = gaps.iter().partition(|g| g.0 <= 5);
    let se = MEDIAN_SE * scatter;
    let change = (first.len() >= 3 && rest.len() >= 3).then(|| {
        let half = Z80 * se * (1.0 / first.len() as f64 + 1.0 / rest.len() as f64).sqrt();
        (median(&mut values(&first)), median(&mut values(&rest)), half)
    });
    let (from, to) = (gaps[0].0, gaps[gaps.len() - 1].0);
    Some(Figure {
        counted: gaps.len(),
        season: median(&mut values(gaps)),
        range: Z80 * (se * se / gaps.len() as f64 + skill_sd * skill_sd).sqrt(),
        change,
        from,
        line: line(gaps, from, to, WIDTH),
    })
}

/// The value at each Grand Prix of a straight line fitted around it (Gaussian weights of `width` Grands Prix), gaps far from the line
/// weighing less (three rounds).
pub(crate) fn line(gaps: &[(i32, f64)], from: i32, to: i32, width: f64) -> Vec<f64> {
    let fit = |x: f64, trust: &[f64]| -> f64 {
        // weighted least squares of a + b (n - x); a unit ridge on b keeps the ends steady
        let (mut s0, mut s1, mut s2, mut t0, mut t1) = (0.0, 0.0, 1.0, 0.0, 0.0);
        for ((n, v), w0) in gaps.iter().zip(trust) {
            let d = *n as f64 - x;
            let w = w0 * (-0.5 * (d / width).powi(2)).exp();
            s0 += w;
            s1 += w * d;
            s2 += w * d * d;
            t0 += w * v;
            t1 += w * v * d;
        }
        (t0 * s2 - t1 * s1) / (s0 * s2 - s1 * s1)
    };
    let mut trust = vec![1.0; gaps.len()];
    for _ in 0..3 {
        let off: Vec<f64> = gaps.iter().map(|(n, v)| (v - fit(*n as f64, &trust)).abs()).collect();
        let far = 4.0 * (1.4826 * median(&mut off.clone())).max(0.15);
        trust = off.iter().map(|o| if *o < far { (1.0 - (o / far).powi(2)).powi(2).max(0.02) } else { 0.02 }).collect();
    }
    (from..=to).map(|n| fit(n as f64, &trust)).collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct CurvePoint {
    pub number: i32,
    pub rookies: usize,
    pub middle: f64,
    pub lo: f64,
    pub hi: f64,
}

/// The typical rookie at each Grand Prix: median and quartiles over the rookies, each with the mean of three neighbours.
pub fn curve(rookies: &[Vec<(i32, f64)>]) -> Vec<CurvePoint> {
    (1..=CURVE_TO)
        .filter_map(|n| {
            let mut v: Vec<f64> = rookies
                .iter()
                .filter_map(|g| {
                    let near: Vec<f64> = g.iter().filter(|x| (x.0 - n).abs() <= 1).map(|x| x.1).collect();
                    (!near.is_empty()).then(|| near.iter().sum::<f64>() / near.len() as f64)
                })
                .collect();
            (!v.is_empty()).then(|| CurvePoint {
                number: n,
                rookies: v.len(),
                middle: percentile(&mut v, 50.0),
                lo: percentile(&mut v, 25.0),
                hi: percentile(&mut v, 75.0),
            })
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Stages {
    pub rookies: usize,
    pub at: [f64; 3],
    /// The middle rookie's change from the first stage to the last, with its 80 % range.
    pub change: (f64, f64, f64),
}

/// Grands Prix 1-3 (mean), 4-12 and from 13 (medians), over the rookies with a gap in all three; none under ten rookies.
pub fn stages(rookies: &[Vec<(i32, f64)>]) -> Option<Stages> {
    let mut v: [Vec<f64>; 3] = Default::default();
    for g in rookies {
        let part = |lo: i32, hi: i32| -> Vec<f64> { g.iter().filter(|x| x.0 >= lo && x.0 <= hi).map(|x| x.1).collect() };
        let (a, mut b, mut c) = (part(1, 3), part(4, 12), part(13, i32::MAX));
        if !a.is_empty() && !b.is_empty() && !c.is_empty() {
            v[0].push(a.iter().sum::<f64>() / a.len() as f64);
            v[1].push(median(&mut b));
            v[2].push(median(&mut c));
        }
    }
    let n = v[0].len();
    if n < 10 {
        return None;
    }
    let mut d: Vec<f64> = v[0].iter().zip(&v[2]).map(|(a, c)| c - a).collect();
    let middle = median(&mut d); // sorts
    // the range of a median by rank: n/2 -+ z sqrt(n)/2
    let k = ((n as f64 - Z80 * (n as f64).sqrt()) / 2.0).floor().max(0.0) as usize;
    Some(Stages { rookies: n, at: [median(&mut v[0]), median(&mut v[1]), median(&mut v[2])], change: (middle, d[k], d[n - 1 - k]) })
}

/// 1980-1995: each rookie's best qualifying time against the drivers of the same entrant and constructor.
fn early_pairs(root: &std::path::Path, rookies: &HashMap<&str, &RookieSeason>) -> Result<Vec<Pair>> {
    let t = crate::table::Table::read(&root.join(EARLY))?;
    let (ev, dr, te, en, ms) = (t.strings("event_key")?, t.strings("driver_id")?, t.strings("constructor_id")?, t.strings("entrant_id")?, t.i64s("time_ms")?);
    let mut cars: BTreeMap<(&str, &str, &str), BTreeMap<&str, i64>> = BTreeMap::new();
    for i in 0..t.len() {
        let (Some(e), Some(d), Some(c), Some(n), Some(ms)) = (&ev[i], &dr[i], &te[i], &en[i], ms[i]) else { continue };
        if (FIRST_SEASON..MODERN).contains(&season(e)) {
            let best = cars.entry((e, c, n)).or_default().entry(d).or_insert(i64::MAX);
            *best = ms.min(*best);
        }
    }
    let mut out = vec![];
    for ((event, _, _), drivers) in &cars {
        for (d, t) in drivers.iter().filter(|(d, _)| rookies.get(**d).is_some_and(|r| r.season == season(event))) {
            for (mate, m) in drivers.iter().filter(|(x, _)| *x != d) {
                let gap = (*t as f64 / *m as f64 - 1.0) * 100.0;
                let left_out = (gap.abs() > APART).then_some("apart");
                out.push(Pair { driver: d.to_string(), event: event.to_string(), session: "qualifying", teammate: mate.to_string(), gap, left_out });
            }
        }
    }
    Ok(out)
}

const UP: [&str; 3] = ["teammates.unified", "results.race", "skills.full"];

pub struct Rookies {
    up: crate::threads::Once<Vec<BTreeMap<String, String>>>,
}

impl Rookies {
    pub fn new() -> Self {
        Rookies { up: crate::threads::Once::new() }
    }

    fn upstream(&self, data: &DataVersions) -> Result<&Vec<BTreeMap<String, String>>> {
        self.up.get_or_make(|| {
            let fp = |p: &dyn Product| -> Result<BTreeMap<String, String>> {
                Ok(p.targets(data)?
                    .into_iter()
                    .filter(|t| !is_sealed(&t.scope_key))
                    .map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs)))
                    .collect())
            };
            Ok(vec![
                fp(&crate::teammates::unified::TeammatesUnified::new())?,
                fp(&crate::history::results::EventTable::race())?,
                fp(&crate::full_skills::FullSkills::new())?,
            ])
        })?;
        Ok(self.up.get().expect("upstream"))
    }
}

impl Default for Rookies {
    fn default() -> Self {
        Self::new()
    }
}

/// The outputs of a kind with exactly the fingerprints this target declares.
fn output_ids(tx: &mut Transaction, kind: &str, inputs: &Inputs) -> Result<Vec<i64>> {
    let (scopes, fps): (Vec<String>, Vec<String>) =
        inputs.iter().filter_map(|(k, fp)| k.split_once('/').filter(|(x, _)| *x == kind).map(|(_, s)| (s.to_string(), fp.clone()))).unzip();
    let ids: Vec<i64> = tx
        .query(
            "select max(o.id) from analysis.outputs o join unnest($1::text[], $2::text[]) as t(s, f) on o.scope_key = t.s and o.fingerprint = t.f
             where o.kind = $3 group by o.scope_key",
            &[&scopes, &fps, &kind],
        )?
        .iter()
        .map(|r| r.get(0))
        .collect();
    anyhow::ensure!(ids.len() == scopes.len(), "{kind} outputs missing ({} of {})", ids.len(), scopes.len());
    Ok(ids)
}

impl Product for Rookies {
    fn kind(&self) -> &'static str {
        "skills.rookies"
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
        let (unified, results, full) =
            (output_ids(tx, UP[0], &target.inputs)?, output_ids(tx, UP[1], &target.inputs)?, output_ids(tx, UP[2], &target.inputs)?);
        let starts: BTreeSet<(String, String)> = tx
            .query(&format!("select event_key, driver_id from analysis.event_results where output_id = any($1) and session = 'race' and {STARTED}"), &[&results])?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect();
        let firsts = first_seasons(&starts);
        let mut rookie_seasons_rows = crate::rows::Rows::of(
            tx,
            "analysis.rookie_seasons",
            "output_id, driver_id, season, starts, starts_before, rookie",
        )?;
        for r in &firsts {
            rookie_seasons_rows.add(&[&out_id, &r.driver, &(r.season as i32), &(r.starts as i32), &(r.before as i32), &r.rookie()])?;
        }
        rookie_seasons_rows.save(tx)?;
        let rookies: HashMap<&str, &RookieSeason> = firsts.iter().filter(|r| r.rookie()).map(|r| (r.driver.as_str(), r)).collect();
        let first_season = |driver: &str, event: &str| rookies.get(driver).is_some_and(|r| r.season == season(event));

        // the teammates' skills, and the gaps
        let mut skill = Skills::new();
        for r in tx.query("select kind, driver_id, season, mean_pct, sd_pct from analysis.full_skills where output_id = any($1) and param = 'skill'", &[&full])? {
            let kind: String = r.get(0);
            let session = SESSIONS.iter().find(|s| **s == kind).with_context(|| format!("unknown skill kind {kind}"))?;
            skill.insert((r.get(1), r.get::<_, i32>(2) as i64, session), (r.get(3), r.get(4)));
        }
        let mut pairs = early_pairs(data.root(), &rookies)?;
        let sql = format!(
            "select event_key, session, driver_a, driver_b, gap_pct, session_condition from analysis.teammate_gaps
             where output_id = any($1) and session in ('qualifying', 'qualifying_1', 'race') and gap_pct is not null
               and season_table_eligible is not false order by {}",
            skills::GAP_ORDER
        );
        for r in tx.query(&sql, &[&unified])? {
            let (event, session, a, b, gap): (String, String, String, String, f64) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
            let condition: Option<String> = r.get(5);
            let left_out = match condition.as_deref() {
                _ if gap.abs() > APART => Some("apart"),
                Some("dry") => None,
                Some("wet or mixed") => Some("wet"),
                _ => Some("unclear"),
            };
            let session = if session == "race" { "race" } else { "qualifying" };
            // the stored gap is B minus A
            for (me, mate, gap) in [(&a, &b, -gap), (&b, &a, gap)] {
                if first_season(me, &event) && !is_sealed(&event) {
                    pairs.push(Pair { driver: me.clone(), event: event.clone(), session, teammate: mate.clone(), gap, left_out });
                }
            }
        }

        // the Grands Prix of each rookie season, numbered: those started, and those with a gap (a car that did not start)
        let mut weekends: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
        for (e, d) in starts.iter().filter(|(e, d)| first_season(d, e)) {
            weekends.entry(d).or_default().insert(e);
        }
        let mut by: BTreeMap<(&str, &str, &str), Vec<&Pair>> = BTreeMap::new();
        for p in &pairs {
            weekends.entry(&p.driver).or_default().insert(&p.event);
            by.entry((p.session, &p.driver, &p.event)).or_default().push(p);
        }
        let mut gaps: BTreeMap<(&str, &str), Vec<Gap>> = BTreeMap::new();
        for ((session, driver, event), pairs) in &by {
            let at = weekends[driver].iter().position(|e| e == event).context("weekend")?;
            gaps.entry((*session, *driver)).or_default().push(together(pairs, (rookies[driver].before + at + 1) as i32, &skill));
        }
        let mut rookie_gaps_rows = crate::rows::Rows::of(
            tx,
            "analysis.rookie_gaps",
            "output_id, driver_id, event_key, session, number, teammates, teammate_pct, average_pct, left_out",
        )?;
        for ((session, driver), list) in &gaps {
            for g in list {
                rookie_gaps_rows.add(&[&out_id, driver, &g.event, session, &g.number, &g.teammates, &g.teammate_pct, &g.average_pct, &g.left_out])?;
            }
        }
        rookie_gaps_rows.save(tx)?;

        let mut rookie_figures_rows = crate::rows::Rows::of(
            tx,
            "analysis.rookie_figures",
            "output_id, driver_id, session, basis, counted, season_pct, season_range, first_pct, rest_pct,
             change_range, line_from, line",
        )?;
        let mut rookie_curves_rows = crate::rows::Rows::of(
            tx,
            "analysis.rookie_curves",
            "output_id, from_1996, session, basis, number, rookies, middle_pct, lo_pct, hi_pct",
        )?;
        let mut rookie_stages_rows = crate::rows::Rows::of(
            tx,
            "analysis.rookie_stages",
            "output_id, from_1996, session, basis, rookies, first_pct, middle_pct, last_pct, change_pct,
             change_lo, change_hi",
        )?;
        for modern in [true, false] {
            for (session, basis) in SESSIONS.iter().flat_map(|s| BASES.map(|b| (*s, b))) {
                let mut of: Vec<(&str, f64)> = vec![];
                let mut counted: Vec<Vec<(i32, f64)>> = vec![];
                for ((_, d), list) in gaps.iter().filter(|((s, d), _)| *s == session && (rookies[d].season >= MODERN) == modern) {
                    let used: Vec<(&Gap, f64)> = list.iter().filter_map(|g| Some((g, g.value(basis)?))).collect();
                    let sd = if basis == "average" && !used.is_empty() { used.iter().map(|g| g.0.skill_sd).sum::<f64>() / used.len() as f64 } else { 0.0 };
                    of.push((d, sd));
                    counted.push(used.iter().map(|(g, v)| (g.number, *v)).collect());
                }
                let spread = scatter(&counted);
                for ((d, sd), g) in of.iter().zip(&counted) {
                    let Some(f) = figure(g, spread, *sd, min_gaps(session)) else { continue };
                    let (first, rest, range) = f.change.map_or((None, None, None), |(a, b, r)| (Some(a), Some(b), Some(r)));
                    rookie_figures_rows.add(&[&out_id, d, &session, &basis, &(f.counted as i32), &f.season, &f.range, &first, &rest, &range, &f.from, &f.line])?;
                }
                for p in curve(&counted) {
                    rookie_curves_rows.add(&[&out_id, &modern, &session, &basis, &p.number, &(p.rookies as i32), &p.middle, &p.lo, &p.hi])?;
                }
                if let Some(s) = stages(&counted) {
                    rookie_stages_rows.add(&[&out_id, &modern, &session, &basis, &(s.rookies as i32), &s.at[0], &s.at[1], &s.at[2], &s.change.0, &s.change.1, &s.change.2])?;
                }
            }
        }
        rookie_figures_rows.save(tx)?;
        rookie_curves_rows.save(tx)?;
        rookie_stages_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn starts(list: &[(&str, i64, usize)]) -> BTreeSet<(String, String)> {
        list.iter().flat_map(|(d, y, n)| (1..=*n).map(move |r| (format!("{y}-{r:02}"), d.to_string()))).collect()
    }

    #[test]
    fn a_rookie_season_is_the_first_full_one() {
        let s = first_seasons(&starts(&[
            ("a", 2018, 20),
            ("b", 2024, 3),
            ("b", 2025, 24),
            ("c", 2023, 5),
            ("c", 2024, 6),
            ("c", 2025, 24),
            ("d", 2025, 7),
            ("e", 1979, 14),
            ("e", 1980, 14),
        ]));
        let of = |d: &str| s.iter().find(|r| r.driver == d).map(|r| (r.season, r.starts, r.before, r.rookie()));
        assert_eq!(of("a"), Some((2018, 20, 0, true)));
        assert_eq!(of("b"), Some((2025, 24, 3, true)));
        assert_eq!(of("c"), Some((2025, 24, 11, false))); // too many starts before the first full season
        assert_eq!(of("d"), None); // no full season yet
        assert_eq!(of("e"), None); // a rookie before the first season covered
    }

    #[test]
    fn two_teammates_make_one_gap_and_the_average_driver_needs_their_skill() {
        let p = |mate: &str, gap: f64, left_out| Pair { driver: "r".into(), event: "2026-01".into(), session: "race", teammate: mate.into(), gap, left_out };
        let skill = Skills::from([(("x".to_string(), 2026, "race"), (-0.3, 0.1)), (("y".to_string(), 2026, "race"), (0.1, 0.2))]);
        let (a, b, c) = (p("x", 0.4, None), p("y", 0.2, None), p("z", 9.0, Some("apart")));
        let g = together(&[&a, &b, &c], 1, &skill);
        assert!((g.teammate_pct - 0.3).abs() < 1e-12 && (g.average_pct.unwrap() - 0.2).abs() < 1e-12 && (g.skill_sd - 0.15).abs() < 1e-12);
        assert_eq!((g.teammates, g.left_out), (vec!["x".to_string(), "y".into()], None));
        let g = together(&[&c], 1, &skill);
        assert_eq!((g.average_pct, g.left_out), (None, Some("apart")));
    }

    #[test]
    fn figures() {
        // 0.5 % off in the first five, level after
        let g: Vec<(i32, f64)> = (1..=15).map(|n| (n, if n <= 5 { 0.5 } else { 0.0 })).collect();
        let f = figure(&g, 0.4, 0.0, 8).unwrap();
        assert_eq!((f.counted, f.season, f.from, f.line.len()), (15, 0.0, 1, 15));
        let (first, rest, half) = f.change.unwrap();
        assert_eq!((first, rest), (0.5, 0.0));
        assert!((half - Z80 * MEDIAN_SE * 0.4 * (0.2f64 + 0.1).sqrt()).abs() < 1e-12);
        assert!((f.range - Z80 * MEDIAN_SE * 0.4 / 15f64.sqrt()).abs() < 1e-12);
        assert!(f.line[0] > 0.35 && f.line[14].abs() < 0.05, "{:?}", f.line);
        assert!(figure(&g[..7], 0.4, 0.0, 8).is_none());
        assert!(figure(&g[4..], 0.4, 0.0, 8).unwrap().change.is_none()); // one gap in the first five
    }

    #[test]
    fn one_odd_weekend_hardly_moves_the_line() {
        let steady: Vec<(i32, f64)> = (1..=12).map(|n| (n, 0.2)).collect();
        let mut odd = steady.clone();
        odd[5].1 = 4.0;
        let (a, b) = (line(&steady, 1, 12, WIDTH), line(&odd, 1, 12, WIDTH));
        assert!(a.iter().zip(&b).all(|(x, y)| (x - y).abs() < 0.05), "{b:?}");
    }

    #[test]
    fn stages_follow_the_same_rookies() {
        let full = |gain: f64| -> Vec<(i32, f64)> {
            (1..=16).map(|n| (n, if n <= 3 { 0.4 } else if n <= 12 { 0.3 } else { 0.4 - gain })).collect()
        };
        let mut v: Vec<Vec<(i32, f64)>> = (0..11).map(|i| full(0.2 + 0.01 * i as f64)).collect();
        assert!(stages(&v[..9]).is_none());
        v.push((1..=3).map(|n| (n, 3.0)).collect()); // gone after three: in none of the stages
        let s = stages(&v).unwrap();
        assert_eq!(s.rookies, 11);
        assert!((s.at[0] - 0.4).abs() < 1e-12 && (s.change.0 + 0.25).abs() < 1e-12);
        assert!(s.change.1 < s.change.0 && s.change.0 < s.change.2);
        assert_eq!(curve(&v)[0].rookies, 12);
        assert_eq!(curve(&v)[9].rookies, 11);
    }
}
