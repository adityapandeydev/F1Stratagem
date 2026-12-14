//! Qualifying ended by a red flag: the part was not resumed, so a driver who was out on track lost his run through no fault of
//! his own, when that part decided his place. Read from the archived session: the red flags and when each car left and came
//! back to the pits.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::Result;

use crate::table::Table;

/// Back in the pits within this time of the red flag; the car that caused it comes back later, on a truck, or not at all.
const BACK_WITHIN_NS: i64 = 180_000_000_000;

#[derive(Debug, Clone)]
pub struct QLap {
    pub driver: String,
    /// the part of qualifying, 1 to 3 (0: in none)
    pub part: u8,
    pub out: Option<i64>,
    pub back: Option<i64>,
}

/// driver -> the part that a red flag ended while he was out, if that part decided his place. `reds`: when red flags came out.
pub fn cut_short(laps: &[QLap], reds: &[i64]) -> HashMap<String, u8> {
    let mut out = HashMap::new();
    let mut reds = reds.to_vec();
    reds.sort_unstable();
    for part in 1..=3u8 {
        let outs: Vec<i64> = laps.iter().filter(|l| l.part == part).filter_map(|l| l.out).collect();
        let Some(&first) = outs.iter().min() else { continue };
        let next = laps.iter().filter(|l| l.part > part).filter_map(|l| l.out).min();
        // the red flag after which nobody left the pits again in this part
        let Some(&red) = reds.iter().find(|&&r| r > first && next.is_none_or(|n| r < n) && outs.iter().all(|&o| o <= r)) else { continue };
        let mut cars: BTreeMap<&str, Vec<&QLap>> = BTreeMap::new();
        for l in laps {
            cars.entry(&l.driver).or_default().push(l);
        }
        for (driver, ls) in cars {
            if ls.iter().any(|l| l.part > part) {
                continue;
            }
            let Some(left) = ls.iter().filter(|l| l.part == part).filter_map(|l| l.out).filter(|&o| o < red).max() else { continue };
            let back = ls.iter().filter_map(|l| l.back).filter(|&b| b > left).min();
            if back.is_some_and(|b| b > red && b - red <= BACK_WITHIN_NS) {
                out.insert(driver.to_string(), part);
            }
        }
    }
    out
}

/// The archived qualifying session at `dir`: driver code -> the part cut short. `parts`: (driver code, lap number) -> part.
pub fn read(dir: &Path, parts: &HashMap<(String, i32), u8>) -> Result<HashMap<String, u8>> {
    let status = Table::read(&dir.join("track_status.parquet"))?;
    let reds: Vec<i64> = status.strings("Status")?.into_iter().zip(status.i64s("Time")?).filter(|(s, _)| s.as_deref() == Some("5")).filter_map(|(_, t)| t).collect();
    if reds.is_empty() {
        return Ok(HashMap::new());
    }
    let t = Table::read(&dir.join("laps.parquet"))?;
    let (driver, lap, out, back) = (t.strings("Driver")?, t.f64s("LapNumber")?, t.i64s("PitOutTime")?, t.i64s("PitInTime")?);
    let laps: Vec<QLap> = (0..t.len()).filter_map(|i| {
        let d = driver[i].clone()?;
        let part = parts.get(&(d.clone(), lap[i]? as i32)).copied().unwrap_or(0);
        Some(QLap { driver: d, part, out: out[i], back: back[i] })
    }).collect();
    Ok(cut_short(&laps, &reds))
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: i64 = 1_000_000_000;

    fn lap(d: &str, part: u8, out: i64, back: i64) -> QLap {
        QLap { driver: d.into(), part, out: (out >= 0).then_some(out * S), back: (back >= 0).then_some(back * S) }
    }

    #[test]
    fn out_on_track_when_the_last_red_flag_came() {
        // Q2: a red flag at 100 s that is resumed (cars leave again at 200), and one at 300 that is not
        let laps = [lap("A", 2, 10, 110), lap("A", 2, 210, 340), lap("B", 2, 205, 290), lap("CRASH", 2, 220, 900), lap("THROUGH", 2, 215, 350),
            lap("THROUGH", 3, 600, 700), lap("GONE", 2, 230, -1)];
        let x = cut_short(&laps, &[100 * S, 300 * S]);
        // A was out; B was already back; the car that crashed came back on a truck or never; one who went through lost nothing
        assert_eq!(x, HashMap::from([("A".to_string(), 2)]));
        // the first red flag alone: the part went on
        assert!(cut_short(&laps, &[100 * S]).is_empty());
    }
}
