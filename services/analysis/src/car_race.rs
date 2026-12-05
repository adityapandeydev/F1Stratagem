//! Car-only race pace (measurement 3, adopted E16 + publication rule C), 2018 on. Per race:
//!   car estimate from driver d = stored race gap_d - (dry skill r[d,s] + share_d x wet adjustment w[d])
//! with skills from the race-skill model (skills.rs) fitted on the unified teammate table available before the weekend. A team's
//! car = generalised-least-squares combination of its drivers with race data before the weekend (2x2 covariance: the skills'
//! posterior covariance + each driver's calibrated measurement and race-day noise), the quickest car = 0. Ranges and P(quickest)
//! from 4,000 joint draws (shared normals keyed "e16:<event>", lower Cholesky factor, drivers in id order), each draw rebased to
//! its own quickest car. Rule C: a driver is strongly linked when in the main teammate grid, the dry-skill SD <= 0.25 %, and - on
//! a bridge side - the SD relative to the weekend's non-bridge main-grid drivers (zero-centred skill prior removed) <= 0.25 %.
//!
//! Inputs are pinned: the exact pace.race output of the race and the exact unified-table outputs of every season up to the
//! race's (and of 2018-2025, whose modern rows set the historical variance calibration), all by fingerprint.

use crate::archive::Archive;
use crate::normals::Normals;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use crate::skills::{self, Obs, Settings, RACE};
use crate::teammates::unified::TeammatesUnified;
use crate::timing::race_pace::RacePaceRace;
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::{GenericClient, Transaction};
use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

pub const DRAWS: usize = 4000;
pub const STRONG_SD: f64 = 0.25;

