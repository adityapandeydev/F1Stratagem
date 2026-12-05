//! Combined weekend indexes (measurements 5 and 6, adopted E18), 2018 on: one precision-weighted number per team and weekend
//! from its qualifying and race figures.
//! - M5 team pace: E15's achieved qualifying pace P + the frozen team race pace (quicker driver);
//! - M6 car-only pace: car-only qualifying (E17b) + car-only race (E16), from their stored ingredients.
//! Both inputs are centred on the teams measured in both; each team's weights come from the exact covariance of its two centred
//! inputs (no randomness in the gaps); the combined quickest team = 0. Ranges, P(quickest) and rank ranges from 4,000 joint
//! draws (shared normals keyed "e18:<event>:M5" / ":M6", lower Cholesky factors, drivers in id order), each draw rebased to its
//! own quickest team. Teams with one input stay beside the combined ranking (gap on the same reference, range against the
//! combined leader) and never enter it. The day-form correlation of a driver's race and qualifying is a pinned calibration
//! (calibration::RHO_DAY, the version in force at the weekend).

use crate::car_quali::QualiIngredients;
use crate::car_race::{cholesky_lower, percentile, RaceIngredients};
use crate::normals::Normals;
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const DRAWS: usize = 4000;
const Z80: f64 = 1.2816;
const C: f64 = 0.33;
const TAU: f64 = 0.36;
const TQ: f64 = 0.45;
const TQW: f64 = 1.40;

