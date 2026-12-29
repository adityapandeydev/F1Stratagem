//! Careers: how quick a driver was in each year of their career, and how a typical career goes. Qualifying from 1950, race pace from
//! 1996.
//!
//! A season. The driver against the average driver of that season, in % of a lap of that season, as everything up to its end says and nothing
//! after it ([`crate::level::skill::Then`]): the figure of the comparison of two drivers. Ranges: 80 %. A season with fewer than five
//! comparisons with a teammate has a reason instead. The year in F1 counts from the season of the first start, also through seasons away.
//!
//! The best three seasons: the fastest drivers' rule and skills ([`crate::fastest_drivers`]), from the whole career. How sure they are: the
//! same choice in every draw; the range runs from the 10th percentile of the first year to the 90th of the last.
//!
//! The typical career. Every driver with four measured seasons: figure = the driver's own level + an effect of the year in F1 (lines
//! between [`YEARS`]) or of the age (between [`AGES`]), solved within drivers, so quicker drivers staying longer does not bend it. The
//! skill knows nothing of age; that a new driver gains speed over the first races is part of it. On a driver's chart: the average
//! level of those drivers plus the effect. 80 % ranges: 400 draws, each with the drivers resampled. Before [`TYPICAL_FROM`] too few
//! long careers place it, so it is not drawn.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::Transaction;

use crate::car_race::percentile;
use crate::fastest_drivers::{best_three, enough, named, years, Year, SESSIONS};
use crate::history::results::EventTable;
use crate::normals::Normals;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills::STARTED;

const TYPICAL_DRAWS: usize = 400;
/// Half the width of an 80 % range, in standard deviations.
const Z80: f64 = 1.2816;
/// Measured seasons a driver needs to count in the typical career.
const LONG: usize = 4;
pub const YEARS: [f64; 11] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0, 12.0, 15.0, 19.0];
pub const AGES: [f64; 12] = [19.0, 21.0, 23.0, 25.0, 27.0, 29.0, 31.0, 33.0, 35.0, 37.0, 39.0, 41.0];
/// First season the typical career is drawn beside a driver.
pub const TYPICAL_FROM: i64 = 1980;

/// The weights of the two knots around `x` (held at the ends).
fn hat(knots: &[f64], x: f64) -> DVector<f64> {
    let x = x.clamp(knots[0], knots[knots.len() - 1]);
    let i = knots.iter().rposition(|k| *k <= x).unwrap_or(0).min(knots.len() - 2);
    let f = (x - knots[i]) / (knots[i + 1] - knots[i]);
    let mut v = DVector::zeros(knots.len());
    (v[i], v[i + 1]) = (1.0 - f, f);
    v
}

/// The effect at every knot with the average level of the drivers added: figure = level + effect. `points`: the knot weights of
/// each measured season; `of`: each driver's seasons; `pick`: the drivers counted, with repeats.
fn within(points: &[DVector<f64>], of: &[Vec<usize>], value: &dyn Fn(usize) -> f64, pick: &[usize]) -> Result<DVector<f64>> {
    let k = points[0].len();
    let (mut m, mut b) = (DMatrix::<f64>::identity(k, k) * 1e-3, DVector::<f64>::zeros(k));
    let mut means: Vec<(f64, DVector<f64>)> = Vec::with_capacity(pick.len());
    for &d in pick {
        let n = of[d].len() as f64;
        let mean = of[d].iter().fold(DVector::zeros(k), |s, &i| s + &points[i]) / n;
        let y = of[d].iter().map(|&i| value(i)).sum::<f64>() / n;
        for &i in &of[d] {
            let a = &points[i] - &mean;
            m.ger(1.0, &a, &a, 1.0);
            b.axpy(value(i) - y, &a, 1.0);
        }
        means.push((y, mean));
    }
    let e = m.cholesky().context("the typical career is not positive definite")?.solve(&b);
    let level = means.iter().map(|(y, h)| y - h.dot(&e)).sum::<f64>() / means.len() as f64;
    Ok(e.add_scalar(level))
}

/// The typical career along one axis, in points.
struct Typical {
    /// Year or age; the figure with its range; the distance behind the best with its range.
    at: Vec<(i64, [f64; 3], [f64; 3])>,
    /// The knot of the best, with its 80 % range.
    peak: (i64, i64, i64),
    drivers: usize,
}

/// Every measured season of every driver in one list, with joint draws of their figures (rows: seasons; columns: draws).
struct Table {
    figure: Vec<f64>,
    draws: DMatrix<f64>,
}

