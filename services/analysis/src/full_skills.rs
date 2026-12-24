//! Driver skills from every teammate comparison (the full-data fit): one output, as of the latest race, for comparing any two
//! driver-seasons and for putting a driver in another car. The same model, observations and pinned settings as the weekend
//! fits ([`crate::weekend_skills`], the settings in force at the latest race), with nothing held back: every race and
//! qualifying teammate gap of 1996 on. Per driver and season a skill (% of lap time, lower = quicker, relative to the
//! average driver of the model's scale) including the effect of the driver's experience that season (the bin at the middle
//! one of their starts), per driver a wet adjustment, and the joint posterior covariance of all of them, so the gap between
//! any two driver-seasons has a proper range. The teammate pairs behind the fit are stored too (the chain that links any two
//! drivers). A weekend card keeps its own pre-weekend skills (the as-of rule); this fit is labelled with its latest race.
//!
//! [`before`] is the same fit as known before one weekend, for a file: a simulation of a real change of seats may only know what came
//! before it. It is not stored.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::{DataVersions, Product, Stage, Target};
use crate::skills::{self, GapRow, Obs, Want};

/// One fitted parameter: a driver-season skill or a driver's wet adjustment.
#[derive(Debug, Clone, PartialEq)]
pub struct Param {
    pub driver: String,
    /// None for a wet adjustment (one per driver, all seasons).
    pub season: Option<i64>,
    pub exp_bin: Option<u8>,
    pub comparisons: i32,
    pub mean: f64,
}

/// A full-data fit: its parameters (skills first, in driver and season order, then wet adjustments) and their covariance.
pub struct FullFit {
    pub params: Vec<Param>,
    pub cov: nalgebra::DMatrix<f64>,
}

/// Fits every driver-season that has a comparison before `cutoff`, and those of `also` (without one: the model's average driver).
pub fn full_fit(obs: &[Obs], cutoff: i64, also: &[(String, i64)], exp: &dyn Fn(&str, i64) -> u8, s: &skills::Settings) -> Result<FullFit> {
    let mut n: BTreeMap<(String, i64), i32> = also.iter().map(|k| (k.clone(), 0)).collect();
    for o in obs.iter().filter(|o| o.available_ns < cutoff) {
        *n.entry((o.driver_a.clone(), o.season)).or_default() += 1;
        *n.entry((o.driver_b.clone(), o.season)).or_default() += 1;
    }
    let want: Vec<Want> = n.keys().map(|(d, y)| Want { driver: d.clone(), season: *y, wet_weight: 0.0, exp: exp(d, *y) }).collect();
    let f = skills::fit(obs, cutoff, &want, s)?;
    // the fit lists a driver's wet adjustment once per wanted season: keep the first
    let m = want.len();
    let mut cols: Vec<usize> = (0..m).collect();
    let mut params: Vec<Param> = want
        .iter()
        .zip(&f.drivers)
        .map(|(w, d)| Param { driver: w.driver.clone(), season: Some(w.season), exp_bin: Some(w.exp), comparisons: n[&(w.driver.clone(), w.season)], mean: d.skill_mean })
        .collect();
    let mut seen: BTreeSet<&str> = BTreeSet::new();
    for (i, w) in want.iter().enumerate() {
        if let (Some(p), true) = (f.wet_pos[i], !seen.contains(w.driver.as_str())) {
            seen.insert(&w.driver);
            let wet_n = obs.iter().filter(|o| o.available_ns < cutoff && o.wet && (o.driver_a == w.driver || o.driver_b == w.driver)).count() as i32;
            cols.push(p);
            params.push(Param { driver: w.driver.clone(), season: None, exp_bin: None, comparisons: wet_n, mean: f.drivers[i].wet_mean.unwrap_or(0.0) });
        }
    }
    let k = cols.len();
    let cov = nalgebra::DMatrix::from_fn(k, k, |i, j| f.param_cov[(cols[i], cols[j])]);
    Ok(FullFit { params, cov })
}

/// The teammate pairs behind a fit: per season and pair of drivers, the comparisons and how many of them were wet.
pub fn links(obs: &[Obs]) -> BTreeMap<(i64, String, String), (i32, i32)> {
    let mut out: BTreeMap<(i64, String, String), (i32, i32)> = BTreeMap::new();
    for o in obs {
        let (a, b) = if o.driver_a <= o.driver_b { (&o.driver_a, &o.driver_b) } else { (&o.driver_b, &o.driver_a) };
        let e = out.entry((o.season, a.clone(), b.clone())).or_default();
        e.0 += 1;
        if o.wet {
            e.1 += 1;
        }
    }
    out
}

pub struct FullSkills {
    /// teammates.unified (season), results.race (event)
    up: crate::threads::Once<[HashMap<String, String>; 2]>,
}

