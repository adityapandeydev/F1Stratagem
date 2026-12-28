//! Driver skills with everything known today, 1996 on: one output as of the latest race, for comparing any two driver-seasons
//! ([`crate::level::skill::Career`]). Per driver and season a skill in % of a lap of that season (lower = quicker, 0 = the average driver
//! of the season's races), per driver how good they are in the rain among drivers as quick as them, and the joint covariance of all of them,
//! so the gap between any two driver-seasons has a proper range. The teammate pairs are stored too (the chain that links any two drivers).
//! A weekend card keeps its own skills ([`crate::weekend_skills`]).

use std::collections::BTreeSet;

use anyhow::{Context, Result};
use nalgebra::DMatrix;
use postgres::Transaction;

use crate::level::skill::{Kind, DRAWS};
use crate::level::speeds::LAP_TIMES;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};

pub(crate) fn exact(tx: &mut Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1", &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

/// The covariance of rows of joint draws.
fn covariance(rows: &[Vec<f64>]) -> DMatrix<f64> {
    let n = rows.first().map_or(1, Vec::len);
    let mut d = DMatrix::from_fn(rows.len(), n, |i, q| rows[i][q]);
    for mut r in d.row_iter_mut() {
        let mean = r.mean();
        r.add_scalar_mut(-mean);
    }
    &d * d.transpose() / (n - 1) as f64
}

#[derive(Default)]
pub struct FullSkills;

impl FullSkills {
    pub fn new() -> Self {
        FullSkills
    }
}

impl Product for FullSkills {
    fn kind(&self) -> &'static str {
        "skills.full"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let events = crate::history::results::EventTable::race().targets(data)?.into_iter().map(|t| t.scope_key).filter(|e| !is_sealed(e));
        let Some(latest) = events.max() else { return Ok(vec![]) };
        let mut inputs = data.skills.inputs(data, latest[..4].parse()?)?;
        inputs.insert("calibration/noise".into(), crate::calibration::noise_identity());
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let last: i64 = target.as_of_event[..4].parse()?;
        let career = data.skills.career(data, tx, last)?;
        // what a car's drivers are weighted by in each season, and what 100 points are worth
        let mut noise = crate::rows::Rows::of(tx, "analysis.full_skill_noise", "output_id, season, c, tau, tau_q_dry, tau_q_wet, race_pct, quali_pct")?;
        for y in LAP_TIMES..=last {
            let first = format!("{y}-01");
            let (r, q, by) = (crate::calibration::race_noise(&first).value, crate::calibration::quali_noise(&first).value, career.percent[&y]);
            noise.add(&[&out_id, &(y as i32), &r.c, &r.tau, &q.dry, &q.wet, &(100.0 * by[0]), &(100.0 * by[1])])?;
        }
        noise.save(tx)?;
        let mut fits = crate::rows::Rows::of(tx, "analysis.full_skill_fits", "output_id, kind, as_of_event")?;
        let mut skills = crate::rows::Rows::of(tx, "analysis.full_skills", "output_id, kind, idx, param, driver_id, season, comparisons, mean_pct, sd_pct")?;
        let mut covs = crate::rows::Rows::of(tx, "analysis.full_skill_cov", "output_id, kind, idx, cov")?;
        let mut links = crate::rows::Rows::of(tx, "analysis.full_skill_links", "output_id, kind, season, driver_a, driver_b, comparisons, wet")?;
        // compared with a teammate that season, in either session
        let compared: BTreeSet<(&str, i64)> = (LAP_TIMES..=last).flat_map(|y| {
            let career = &career;
            Kind::ALL.into_iter().flat_map(move |k| career.comparisons(k, y).into_keys().map(move |d| (d, y)))
        }).collect();
        for kind in Kind::ALL {
            fits.add(&[&out_id, &kind.name(), &target.as_of_event])?;
            let mut draws: Vec<Vec<f64>> = vec![];
            let mut add = |param: &str, driver: &str, season: Option<i64>, n: i32, y: i64, points: Vec<f64>| -> Result<()> {
                let pct: Vec<f64> = points.iter().map(|p| career.in_percent(kind, y, *p)).collect();
                let (mean, own) = (pct[0], &pct[1..]);
                let m = own.iter().sum::<f64>() / DRAWS as f64;
                let sd = (own.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (DRAWS - 1) as f64).sqrt();
                skills.add(&[&out_id, &kind.name(), &(draws.len() as i32), &param, &driver, &season.map(|y| y as i32), &n, &mean, &sd])?;
                draws.push(own.to_vec());
                Ok(())
            };
            let mut wet: std::collections::BTreeMap<&str, i32> = Default::default();
            for y in LAP_TIMES..=last {
                let n = career.comparisons(kind, y);
                for (d, x) in &n {
                    *wet.entry(d).or_default() += x.1;
                }
            }
            for &(d, y) in &compared {
                let Some(x) = career.seasons.get(&(d.to_string(), y)) else { continue };
                add("skill", d, Some(y), career.comparisons(kind, y).get(d).map_or(0, |n| n.0), y, x.of(kind).to_vec())?;
            }
            for (d, n) in wet.into_iter().filter(|x| x.1 > 0) {
                let by = if kind == Kind::Lap { crate::level::LAP } else { 1.0 };
                add("wet", d, None, n, last, career.rain[d].iter().map(|p| p * by).collect())?;
            }
            let cov = covariance(&draws);
            for i in 0..draws.len() {
                covs.add(&[&out_id, &kind.name(), &(i as i32), &cov.row(i).iter().copied().collect::<Vec<f64>>()])?;
            }
            for y in LAP_TIMES..=last {
                for (a, b, (n, wet)) in career.compared(kind, y) {
                    links.add(&[&out_id, &kind.name(), &(y as i32), &a, &b, &n, &wet])?;
                }
            }
        }
        fits.save(tx)?;
        skills.save(tx)?;
        covs.save(tx)?;
        links.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::covariance;

    #[test]
    fn a_difference_of_two_that_move_together_is_sure() {
        let c = covariance(&[vec![1.0, 2.0, 3.0], vec![2.0, 3.0, 4.0], vec![3.0, 2.0, 1.0]]);
        assert!((c[(0, 0)] - 1.0).abs() < 1e-12 && (c[(0, 0)] + c[(1, 1)] - 2.0 * c[(0, 1)]).abs() < 1e-12);
        assert!((c[(0, 0)] + c[(2, 2)] - 2.0 * c[(0, 2)] - 4.0).abs() < 1e-12);
    }
}
