//! Car-only race pace (measurement 3, adopted E16 + publication rule C), 2018 on. Per race:
//!   car estimate from driver d = stored race gap_d - (dry skill r[d] + share_d x what the rain adds w[d])
//! with the driver skill of the site as known before the weekend ([`crate::level::skill`]). A team's
//! car = generalised-least-squares combination of its drivers who were compared with a teammate before the weekend (2x2 covariance: the skills'
//! posterior covariance + each driver's calibrated measurement and race-day noise), the quickest car = 0. Ranges and P(quickest)
//! from 4,000 joint draws (shared normals keyed "e16:<event>", lower Cholesky factor, drivers in id order), each draw rebased to
//! its own quickest car. Rule C: a driver is strongly linked when in the main teammate grid, the dry-skill SD <= 0.25 %, and - on
//! a bridge side - the SD relative to the weekend's non-bridge main-grid drivers (nothing assumed about new drivers) <= 0.25 %.
//!
//! Inputs are pinned by fingerprint: the exact pace.race output of the race and the measured speeds the skills come from.

use crate::archive::Archive;
use crate::level::skill::{Kind, Weekend};
use crate::normals::Normals;
use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use crate::skills;
use crate::timing::race_pace::RacePaceRace;
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::{GenericClient, Transaction};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const DRAWS: usize = 4000;
pub const STRONG_SD: f64 = 0.25;

#[derive(Debug, Clone)]
pub struct RaceDriver {
    pub driver: String,
    pub team: String,
    pub gap_pct: f64,
    /// Variance (% squared) of the measurement, and of the driver's form on the day.
    pub measured: f64,
    pub day: f64,
    /// The share of the laps in the final race pace fit on intermediate or wet tyres.
    pub share: f64,
}

#[derive(Debug, Clone, Default)]
pub struct CarRow {
    pub team: String,
    pub unmeasured: Option<String>,
    pub car_gap_pct: Option<f64>,
    pub car_gap_s: Option<f64>,
    pub lo80: Option<f64>,
    pub hi80: Option<f64>,
    pub p_quickest: Option<f64>,
    pub drivers: String,
    pub flags: String,
    pub strong: bool,
    pub strong_c: bool,
}

/// What the combined (race + qualifying) car-only index needs from one race, stored exactly (JSON) with the output.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct RaceIngredients {
    /// Every measured driver of the race (seen or not), in the race output's order.
    pub drivers: Vec<String>,
    pub teams: Vec<String>,
    /// Car estimate (race gap - skill term) and measurement variance per driver.
    pub est: Vec<f64>,
    pub meas_var: Vec<f64>,
    pub strong_c: Vec<bool>,
    /// Posterior covariance of the drivers' skill terms.
    pub cov: Vec<Vec<f64>>,
    /// Team -> (driver index, GLS weight) in the race output's order.
    pub weights: BTreeMap<String, Vec<(usize, f64)>>,
}

#[derive(Debug, Clone)]
pub struct DriverRow {
    pub driver: String,
    pub team: String,
    pub seen: bool,
    pub share: f64,
    pub term: f64,
    pub dry_sd: f64,
    pub in_main: bool,
    pub bridge_side: bool,
    pub rel_sd: Option<f64>,
    pub strong: bool,
    pub strong_c: bool,
}

/// NumPy's default linear percentile, written out (as the reference).
pub fn percentile(v: &mut [f64], q: f64) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    let h = (q / 100.0) * (n as f64 - 1.0);
    let lo = h.floor() as usize;
    let t = h - lo as f64;
    if lo + 1 >= n {
        return v[n - 1];
    }
    let (a, b) = (v[lo], v[lo + 1]);
    if t >= 0.5 { b - (b - a) * (1.0 - t) } else { a + (b - a) * t }
}

