//! The ratings' arithmetic: battles from laps, the conversion model, small least-squares models, the evidence posterior
//! and the score curve. Pure functions; docs/ratings/definitions.md is the specification.

use std::collections::{BTreeMap, HashSet};

/// One car's lap for battle detection.
#[derive(Debug, Clone)]
pub struct BLap {
    pub driver: String,
    pub lap: u32,
    pub end_s: Option<f64>,
    pub position: Option<u32>,
    pub pit_in: bool,
    pub pit_out: bool,
    pub tyre_age: Option<f64>,
    /// track status free of safety car, VSC and red flag
    pub green: bool,
}

/// A battle: the attacker within `WINDOW_S` of the car one place ahead at the end of the previous lap, lap after lap.
#[derive(Debug, Clone, PartialEq)]
pub struct Battle {
    pub attacker: String,
    pub defender: String,
    pub first_lap: u32,
    pub laps: u32,
    pub tyre_diff: f64,
    pub passed: bool,
}

pub const WINDOW_S: f64 = 1.0;
/// A battle's expected conversion is held within [P_MIN, 1 - P_MIN]: no battle is certain either way.
pub const P_MIN: f64 = 0.02;

/// Battles of one race. `excluded` = laps that are not battle laps (the two laps after a neutralisation ends); `passes` =
/// (lap, passer, passed) on track.
pub fn battles(laps: &[BLap], excluded: &HashSet<u32>, passes: &HashSet<(u32, String, String)>) -> Vec<Battle> {
    let mut at: BTreeMap<u32, BTreeMap<&str, &BLap>> = BTreeMap::new();
    for l in laps {
        at.entry(l.lap).or_default().insert(l.driver.as_str(), l);
    }
    let last = at.keys().copied().max().unwrap_or(0);
    // (attacker, defender) -> the open battle
    let mut open: BTreeMap<(String, String), Battle> = BTreeMap::new();
    let mut out = vec![];
    for lap in 2..=last {
        let (Some(prev), Some(now)) = (at.get(&(lap - 1)), at.get(&lap)) else { continue };
        // the order at the end of the previous lap
        let mut order: Vec<&BLap> = prev.values().filter(|l| l.position.is_some() && l.end_s.is_some()).copied().collect();
        order.sort_by_key(|l| l.position);
        let mut live: HashSet<(String, String)> = HashSet::new();
        if !excluded.contains(&lap) {
            for w in order.windows(2) {
                let (y, x) = (w[0], w[1]);
                if x.position != y.position.map(|p| p + 1) {
                    continue;
                }
                let (Some(xn), Some(yn)) = (now.get(x.driver.as_str()), now.get(y.driver.as_str())) else { continue };
                // both racing on this lap: green, no stop, not leaving the pits on the previous lap's end
                let racing = |a: &BLap, b: &BLap| a.green && !a.pit_in && !a.pit_out && !b.pit_in;
                if !racing(xn, x) || !racing(yn, y) {
                    continue;
                }
                let gap = x.end_s.unwrap() - y.end_s.unwrap();
                if !(gap > 0.0 && gap <= WINDOW_S) {
                    continue;
                }
                let key = (x.driver.clone(), y.driver.clone());
                let b = open.entry(key.clone()).or_insert_with(|| Battle {
                    attacker: x.driver.clone(), defender: y.driver.clone(), first_lap: lap, laps: 0,
                    tyre_diff: match (y.tyre_age, x.tyre_age) { (Some(a), Some(b)) => a - b, _ => 0.0 }, passed: false,
                });
                b.laps += 1;
                if passes.contains(&(lap, x.driver.clone(), y.driver.clone())) {
                    let mut done = open.remove(&key).unwrap();
                    done.passed = true;
                    out.push(done);
                } else {
                    live.insert(key);
                }
            }
        }
        // battles not continued on this lap end without a pass
        let ended: Vec<(String, String)> = open.keys().filter(|k| !live.contains(*k)).cloned().collect();
        for k in ended {
            out.push(open.remove(&k).unwrap());
        }
    }
    out.extend(open.into_values());
    out.sort_by(|a, b| (a.first_lap, &a.attacker).cmp(&(b.first_lap, &b.attacker)));
    out
}

pub fn logistic(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}