impl FullSkills {
    pub fn new() -> Self {
        FullSkills { up: crate::threads::Once::new() }
    }

    fn upstream(&self, data: &DataVersions) -> Result<&[HashMap<String, String>; 2]> {
        self.up.get_or_make(|| {
            let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs))).collect())
            };
            Ok([fp(&crate::teammates::unified::TeammatesUnified::new())?, fp(&crate::history::results::EventTable::race())?])
        })?;
        Ok(self.up.get().unwrap())
    }

    /// Every teammate gap a target names, with the drivers' experience at each, and the experience counts.
    fn gaps(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction) -> Result<(Vec<GapRow>, skills::Experience)> {
        let mut rows: Vec<GapRow> = Vec::new();
        for (key, fp) in &target.inputs {
            let Some(("teammates.unified", scope)) = key.split_once('/') else { continue };
            let id = exact(tx, "teammates.unified", scope, fp)?;
            let r = tx.query(&format!("select {} from analysis.teammate_gaps where output_id = $1 and {} order by {}", skills::GAP_COLUMNS,
                                      skills::GAP_FILTER, skills::GAP_ORDER), &[&id])?;
            rows.extend(r.iter().map(GapRow::from_row));
        }
        // a fixed order whatever the order of the inputs
        rows.sort_by(|a, b| (a.season, &a.event, &a.session, &a.driver_a, &a.driver_b).cmp(&(b.season, &b.event, &b.session, &b.driver_a, &b.driver_b))
            .then(a.gap_pct.total_cmp(&b.gap_pct)));
        rows.retain(|r| !crate::pipeline::is_sealed(&r.event));
        let exp = skills::experience_through(tx, &self.upstream(data)?[1], target.as_of_event[..4].parse()?)?;
        exp.apply(&mut rows);
        Ok((rows, exp))
    }
}

/// The fit as known before a weekend, as JSON: the comparisons, the experience and the settings of that moment, for every
/// driver-season so far and every driver of that season's races up to this one (one never compared yet is the average driver). A driver
/// who joins later is not in it: that they would race again is not known yet, and it would move their old teammates.
pub fn before(client: &mut postgres::Client, data: &DataVersions, event: &str) -> Result<serde_json::Value> {
    anyhow::ensure!(!crate::pipeline::is_sealed(event), "{event} is sealed");
    let job = FullSkills::new();
    let target = job.targets(data)?.pop().context("no results yet")?;
    let mut tx = client.build_transaction().read_only(true).start()?;
    let (rows, exp) = job.gaps(&target, data, &mut tx)?;
    let archive = crate::archive::Archive::locate(Some(data.root()))?;
    let cutoff = *skills::weekend_starts(&archive)?.get(event).with_context(|| format!("no weekend start for {event}"))?;
    let season: i64 = event[..4].parse()?;
    let results: Vec<i64> = target.inputs.iter().filter_map(|(k, fp)| Some((k.strip_prefix("results.race/")?, fp)))
        .filter(|(e, _)| e.starts_with(&format!("{season}-")) && *e <= event).map(|(e, fp)| exact(&mut tx, "results.race", e, fp)).collect::<Result<_>>()?;
    let also: Vec<(String, i64)> = tx.query("select distinct driver_id from analysis.event_results where output_id = any($1) and session = 'race' and driver_id is not null order by 1",
        &[&results])?.iter().map(|r| (r.get(0), season)).collect();
    // the experience of that moment, not the middle of a season still under way
    let bin = |d: &str, y: i64| if y == season { exp.bin(d, event) } else { exp.season_bin(d, y) };
    let cal = crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, event);
    let (rs, qs) = (crate::calibration::race_skill(event), crate::calibration::quali_skill(event));
    let mut fits = serde_json::Map::new();
    for (kind, obs, settings) in [("race", skills::race_observations_with(&rows, cal.value, &rs.value), &rs.value),
                                  ("qualifying", skills::quali_observations(&rows, &qs.value), &qs.value)] {
        let known: Vec<Obs> = obs.into_iter().filter(|o| o.available_ns < cutoff).collect();
        let fit = full_fit(&known, cutoff, &also, &bin, settings)?;
        let k = fit.params.len();
        fits.insert(kind.into(), serde_json::json!({
            "params": fit.params.iter().enumerate().map(|(i, p)| serde_json::json!({"idx": i, "param": if p.season.is_some() { "skill" } else { "wet" },
                "driver": p.driver, "season": p.season, "mean_pct": p.mean, "sd_pct": fit.cov[(i, i)].max(0.0).sqrt(), "comparisons": p.comparisons})).collect::<Vec<_>>(),
            "cov": (0..k).map(|i| (0..k).map(|j| fit.cov[(i, j)]).collect::<Vec<f64>>()).collect::<Vec<_>>(),
            "teammates": links(&known).keys().collect::<Vec<_>>(),
        }));
    }
    let first = format!("{season}-01");
    let (r, q) = (crate::calibration::race_skill(&first).value, crate::calibration::quali_skill(&first).value);
    Ok(serde_json::json!({"before_event": event, "season": season, "spreads": {"c": r.c, "tau": r.tau, "tau_q_dry": q.tau_q_dry, "tau_q_wet": q.tau_q_wet}, "fits": fits}))
}

