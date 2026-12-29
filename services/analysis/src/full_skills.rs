//! The driver skill of every season since 1996 in one output as of the latest race, for comparing any two driver-seasons. A driver of a season
//! is as good as everything up to the end of that season says, and nothing after it ([`crate::level::skill::Then`]), so that two of them
//! are compared fairly: Verstappen of 2017 has no title yet. Per driver and season the average over the season's races, in % of a lap of that
//! season (lower = quicker, 0 = the average driver of the season's races), how good they were in the rain by then among drivers as
//! quick as them, and how the errors of all the averages hang together, so that the gap between any two has a proper range. The teammate pairs
//! are stored too (the chain that links any two drivers). A weekend card keeps its own skills ([`crate::weekend_skills`]).

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::level::skill::Kind;
use crate::level::speeds::LAP_TIMES;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};

pub(crate) fn exact(tx: &mut Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1", &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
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
            let (mut at, mut n) = (vec![], BTreeMap::new());
            for &(d, y) in &compared {
                let Some((then, p)) = career.then.get(&y).and_then(|t| Some((t, t.drivers.iter().position(|x| x == d)?))) else { continue };
                let count = n.entry(y).or_insert_with(|| career.comparisons(kind, y)).get(d).map_or(0, |n| n.0);
                let q = 4 * p + kind as usize;
                skills.add(&[&out_id, &kind.name(), &(at.len() as i32), &"skill", &d, &(y as i32), &count, &then.mean[p][kind as usize], &then.cov[(q, q)].max(0.0).sqrt()])?;
                at.push((y, p));
            }
            for (i, a) in at.iter().enumerate() {
                let row: Vec<f64> = at.iter().map(|b| career.covariance(kind, *a, *b)).collect();
                covs.add(&[&out_id, &kind.name(), &(i as i32), &row])?;
            }
            // the rain after the skills: every comparison in it up to the end of the season
            for (i, &(d, y)) in compared.iter().enumerate() {
                let season = data.skills.season(data, tx, y)?;
                let (rain, wet) = (season.in_rain(d)[kind as usize], season.comparisons(kind, d).1);
                if wet > 0 {
                    skills.add(&[&out_id, &kind.name(), &((compared.len() + i) as i32), &"wet", &d, &(y as i32), &wet, &rain.0, &rain.1])?;
                }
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