#[derive(Debug, Clone)]
pub struct RaceDriver {
    pub driver: String,
    pub code: String,
    pub team: String,
    pub gap_pct: f64,
    pub gap_s: f64,
    pub m2: f64,
    /// Laps in the final race pace fit, and of those on intermediate or wet tyres; share = wet / laps.
    pub laps: i32,
    pub wet_laps: i32,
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
    /// Car estimate (race gap - skill term) and calibrated measurement variance (c x m2) per driver.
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

/// The main connected part of the teammate graph and the drivers that hang on it through a bridge (the smaller side of every
/// bridge; on a tie both sides).
pub fn graph(obs: &[&Obs]) -> (HashSet<String>, HashSet<String>) {
    let mut adj: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for o in obs {
        adj.entry(&o.driver_a).or_default().insert(&o.driver_b);
        adj.entry(&o.driver_b).or_default().insert(&o.driver_a);
    }
    let comp = |start: &str, cut: Option<(&str, &str)>| -> HashSet<String> {
        let mut seen: HashSet<String> = HashSet::from([start.to_string()]);
        let mut q = VecDeque::from([start]);
        while let Some(x) = q.pop_front() {
            for &y in &adj[x] {
                let is_cut = cut.is_some_and(|(a, b)| (a == x && b == y) || (a == y && b == x));
                if !is_cut && seen.insert(y.to_string()) {
                    q.push_back(y);
                }
            }
        }
        seen
    };
    let mut done: HashSet<String> = HashSet::new();
    let mut main: HashSet<String> = HashSet::new();
    for &s in adj.keys() {
        if done.contains(s) {
            continue;
        }
        let c = comp(s, None);
        done.extend(c.iter().cloned());
        if c.len() > main.len() {
            main = c;
        }
    }
    let mut weak = HashSet::new();
    let edges: BTreeSet<(&str, &str)> = adj.iter().flat_map(|(&a, bs)| bs.iter().filter(move |&&b| a < b).map(move |&b| (a, b))).collect();
    for (a, b) in edges {
        if !main.contains(a) {
            continue;
        }
        let side = comp(b, Some((a, b)));
        if side.contains(a) {
            continue; // not a bridge
        }
        let other: HashSet<String> = main.difference(&side).cloned().collect();
        if side.len() < other.len() {
            weak.extend(side);
        } else if other.len() < side.len() {
            weak.extend(other);
        } else {
            weak.extend(side);
            weak.extend(other);
        }
    }
    (main, weak)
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

/// One race. `obs`: the race-skill observations (all seasons); `cutoff`: the weekend start (ns).
/// `percent_base_s`: the race's stored percentage base (the quickest team's fitted lap), for the seconds conversion.
/// `entries`: the weekend's entry list (the canonical skill fit covers all of them; race drivers missing from it are added).
pub fn race(event: &str, drivers: &[RaceDriver], obs: &[Obs], cutoff: i64, percent_base_s: f64, entries: &[String])
    -> Result<(Vec<CarRow>, Vec<DriverRow>, Option<RaceIngredients>)> {
    let season: i64 = event[..4].parse()?;
    let mut entries: Vec<String> = entries.to_vec();
    entries.extend(drivers.iter().map(|d| d.driver.clone()));
    entries.sort();
    entries.dedup();
    // the weekend's canonical race-skill fit; this race's drivers take their terms (skill + wet share x wet adjustment) from it
    let wf = skills::weekend_fit(obs, cutoff, season, &entries, &RACE)?;
    let at: Vec<usize> = drivers.iter().map(|d| wf.index(&d.driver).expect("entry")).collect();
    let shares: Vec<f64> = drivers.iter().map(|d| d.share).collect();
    let (terms, cov) = wf.terms(&at, &shares);
    let before: Vec<&Obs> = obs.iter().filter(|o| o.available_ns < cutoff).collect();
    let (main, weak) = graph(&before);
    let n = drivers.len();
    let seen: Vec<bool> = at.iter().map(|&i| wf.drivers[i].seen).collect();
    let dry_sd: Vec<f64> = at.iter().map(|&i| wf.drivers[i].skill_var.sqrt()).collect();
    let est: Vec<f64> = (0..n).map(|i| drivers[i].gap_pct - terms[i]).collect();
    let noise: Vec<f64> = drivers.iter().map(|d| RACE.c * d.m2 + RACE.tau * RACE.tau / 2.0).collect();
    let in_main = |d: &str| main.contains(d);
    let on_bridge = |d: &str| weak.contains(d);
    // rule C exception: SD of the dry skill relative to the weekend's non-bridge main-grid drivers, skill prior removed
    let refs: Vec<usize> = (0..n).filter(|&i| seen[i] && in_main(&drivers[i].driver) && !on_bridge(&drivers[i].driver)).collect();
    let bridged: Vec<usize> = (0..n).filter(|&i| seen[i] && on_bridge(&drivers[i].driver) && in_main(&drivers[i].driver)).collect();
    let mut rel: HashMap<usize, f64> = HashMap::new();
    if !bridged.is_empty() && !refs.is_empty() {
        // the same weekend fit with the zero-centred skill prior removed
        let free = skills::weekend_fit(obs, cutoff, season, &entries, &Settings { shrink_l: 100.0, ..RACE })?;
        for &i in &bridged {
            let mut g = DVector::<f64>::zeros(free.param_cov.ncols());
            g[at[i]] += 1.0;
            for &k in &refs {
                g[at[k]] -= 1.0 / refs.len() as f64;
            }
            rel.insert(i, (g.transpose() * &free.param_cov * &g)[(0, 0)].sqrt());
        }
    }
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
            rows.push(CarRow { team: team.to_string(), unmeasured: Some("no driver with race data before the weekend".into()), ..Default::default() });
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
        meas_var: drivers.iter().map(|d| RACE.c * d.m2).collect(),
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
pub fn race_drivers<C: GenericClient>(c: &mut C, pace_output: i64) -> Result<(Vec<RaceDriver>, bool, Option<f64>)> {
    let r = c.query_one("select counted, percent_base_s from analysis.race_pace where output_id = $1", &[&pace_output])?;
    let (counted, base): (bool, Option<f64>) = (r.get(0), r.get(1));
    let drivers = c
        .query("select driver_id, driver_code, team_id, gap_pct, gap_s, interval_pct_lo, interval_pct_hi, laps, wet_laps
                from analysis.race_pace_drivers where output_id = $1 and driver_id is not null order by position", &[&pace_output])?
        .iter()
        .map(|x| {
            let (lo, hi): (Option<f64>, Option<f64>) = (x.get(5), x.get(6));
            let (laps, wet): (i32, Option<i32>) = (x.get(7), x.get(8));
            let wet = wet.context("race pace output without wet-lap counts (made before pace.race version 4)")?;
            Ok(RaceDriver {
                driver: x.get(0),
                code: x.get(1),
                team: x.get::<_, Option<String>>(2).unwrap_or_default(),
                gap_pct: x.get(3),
                gap_s: x.get(4),
                m2: skills::range_var(hi.zip(lo).map(|(h, l)| h - l)),
                laps,
                wet_laps: wet,
                share: if laps > 0 { wet as f64 / laps as f64 } else { 0.0 },
            })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok((drivers, counted, base))
}

/// The unified-table rows that train race skills, of one stored output.
fn unified_rows<C: GenericClient>(c: &mut C, output: i64) -> Result<Vec<skills::GapRow>> {
    let rows = c.query(
        &format!("select {} from analysis.teammate_gaps where output_id = $1 and {} order by {}", skills::GAP_COLUMNS, skills::GAP_FILTER,
                 skills::GAP_ORDER),
        &[&output],
    )?;
    Ok(rows.iter().map(skills::GapRow::from_row).collect())
}

// ---------- pipeline output: `pace.car_race`, one target per race ----------
/// results.race (event) and teammates.qualifying (season) fingerprints: the sources of a weekend's entry list.
pub fn entry_sources(data: &DataVersions) -> Result<(HashMap<String, String>, HashMap<String, String>)> {
    let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
        Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect())
    };
    Ok((fp(&crate::history::results::EventTable::race())?, fp(&crate::teammates::qualifying::TeammatesQualifying::new())?))
}

/// The weekend's entry list from the exact results and teammate-qualifying outputs a target declares.
pub fn target_entries(tx: &mut Transaction, target: &Target, event: &str) -> Result<Vec<String>> {
    let (mut results, mut quali) = (Vec::new(), Vec::new());
    for (key, fp) in &target.inputs {
        let Some((kind, scope)) = key.split_once('/') else { continue };
        let v = match kind {
            "results.race" if scope == event => &mut results,
            "teammates.qualifying" if scope == &event[..4] => &mut quali,
            _ => continue,
        };
        let id: i64 = tx
            .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                       &[&kind, &scope, fp])?
            .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
            .get(0);
        v.push(id);
    }
    skills::entry_list(tx, &results, &quali, event)
}

pub struct CarRacePace {
    up: OnceCell<(HashMap<String, String>, BTreeMap<String, String>)>,
    rows: RefCell<HashMap<i64, Vec<skills::GapRow>>>,
    starts: OnceCell<HashMap<String, i64>>,
    entries: OnceCell<(HashMap<String, String>, HashMap<String, String>)>,
}

impl CarRacePace {
    pub fn new() -> Self {
        CarRacePace { up: OnceCell::new(), rows: RefCell::new(HashMap::new()), starts: OnceCell::new(), entries: OnceCell::new() }
    }

    /// (race session id -> pace.race fingerprint, season -> teammates.unified fingerprint) in this run.
    fn upstream(&self, data: &DataVersions) -> Result<&(HashMap<String, String>, BTreeMap<String, String>)> {
        if self.up.get().is_none() {
            let race: HashMap<String, String> = {
                let p = RacePaceRace::new();
                p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect()
            };
            let uni: BTreeMap<String, String> = {
                let p = TeammatesUnified::new();
                p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect()
            };
            let _ = self.up.set((race, uni));
        }
        Ok(self.up.get().unwrap())
    }

    /// The unified seasons a race's fit depends on: every season up to its own (the pre-weekend rows; the historical
    /// variance is a pinned calibration, not read from later seasons).
    fn unified_inputs<'a>(&'a self, data: &DataVersions, season: i64) -> Result<Vec<(&'a String, &'a String)>> {
        let mut out = Vec::new();
        for (y, fp) in &self.upstream(data)?.1 {
            let n: i64 = y.parse()?;
            if n <= season {
                out.push((y, fp));
            }
        }
        Ok(out)
    }

    /// The race-skill observations of one target: the rows of exactly the unified outputs its inputs declare (by season and
    /// fingerprint), in a fixed order. Rows are cached per output; each fit keeps the rows available before its weekend.
    fn observations(&self, target: &Target, tx: &mut Transaction) -> Result<Vec<Obs>> {
        let mut rows: Vec<skills::GapRow> = Vec::new();
        for (key, fp) in &target.inputs {
            let Some(season) = key.strip_prefix("teammates.unified/") else { continue };
            let id: i64 = tx
                .query_opt("select id from analysis.outputs where kind = 'teammates.unified' and scope_key = $1 and fingerprint = $2
                            order by id desc limit 1", &[&season, fp])?
                .with_context(|| format!("no teammates.unified output for {season} with the fingerprint this target declares"))?
                .get(0);
            if !self.rows.borrow().contains_key(&id) {
                let r = unified_rows(tx, id)?;
                self.rows.borrow_mut().insert(id, r);
            }
            rows.extend(self.rows.borrow()[&id].iter().cloned());
        }
        let cal = crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, &target.scope_key);
        Ok(skills::race_observations_with(&rows, cal.value))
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

    fn algorithm_version(&self) -> i32 {
        // 2: also stores the race's ingredients for the combined index (figures unchanged)
        // 3: historical variance from the pinned calibration; reads only seasons up to the race (figures unchanged)
        // 4: input hash names the race pace inputs actually used, not the race pace fingerprint (figures unchanged)
        // 5: of the race session, only its lap file counts (a results-only correction keeps the hash; figures unchanged)
        // 6: METHOD REVISION (F23, 2026-12-06): skills from the weekend's canonical fit over the full entry list
        6
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let race_fp = &self.upstream(data)?.0;
        let mut out = Vec::new();
        for s in data.sessions.values().filter(|s| s.session_type == "R" && s.season >= 2018) {
            let Some(fp) = race_fp.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("pace.race/{}", s.session_id), fp.clone());
            inputs.insert(format!("session/{}", s.session_id), data.session_versions.get(&s.session_id).cloned().unwrap_or_else(|| "none".into()));
            inputs.insert("reference/sessions.parquet".into(), data.table("reference/sessions.parquet")?);
            for (season, ufp) in self.unified_inputs(data, s.season)? {
                inputs.insert(format!("teammates.unified/{season}"), ufp.clone());
            }
            inputs.insert("calibration/race-history-m2".into(), crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, &s.event_key).id.into());
            if self.entries.get().is_none() {
                let _ = self.entries.set(entry_sources(data)?);
            }
            let (results, b6) = self.entries.get().unwrap();
            if let Some(fp) = results.get(&s.event_key) {
                inputs.insert(format!("results.race/{}", s.event_key), fp.clone());
            }
            if let Some(fp) = b6.get(&s.season.to_string()) {
                inputs.insert(format!("teammates.qualifying/{}", s.season), fp.clone());
            }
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
        let (drivers, counted, base) = race_drivers(tx, up_id)?;
        if self.starts.get().is_none() {
            let _ = self.starts.set(skills::check::weekend_starts(&archive)?);
        }
        let cutoff = *self.starts.get().unwrap().get(event.as_str()).with_context(|| format!("no weekend start for {event}"))?;
        let obs = if drivers.is_empty() { Vec::new() } else { self.observations(target, tx)? };
        let entries = target_entries(tx, target, event)?;
        // what this race used: its race pace output, the skill rows available before the weekend, the calibration in force
        let mut h = crate::pipeline::fingerprint::InputHash::new(&format!("{}/v{}", self.kind(), self.algorithm_version()));
        let used = crate::pipeline::fingerprint::race_inputs_used(tx, &[up_id], data.root())?;
        h.text(event).text(used.get(event.as_str()).map(|s| s.as_str()).unwrap_or("-")).text(&cutoff.to_string())
            .text(crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, event).id);
        for o in obs.iter().filter(|o| o.available_ns < cutoff) {
            h.text(&o.driver_a).text(&o.driver_b).text(&o.season.to_string()).num(o.gap_pct).text(if o.wet { "w" } else { "d" })
                .text(&o.available_ns.to_string()).num(o.var);
        }
        h.text(&entries.join(","));
        crate::pipeline::fingerprint::record_input(tx, output_id, self.kind(), event, "", &h.finish())?;
        let (cars, dr, ing) = if drivers.is_empty() {
            (Vec::new(), Vec::new(), None)
        } else {
            race(event, &drivers, &obs, cutoff, base.context("measured race without a percentage base")?, &entries)?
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
    for c in cars {
        tx.execute(
            "insert into analysis.car_race_pace (output_id, event_key, season, team_id, counted_race, unmeasured, car_gap_pct, car_gap_s,
                 lo80, hi80, p_quickest, drivers, flags, strongly_linked, strongly_linked_c)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
            &[&output_id, &event, &season, &c.team, &counted, &c.unmeasured, &c.car_gap_pct, &c.car_gap_s, &c.lo80, &c.hi80, &c.p_quickest,
              &c.drivers, &c.flags, &c.strong, &c.strong_c],
        )?;
    }
    for d in dr {
        tx.execute(
            "insert into analysis.car_race_pace_drivers (output_id, event_key, team_id, driver_id, seen, wet_share, skill_term, dry_skill_sd,
                 in_main, bridge_side, rel_sd, strongly_linked, strongly_linked_c)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
            &[&output_id, &event, &d.team, &d.driver, &d.seen, &d.share, &d.term, &d.dry_sd, &d.in_main, &d.bridge_side, &d.rel_sd,
              &d.strong, &d.strong_c],
        )?;
    }
    Ok(())
}

// ---------- parity check against the research reference (F21 1d) ----------
/// Every race of the current outputs (current team race pace, current unified table), written as e16_races-style CSVs.
pub fn check(archive: &Archive, client: &mut postgres::Client, out: &std::path::Path) -> Result<usize> {
    use std::fmt::Write as _;
    std::fs::create_dir_all(out)?;
    let ids: Vec<i64> = client.query("select id from analysis.outputs where kind = 'teammates.unified' and current order by scope_key", &[])?
        .iter().map(|r| r.get(0)).collect();
    let mut rows = Vec::new();
    for id in ids {
        rows.extend(unified_rows(client, id)?);
    }
    let obs = skills::race_observations(&rows);
    let starts = skills::check::weekend_starts(archive)?;
    let races = client.query(
        "select o.id, p.session_id, p.event_key from analysis.outputs o join analysis.race_pace p on p.output_id = o.id
         where o.kind = 'pace.race' and o.current and p.season >= 2018 order by p.event_key", &[])?;
    let mut cars_csv = String::from("event,team,unmeasured,car_gap_pct,car_gap_s,lo80,hi80,p_quickest,drivers,flags,strong,strong_c,counted_race\n");
    let mut drv_csv = String::from("event,team,driver,seen,wet_share,kept,kept_wet,term,dry_skill_sd,in_main,bridge_side,rel_sd,strong,strong_c\n");
    let f = |v: Option<f64>| v.map(|x| format!("{x:.17e}")).unwrap_or_default();
    let mut n = 0;
    for r in races {
        let (up, event): (i64, String) = (r.get(0), r.get(2));
        if crate::pipeline::is_sealed(&event) {
            continue;
        }
        let (drivers, counted, base) = race_drivers(client, up)?;
        if drivers.is_empty() {
            continue;
        }
        let ids: Vec<String> = drivers.iter().map(|d| d.driver.clone()).collect();
        let (cars, dr, _) = race(&event, &drivers, &obs, starts[&event], base.context("percentage base")?, &ids)?;
        for c in &cars {
            let _ = writeln!(cars_csv, "{event},{},{},{},{},{},{},{},\"{}\",{},{},{},{counted}", c.team, c.unmeasured.clone().unwrap_or_default(),
                             f(c.car_gap_pct), f(c.car_gap_s), f(c.lo80), f(c.hi80), f(c.p_quickest), c.drivers, c.flags, c.strong, c.strong_c);
        }
        for (d, rd) in dr.iter().zip(&drivers) {
            let _ = writeln!(drv_csv, "{event},{},{},{},{},{},{},{},{},{},{},{},{},{}", d.team, d.driver, d.seen, f(Some(d.share)), rd.laps, rd.wet_laps,
                             f(Some(d.term)), f(Some(d.dry_sd)), d.in_main, d.bridge_side, f(d.rel_sd), d.strong, d.strong_c);
        }
        n += 1;
    }
    std::fs::write(out.join("car_races.csv"), cars_csv)?;
    std::fs::write(out.join("car_race_drivers.csv"), drv_csv)?;
    Ok(n)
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

    #[test]
    fn a_single_teammate_link_is_a_bridge_side() {
        let o = |a: &str, b: &str| Obs { season: 2020, driver_a: a.into(), driver_b: b.into(), gap_pct: 0.0, wet: false, available_ns: 0, var: 1.0 };
        let obs = vec![o("a", "b"), o("b", "c"), o("a", "c"), o("c", "d")];
        let refs: Vec<&Obs> = obs.iter().collect();
        let (main, weak) = graph(&refs);
        assert_eq!(main.len(), 4);
        assert!(weak.contains("d") && !weak.contains("a"));
    }
}