/// Logistic regression by Newton steps (a small ridge keeps it finite): returns the coefficients.
pub fn fit_logistic(x: &[Vec<f64>], y: &[bool]) -> Vec<f64> {
    let k = x.first().map_or(0, |r| r.len());
    let mut b = vec![0.0; k];
    for _ in 0..50 {
        let mut g = vec![0.0; k];
        let mut h = nalgebra::DMatrix::<f64>::zeros(k, k);
        for (r, &o) in x.iter().zip(y) {
            let p = logistic(r.iter().zip(&b).map(|(a, c)| a * c).sum());
            let w = p * (1.0 - p);
            for i in 0..k {
                g[i] += (f64::from(u8::from(o)) - p) * r[i];
                for j in 0..k {
                    h[(i, j)] += w * r[i] * r[j];
                }
            }
        }
        for i in 0..k {
            g[i] -= 1e-3 * b[i];
            h[(i, i)] += 1e-3;
        }
        let Some(inv) = h.try_inverse() else { break };
        let step = inv * nalgebra::DVector::from_vec(g);
        let mut size = 0.0;
        for i in 0..k {
            b[i] += step[i];
            size += step[i].abs();
        }
        if size < 1e-10 {
            break;
        }
    }
    b
}

/// The intercept shift d with sum logistic(eta + d) = target (clamped to +-3): the race's own level of conversions.
pub fn recentre(etas: &[f64], target: f64) -> f64 {
    let f = |d: f64| etas.iter().map(|e| logistic(e + d)).sum::<f64>() - target;
    let (mut lo, mut hi) = (-3.0, 3.0);
    if f(lo) >= 0.0 {
        return lo;
    }
    if f(hi) <= 0.0 {
        return hi;
    }
    for _ in 0..60 {
        let mid = 0.5 * (lo + hi);
        if f(mid) < 0.0 { lo = mid } else { hi = mid }
    }
    0.5 * (lo + hi)
}

/// Ordinary least squares: coefficients and the residual variance (n - k degrees of freedom).
pub fn ols(x: &[Vec<f64>], y: &[f64]) -> (Vec<f64>, f64) {
    let k = x.first().map_or(0, |r| r.len());
    let n = x.len();
    if n <= k {
        return (vec![0.0; k], 1.0);
    }
    let xm = nalgebra::DMatrix::from_fn(n, k, |i, j| x[i][j]);
    let ym = nalgebra::DVector::from_column_slice(y);
    let xtx = xm.transpose() * &xm + nalgebra::DMatrix::<f64>::identity(k, k) * 1e-9;
    let b = xtx.try_inverse().map(|inv| inv * xm.transpose() * &ym).unwrap_or_else(|| nalgebra::DVector::zeros(k));
    let res = &ym - &xm * &b;
    (b.iter().copied().collect(), res.dot(&res) / (n - k) as f64)
}

/// The race's posterior of a driver's ability: the prior N(mu, s2) updated by the evidence (m, v); none: the prior.
pub fn posterior(mu: f64, s2: f64, ev: Option<(f64, f64)>) -> (f64, f64) {
    match ev {
        Some((m, v)) if v > 0.0 && m.is_finite() => {
            let w = 1.0 / s2 + 1.0 / v;
            ((mu / s2 + m / v) / w, 1.0 / w)
        }
        _ => (mu, s2),
    }
}

/// The category score, 0-100: as expected (z = 0) scores 75.
pub fn score(post: f64, c0: f64, tau: f64) -> f64 {
    let z = (post - c0) / tau;
    100.0 / (1.0 + (-(3f64.ln() + 0.6 * z)).exp())
}

/// The population centre and spread of true abilities from (m, v) pairs: precision-weighted mean and the
/// DerSimonian-Laird between-driver variance, floored at (0.1 x the weighted SD)^2.
pub fn centre_spread(ev: &[(f64, f64)]) -> (f64, f64) {
    let ev: Vec<(f64, f64)> = ev.iter().copied().filter(|(m, v)| m.is_finite() && *v > 0.0).collect();
    if ev.len() < 3 {
        return (0.0, 1.0);
    }
    let sw: f64 = ev.iter().map(|(_, v)| 1.0 / v).sum();
    let sw2: f64 = ev.iter().map(|(_, v)| 1.0 / (v * v)).sum();
    let c0 = ev.iter().map(|(m, v)| m / v).sum::<f64>() / sw;
    let q: f64 = ev.iter().map(|(m, v)| (m - c0).powi(2) / v).sum();
    let tau2 = (q - (ev.len() as f64 - 1.0)) / (sw - sw2 / sw);
    let wsd2 = ev.iter().map(|(m, v)| (m - c0).powi(2) / v).sum::<f64>() / sw;
    (c0, tau2.max(0.01 * wsd2).max(1e-12))
}