fn table(of: &BTreeMap<&str, Vec<Year>>) -> Table {
    let rows: Vec<&[f64]> = of.values().flatten().map(|y| y.points).collect();
    Table { figure: rows.iter().map(|r| r[0]).collect(), draws: DMatrix::from_fn(rows.len(), rows.first().map_or(1, |r| r.len()) - 1, |i, q| rows[i][1 + q]) }
}

/// `x`: a driver-season's place on the axis (none: the driver does not count).
fn typical(key: &str, of: &BTreeMap<&str, Vec<Year>>, t: &Table, knots: &[f64], x: &dyn Fn(&str, i64) -> Option<f64>) -> Result<Option<Typical>> {
    let mut points = Vec::new();
    let mut at = Vec::new(); // a point's row in the table
    let mut by: Vec<Vec<usize>> = Vec::new();
    let mut row = 0;
    for (d, v) in of {
        let xs: Option<Vec<f64>> = v.iter().map(|y| x(d, y.season)).collect();
        if let Some(xs) = xs.filter(|_| v.len() >= LONG) {
            by.push((points.len()..points.len() + v.len()).collect());
            for (i, x) in xs.into_iter().enumerate() {
                points.push(hat(knots, x));
                at.push(row + i);
            }
        }
        row += v.len();
    }
    if by.len() < 2 {
        return Ok(None);
    }
    let top = |e: &DVector<f64>| e.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let peak = |e: &DVector<f64>| knots[e.iter().position(|v| *v == top(e)).unwrap_or(0)];
    let all: Vec<usize> = (0..by.len()).collect();
    let e = within(&points, &by, &|i| t.figure[at[i]], &all)?;
    let mut rng = Normals::new(&format!("careers/typical/{key}"));
    let mut es = Vec::with_capacity(TYPICAL_DRAWS);
    for k in 0..TYPICAL_DRAWS.min(t.draws.ncols()) {
        let pick: Vec<usize> = (0..by.len()).map(|_| rng.below(by.len())).collect();
        es.push(within(&points, &by, &|i| t.draws[(at[i], k)], &pick)?);
    }
    let range = |mut v: Vec<f64>| (percentile(&mut v, 10.0), percentile(&mut v, 90.0));
    let (lo, hi) = range(es.iter().map(peak).collect());
    let out = (knots[0] as i64..=knots[knots.len() - 1] as i64)
        .map(|y| {
            let h = hat(knots, y as f64);
            let (f, b) = (range(es.iter().map(|e| h.dot(e)).collect()), range(es.iter().map(|e| top(e) - h.dot(e)).collect()));
            (y, [h.dot(&e), f.0, f.1], [top(&e) - h.dot(&e), b.0, b.1])
        })
        .collect();
    Ok(Some(Typical { at: out, peak: (peak(&e) as i64, lo.round() as i64, hi.round() as i64), drivers: by.len() }))
}

/// The best three seasons: the place of the first in the driver's seasons, and the 80 % range of the years they span.
fn best(v: &[Year], row: usize, t: &Table, year: &dyn Fn(i64) -> i64) -> Option<(usize, i32, i32)> {
    let i = enough(v).then(|| best_three(v, &|j| t.figure[row + j])).flatten()?;
    let (mut from, mut to): (Vec<f64>, Vec<f64>) = (0..t.draws.ncols())
        .filter_map(|k| best_three(v, &|j| t.draws[(row + j, k)]))
        .map(|i| (year(v[i].season) as f64, year(v[i + 2].season) as f64))
        .unzip();
    Some((i, percentile(&mut from, 10.0).round() as i32, percentile(&mut to, 90.0).round() as i32))
}

#[derive(Default)]
pub struct Careers;

impl Careers {
    pub fn new() -> Self {
        Careers
    }
}

