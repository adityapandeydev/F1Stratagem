//! Job `skills.season_end`: driver skills as everything up to the end of a season says, and nothing after it, for every season since
//! 1996 ([`crate::level::skill::Season::end`]). A driver put in another car is as good as that ([`crate::swap`]): Hamilton of 2016 knows
//! nothing of 2017. The running season is known up to its latest race.
//!
//! Stored are the skills of the season's drivers who were ever compared with a teammate, what the rain adds to them, and how sure all of it is
//! together, the race and one lap too. In % of a lap of that season, 0 is the average driver of its grid: a driver of another season
//! is as far from the average driver there as in their own, by what 100 points are worth in each.

use std::collections::BTreeMap;

use anyhow::Result;
use postgres::Transaction;

use crate::level::skill::Kind;
use crate::level::speeds::LAP_TIMES;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};

#[derive(Default)]
pub struct SeasonSkills;

impl SeasonSkills {
    pub fn new() -> Self {
        SeasonSkills
    }
}

impl Product for SeasonSkills {
    fn kind(&self) -> &'static str {
        "skills.season_end"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut latest: BTreeMap<i64, String> = BTreeMap::new();
        for e in crate::history::results::EventTable::race().targets(data)?.into_iter().map(|t| t.scope_key).filter(|e| !is_sealed(e)) {
            let of = latest.entry(e[..4].parse()?).or_default();
            *of = std::mem::take(of).max(e);
        }
        latest.into_iter().filter(|(y, _)| *y >= LAP_TIMES)
            .map(|(y, e)| Ok(Target { scope_key: y.to_string(), as_of_event: e, inputs: data.skills.inputs(data, y)? })).collect()
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let y: i64 = target.scope_key.parse()?;
        let season = data.skills.season(data, tx, y)?;
        let by = season.percent();
        tx.execute("insert into analysis.season_skill_fits (output_id, season, as_of_event, race_pct, quali_pct) values ($1, $2, $3, $4, $5)",
            &[&out_id, &(y as i32), &target.as_of_event, &(100.0 * by[0]), &(100.0 * by[1])])?;
        let drivers = season.drivers();
        let (mean, cov) = season.end(&drivers);
        let mut rows = crate::rows::Rows::of(tx, "analysis.season_skills",
            "output_id, season, kind, pos, param, driver_id, comparisons, mean_pct, sd_pct, cov, other_cov, own_pct, own_sd_pct")?;
        for kind in Kind::ALL {
            // of every driver the skill, then what the rain adds; the figures of a driver stand together in the covariance
            let (k, other) = (kind as usize, 1 - kind as usize);
            let at: Vec<usize> = [k, 2 + k].into_iter().flat_map(|q| (0..drivers.len()).map(move |i| 4 * i + q)).collect();
            for (pos, &a) in at.iter().enumerate() {
                let (d, skill) = (&drivers[a / 4], pos < drivers.len());
                let n = season.comparisons(kind, d);
                let row: Vec<f64> = at.iter().map(|&b| cov[(a, b)]).collect();
                let rain = (!skill).then(|| season.in_rain(d)[k]);
                rows.add(&[&out_id, &(y as i32), &kind.name(), &(pos as i32), &(if skill { "skill" } else { "wet" }), d, &(if skill { n.0 } else { n.1 }), &mean[a / 4][a % 4],
                    &cov[(a, a)].max(0.0).sqrt(), &row, &skill.then(|| cov[(a, a - k + other)]), &rain.map(|x| x.0), &rain.map(|x| x.1)])?;
            }
        }
        rows.save(tx)
    }
}
