//! Job `skills.season_end`: driver skills as everything up to the end of a season says, and nothing after it, for every season since
//! 1996. A driver put in another car is as good as that ([`crate::swap`]): Hamilton of 2016 knows nothing of 2017.
//!
//! - The same model and comparisons as [`crate::full_skills`], one fit per season, with the settings of the next season's first race:
//!   those are estimated from the seasons before it. The running season is known up to its latest race.
//! - Stored are the skills and wet adjustments of the season's own drivers, and the mean skill of the field of every season so far.
//!   Two fits have different middles; a driver is carried from one to another by the distance to a field both know.
//! - Race and qualifying are fitted apart. How much their true skills go together comes from teammate differences: a difference of two
//!   posterior means has a share of the true spread (its reliability), and the observed correlation is divided by those shares.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::full_skills::{full_fit, links, FullFit, FullSkills};
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::skills;

/// How drivers' true race and qualifying skills go together: their correlation, and the spread of each (% of a lap).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Together {
    pub pairs: usize,
    pub rho: f64,
    pub tau_race: f64,
    pub tau_quali: f64,
}

impl Together {
    /// The correlation of one driver's fitted race and qualifying skill, from the spread left in each: a normal prior of both
    /// (`tau_race`, `tau_quali`, `rho`), updated with what each fit's own data says.
    pub fn of(&self, sd_race: f64, sd_quali: f64) -> f64 {
        if self.tau_race <= 0.0 || self.tau_quali <= 0.0 || sd_race <= 0.0 || sd_quali <= 0.0 {
            return 0.0;
        }
        let data = |sd: f64, tau: f64| (1.0 / (sd * sd) - 1.0 / (tau * tau)).max(0.0);
        let (a, d, b) = (self.tau_race * self.tau_race, self.tau_quali * self.tau_quali, self.rho * self.tau_race * self.tau_quali);
        let det = a * d - b * b;
        let (ia, id, ib) = (d / det + data(sd_race, self.tau_race), a / det + data(sd_quali, self.tau_quali), -b / det);
        -ib / (ia * id).sqrt()
    }
}

/// From the pairs of teammates in the race comparisons, each once a season.
fn together(race: &FullFit, quali: &FullFit, pairs: &[(i64, String, String)]) -> Together {
    let index = |f: &FullFit| -> HashMap<(String, i64), usize> {
        f.params.iter().enumerate().filter_map(|(i, p)| Some(((p.driver.clone(), p.season?), i))).collect()
    };
    let (at_race, at_quali) = (index(race), index(quali));
    let difference = |f: &FullFit, at: &HashMap<(String, i64), usize>, (y, a, b): &(i64, String, String)| {
        let (i, j) = (*at.get(&(a.clone(), *y))?, *at.get(&(b.clone(), *y))?);
        Some((f.params[i].mean - f.params[j].mean, (f.cov[(i, i)] + f.cov[(j, j)] - 2.0 * f.cov[(i, j)]).max(0.0)))
    };
    let both: Vec<[f64; 4]> = pairs.iter().filter_map(|p| {
        let ((r, vr), (q, vq)) = (difference(race, &at_race, p)?, difference(quali, &at_quali, p)?);
        Some([r, q, vr, vq])
    }).collect();
    let mut out = Together { pairs: both.len(), rho: 0.0, tau_race: 0.0, tau_quali: 0.0 };
    if both.len() < 3 {
        return out;
    }
    let n = both.len() as f64;
    let mean = |k: usize| both.iter().map(|x| x[k]).sum::<f64>() / n;
    let (mr, mq) = (mean(0), mean(1));
    let cov = |f: &dyn Fn(&[f64; 4]) -> f64| both.iter().map(f).sum::<f64>() / (n - 1.0);
    let (srr, sqq, srq) = (cov(&|x| (x[0] - mr) * (x[0] - mr)), cov(&|x| (x[1] - mq) * (x[1] - mq)), cov(&|x| (x[0] - mr) * (x[1] - mq)));
    let (tr, tq) = (srr + mean(2), sqq + mean(3));
    out.rho = (srq / (srr * sqq).sqrt() / ((srr / tr) * (sqq / tq)).sqrt()).clamp(-0.95, 0.95);
    (out.tau_race, out.tau_quali) = ((tr / 2.0).sqrt(), (tq / 2.0).sqrt());
    out
}

pub struct SeasonSkills(FullSkills);

impl SeasonSkills {
    pub fn new() -> Self {
        SeasonSkills(FullSkills::new())
    }
}