fn vr() -> f64 {
    TAU * TAU / 2.0
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Row {
    pub event: String,
    pub measure: &'static str,
    pub team: String,
    pub input: &'static str,
    pub gap_pct: f64,
    pub w_qualifying: Option<f64>,
    pub q_ref: Option<f64>,
    pub r_ref: Option<f64>,
    pub contrib_qualifying: Option<f64>,
    pub contrib_race: Option<f64>,
    pub lo80: Option<f64>,
    pub hi80: Option<f64>,
    pub p_quickest: Option<f64>,
    pub rank_lo80: Option<i32>,
    pub rank_hi80: Option<i32>,
    pub gap_equal_weight: Option<f64>,
    pub gap_common_weight: Option<f64>,
    pub vs_leader_lo80: Option<f64>,
    pub vs_leader_hi80: Option<f64>,
    pub both_rules_pass: bool,
    pub source_gap_pct: Option<f64>,
    pub source_lo80: Option<f64>,
    pub source_hi80: Option<f64>,
    pub source: Option<&'static str>,
}

/// Draws as columns: draws[team][draw]; None = input missing.
type Draws = Vec<Option<Vec<f64>>>;

fn solve2(m: &DMatrix<f64>) -> Result<(f64, f64)> {
    let w = m.clone().lu().solve(&DVector::from_element(2, 1.0)).context("2x2 weights")?;
    let s = w[0] + w[1];
    Ok((w[0] / s, w[1] / s))
}

fn ranks_of(reb: &[Vec<f64>], d: usize) -> Vec<f64> {
    let n = reb.len();
    (0..n).map(|t| (1 + (0..n).filter(|&u| reb[u][d] < reb[t][d] || (reb[u][d] == reb[t][d] && u < t)).count()) as f64).collect()
}

/// Combine the two inputs of one weekend (E18 `measure`).
pub fn measure(event: &str, kind: &'static str, teams: &[String], pq: &[Option<f64>], pr: &[Option<f64>], dq: &Draws, dr: &Draws,
               sig: &DMatrix<f64>) -> Result<Vec<Row>> {
    let nt = teams.len();
    let bi: Vec<usize> = (0..nt).filter(|&i| pq[i].is_some() && pr[i].is_some()).collect();
    let mut rows = Vec::new();
    let base_row = |i: usize, input: &'static str| Row { event: event.to_string(), measure: kind, team: teams[i].clone(), input, ..Default::default() };
    if bi.is_empty() {
        for (name, p, d) in [("qualifying only (no shared teams)", pq, dq), ("race only (no shared teams)", pr, dr)] {
            let ok: Vec<usize> = (0..nt).filter(|&i| p[i].is_some()).collect();
            if ok.is_empty() {
                continue;
            }
            let pmin = ok.iter().map(|&i| p[i].unwrap()).fold(f64::INFINITY, f64::min);
            let mut rb: Vec<Vec<f64>> = vec![vec![0.0; DRAWS]; ok.len()];
            for dd in 0..DRAWS {
                let lo = ok.iter().map(|&i| d[i].as_ref().unwrap()[dd]).fold(f64::INFINITY, f64::min);
                for (k, &i) in ok.iter().enumerate() {
                    rb[k][dd] = d[i].as_ref().unwrap()[dd] - lo;
                }
            }
            for (k, &i) in ok.iter().enumerate() {
                let mut r = base_row(i, name);
                r.gap_pct = p[i].unwrap() - pmin;
                r.lo80 = Some(percentile(&mut rb[k].clone(), 10.0));
                r.hi80 = Some(percentile(&mut rb[k].clone(), 90.0));
                r.p_quickest = Some(rb[k].iter().filter(|x| **x == 0.0).count() as f64 / DRAWS as f64);
                rows.push(r);
            }
        }
        return Ok(rows);
    }
    let n = bi.len();
    let mean = |v: &dyn Fn(usize) -> f64| -> f64 {
        let mut acc = 0.0;
        for &i in &bi {
            acc += v(i);
        }
        acc / n as f64
    };
    let (mq, mr) = (mean(&|i| pq[i].unwrap()), mean(&|i| pr[i].unwrap()));
    // centred draws
    let centre = |d: &Draws| -> Draws {
        let m: Vec<f64> = (0..DRAWS)
            .map(|dd| {
                let mut acc = 0.0;
                for &i in &bi {
                    acc += d[i].as_ref().unwrap()[dd];
                }
                acc / n as f64
            })
            .collect();
        d.iter().map(|c| c.as_ref().map(|c| (0..DRAWS).map(|dd| c[dd] - m[dd]).collect())).collect()
    };
    let (dq, dr) = (centre(dq), centre(dr));
    let qv: Vec<Option<f64>> = pq.iter().map(|x| x.map(|x| x - mq)).collect();
    let rv: Vec<Option<f64>> = pr.iter().map(|x| x.map(|x| x - mr)).collect();
    // exact covariance of the centred inputs
    let idx: Vec<usize> = bi.iter().copied().chain(bi.iter().map(|i| nt + i)).collect();
    let sb = DMatrix::from_fn(2 * n, 2 * n, |a, b| sig[(idx[a], idx[b])]);
    let a2: Vec<DMatrix<f64>> = if n == 1 {
        vec![sb]
    } else {
        let mut kk = DMatrix::<f64>::zeros(2 * n, 2 * n);
        for blk in 0..2 {
            for a in 0..n {
                for b in 0..n {
                    kk[(blk * n + a, blk * n + b)] = if a == b { 1.0 } else { 0.0 } - 1.0 / n as f64;
                }
            }
        }
        let sc = &kk * &sb * kk.transpose();
        (0..n).map(|k| DMatrix::from_fn(2, 2, |a, b| sc[([k, n + k][a], [k, n + k][b])])).collect()
    };
    let mut wq = Vec::with_capacity(n);
    for m in &a2 {
        wq.push(solve2(m)?.0);
    }
    let wr: Vec<f64> = wq.iter().map(|w| 1.0 - w).collect();
    let comb: Vec<f64> = (0..n).map(|k| wq[k] * qv[bi[k]].unwrap() + wr[k] * rv[bi[k]].unwrap()).collect();
    let mut reb: Vec<Vec<f64>> = vec![vec![0.0; DRAWS]; n];
    let mut mins = vec![0.0; DRAWS];
    for dd in 0..DRAWS {
        let cd: Vec<f64> = (0..n).map(|k| dq[bi[k]].as_ref().unwrap()[dd] * wq[k] + dr[bi[k]].as_ref().unwrap()[dd] * wr[k]).collect();
        let lo = cd.iter().copied().fold(f64::INFINITY, f64::min);
        mins[dd] = lo;
        for k in 0..n {
            reb[k][dd] = cd[k] - lo;
        }
    }
    let mut ranks: Vec<Vec<f64>> = vec![vec![0.0; DRAWS]; n];
    for dd in 0..DRAWS {
        for (k, r) in ranks_of(&reb, dd).into_iter().enumerate() {
            ranks[k][dd] = r;
        }
    }
    let base = comb.iter().copied().fold(f64::INFINITY, f64::min);
    // common weight: from the element-wise median of the teams' 2x2 matrices
    let med = DMatrix::from_fn(2, 2, |a, b| {
        let mut v: Vec<f64> = a2.iter().map(|m| m[(a, b)]).collect();
        crate::pace::median(&mut v)
    });
    let cwq = solve2(&med)?.0;
    let eq: Vec<f64> = bi.iter().map(|&i| 0.5 * qv[i].unwrap() + 0.5 * rv[i].unwrap()).collect();
    let cm: Vec<f64> = bi.iter().map(|&i| cwq * qv[i].unwrap() + (1.0 - cwq) * rv[i].unwrap()).collect();
    let (eqmin, cmmin) = (eq.iter().copied().fold(f64::INFINITY, f64::min), cm.iter().copied().fold(f64::INFINITY, f64::min));
    for (k, &i) in bi.iter().enumerate() {
        let mut r = base_row(i, "both");
        r.gap_pct = comb[k] - base;
        r.w_qualifying = Some(wq[k]);
        r.q_ref = qv[i];
        r.r_ref = rv[i];
        r.contrib_qualifying = Some(wq[k] * qv[i].unwrap());
        r.contrib_race = Some(wr[k] * rv[i].unwrap());
        r.lo80 = Some(percentile(&mut reb[k].clone(), 10.0));
        r.hi80 = Some(percentile(&mut reb[k].clone(), 90.0));
        r.p_quickest = Some(reb[k].iter().filter(|x| **x == 0.0).count() as f64 / DRAWS as f64);
        r.rank_lo80 = Some(percentile(&mut ranks[k].clone(), 10.0) as i32);
        r.rank_hi80 = Some(percentile(&mut ranks[k].clone(), 90.0) as i32);
        r.gap_equal_weight = Some(eq[k] - eqmin);
        r.gap_common_weight = Some(cm[k] - cmmin);
        rows.push(r);
    }
    for i in 0..nt {
        if bi.contains(&i) {
            continue;
        }
        for (name, p, d) in [("qualifying only", &qv, &dq), ("race only", &rv, &dr)] {
            if let Some(v) = p[i] {
                let mut x: Vec<f64> = (0..DRAWS).map(|dd| d[i].as_ref().unwrap()[dd] - mins[dd]).collect();
                let mut r = base_row(i, name);
                r.gap_pct = v - base;
                r.vs_leader_lo80 = Some(percentile(&mut x.clone(), 10.0));
                r.vs_leader_hi80 = Some(percentile(&mut x, 90.0));
                rows.push(r);
            }
        }
    }
    Ok(rows)
}

/// One race driver of the frozen team race pace (its stored output).
#[derive(Debug, Clone)]
pub struct RaceDriverPace {
    pub team: String,
    pub driver: String,
    pub gap_pct: f64,
    pub interval: Option<(f64, f64)>,
}

/// One team row of E15 for the weekend's qualifying session.
#[derive(Debug, Clone)]
pub struct QualiTeamPace {
    pub team: String,
    pub counted: bool,
    pub p_gap_pct: Option<f64>,
    pub p_driver: Option<String>,
}

/// M5 for one weekend.
pub fn m5(event: &str, race: &[RaceDriverPace], race_counted: bool, quali: &[QualiTeamPace], quali_class: Option<&str>) -> Result<Vec<Row>> {
    #[allow(non_snake_case)]
    let RHO_DAY = crate::calibration::in_force(crate::calibration::RHO_DAY, event).value;
    let vq = if matches!(quali_class, Some("wet") | Some("mixed")) { TQW * TQW / 2.0 } else { TQ * TQ / 2.0 };
    let teams: Vec<String> = race.iter().map(|r| r.team.clone()).chain(quali.iter().map(|q| q.team.clone())).collect::<BTreeSet<_>>().into_iter().collect();
    if teams.is_empty() {
        return Ok(Vec::new());
    }
    let drv: Vec<String> = race.iter().map(|r| r.driver.clone()).chain(quali.iter().filter_map(|q| q.p_driver.clone()))
        .collect::<BTreeSet<_>>().into_iter().collect();
    let dpos: HashMap<&str, usize> = drv.iter().enumerate().map(|(k, d)| (d.as_str(), k)).collect();
    let nt = teams.len();
    let mut gen = Normals::new(&format!("e18:{event}:M5"));
    let z1 = gen.matrix(DRAWS, drv.len());
    let z2 = gen.matrix(DRAWS, drv.len());
    let mr = gen.matrix(DRAWS, nt);
    let s1 = (1.0 - RHO_DAY * RHO_DAY).sqrt();
    let mut sig = DMatrix::<f64>::zeros(2 * nt, 2 * nt);
    let (mut pq, mut pr) = (vec![None; nt], vec![None; nt]);
    let (mut dq, mut dr): (Draws, Draws) = (vec![None; nt], vec![None; nt]);
    let (mut dq_d, mut dr_d): (HashMap<usize, String>, HashMap<usize, String>) = (HashMap::new(), HashMap::new());
    for (i, t) in teams.iter().enumerate() {
        let g: Vec<&RaceDriverPace> = race.iter().filter(|r| &r.team == t).collect();
        if !g.is_empty() && race_counted {
            let best = g.iter().copied().fold(None::<&RaceDriverPace>, |b, r| match b { Some(b) if b.gap_pct <= r.gap_pct => Some(b), _ => Some(r) }).unwrap();
            let m2 = best.interval.map(|(lo, hi)| ((hi - lo) / (2.0 * Z80)).powi(2)).unwrap_or(0.0);
            pr[i] = Some(best.gap_pct);
            sig[(nt + i, nt + i)] = C * m2 + vr();
            dr_d.insert(i, best.driver.clone());
            let k = dpos[best.driver.as_str()];
            dr[i] = Some((0..DRAWS).map(|d| best.gap_pct - (C * m2).sqrt() * mr[(d, i)] - vr().sqrt() * z1[(d, k)]).collect());
        }
        if let Some(q) = quali.iter().find(|q| &q.team == t && q.counted && q.p_gap_pct.is_some()) {
            let (p, d) = (q.p_gap_pct.unwrap(), q.p_driver.clone().unwrap_or_default());
            pq[i] = Some(p);
            sig[(i, i)] = vq;
            let k = dpos[d.as_str()];
            dq[i] = Some((0..DRAWS).map(|dd| p - vq.sqrt() * (RHO_DAY * z1[(dd, k)] + s1 * z2[(dd, k)])).collect());
            dq_d.insert(i, d);
        }
    }
    for (i, d) in &dq_d {
        if dr_d.get(i) == Some(d) {
            let c = RHO_DAY * (vq * vr()).sqrt();
            sig[(*i, nt + i)] = c;
            sig[(nt + i, *i)] = c;
        }
    }
    measure(event, "M5 team", &teams, &pq, &pr, &dq, &dr, &sig)
}

/// M6 for one weekend from the stored car-only ingredients; `race_counted`: the race counts in a season.
pub fn m6(event: &str, ri: Option<&RaceIngredients>, race_counted: bool, qi: Option<&QualiIngredients>) -> Result<Vec<Row>> {
    #[allow(non_snake_case)]
    let RHO_DAY = crate::calibration::in_force(crate::calibration::RHO_DAY, event).value;
    let empty_r = RaceIngredients { drivers: vec![], teams: vec![], est: vec![], meas_var: vec![], strong_c: vec![], cov: vec![], weights: BTreeMap::new() };
    let empty_q = QualiIngredients { drivers: vec![], teams: vec![], time_ms: vec![], gap: vec![], skill: vec![], noise: vec![], strong: vec![],
                                     miss: vec![], adj: BTreeMap::new(), tref: 1.0, class: String::new(), wet: false, cov: vec![], weights: BTreeMap::new() };
    let (ri, qi) = (ri.unwrap_or(&empty_r), qi.unwrap_or(&empty_q));
    let (nr, nq) = (ri.drivers.len(), qi.drivers.len());
    let teams: Vec<String> = ri.weights.keys().chain(qi.weights.keys()).cloned().collect::<BTreeSet<_>>().into_iter().collect();
    let race_ok = race_counted;
    let q_ok = qi.class == "dry";
    let names: Vec<String> = ri.drivers.iter().chain(qi.drivers.iter()).cloned().collect::<BTreeSet<_>>().into_iter().collect();
    let npos: HashMap<&str, usize> = names.iter().enumerate().map(|(k, d)| (d.as_str(), k)).collect();
    let mut gen = Normals::new(&format!("e18:{event}:M6"));
    let z1 = gen.matrix(DRAWS, names.len());
    let z2 = gen.matrix(DRAWS, names.len());
    let mut ro: Vec<usize> = (0..nr).collect();
    ro.sort_by(|&a, &b| ri.drivers[a].cmp(&ri.drivers[b]));
    let mut qo: Vec<usize> = (0..nq).collect();
    qo.sort_by(|&a, &b| qi.drivers[a].cmp(&qi.drivers[b]));
    let u = gen.matrix(DRAWS, nr);
    let v = gen.matrix(DRAWS, nq);
    let correlated = |a: &DMatrix<f64>, l: &DMatrix<f64>, col: usize, d: usize| -> f64 {
        let mut acc = 0.0;
        for k in 0..=col {
            acc += a[(d, k)] * l[(col, k)];
        }
        acc
    };
    let lr = if nr > 0 { cholesky_lower(&DMatrix::from_fn(nr, nr, |a, b| ri.cov[ro[a]][ro[b]]))? } else { DMatrix::zeros(0, 0) };
    let lq = if nq > 0 { cholesky_lower(&DMatrix::from_fn(nq, nq, |a, b| qi.cov[qo[a]][qo[b]]))? } else { DMatrix::zeros(0, 0) };
    let mut skr = DMatrix::<f64>::zeros(DRAWS, nr);
    for (k, &i) in ro.iter().enumerate() {
        for d in 0..DRAWS {
            skr[(d, i)] = correlated(&u, &lr, k, d);
        }
    }
    let mut skq = DMatrix::<f64>::zeros(DRAWS, nq);
    for (k, &j) in qo.iter().enumerate() {
        for d in 0..DRAWS {
            skq[(d, j)] = correlated(&v, &lq, k, d);
        }
    }
    let tr_order: Vec<&String> = qi.adj.keys().collect();
    let am = gen.matrix(DRAWS, tr_order.len());
    let adj_d: HashMap<&str, Vec<f64>> = tr_order
        .iter()
        .enumerate()
        .map(|(c, tr)| {
            let (a, se) = qi.adj[*tr];
            (tr.as_str(), (0..DRAWS).map(|d| a + se * am[(d, c)]).collect())
        })
        .collect();
    let meas = gen.matrix(DRAWS, nr);
    let rpos: HashMap<usize, usize> = ro.iter().enumerate().map(|(k, &i)| (i, k)).collect();
    let svr = vr().sqrt();
    let est_r: Vec<Vec<f64>> = (0..nr)
        .map(|i| {
            let (z, sm) = (npos[ri.drivers[i].as_str()], ri.meas_var[i].sqrt());
            (0..DRAWS).map(|d| ri.est[i] - skr[(d, i)] - sm * meas[(d, rpos[&i])] - svr * z1[(d, z)]).collect()
        })
        .collect();
    let s1 = (1.0 - RHO_DAY * RHO_DAY).sqrt();
    let est_q: Vec<Vec<f64>> = (0..nq)
        .map(|j| {
            let z = npos[qi.drivers[j].as_str()];
            let sn = qi.noise[j].sqrt();
            (0..DRAWS)
                .map(|d| {
                    let mut tot = 0.0;
                    for tr in &qi.miss[j] {
                        tot += adj_d[tr.as_str()][d];
                    }
                    let gq = 100.0 * (qi.time_ms[j] * (1.0 - tot / 100.0) / qi.tref - 1.0);
                    gq - qi.skill[j] - skq[(d, j)] - sn * (RHO_DAY * z1[(d, z)] + s1 * z2[(d, z)])
                })
                .collect()
        })
        .collect();
    let team_draw = |e: &Vec<Vec<f64>>, pairs: &[(usize, f64)], ids: &[String]| -> Vec<f64> {
        let mut p = pairs.to_vec();
        p.sort_by(|a, b| ids[a.0].cmp(&ids[b.0]));
        (0..DRAWS)
            .map(|d| {
                let mut acc = 0.0;
                for &(k, w) in &p {
                    acc += e[k][d] * w;
                }
                acc
            })
            .collect()
    };
    let nt = teams.len();
    let (mut pq, mut pr) = (vec![None; nt], vec![None; nt]);
    let (mut dq, mut dr): (Draws, Draws) = (vec![None; nt], vec![None; nt]);
    let rq_est: Vec<f64> = (0..nq).map(|j| qi.gap[j] - qi.skill[j]).collect();
    let mut strong: HashMap<&str, bool> = HashMap::new();
    for (i, t) in teams.iter().enumerate() {
        if let (Some(w), true) = (ri.weights.get(t), race_ok) {
            pr[i] = Some(w.iter().map(|&(k, x)| x * ri.est[k]).sum());
            dr[i] = Some(team_draw(&est_r, w, &ri.drivers));
        }
        if let (Some(w), true) = (qi.weights.get(t), q_ok) {
            pq[i] = Some(w.iter().map(|&(k, x)| x * rq_est[k]).sum());
            dq[i] = Some(team_draw(&est_q, w, &qi.drivers));
        }
        if let (Some(a), Some(b)) = (ri.weights.get(t), qi.weights.get(t)) {
            strong.insert(t, a.iter().all(|&(k, _)| ri.strong_c[k]) && b.iter().all(|&(k, _)| qi.strong[k]));
        }
    }
    // exact noise covariance of the team inputs [q teams, r teams]
    let mut uq = DMatrix::<f64>::zeros(nt, nq);
    let mut ur = DMatrix::<f64>::zeros(nt, nr);
    for (i, t) in teams.iter().enumerate() {
        if pq[i].is_some() {
            for &(k, w) in &qi.weights[t] {
                uq[(i, k)] = w;
            }
        }
        if pr[i].is_some() {
            for &(k, w) in &ri.weights[t] {
                ur[(i, k)] = w;
            }
        }
    }
    let fct: Vec<f64> = qi.time_ms.iter().map(|t| t / qi.tref).collect();
    let mq = DMatrix::from_fn(nq, nq, |a, b| {
        let shared: BTreeSet<&String> = qi.miss[a].iter().filter(|t| qi.miss[b].contains(t)).collect();
        qi.cov[a][b] + if a == b { qi.noise[a] } else { 0.0 } + fct[a] * fct[b] * shared.iter().map(|t| qi.adj[*t].1.powi(2)).sum::<f64>()
    });
    let mrm = DMatrix::from_fn(nr, nr, |a, b| ri.cov[a][b] + if a == b { ri.meas_var[a] + vr() } else { 0.0 });
    let rindex: HashMap<&str, usize> = ri.drivers.iter().enumerate().map(|(k, d)| (d.as_str(), k)).collect();
    let mut cqr = DMatrix::<f64>::zeros(nq, nr);
    for (j, d) in qi.drivers.iter().enumerate() {
        if let Some(&k) = rindex.get(d.as_str()) {
            cqr[(j, k)] += RHO_DAY * (qi.noise[j] * vr()).sqrt();
        }
    }
    let (a, b, c) = (&uq * &mq * uq.transpose(), &uq * &cqr * ur.transpose(), &ur * &mrm * ur.transpose());
    let sig = DMatrix::from_fn(2 * nt, 2 * nt, |x, y| match (x < nt, y < nt) {
        (true, true) => a[(x, y)],
        (true, false) => b[(x, y - nt)],
        (false, true) => b[(y, x - nt)],
        (false, false) => c[(x - nt, y - nt)],
    });
    let mut rows = measure(event, "M6 car-only", &teams, &pq, &pr, &dq, &dr, &sig)?;
    for r in rows.iter_mut() {
        r.both_rules_pass = r.input == "both" && strong.get(r.team.as_str()).copied().unwrap_or(false);
    }
    Ok(rows)
}

#[derive(Debug, Clone)]
pub struct SeasonRow {
    pub measure: &'static str,
    pub as_of: String,
    pub view: &'static str,
    pub team: String,
    pub weekends: usize,
    pub mean_pct: f64,
    pub median_pct: f64,
    pub median_equal_weight: Option<f64>,
    pub median_common_weight: Option<f64>,
    pub mean_w_qualifying: Option<f64>,
    pub rebased_mean_pct: f64,
    pub rebased_median_pct: f64,
    pub rebased_median_equal_weight: Option<f64>,
    pub rebased_median_common_weight: Option<f64>,
}

/// Season tables of one season's rows: per measure, a snapshot as of every weekend with rows, over the teams with both inputs
/// (headline) and over any input.
pub fn season_tables(rows: &[Row]) -> Vec<SeasonRow> {
    let mut out = Vec::new();
    for kind in ["M5 team", "M6 car-only"] {
        let g: Vec<&Row> = rows.iter().filter(|r| r.measure == kind).collect();
        let events: BTreeSet<&str> = g.iter().map(|r| r.event.as_str()).collect();
        for as_of in events {
            let d0: Vec<&Row> = g.iter().copied().filter(|r| r.event.as_str() <= as_of).collect();
            for (view, d) in [("both inputs", d0.iter().copied().filter(|r| r.input == "both").collect::<Vec<_>>()), ("any input", d0.clone())] {
                if d.is_empty() {
                    continue;
                }
                let mut by: BTreeMap<&str, Vec<&Row>> = BTreeMap::new();
                for r in &d {
                    by.entry(&r.team).or_default().push(r);
                }
                let mut t: Vec<SeasonRow> = by
                    .into_iter()
                    .map(|(team, rs)| {
                        let mut gaps: Vec<f64> = rs.iter().map(|r| r.gap_pct).collect();
                        let both = view == "both inputs";
                        let med = |f: &dyn Fn(&Row) -> Option<f64>| -> Option<f64> {
                            let mut v: Vec<f64> = rs.iter().filter_map(|r| f(r)).collect();
                            (!v.is_empty()).then(|| crate::pace::median(&mut v))
                        };
                        SeasonRow {
                            measure: kind,
                            as_of: as_of.to_string(),
                            view,
                            team: team.to_string(),
                            weekends: rs.len(),
                            mean_pct: gaps.iter().sum::<f64>() / gaps.len() as f64,
                            median_pct: crate::pace::median(&mut gaps),
                            median_equal_weight: if both { med(&|r| r.gap_equal_weight) } else { None },
                            median_common_weight: if both { med(&|r| r.gap_common_weight) } else { None },
                            mean_w_qualifying: if both { Some(rs.iter().map(|r| r.w_qualifying.unwrap()).sum::<f64>() / rs.len() as f64) } else { None },
                            rebased_mean_pct: 0.0,
                            rebased_median_pct: 0.0,
                            rebased_median_equal_weight: None,
                            rebased_median_common_weight: None,
                        }
                    })
                    .collect();
                let lo = |f: &dyn Fn(&SeasonRow) -> Option<f64>| t.iter().filter_map(f).fold(f64::INFINITY, f64::min);
                let (a, b, c, e) = (lo(&|r| Some(r.mean_pct)), lo(&|r| Some(r.median_pct)), lo(&|r| r.median_equal_weight), lo(&|r| r.median_common_weight));
                for r in t.iter_mut() {
                    r.rebased_mean_pct = r.mean_pct - a;
                    r.rebased_median_pct = r.median_pct - b;
                    r.rebased_median_equal_weight = r.median_equal_weight.map(|x| x - c);
                    r.rebased_median_common_weight = r.median_common_weight.map(|x| x - e);
                }
                out.extend(t);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One shared team: it is the reference (gap 0) and its weight is finite; single-input teams stay beside it.
    #[test]
    fn one_shared_team() {
        let teams: Vec<String> = ["a", "b", "c"].iter().map(|s| s.to_string()).collect();
        let mut g = Normals::new("fixture");
        let m = g.matrix(DRAWS, 6);
        let col = |c: usize| Some((0..DRAWS).map(|d| m[(d, c)]).collect::<Vec<f64>>());
        let dq: Draws = vec![col(0), None, col(2)];
        let dr: Draws = vec![col(3), col(4), None];
        let sig = DMatrix::from_diagonal(&DVector::from_vec(vec![0.1, 0.1, 0.1, 0.2, 0.2, 0.2]));
        let rows = measure("fixture", "fixture", &teams, &[Some(0.0), None, Some(0.4)], &[Some(0.1), Some(0.5), None], &dq, &dr, &sig).unwrap();
        assert_eq!(rows.iter().map(|r| r.input).collect::<Vec<_>>(), vec!["both", "race only", "qualifying only"]);
        assert!(rows[0].gap_pct.abs() < 1e-12 && rows[0].w_qualifying.unwrap().is_finite());
    }
}

// ---------- inputs from the stored outputs ----------
/// The weekend inputs of every event (from the given race pace / E15 / E16 outputs, keyed by event).
#[derive(Default)]
pub struct Inputs {
    pub race: BTreeMap<String, (bool, Vec<RaceDriverPace>)>,
    pub quali: BTreeMap<String, Vec<QualiTeamPace>>,
    pub quali_class: HashMap<String, String>,
    pub r_ing: BTreeMap<String, (bool, RaceIngredients)>,
    pub q_ing: BTreeMap<String, QualiIngredients>,
    /// Standalone figures shown beside single-input teams: (event, team) -> (gap, lo80, hi80).
    pub e16: HashMap<(String, String), (Option<f64>, Option<f64>, Option<f64>)>,
    pub e17b: HashMap<(String, String), (Option<f64>, Option<f64>, Option<f64>)>,
}

impl Inputs {
    pub fn events(&self) -> BTreeSet<String> {
        self.race.keys().chain(self.quali.keys()).chain(self.r_ing.keys()).chain(self.q_ing.keys()).cloned().collect()
    }

    /// Every row of one weekend (M5 then M6) with the source columns of single-input teams.
    pub fn weekend(&self, ev: &str) -> Result<Vec<Row>> {
        let (rc, race) = self.race.get(ev).map(|(c, r)| (*c, r.as_slice())).unwrap_or((false, &[]));
        let quali = self.quali.get(ev).map(|q| q.as_slice()).unwrap_or(&[]);
        let mut rows = m5(ev, race, rc, quali, self.quali_class.get(ev).map(|s| s.as_str()))?;
        if self.r_ing.contains_key(ev) || self.q_ing.contains_key(ev) {
            let r = self.r_ing.get(ev);
            rows.extend(m6(ev, r.map(|x| &x.1), r.is_some_and(|x| x.0), self.q_ing.get(ev))?);
        }
        for r in rows.iter_mut().filter(|r| r.input != "both") {
            let q = r.input.starts_with("qualifying");
            let k = (r.event.clone(), r.team.clone());
            if r.measure == "M6 car-only" {
                let src = if q { self.e17b.get(&k) } else { self.e16.get(&k) };
                if let Some(&(g, lo, hi)) = src {
                    (r.source_gap_pct, r.source_lo80, r.source_hi80) = (g, lo, hi);
                    r.source = Some(if q { "E17b car-only qualifying" } else { "E16 car-only race" });
                }
            } else if q {
                if let Some(x) = quali.iter().find(|x| x.team == r.team) {
                    r.source_gap_pct = x.p_gap_pct;
                    r.source = Some("E15 P (single lap: no interval)");
                }
            } else if let Some(b) = race.iter().filter(|x| x.team == r.team).fold(None::<&RaceDriverPace>, |b, x| match b {
                Some(b) if b.gap_pct <= x.gap_pct => Some(b),
                _ => Some(x),
            }) {
                r.source_gap_pct = Some(b.gap_pct);
                (r.source_lo80, r.source_hi80) = (b.interval.map(|i| i.0), b.interval.map(|i| i.1));
                r.source = Some("team race pace (frozen; quicker driver's range)");
            }
        }
        Ok(rows)
    }
}

/// Race pace and E15 inputs of the outputs selected by `race_filter` / `quali_filter` (SQL on the outputs table `o`).
pub fn load_m5<C: postgres::GenericClient>(c: &mut C, inp: &mut Inputs, race_outputs: &[i64], e15_outputs: &[i64]) -> Result<()> {
    for r in c.query(
        "select p.event_key, p.counted, d.team_id, d.driver_id, d.gap_pct, d.interval_pct_lo, d.interval_pct_hi
         from analysis.race_pace p join analysis.race_pace_drivers d on d.output_id = p.output_id
         where p.output_id = any($1) and p.season >= 2018 and d.driver_id is not null and d.team_id is not null order by p.event_key, d.position",
        &[&race_outputs],
    )? {
        let ev: String = r.get(0);
        if crate::pipeline::is_sealed(&ev) {
            continue;
        }
        let (lo, hi): (Option<f64>, Option<f64>) = (r.get(5), r.get(6));
        let e = inp.race.entry(ev).or_insert((r.get(1), Vec::new()));
        e.1.push(RaceDriverPace { team: r.get(2), driver: r.get(3), gap_pct: r.get(4), interval: lo.zip(hi) });
    }
    for r in c.query(
        "select t.event_key, t.team_id, t.counted, t.p_gap_pct, t.p_driver_id from analysis.team_quali_pace t
         where t.output_id = any($1) and t.session = 'qualifying' and t.season >= 2018
           and not exists (select 1 from analysis.team_quali_sessions s where s.output_id = t.output_id and s.event_key = t.event_key
                                                                      and s.session = t.session and s.unmeasured is not null)
         order by t.event_key, t.team_id",
        &[&e15_outputs],
    )? {
        let ev: String = r.get(0);
        if !crate::pipeline::is_sealed(&ev) {
            inp.quali.entry(ev).or_default().push(QualiTeamPace { team: r.get(1), counted: r.get(2), p_gap_pct: r.get(3), p_driver: r.get(4) });
        }
    }
    for r in c.query("select event_key, class from analysis.team_quali_sessions where output_id = any($1) and session = 'qualifying'", &[&e15_outputs])? {
        inp.quali_class.insert(r.get(0), r.get(1));
    }
    Ok(())
}

/// E16 ingredients and standalone figures of the given car_race outputs.
pub fn load_e16<C: postgres::GenericClient>(c: &mut C, inp: &mut Inputs, outputs: &[i64]) -> Result<()> {
    for r in c.query("select event_key, counted_race, ingredients from analysis.car_race_ingredients where output_id = any($1)", &[&outputs])? {
        let s: String = r.get(2);
        inp.r_ing.insert(r.get(0), (r.get(1), serde_json::from_str(&s)?));
    }
    for r in c.query("select event_key, team_id, car_gap_pct, lo80, hi80 from analysis.car_race_pace where output_id = any($1)", &[&outputs])? {
        inp.e16.insert((r.get(0), r.get(1)), (r.get(2), r.get(3), r.get(4)));
    }
    Ok(())
}

/// One weekend row as CSV (the reference layout's key and figures).
pub fn csv_row(r: &Row) -> String {
    let f = |v: Option<f64>| v.map(|x| format!("{x:.17e}")).unwrap_or_default();
    let i = |v: Option<i32>| v.map(|x| x.to_string()).unwrap_or_default();
    format!("{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}", r.event, r.measure, r.team, r.input, f(Some(r.gap_pct)),
            f(r.w_qualifying), f(r.q_ref), f(r.r_ref), f(r.contrib_qualifying), f(r.contrib_race), f(r.lo80), f(r.hi80), f(r.p_quickest),
            i(r.rank_lo80), i(r.rank_hi80), f(r.gap_equal_weight), f(r.gap_common_weight), f(r.vs_leader_lo80), f(r.vs_leader_hi80),
            r.both_rules_pass, f(r.source_gap_pct), f(r.source_lo80), f(r.source_hi80))
}

pub const CSV_HEADER: &str = "event,measure,team,input,gap_pct,w_qualifying,q_ref,r_ref,contrib_qualifying,contrib_race,lo80,hi80,p_quickest,rank_lo80,rank_hi80,gap_equal_weight,gap_common_weight,vs_combined_leader_lo80,vs_combined_leader_hi80,both_rules_pass,source_gap_pct,source_lo80,source_hi80";

/// Parity check: every weekend from the current outputs, car-only qualifying in its retrospective form (as the reference).
pub fn check(archive: &crate::archive::Archive, client: &mut postgres::Client, out: &std::path::Path) -> Result<usize> {
    use std::fmt::Write as _;
    std::fs::create_dir_all(out)?;
    let ids = |c: &mut postgres::Client, kind: &str| -> Result<Vec<i64>> {
        Ok(c.query("select id from analysis.outputs where kind = $1 and current", &[&kind])?.iter().map(|r| r.get(0)).collect())
    };
    let mut inp = Inputs::default();
    let (rp, e15, e16) = (ids(client, "pace.race")?, ids(client, "pace.team_qualifying")?, ids(client, "pace.car_race")?);
    load_m5(client, &mut inp, &rp, &e15)?;
    load_e16(client, &mut inp, &e16)?;
    let (_, retro) = crate::car_quali::check_with(archive, client, &out.join("e17b"), false)?;
    for r in retro.iter().filter(|r| r.session == "qualifying" && r.event.as_str() >= "2018") {
        if let Some(ing) = &r.ingredients {
            inp.q_ing.insert(r.event.clone(), ing.clone());
        }
        for c in &r.cars {
            inp.e17b.insert((r.event.clone(), c.team.clone()), (c.car_gap_pct, c.lo80, c.hi80));
        }
    }
    let mut w = format!("{CSV_HEADER}\n");
    let mut by_season: BTreeMap<String, Vec<Row>> = BTreeMap::new();
    let events = inp.events();
    for ev in &events {
        for r in inp.weekend(ev)? {
            let _ = writeln!(w, "{}", csv_row(&r));
            by_season.entry(ev[..4].to_string()).or_default().push(r);
        }
    }
    let mut s = String::from("measure,season,as_of,view,team,weekends,mean_pct,median_pct,median_equal_weight,median_common_weight,mean_w_qualifying\n");
    let f = |v: Option<f64>| v.map(|x| format!("{x:.17e}")).unwrap_or_default();
    for (season, rows) in &by_season {
        for t in season_tables(rows) {
            let _ = writeln!(s, "{},{season},{},{},{},{},{},{},{},{},{}", t.measure, t.as_of, t.view, t.team, t.weekends, f(Some(t.mean_pct)),
                             f(Some(t.median_pct)), f(t.median_equal_weight), f(t.median_common_weight), f(t.mean_w_qualifying));
        }
    }
    std::fs::write(out.join("weekends.csv"), w)?;
    std::fs::write(out.join("season.csv"), s)?;
    Ok(events.len())
}

// ---------- pipeline output: `pace.combined`, one target per season from 2018 ----------
pub struct CombinedPace {
    /// pace.race (session id), pace.team_qualifying (season), pace.car_race (event), pace.car_qualifying (season) fingerprints.
    up: std::cell::OnceCell<[HashMap<String, String>; 4]>,
}

impl CombinedPace {
    pub fn new() -> Self {
        CombinedPace { up: Default::default() }
    }

    fn upstream(&self, data: &crate::pipeline::versions::DataVersions) -> Result<&[HashMap<String, String>; 4]> {
        use crate::pipeline::fingerprint::fingerprint;
        use crate::pipeline::Product;
        if self.up.get().is_none() {
            let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect())
            };
            let _ = self.up.set([
                fp(&crate::timing::race_pace::RacePaceRace::new())?,
                fp(&crate::team_quali::TeamQualifyingPace::new())?,
                fp(&crate::car_race::CarRacePace::new())?,
                fp(&crate::car_quali::CarQualifyingPace::new())?,
            ]);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for CombinedPace {
    fn default() -> Self {
        Self::new()
    }
}

fn exact_output(tx: &mut postgres::Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                   &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

impl crate::pipeline::Product for CombinedPace {
    fn kind(&self) -> &'static str {
        "pace.combined"
    }

    fn stage(&self) -> crate::pipeline::Stage {
        crate::pipeline::Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: pinned day-form calibration; records each weekend's input hashes (figures unchanged)
        // 3: the race pace part of the hash names the inputs actually used (figures unchanged)
        // 4: of the race session, only its lap file counts (figures unchanged)
        // 5: team rows of unmeasured qualifying sessions (kept for their reasons) stay out of the weekend's team list
        5
    }

    fn targets(&self, data: &crate::pipeline::versions::DataVersions) -> Result<Vec<crate::pipeline::Target>> {
        let [race, e15, e16, e17b] = self.upstream(data)?;
        let mut out = Vec::new();
        for (season, q) in e17b.iter().filter(|(s, _)| s.as_str() >= "2018") {
            let y: i64 = season.parse()?;
            let mut inputs = crate::pipeline::fingerprint::Inputs::new();
            inputs.insert(format!("pace.car_qualifying/{season}"), q.clone());
            inputs.insert("calibration/rho-day".into(), crate::calibration::identity(crate::calibration::RHO_DAY));
            if let Some(fp) = e15.get(season) {
                inputs.insert(format!("pace.team_qualifying/{season}"), fp.clone());
            }
            for s in data.sessions.values().filter(|s| s.season == y && s.session_type == "R") {
                if let Some(fp) = race.get(&s.session_id) {
                    inputs.insert(format!("pace.race/{}", s.session_id), fp.clone());
                }
                if let Some(fp) = e16.get(&s.event_key) {
                    inputs.insert(format!("pace.car_race/{}", s.event_key), fp.clone());
                }
            }
            out.push(crate::pipeline::Target { scope_key: season.clone(), as_of_event: String::new(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &crate::pipeline::Target, _data: &crate::pipeline::versions::DataVersions, tx: &mut postgres::Transaction,
               out_id: i64) -> Result<()> {
        let season = target.scope_key.clone();
        let (mut race, mut e15, mut e16, mut e17b) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        for (key, fp) in &target.inputs {
            let (kind, scope) = key.split_once('/').context("input key")?;
            if !matches!(kind, "pace.race" | "pace.team_qualifying" | "pace.car_race" | "pace.car_qualifying") {
                continue; // pinned calibrations are inputs, not outputs
            }
            let id = exact_output(tx, kind, scope, fp)?;
            match kind {
                "pace.race" => race.push(id),
                "pace.team_qualifying" => e15.push(id),
                "pace.car_race" => e16.push(id),
                "pace.car_qualifying" => e17b.push(id),
                _ => {}
            }
        }
        let mut inp = Inputs::default();
        load_m5(tx, &mut inp, &race, &e15)?;
        load_e16(tx, &mut inp, &e16)?;
        for r in tx.query("select event_key, ingredients from analysis.car_quali_ingredients where output_id = any($1) and session = 'qualifying'", &[&e17b])? {
            let s: String = r.get(1);
            inp.q_ing.insert(r.get(0), serde_json::from_str(&s)?);
        }
        for r in tx.query("select event_key, team_id, car_gap_pct, lo80, hi80 from analysis.car_quali_pace where output_id = any($1) and session = 'qualifying'",
                          &[&e17b])? {
            inp.e17b.insert((r.get(0), r.get(1)), (r.get(2), r.get(3), r.get(4)));
        }
        let y: i32 = season.parse()?;
        let mut rows = Vec::new();
        let ups = crate::pipeline::fingerprint::upstream_inputs(tx, &[e15.clone(), e16.clone(), e17b.clone()].concat())?;
        let rfp = crate::pipeline::fingerprint::race_inputs_used(tx, &race, _data.root())?;
        let get = |kind: &str, ev: &str, s: &str| ups.get(&(kind.to_string(), ev.to_string(), s.to_string())).cloned().unwrap_or_else(|| "-".into());
        for ev in inp.events().into_iter().filter(|e| e.starts_with(&season)) {
            // what each index of the weekend used: M5 the race pace output and E15's qualifying session; M6 the car-only race
            // and qualifying inputs; both the day-form calibration in force
            let rho = crate::calibration::in_force(crate::calibration::RHO_DAY, &ev).id;
            let label = format!("{}/v{}", self.kind(), self.algorithm_version());
            let mut h5 = crate::pipeline::fingerprint::InputHash::new(&label);
            h5.text("M5").text(&ev).text(rfp.get(&ev).map(|s| s.as_str()).unwrap_or("-")).text(&get("pace.team_qualifying", &ev, "qualifying")).text(rho);
            let mut h6 = crate::pipeline::fingerprint::InputHash::new(&label);
            h6.text("M6").text(&ev).text(&get("pace.car_race", &ev, "")).text(&get("pace.car_qualifying", &ev, "qualifying")).text(rho);
            crate::pipeline::fingerprint::record_input(tx, out_id, "pace.combined/M5", &ev, "", &h5.finish())?;
            crate::pipeline::fingerprint::record_input(tx, out_id, "pace.combined/M6", &ev, "", &h6.finish())?;
            rows.extend(inp.weekend(&ev)?);
        }
        for r in &rows {
            tx.execute(
                "insert into analysis.combined_pace (output_id, event_key, season, measure, team_id, input, gap_pct, w_qualifying, q_ref, r_ref,
                     contrib_qualifying, contrib_race, lo80, hi80, p_quickest, rank_lo80, rank_hi80, gap_equal_weight, gap_common_weight,
                     vs_combined_leader_lo80, vs_combined_leader_hi80, both_rules_pass, source_gap_pct, source_lo80, source_hi80, source)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)",
                &[&out_id, &r.event, &y, &r.measure, &r.team, &r.input, &r.gap_pct, &r.w_qualifying, &r.q_ref, &r.r_ref, &r.contrib_qualifying,
                  &r.contrib_race, &r.lo80, &r.hi80, &r.p_quickest, &r.rank_lo80, &r.rank_hi80, &r.gap_equal_weight, &r.gap_common_weight,
                  &r.vs_leader_lo80, &r.vs_leader_hi80, &r.both_rules_pass, &r.source_gap_pct, &r.source_lo80, &r.source_hi80, &r.source],
            )?;
        }
        for t in season_tables(&rows) {
            tx.execute(
                "insert into analysis.combined_season (output_id, season, measure, as_of_event, view, team_id, weekends, mean_pct, median_pct,
                     median_equal_weight, median_common_weight, mean_w_qualifying, rebased_mean_pct, rebased_median_pct,
                     rebased_median_equal_weight, rebased_median_common_weight)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
                &[&out_id, &y, &t.measure, &t.as_of, &t.view, &t.team, &(t.weekends as i32), &t.mean_pct, &t.median_pct, &t.median_equal_weight,
                  &t.median_common_weight, &t.mean_w_qualifying, &t.rebased_mean_pct, &t.rebased_median_pct, &t.rebased_median_equal_weight,
                  &t.rebased_median_common_weight],
            )?;
        }
        Ok(())
    }
}
