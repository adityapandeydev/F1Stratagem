//! Battles from laps: the attacker within a second of the car one place ahead, lap after lap. Pure functions.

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

/// A driver's lap scatter (s): the SD of his counted laps around a straight line fitted to each unbroken run of them
/// (fuel burn and tyre wear make lap times drift within a run; the line takes the drift out, the scatter is what is left).
/// `laps` = (lap number, lap time) of the counted laps; a run = consecutive lap numbers; runs of fewer than 3 laps do not
/// count. Returns (laps used, scatter), or None with fewer than `MIN_SCATTER_LAPS` laps in counted runs.
pub fn lap_scatter(laps: &[(u32, f64)]) -> Option<(usize, f64)> {
    let mut laps = laps.to_vec();
    laps.sort_by_key(|l| l.0);
    let (mut ss, mut n, mut runs) = (0.0, 0usize, 0usize);
    let mut i = 0;
    while i < laps.len() {
        let mut j = i + 1;
        while j < laps.len() && laps[j].0 == laps[j - 1].0 + 1 {
            j += 1;
        }
        let run = &laps[i..j];
        if run.len() >= 3 {
            let k = run.len() as f64;
            let mx = run.iter().map(|l| l.0 as f64).sum::<f64>() / k;
            let my = run.iter().map(|l| l.1).sum::<f64>() / k;
            let sxx: f64 = run.iter().map(|l| (l.0 as f64 - mx).powi(2)).sum();
            let sxy: f64 = run.iter().map(|l| (l.0 as f64 - mx) * (l.1 - my)).sum();
            let b = sxy / sxx;
            ss += run.iter().map(|l| (l.1 - my - b * (l.0 as f64 - mx)).powi(2)).sum::<f64>();
            n += run.len();
            runs += 1;
        }
        i = j;
    }
    (n >= MIN_SCATTER_LAPS).then(|| (n, (ss / (n - 2 * runs) as f64).sqrt()))
}

/// Laps a driver needs in counted runs for a lap scatter.
pub const MIN_SCATTER_LAPS: usize = 10;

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
}

#[cfg(test)]
mod scatter_tests {
    use super::*;

    #[test]
    fn scatter_takes_out_each_runs_drift() {
        // two runs drifting at different rates, no noise: no scatter
        let mut laps: Vec<(u32, f64)> = (2..20).map(|l| (l, 100.0 - 0.05 * l as f64)).collect();
        laps.extend((23..40).map(|l| (l, 98.0 + 0.03 * l as f64)));
        assert!(lap_scatter(&laps).unwrap().1 < 1e-9);
        // +-0.2 s alternating around a drift
        let laps: Vec<(u32, f64)> = (2..22).map(|l| (l, 100.0 - 0.05 * l as f64 + if l % 2 == 0 { 0.2 } else { -0.2 })).collect();
        let (n, sd) = lap_scatter(&laps).unwrap();
        assert_eq!(n, 20);
        assert!((sd - 0.2).abs() < 0.02, "{sd}");
        // short runs do not count; too few laps
        assert!(lap_scatter(&[(2, 100.0), (3, 100.1), (5, 99.0), (6, 99.2), (7, 99.1)]).is_none());
    }
}