impl Default for FullSkills {
    fn default() -> Self {
        Self::new()
    }
}

pub(crate) fn exact(tx: &mut postgres::Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1", &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

impl Product for FullSkills {
    fn kind(&self) -> &'static str {
        "skills.full"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let [uni, results] = self.upstream(data)?;
        let mut inputs = Inputs::new();
        for (season, fp) in uni {
            inputs.insert(format!("teammates.unified/{season}"), fp.clone());
        }
        let events: Vec<&String> = results.keys().filter(|e| !crate::pipeline::is_sealed(e)).collect();
        let Some(latest) = events.iter().max() else { return Ok(vec![]) };
        let latest_season: i64 = latest[..4].parse()?;
        for e in &events {
            inputs.insert(format!("results.race/{e}"), results[*e].clone());
        }
        inputs.insert("calibration/race-history-m2".into(), crate::calibration::identity(crate::calibration::RACE_HISTORY_M2));
        inputs.insert("calibration/skills".into(), crate::calibration::skills_identity());
        inputs.insert("experience/results.race".into(), skills::experience_input(results, latest_season));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: (*latest).clone(), inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, out_id: i64) -> Result<()> {
        let latest = target.as_of_event.clone();
        let (rows, exp) = self.gaps(target, data, tx)?;
        let cal = crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, &latest);
        let (rs, qs) = (crate::calibration::race_skill(&latest), crate::calibration::quali_skill(&latest));
        // each season's race-day spreads (the car-only pace's weights for that season's races)
        let seasons: std::collections::BTreeSet<i64> = rows.iter().map(|r| r.season).collect();
        let mut full_skill_noise_rows = crate::rows::Rows::of(
            tx,
            "analysis.full_skill_noise",
            "output_id, season, c, tau, tau_q_dry, tau_q_wet",
        )?;
        for y in &seasons {
            let first = format!("{y}-01");
            let (r, q) = (crate::calibration::race_skill(&first).value, crate::calibration::quali_skill(&first).value);
            full_skill_noise_rows.add(&[&out_id, &(*y as i32), &r.c, &r.tau, &q.tau_q_dry, &q.tau_q_wet])?;
        }
        full_skill_noise_rows.save(tx)?;
        let race_obs = skills::race_observations_with(&rows, cal.value, &rs.value);
        let quali_obs = skills::quali_observations(&rows, &qs.value);
        let mut full_skill_fits_rows = crate::rows::Rows::of(
            tx,
            "analysis.full_skill_fits",
            "output_id, kind, as_of_event, settings, observations, params",
        )?;
        let mut full_skills_rows = crate::rows::Rows::of(
            tx,
            "analysis.full_skills",
            "output_id, kind, idx, param, driver_id, season, exp_bin, comparisons, mean_pct, sd_pct",
        )?;
        let mut full_skill_cov_rows = crate::rows::Rows::of(tx, "analysis.full_skill_cov", "output_id, kind, idx, cov")?;
        let mut full_skill_links_rows = crate::rows::Rows::of(
            tx,
            "analysis.full_skill_links",
            "output_id, kind, season, driver_a, driver_b, comparisons, wet",
        )?;
        for (kind, obs, settings, id) in [("race", &race_obs, &rs.value, rs.id), ("qualifying", &quali_obs, &qs.value, qs.id)] {
            let fit = full_fit(obs, i64::MAX, &[], &|d, y| exp.season_bin(d, y), settings)?;
            let settings_id = if kind == "race" { format!("{id};{}", cal.id) } else { id.to_string() };
            full_skill_fits_rows.add(&[&out_id, &kind, &latest, &settings_id, &(obs.len() as i32), &(fit.params.len() as i32)])?;
            for (i, p) in fit.params.iter().enumerate() {
                let sd = fit.cov[(i, i)].max(0.0).sqrt();
                let season = p.season.map(|y| y as i32);
                let bin = p.exp_bin.map(|b| b as i16);
                full_skills_rows.add(&[&out_id, &kind, &(i as i32), &(if p.season.is_some() { "skill" } else { "wet" }), &p.driver, &season, &bin, &p.comparisons, &p.mean, &sd])?;
                let row: Vec<f64> = (0..fit.params.len()).map(|j| fit.cov[(i, j)]).collect();
                full_skill_cov_rows.add(&[&out_id, &kind, &(i as i32), &row])?;
            }
            for ((season, a, b), (n, wet)) in links(obs) {
                full_skill_links_rows.add(&[&out_id, &kind, &(season as i32), &a, &b, &n, &wet])?;
            }
        }
        full_skill_fits_rows.save(tx)?;
        full_skills_rows.save(tx)?;
        full_skill_cov_rows.save(tx)?;
        full_skill_links_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn o(a: &str, b: &str, y: i64, g: f64, wet: bool) -> Obs {
        Obs { season: y, driver_a: a.into(), driver_b: b.into(), gap_pct: g, wet, available_ns: 0, var: 0.05, exp_a: 3, exp_b: 3 }
    }

    #[test]
    fn every_driver_season_once_and_one_wet_adjustment_per_driver() {
        let obs = vec![o("a", "b", 2020, 0.3, false), o("a", "b", 2021, 0.2, true), o("b", "c", 2022, 0.1, false), o("a", "b", 2020, 0.4, true)];
        let f = full_fit(&obs, i64::MAX, &[], &|_, _| 3, &crate::calibration::RACE_SKILL[0].value).unwrap();
        let skills: Vec<(&str, i64)> = f.params.iter().filter_map(|p| p.season.map(|y| (p.driver.as_str(), y))).collect();
        assert_eq!(skills, vec![("a", 2020), ("a", 2021), ("b", 2020), ("b", 2021), ("b", 2022), ("c", 2022)]);
        let wets: Vec<&str> = f.params.iter().filter(|p| p.season.is_none()).map(|p| p.driver.as_str()).collect();
        assert_eq!(wets, vec!["a", "b"]);
        assert_eq!(f.cov.nrows(), 8);
        assert_eq!(f.params[0].comparisons, 2);
        // b is slower than a in 2020
        assert!(f.params[2].mean > f.params[0].mean);
        // the covariance is symmetric and a difference of two linked seasons is more certain than either alone
        assert!((f.cov[(0, 2)] - f.cov[(2, 0)]).abs() < 1e-15);
        let var_diff = f.cov[(0, 0)] + f.cov[(2, 2)] - 2.0 * f.cov[(0, 2)];
        assert!(var_diff < f.cov[(0, 0)] + f.cov[(2, 2)]);
    }

    #[test]
    fn the_full_fit_matches_a_weekend_fit_with_nothing_held_back() {
        // same model: a driver-season's mean equals the per-event fit's when every observation is available to it
        let obs = vec![o("a", "b", 2020, 0.3, false), o("b", "c", 2020, 0.1, false), o("a", "c", 2021, 0.5, false)];
        let s = crate::calibration::RACE_SKILL[0].value;
        let f = full_fit(&obs, i64::MAX, &[], &|_, _| 3, &s).unwrap();
        let w = skills::fit(&obs, i64::MAX, &[Want { driver: "b".into(), season: 2020, wet_weight: 0.0, exp: 3 }], &s).unwrap();
        let b = f.params.iter().position(|p| p.driver == "b" && p.season == Some(2020)).unwrap();
        assert!((f.params[b].mean - w.drivers[0].skill_mean).abs() < 1e-12);
        assert!((f.cov[(b, b)] - w.drivers[0].skill_var).abs() < 1e-12);
    }

    #[test]
    fn a_fit_before_a_moment_knows_nothing_later() {
        let at = |t: i64, g: f64| Obs { available_ns: t, ..o("a", "b", 2020, g, true) };
        let s = crate::calibration::RACE_SKILL[0].value;
        let also = [("c".to_string(), 2020)];
        let f = |later: f64| full_fit(&[at(1, 0.3), at(9, later)], 5, &also, &|_, _| 3, &s).unwrap();
        let (x, y) = (f(0.2), f(-3.0));
        assert_eq!(x.params, y.params);
        assert_eq!(x.cov, y.cov);
        assert_eq!(x.params.iter().map(|p| (p.driver.as_str(), p.season, p.comparisons)).collect::<Vec<_>>(),
            vec![("a", Some(2020), 1), ("b", Some(2020), 1), ("c", Some(2020), 0), ("a", None, 1), ("b", None, 1)]);
        assert_eq!(x.params[2].mean, 0.0, "never compared: the average driver");
    }

    #[test]
    fn links_count_pairs_per_season() {
        let l = links(&[o("b", "a", 2020, 0.3, true), o("a", "b", 2020, 0.2, false), o("a", "c", 2021, 0.1, false)]);
        assert_eq!(l[&(2020, "a".to_string(), "b".to_string())], (2, 1));
        assert_eq!(l.len(), 2);
    }
}