/// Overtaking or defending evidence from battles: (o - p) summed over p(1 - p); none without a battle.
pub fn battle_evidence(items: &[(f64, bool)], defending: bool) -> Option<(f64, f64)> {
    let info: f64 = items.iter().map(|(p, _)| p * (1.0 - p)).sum();
    if items.is_empty() || info <= 0.0 {
        return None;
    }
    let s: f64 = items.iter().map(|(p, o)| {
        let o = f64::from(u8::from(*o));
        if defending { p - o } else { o - p }
    }).sum();
    Some((s / info, 1.0 / info))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(d: &str, n: u32, end: f64, pos: u32) -> BLap {
        BLap { driver: d.into(), lap: n, end_s: Some(end), position: Some(pos), pit_in: false, pit_out: false, tyre_age: Some(n as f64), green: true }
    }

    #[test]
    fn a_close_car_behind_is_a_battle_until_it_passes_or_drops_back() {
        // b sits 0.5 s behind a on laps 1-3, passes on lap 4; c is 3 s back all race
        let mut laps = vec![];
        for n in 1..=5 {
            let t = 90.0 * n as f64;
            let (pa, pb) = if n >= 4 { (2, 1) } else { (1, 2) };
            laps.push(lap("a", n, t + if n >= 4 { 0.4 } else { 0.0 }, pa));
            laps.push(lap("b", n, t + if n >= 4 { 0.0 } else { 0.5 }, pb));
            laps.push(lap("c", n, t + 3.5, 3));
        }
        let passes: HashSet<(u32, String, String)> = [(4, "b".to_string(), "a".to_string())].into();
        let b = battles(&laps, &HashSet::new(), &passes);
        assert_eq!(b.len(), 2, "{b:?}");
        assert_eq!((b[0].attacker.as_str(), b[0].defender.as_str(), b[0].first_lap, b[0].laps, b[0].passed), ("b", "a", 2, 3, true));
        // then a is 0.4 s behind b on lap 5: a new battle, no pass
        assert_eq!((b[1].attacker.as_str(), b[1].first_lap, b[1].passed), ("a", 5, false));
        // a lap excluded (restart) breaks it
        let ex: HashSet<u32> = [3].into();
        let b = battles(&laps, &ex, &passes);
        assert_eq!(b.iter().filter(|x| x.attacker == "b").count(), 2);
    }

    #[test]
    fn logistic_fit_recovers_a_slope_and_recentre_hits_the_total() {
        let mut x = vec![];
        let mut y = vec![];
        for i in 0..2000 {
            let v = (i % 21) as f64 / 10.0 - 1.0;
            let p = logistic(-1.0 + 2.0 * v);
            // deterministic draws
            let u = ((i * 7919) % 1000) as f64 / 1000.0;
            x.push(vec![1.0, v]);
            y.push(u < p);
        }
        let b = fit_logistic(&x, &y);
        assert!((b[1] - 2.0).abs() < 0.4, "{b:?}");
        let etas = [-1.0, 0.0, 1.0];
        let d = recentre(&etas, 2.0);
        let s: f64 = etas.iter().map(|e| logistic(e + d)).sum();
        assert!((s - 2.0).abs() < 1e-9);
    }

    #[test]
    fn evidence_moves_the_rating_by_its_weight() {
        // no evidence: the prior carries forward
        assert_eq!(posterior(0.3, 0.04, None), (0.3, 0.04));
        // precise evidence dominates, weak evidence barely moves it
        let (p1, _) = posterior(0.0, 0.04, Some((1.0, 0.0004)));
        let (p2, _) = posterior(0.0, 0.04, Some((1.0, 40.0)));
        assert!(p1 > 0.98 && p2 < 0.002);
        // one easy pass (p = 0.9) is little information; a hard one is more
        let (m1, v1) = battle_evidence(&[(0.9, true)], false).unwrap();
        let (m2, v2) = battle_evidence(&[(0.2, true)], false).unwrap();
        assert!(v1 > v2 && m1 > 0.0 && m2 > 0.0);
        assert!(battle_evidence(&[], false).is_none());
        // holding off a strong threat counts for the defender
        let (d, _) = battle_evidence(&[(0.8, false)], true).unwrap();
        assert!(d > 0.0);
    }

    #[test]
    fn the_curve_puts_as_expected_at_75() {
        assert!((score(0.2, 0.2, 0.1) - 75.0).abs() < 1e-9);
        assert!(score(0.4, 0.2, 0.1) > 90.0 && score(0.0, 0.2, 0.1) < 50.0);
        let (c0, t2) = centre_spread(&[(1.0, 0.01), (-1.0, 0.01), (0.0, 0.01), (50.0, 1e6)]);
        assert!(c0.abs() < 0.01 && t2 > 0.5 && t2 < 2.0, "{c0} {t2}");
    }
}