impl Default for SeasonSkills {
    fn default() -> Self {
        Self::new()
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
        let [gaps, results] = self.0.upstream(data)?;
        let mut out = vec![];
        for season in gaps.keys() {
            let y: i64 = season.parse()?;
            let events: BTreeMap<&String, &String> = results.iter().filter(|(e, _)| e.starts_with(&format!("{season}-")) && !is_sealed(e)).collect();
            let Some((latest, _)) = events.last_key_value() else { continue };
            let mut inputs = Inputs::new();
            for (z, fp) in gaps.iter().filter(|(z, _)| z.parse::<i64>().is_ok_and(|z| z <= y)) {
                inputs.insert(format!("teammates.unified/{z}"), fp.clone());
            }
            inputs.extend(events.iter().map(|(e, fp)| (format!("results.race/{e}"), (*fp).clone())));
            inputs.insert("calibration/race-history-m2".into(), crate::calibration::identity(crate::calibration::RACE_HISTORY_M2));
            inputs.insert("calibration/skills".into(), crate::calibration::skills_identity());
            inputs.insert("experience/results.race".into(), skills::experience_input(results, y));
            out.push(Target { scope_key: season.clone(), as_of_event: (*latest).clone(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let (rows, exp) = self.0.gaps(target, data, tx)?;
        let next = format!("{}-01", season + 1);
        let race_obs = skills::race_observations_with(&rows, crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, &next).value,
            &crate::calibration::race_skill(&next).value);
        let quali_obs = skills::quali_observations(&rows, &crate::calibration::quali_skill(&next).value);
        let fit = |obs, s| full_fit(obs, i64::MAX, &[], &|d, y| exp.season_bin(d, y), s);
        let race = fit(&race_obs, &crate::calibration::race_skill(&next).value)?;
        let quali = fit(&quali_obs, &crate::calibration::quali_skill(&next).value)?;
        let pairs: Vec<(i64, String, String)> = links(&race_obs).into_keys().collect();
        let t = together(&race, &quali, &pairs);
        let y = season as i32;
        tx.execute("insert into analysis.season_skill_fits (output_id, season, as_of_event, race_comparisons, quali_comparisons, teammate_pairs, rho, tau_race_pct, tau_quali_pct)
                    values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            &[&out_id, &y, &target.as_of_event, &(race_obs.len() as i32), &(quali_obs.len() as i32), &(t.pairs as i32), &t.rho, &t.tau_race, &t.tau_quali])?;

        let results = target.inputs.iter().filter_map(|(k, fp)| Some((k.strip_prefix("results.race/")?.to_string(), fp.clone()))).collect();
        let ids: Vec<i64> = crate::champions::output_ids(tx, "results.race", &results)?.into_values().collect();
        let mut here: BTreeSet<String> = tx.query("select distinct driver_id from analysis.event_results where output_id = any($1) and driver_id is not null", &[&ids])?
            .iter().map(|r| r.get(0)).collect();
        here.extend(race.params.iter().chain(&quali.params).filter(|p| p.season == Some(season)).map(|p| p.driver.clone()));

        let mut skill_rows = crate::rows::Rows::of(tx, "analysis.season_skills",
            "output_id, season, kind, pos, param, driver_id, comparisons, mean_pct, sd_pct, cov")?;
        let mut level_rows = crate::rows::Rows::of(tx, "analysis.season_skill_levels", "output_id, season, field_season, kind, mean_pct")?;
        for (kind, f) in [("race", &race), ("qualifying", &quali)] {
            let kept: Vec<usize> = (0..f.params.len()).filter(|&i| {
                let p = &f.params[i];
                here.contains(&p.driver) && p.season.is_none_or(|z| z == season)
            }).collect();
            for (pos, &i) in kept.iter().enumerate() {
                let p = &f.params[i];
                let cov: Vec<f64> = kept.iter().map(|&j| f.cov[(i, j)]).collect();
                skill_rows.add(&[&out_id, &y, &kind, &(pos as i32), &(if p.season.is_some() { "skill" } else { "wet" }), &p.driver, &p.comparisons, &p.mean,
                    &f.cov[(i, i)].max(0.0).sqrt(), &cov])?;
            }
            // weighted by the comparisons behind each skill
            let mut level: BTreeMap<i64, (f64, f64)> = BTreeMap::new();
            for p in &f.params {
                if let Some(z) = p.season {
                    let e = level.entry(z).or_default();
                    e.0 += p.mean * f64::from(p.comparisons);
                    e.1 += f64::from(p.comparisons);
                }
            }
            for (z, (sum, weight)) in level {
                level_rows.add(&[&out_id, &y, &(z as i32), &kind, &(sum / weight)])?;
            }
        }
        skill_rows.save(tx)?;
        level_rows.save(tx).context("season_skill_levels")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::skills::Obs;

    #[test]
    fn race_and_qualifying_skill_go_together_when_the_teammate_gaps_do() {
        let names = ["a", "b", "c", "d", "e", "f"];
        let gap = [0.5, -0.4, 0.1, -0.2, 0.6, -0.5];
        let obs: Vec<Obs> = (0..6).flat_map(|i| (0..20).map(move |_| Obs { season: 2020 + i as i64, driver_a: names[i].into(), driver_b: names[(i + 1) % 6].into(),
            gap_pct: gap[i], wet: false, available_ns: 0, var: 0.05, exp_a: 3, exp_b: 3 })).collect();
        let opposite: Vec<Obs> = obs.iter().map(|o| Obs { gap_pct: -o.gap_pct, ..o.clone() }).collect();
        let s = crate::calibration::RACE_SKILL[0].value;
        let f = |o: &[Obs]| full_fit(o, i64::MAX, &[], &|_, _| 3, &s).unwrap();
        let pairs: Vec<_> = links(&obs).into_keys().collect();
        let (same, turned) = (together(&f(&obs), &f(&obs), &pairs), together(&f(&obs), &f(&opposite), &pairs));
        assert_eq!((same.pairs, same.rho, turned.rho), (6, 0.95, -0.95));
        assert!(same.tau_race > 0.0 && (same.tau_race - same.tau_quali).abs() < 1e-12);
        // the better each is known by itself, the less the other says about it
        assert!(same.of(0.05, 0.05) < same.of(0.2, 0.2) && same.of(0.2, 0.2) > 0.0 && turned.of(0.2, 0.2) < 0.0);
        assert_eq!(together(&f(&obs), &f(&obs), &pairs[..2]).of(0.1, 0.1), 0.0, "too few pairs to say");
    }
}