/// Lower Cholesky factor, row by row (Cholesky-Banachiewicz), as the reference.
pub fn cholesky_lower(s: &DMatrix<f64>) -> Result<DMatrix<f64>> {
    let n = s.nrows();
    let mut l = DMatrix::<f64>::zeros(n, n);
    for i in 0..n {
        for j in 0..=i {
            let mut acc = 0.0;
            for k in 0..j {
                acc += l[(i, k)] * l[(j, k)];
            }
            if i == j {
                let d = s[(i, i)] - acc;
                anyhow::ensure!(d > 0.0, "covariance not positive definite");
                l[(i, j)] = d.sqrt();
            } else {
                l[(i, j)] = (s[(i, j)] - acc) / l[(j, j)];
            }
        }
    }
    Ok(l)
}

/// One race. `skill`: every driver's as known before the weekend. `percent_base_s`: the race's stored percentage base (the quickest
/// team's fitted lap), for the seconds conversion.
pub fn race(event: &str, drivers: &[RaceDriver], skill: &Weekend, percent_base_s: f64) -> Result<(Vec<CarRow>, Vec<DriverRow>, Option<RaceIngredients>)> {
    let names: Vec<&str> = drivers.iter().map(|d| d.driver.as_str()).collect();
    let shares: Vec<f64> = drivers.iter().map(|d| d.share).collect();
    let (terms, cov) = skill.terms(Kind::Race, &names, &shares);
    let n = drivers.len();
    let seen: Vec<bool> = names.iter().map(|d| skill.seen(d)).collect();
    let dry_sd: Vec<f64> = names.iter().map(|d| skill.figures(Kind::Race, d)[0].1).collect();
    let est: Vec<f64> = (0..n).map(|i| drivers[i].gap_pct - terms[i]).collect();
    let noise: Vec<f64> = drivers.iter().map(|d| d.measured + d.day).collect();
    let in_main = |d: &str| skill.in_main(d);
    let on_bridge = |d: &str| skill.on_bridge(d);
    // rule C exception: SD of the dry skill relative to the weekend's non-bridge main-grid drivers
    let refs: Vec<usize> = (0..n).filter(|&i| seen[i] && in_main(&drivers[i].driver) && !on_bridge(&drivers[i].driver)).collect();
    let bridged: Vec<usize> = (0..n).filter(|&i| seen[i] && on_bridge(&drivers[i].driver) && in_main(&drivers[i].driver)).collect();
    let others: Vec<&str> = refs.iter().map(|&i| names[i]).collect();
    let rel: HashMap<usize, f64> = if others.is_empty() { HashMap::new() } else { bridged.iter().map(|&i| (i, skill.against(Kind::Race, names[i], &others))).collect() };
    let strong: Vec<bool> = (0..n).map(|i| in_main(&drivers[i].driver) && !on_bridge(&drivers[i].driver) && dry_sd[i] <= STRONG_SD).collect();
    let strong_c: Vec<bool> = (0..n)
        .map(|i| seen[i] && in_main(&drivers[i].driver) && dry_sd[i] <= STRONG_SD
            && (!on_bridge(&drivers[i].driver) || rel.get(&i).is_some_and(|&r| r <= STRONG_SD)))
        .collect();
    let weak_flag: Vec<bool> = (0..n).map(|i| on_bridge(&drivers[i].driver) || !in_main(&drivers[i].driver)).collect();
    let driver_rows: Vec<DriverRow> = (0..n)
        .map(|i| DriverRow {
            driver: drivers[i].driver.clone(),
            team: drivers[i].team.clone(),
            seen: seen[i],
            share: drivers[i].share,
            term: terms[i],
            dry_sd: dry_sd[i],
            in_main: in_main(&drivers[i].driver),
            bridge_side: on_bridge(&drivers[i].driver),
            rel_sd: rel.get(&i).copied(),
            strong: strong[i],
            strong_c: strong_c[i],
        })
        .collect();
    let s_per_pct = percent_base_s / 100.0;
    // teams
    let mut by_team: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, d) in drivers.iter().enumerate() {
        by_team.entry(&d.team).or_default().push(i);
    }
    let mut rows: Vec<CarRow> = Vec::new();
    let mut teams: Vec<(usize, Vec<(usize, f64)>, f64)> = Vec::new(); // (row index, (driver, weight) in id order, raw car)
    let mut weights: BTreeMap<String, Vec<(usize, f64)>> = BTreeMap::new();
    for (team, members) in &by_team {
        let used: Vec<usize> = members.iter().copied().filter(|&i| seen[i]).collect();
        let mut flags = Vec::new();
        if members.len() == 1 {
            flags.push("one driver measured");
        }
        if members.iter().any(|&i| !seen[i]) && !used.is_empty() {
            flags.push("rookie in the car");
        }
        if used.is_empty() {
            rows.push(CarRow { team: team.to_string(), unmeasured: Some("no driver compared with a teammate before the weekend".into()), ..Default::default() });
            continue;
        }
        let k = used.len();
        let mut sig = DMatrix::<f64>::zeros(k, k);
        for (a, &i) in used.iter().enumerate() {
            for (b, &j) in used.iter().enumerate() {
                sig[(a, b)] = cov[(i, j)] + if a == b { noise[i] } else { 0.0 };
            }
        }
        let wv = sig.clone().lu().solve(&DVector::from_element(k, 1.0)).context("team weights")?;
        let total: f64 = wv.iter().sum();
        let pairs: Vec<(usize, f64)> = used.iter().copied().zip(wv.iter().map(|w| w / total)).collect();
        let raw: f64 = pairs.iter().map(|&(i, w)| w * est[i]).sum();
        weights.insert(team.to_string(), pairs.clone());
        if used.iter().any(|&i| weak_flag[i]) {
            flags.push("weakly linked");
        }
        let mut sorted = pairs.clone();
        sorted.sort_by(|a, b| drivers[a.0].driver.cmp(&drivers[b.0].driver));
        rows.push(CarRow {
            team: team.to_string(),
            drivers: used.iter().map(|&i| drivers[i].driver.as_str()).collect::<Vec<_>>().join(","),
            flags: flags.join("; "),
            strong: used.iter().all(|&i| strong[i]),
            strong_c: used.iter().all(|&i| strong_c[i]),
            ..Default::default()
        });
        teams.push((rows.len() - 1, sorted, raw));
    }
    if teams.is_empty() {
        return Ok((rows, driver_rows, None));
    }
    let ingredients = RaceIngredients {
        drivers: drivers.iter().map(|d| d.driver.clone()).collect(),
        teams: drivers.iter().map(|d| d.team.clone()).collect(),
        est: est.clone(),
        meas_var: drivers.iter().map(|d| d.measured).collect(),
        strong_c: strong_c.clone(),
        cov: (0..n).map(|i| (0..n).map(|j| cov[(i, j)]).collect()).collect(),
        weights: weights.clone(),
    };
    // joint draws: drivers in id order, lower Cholesky factor of their terms' covariance, shared normals (skills, then noise)
    let mut all: Vec<usize> = teams.iter().flat_map(|(_, p, _)| p.iter().map(|&(i, _)| i)).collect::<BTreeSet<_>>().into_iter().collect();
    all.sort_by(|&a, &b| drivers[a].driver.cmp(&drivers[b].driver));
    let m = all.len();
    let sub = DMatrix::from_fn(m, m, |a, b| cov[(all[a], all[b])]);
    let l = cholesky_lower(&sub)?;
    let mut gen = Normals::new(&format!("e16:{event}"));
    let a_mat = gen.matrix(DRAWS, m);
    let b_mat = gen.matrix(DRAWS, m);
    let pos: HashMap<usize, usize> = all.iter().enumerate().map(|(p, &i)| (i, p)).collect();
    let mut z = DMatrix::<f64>::zeros(DRAWS, m);
    for i in 0..m {
        for d in 0..DRAWS {
            let mut acc = 0.0;
            for k in 0..=i {
                acc += a_mat[(d, k)] * l[(i, k)];
            }
            z[(d, i)] = acc + b_mat[(d, i)] * noise[all[i]].sqrt();
        }
    }
    let cars: Vec<Vec<f64>> = teams
        .iter()
        .map(|(_, pairs, _)| {
            (0..DRAWS)
                .map(|d| {
                    let mut acc = 0.0;
                    for &(i, w) in pairs {
                        acc += (est[i] - z[(d, pos[&i])]) * w;
                    }
                    acc
                })
                .collect()
        })
        .collect();
    let min_raw = teams.iter().map(|t| t.2).fold(f64::INFINITY, f64::min);
    for (t, (row, _, raw)) in teams.iter().enumerate() {
        let mut reb: Vec<f64> = (0..DRAWS).map(|d| cars[t][d] - cars.iter().map(|c| c[d]).fold(f64::INFINITY, f64::min)).collect();
        let quickest = reb.iter().filter(|v| **v == 0.0).count() as f64 / DRAWS as f64;
        let point = raw - min_raw;
        let r = &mut rows[*row];
        r.car_gap_pct = Some(point);
        r.car_gap_s = Some(point * s_per_pct);
        r.p_quickest = Some(quickest);
        r.lo80 = Some(percentile(&mut reb, 10.0));
        r.hi80 = Some(percentile(&mut reb, 90.0));
    }
    Ok((rows, driver_rows, Some(ingredients)))
}

