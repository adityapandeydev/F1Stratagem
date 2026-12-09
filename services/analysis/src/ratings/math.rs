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