impl Product for Careers {
    fn kind(&self) -> &'static str {
        "drivers.careers"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let race = EventTable::race();
        let events: Vec<Target> = race.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)).collect();
        let Some(latest) = events.iter().map(|t| t.scope_key.clone()).max() else { return Ok(vec![]) };
        let mut inputs = data.skills.inputs(data, latest[..4].parse()?)?;
        inputs.extend(events.iter().map(|t| (format!("{}/{}", race.kind(), t.scope_key), fingerprint(race.kind(), &t.inputs))));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let results = named(tx, target, "results.race")?;
        let last: i64 = target.as_of_event[..4].parse()?;
        let career = data.skills.career(data, tx, last)?;
        // birth years, with the month as a fraction
        let mut born: BTreeMap<String, f64> = BTreeMap::new();
        for r in tx.query("select driver_id, min(to_char(driver_date_of_birth, 'YYYY-MM')) from analysis.event_results where output_id = any($1) and session = 'race'
                           and driver_date_of_birth is not null group by 1", &[&results])? {
            let b: String = r.get(1);
            born.insert(r.get(0), b[..4].parse::<f64>()? + (b[5..7].parse::<f64>()? - 1.0) / 12.0);
        }
        let mut raced: BTreeMap<String, BTreeSet<i64>> = BTreeMap::new();
        for r in tx.query(&format!("select distinct driver_id, event_key from analysis.event_results where output_id = any($1) and session = 'race' and {STARTED}"),
                          &[&results])? {
            let event: String = r.get(1);
            if !is_sealed(&event) {
                raced.entry(r.get(0)).or_default().insert(event[..4].parse()?);
            }
        }
        let mut career_typical_rows = crate::rows::Rows::of(
            tx,
            "analysis.career_typical",
            "output_id, session, axis, at, behind_pct, behind_lo, behind_hi",
        )?;
        let mut career_peak_rows = crate::rows::Rows::of(
            tx,
            "analysis.career_peak",
            "output_id, session, axis, peak, peak_lo, peak_hi, drivers",
        )?;
        let mut career_seasons_rows = crate::rows::Rows::of(
            tx,
            "analysis.career_seasons",
            "output_id, session, driver_id, season, year, comparisons, pct, pct_lo, pct_hi, typical_pct,
             typical_lo, typical_hi, reason",
        )?;
        let mut career_best_rows = crate::rows::Rows::of(
            tx,
            "analysis.career_best",
            "output_id, session, driver_id, first_season, last_season, first_year, last_year, year_lo, year_hi",
        )?;
        for (kind, start) in SESSIONS {
            let session = kind.name();
            let of = years(&career, kind, start);
            // a driver measured before the first start counts from the measured season
            let first = |d: &str, measured: i64| raced.get(d).and_then(|s| s.first()).copied().unwrap_or(measured).min(measured);
            // points behind the best -> % of a lap
            let pct = |y: i64, points: f64| -career.in_percent(kind, y, points);
            let t = table(&of);
            let typical = [
                typical(&format!("{session}/year"), &of, &t, &YEARS, &|d, s| Some((s - first(d, of[d][0].season) + 1) as f64))?,
                typical(&format!("{session}/age"), &of, &t, &AGES, &|d, s| born.get(d).map(|b| s as f64 + 0.5 - b))?,
            ];
            for (axis, t) in ["year", "age"].iter().zip(&typical) {
                let Some(t) = t else { continue };
                for (at, _, b) in &t.at {
                    let b = b.map(|x| pct(last, x));
                    career_typical_rows.add(&[&out_id, &session, axis, &(*at as i32), &b[0], &b[1], &b[2]])?;
                }
                career_peak_rows.add(&[&out_id, &session, axis, &(t.peak.0 as i32), &(t.peak.1 as i32), &(t.peak.2 as i32), &(t.drivers as i32)])?;
            }
            let usual: BTreeMap<i64, [f64; 3]> = typical[0].iter().flat_map(|t| t.at.iter().map(|x| (x.0, x.1))).collect();

            let seen: BTreeMap<i64, _> = (start..=last).map(|y| (y, career.comparisons(kind, y))).collect();
            let mut at: BTreeMap<&str, usize> = BTreeMap::new();
            let mut row = 0;
            for (d, v) in &of {
                at.insert(d, row);
                row += v.len();
            }
            let drivers: BTreeSet<&str> = raced.keys().map(String::as_str).chain(of.keys().copied()).collect();
            for d in drivers {
                let v: &[Year] = of.get(d).map_or(&[], |v| v);
                let seasons: BTreeSet<i64> = raced.get(d).into_iter().flatten().copied().chain(v.iter().map(|y| y.season)).collect();
                let from = first(d, *seasons.first().unwrap());
                let year = |s: i64| s - from + 1;
                for &s in &seasons {
                    let n = seen.get(&s).and_then(|c| c.get(d)).map_or(0, |n| n.0);
                    let mut figures: [Option<f64>; 6] = [None; 6];
                    let mut reason = None;
                    let then = career.then.get(&s).filter(|_| v.iter().any(|y| y.season == s));
                    if let Some((then, p)) = then.and_then(|t| Some((t, t.drivers.iter().position(|x| x == d)?))) {
                        // plus is quicker
                        let k = kind as usize;
                        let (figure, half) = (-then.mean[p][k], Z80 * then.cov[(4 * p + k, 4 * p + k)].max(0.0).sqrt());
                        figures[..3].copy_from_slice(&[Some(figure), Some(figure - half), Some(figure + half)]);
                    } else if s < start {
                        reason = Some(format!("There are no lap times before {start}."));
                    } else if n == 0 {
                        reason = Some("No counted comparison with a teammate.".to_string());
                    } else {
                        reason = Some(format!("Only {n} counted comparison{} with a teammate.", if n == 1 { "" } else { "s" }));
                    }
                    if let (Some(u), true) = (usual.get(&year(s)), s >= TYPICAL_FROM.max(start)) {
                        figures[3..].copy_from_slice(&u.map(|x| Some(pct(s, x))));
                    }
                    career_seasons_rows.add(&[&out_id, &session, &d, &(s as i32), &(year(s) as i32), &n, &figures[0], &figures[1], &figures[2], &figures[3], &figures[4],
                          &figures[5], &reason])?;
                }
                if let Some((i, lo, hi)) = at.get(d).and_then(|&r| best(v, r, &t, &year)) {
                    let (a, b) = (v[i].season, v[i + 2].season);
                    career_best_rows.add(&[&out_id, &session, &d, &(a as i32), &(b as i32), &(year(a) as i32), &(year(b) as i32), &lo, &hi])?;
                }
            }
        }
        career_typical_rows.save(tx)?;
        career_peak_rows.save(tx)?;
        career_seasons_rows.save(tx)?;
        career_best_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn year(season: i64, n: i64) -> Year<'static> {
        Year { season, points: &[0.0, 0.0], n }
    }

    #[test]
    fn knots_are_joined_by_lines_and_held_at_the_ends() {
        assert_eq!(hat(&YEARS, 1.0)[0], 1.0);
        let h = hat(&YEARS, 7.0); // halfway between 6 and 8
        assert!((h[5] - 0.5).abs() < 1e-12 && (h[6] - 0.5).abs() < 1e-12);
        assert_eq!(hat(&YEARS, 26.0)[10], 1.0);
    }

    /// Careers of different levels and lengths on one known curve: the curve and its best year come back, however much quicker
    /// the drivers with long careers are.
    #[test]
    fn the_typical_career_is_found_whoever_stays_longest() {
        let curve = |y: f64| if y <= 5.0 { -0.2 * (5.0 - y) } else { -0.1 * (y - 5.0) };
        let names: Vec<String> = (0..30).map(|d| format!("d{d:02}")).collect();
        let of: BTreeMap<&str, Vec<Year>> = names.iter().enumerate().map(|(d, n)| (n.as_str(), (0..4 + d as i64 / 5).map(|s| year(2000 + s, 20)).collect())).collect();
        let figure: Vec<f64> = of.values().enumerate()
            .flat_map(|(i, v)| v.iter().map(move |y| i as f64 * 0.1 + curve((y.season - 1999) as f64))).collect();
        let draws = DMatrix::from_fn(figure.len(), 20, |i, _| figure[i]);
        let t = typical("test", &of, &Table { figure, draws }, &YEARS, &|_, s| Some((s - 1999) as f64)).unwrap().unwrap();
        assert_eq!((t.peak, t.drivers), ((5, 5, 5), 30));
        let behind = |y: usize| t.at[y - 1].2[0];
        assert!((behind(1) - 0.8).abs() < 0.01 && behind(5) == 0.0 && (behind(8) - 0.3).abs() < 0.01, "{} {}", behind(1), behind(8));
        // the average level of the drivers is in the figure, not in the distance to the best
        assert!((t.at[4].1[0] - 1.45).abs() < 0.01, "{}", t.at[4].1[0]);
    }

    #[test]
    fn best_three_weighs_comparisons_and_skips_long_gaps() {
        let v = [year(2001, 10), year(2002, 10), year(2003, 10), year(2007, 10), year(2008, 30)];
        let x = [0.0, 0.1, 0.2, 5.0, 5.0];
        assert_eq!(best_three(&v, &|i| x[i]), Some(0), "2003, 2007 and 2008 are not in a row");
        assert!(best_three(&v[..2], &|i| x[i]).is_none());
        let v = [year(2001, 30), year(2002, 10), year(2003, 10), year(2005, 10)];
        assert_eq!(best_three(&v, &|i| [1.0, 0.0, 0.0, 1.2][i]), Some(0), "the season with more comparisons counts more");
    }
}