/// The race's measured drivers from one stored team race pace output, with their wet shares (wet-tyre laps of the final fit);
/// whether the race counts; and the race's percentage base (seconds).
pub fn race_drivers<C: GenericClient>(c: &mut C, event: &str, pace_output: i64) -> Result<(Vec<RaceDriver>, bool, Option<f64>)> {
    let r = c.query_one("select counted, percent_base_s from analysis.race_pace where output_id = $1", &[&pace_output])?;
    let (counted, base): (bool, Option<f64>) = (r.get(0), r.get(1));
    let noise = crate::calibration::race_noise(event).value;
    let drivers = c
        .query("select driver_id, team_id, gap_pct, interval_pct_lo, interval_pct_hi, laps, wet_laps
                from analysis.race_pace_drivers where output_id = $1 and driver_id is not null order by position", &[&pace_output])?
        .iter()
        .map(|x| {
            let (lo, hi): (Option<f64>, Option<f64>) = (x.get(3), x.get(4));
            let (laps, wet): (i32, Option<i32>) = (x.get(5), x.get(6));
            let wet = wet.context("race pace output without wet-lap counts")?;
            Ok(RaceDriver {
                driver: x.get(0),
                team: x.get::<_, Option<String>>(1).unwrap_or_default(),
                gap_pct: x.get(2),
                measured: noise.c * skills::range_var(hi.zip(lo).map(|(h, l)| h - l)),
                day: noise.tau * noise.tau / 2.0,
                share: if laps > 0 { wet as f64 / laps as f64 } else { 0.0 },
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok((drivers, counted, base))
}

// ---------- pipeline output: `pace.car_race`, one target per race ----------
pub struct CarRacePace {
    /// Race session id -> pace.race fingerprint in this run.
    up: crate::threads::Once<HashMap<String, String>>,
}

impl CarRacePace {
    pub fn new() -> Self {
        CarRacePace { up: crate::threads::Once::new() }
    }
}

impl Default for CarRacePace {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for CarRacePace {
    fn kind(&self) -> &'static str {
        "pace.car_race"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let race_fp = self.up.get_or_make(|| {
            let p = RacePaceRace::new();
            Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs))).collect())
        })?;
        let mut out = Vec::new();
        for s in data.sessions.values().filter(|s| s.session_type == "R" && s.season >= 2018) {
            let Some(fp) = race_fp.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("pace.race/{}", s.session_id), fp.clone());
            inputs.insert(format!("session/{}", s.session_id), data.session_versions.get(&s.session_id).cloned().unwrap_or_else(|| "none".into()));
            inputs.insert("reference/sessions.parquet".into(), data.table("reference/sessions.parquet")?);
            inputs.extend(data.skills.inputs(data, s.season)?);
            inputs.insert("calibration/race-noise".into(), crate::calibration::race_noise(&s.event_key).id.into());
            out.push(Target { scope_key: s.event_key.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, output_id: i64) -> Result<()> {
        let archive = Archive::locate(Some(data.root()))?;
        let event = &target.scope_key;
        let session = archive.session_of_type(event, "R")?.context("race session")?;
        let fp = target.inputs.get(&format!("pace.race/{}", session.session_id)).context("target without its pace.race input")?;
        let up_id: i64 = tx
            .query_opt("select id from analysis.outputs where kind = 'pace.race' and scope_key = $1 and fingerprint = $2 order by id desc limit 1",
                       &[&session.session_id, fp])?
            .context("no pace.race output with the fingerprint this target uses")?
            .get(0);
        let (drivers, counted, base) = race_drivers(tx, event, up_id)?;
        let (cars, dr, ing) = if drivers.is_empty() {
            (Vec::new(), Vec::new(), None)
        } else {
            let skill = data.skills.weekend(data, tx, event)?;
            race(event, &drivers, &skill, base.context("measured race without a percentage base")?)?
        };
        write(tx, output_id, event, counted, &cars, &dr)?;
        if let Some(ing) = ing {
            tx.execute("insert into analysis.car_race_ingredients (output_id, event_key, counted_race, ingredients) values ($1,$2,$3,$4)",
                       &[&output_id, event, &counted, &serde_json::to_string(&ing)?])?;
        }
        Ok(())
    }
}

fn write(tx: &mut Transaction, output_id: i64, event: &str, counted: bool, cars: &[CarRow], dr: &[DriverRow]) -> Result<()> {
    let season: i32 = event[..4].parse()?;
    let mut car_race_pace_rows = crate::rows::Rows::of(
        tx,
        "analysis.car_race_pace",
        "output_id, event_key, season, team_id, counted_race, unmeasured, car_gap_pct, car_gap_s, lo80, hi80,
         p_quickest, drivers, flags, strongly_linked, strongly_linked_c",
    )?;
    for c in cars {
        car_race_pace_rows.add(&[&output_id, &event, &season, &c.team, &counted, &c.unmeasured, &c.car_gap_pct, &c.car_gap_s, &c.lo80, &c.hi80, &c.p_quickest,
              &c.drivers, &c.flags, &c.strong, &c.strong_c])?;
    }
    car_race_pace_rows.save(tx)?;
    let mut car_race_pace_drivers_rows = crate::rows::Rows::of(
        tx,
        "analysis.car_race_pace_drivers",
        "output_id, event_key, team_id, driver_id, seen, wet_share, skill_term, dry_skill_sd, in_main,
         bridge_side, rel_sd, strongly_linked, strongly_linked_c",
    )?;
    for d in dr {
        car_race_pace_drivers_rows.add(&[&output_id, &event, &d.team, &d.driver, &d.seen, &d.share, &d.term, &d.dry_sd, &d.in_main, &d.bridge_side, &d.rel_sd,
              &d.strong, &d.strong_c])?;
    }
    car_race_pace_drivers_rows.save(tx)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentile_matches_numpy_linear() {
        let mut v: Vec<f64> = (0..10).map(|x| x as f64).collect();
        assert!((percentile(&mut v.clone(), 10.0) - 0.9).abs() < 1e-12);
        assert!((percentile(&mut v, 90.0) - 8.1).abs() < 1e-12);
    }
}
