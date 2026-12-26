//! How much quicker than his car a driver raced: over the laps that say how quick he was, or over all his green laps where he had too few of
//! those (behind other cars all race), with more doubt.

use std::collections::{BTreeMap, HashMap};

use super::cars::{Car, Field};
use super::math::{least_squares, median, sd, spread};
use super::{season_of, Key, Race, LEARNED_THROUGH};

/// Laps of a race pace a driver needs, and what a race not seen in full adds to the uncertainty (units of the scale).
const CLEAR_LAPS: i32 = 10;
const UNSEEN: f64 = 0.35;
/// Without them, from his green laps: how many, among how many cars on a lap, the share of his laps that are quicker than the
/// figure taken, the slowest lap that counts (% over the lap's median), and the doubt this adds.
const GREEN_LAPS: usize = 15;
const GREEN_CARS: usize = 6;
const GREEN_QUANTILE: f64 = 0.3;
const GREEN_SLOWEST: f64 = 4.0;
const GREEN_DOUBT: f64 = 0.3;
const CLIP: f64 = 3.0;

/// A driver's race pace beyond his car's: in units (one = the spread of all drives), in % of a lap, the laps behind it and whether
/// they were laps in clear air.
#[derive(Debug, Clone, Copy)]
pub struct Beyond {
    pub units: f64,
    pub pct: f64,
    pub laps: i32,
    pub clear: bool,
}

/// The value below which this share of the values lies, between the two nearest.
fn quantile(v: &mut [f64], share: f64) -> f64 {
    v.sort_by(f64::total_cmp);
    let at = share * (v.len() - 1) as f64;
    let (i, f) = (at.floor() as usize, at.fract());
    v[i] + f * (v[(i + 1).min(v.len() - 1)] - v[i])
}

/// Per driver: how his quicker green laps compare with everyone's on the same lap (% of a lap, the middle driver of the race = 0),
/// and how many laps that rests on.
fn green(r: &Race) -> BTreeMap<String, (f64, i32)> {
    let mut by_lap: BTreeMap<u32, Vec<(&str, f64)>> = BTreeMap::new();
    for l in r.laps.iter().filter(|l| l.lap > 1 && !l.pit_in && !l.pit_out && !l.has(&['2', '4', '5', '6', '7'])) {
        if let Some(t) = l.time_s {
            by_lap.entry(l.lap).or_default().push((&l.driver, t));
        }
    }
    let mut his: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for cars in by_lap.values().filter(|c| c.len() >= GREEN_CARS) {
        let mid = median(&cars.iter().map(|c| c.1).collect::<Vec<_>>()).unwrap_or(1.0);
        for (d, t) in cars {
            let off = 100.0 * (t / mid - 1.0);
            if off < GREEN_SLOWEST {
                his.entry(d).or_default().push(off);
            }
        }
    }
    let all: Vec<(&str, f64, i32)> = his.into_iter().filter(|(_, v)| v.len() >= GREEN_LAPS).map(|(d, mut v)| (d, quantile(&mut v, GREEN_QUANTILE), v.len() as i32)).collect();
    let mid = median(&all.iter().map(|x| x.1).collect::<Vec<_>>()).unwrap_or(0.0);
    all.into_iter().map(|(d, q, n)| (d.to_string(), (q - mid, n))).collect()
}

/// Every starter's pace beyond his car's. `car`: how quick his car was (units of the scale), also for one without a measured pace.
pub fn beyond_the_car(races: &[Race], field: &Field, cars: &HashMap<Key, Car>, car: &dyn Fn(&Race, &str) -> f64) -> HashMap<Key, Beyond> {
    struct P {
        key: Key,
        unit: f64,
        beyond: f64,
        laps: f64,
        race_laps: f64,
        se: f64,
        car_sd: f64,
        learned: bool,
    }
    let by: HashMap<&str, &Race> = races.iter().map(|r| (r.event.as_str(), r)).collect();
    let mut groups: BTreeMap<&str, Vec<P>> = BTreeMap::new();
    let mut gap: HashMap<Key, f64> = HashMap::new();
    for d in &field.drivers {
        let Some(race) = by.get(d.p.event.as_str()) else { continue };
        let (key, rp) = ((d.p.event.clone(), d.p.driver.clone()), &race.race_pace[&d.p.driver]);
        gap.insert(key.clone(), d.gap * d.unit);
        let car = cars[&key];
        groups.entry(&race.event).or_default().push(P { beyond: d.gap - car.level, unit: d.unit, laps: f64::from(rp.laps), car_sd: car.sd,
            race_laps: f64::from(race.laps.iter().map(|l| l.lap).max().unwrap_or(1)), se: rp.range.map_or(0.0, |(lo, hi)| (hi - lo) / 2.5632 / d.unit),
            learned: race.season <= LEARNED_THROUGH, key });
    }
    let mut all: Vec<P> = vec![];
    let mut middle: HashMap<&str, f64> = HashMap::new();
    for (event, mut g) in groups {
        let mid = median(&g.iter().map(|p| p.beyond).collect::<Vec<_>>()).unwrap_or(0.0);
        middle.insert(event, mid);
        g.iter_mut().for_each(|p| p.beyond = mid - p.beyond);
        all.extend(g);
    }
    // the quickest driver of a race is the zero of its gaps and has no range of his own: at least the usual range of that many laps
    let per_lap = median(&all.iter().filter(|p| p.learned && p.se > 0.0).map(|p| p.se * p.laps.sqrt()).collect::<Vec<_>>()).unwrap_or(0.0);
    all.retain(|p| p.laps >= f64::from(CLEAR_LAPS));
    let v = spread(&all.iter().filter(|p| p.learned).map(|p| p.beyond).collect::<Vec<_>>()).unwrap_or(1.0).powi(2);
    // the less sure the pace and the car, the closer to as expected
    let sure = |p: &P| {
        let seen = (p.laps / p.race_laps).min(1.0);
        let e = p.se.max(per_lap / p.laps.sqrt()).powi(2) + (UNSEEN * (1.0 - seen)).powi(2) + 0.5 * p.car_sd.powi(2);
        p.beyond * v / (v + e)
    };
    let one = sd(&all.iter().filter(|p| p.learned).map(sure).collect::<Vec<_>>());
    let mut out: HashMap<Key, Beyond> = all.iter().map(|p| (p.key.clone(), Beyond { units: sure(p) / one, pct: p.beyond * p.unit, laps: p.laps as i32, clear: true })).collect();

    // the rest from their green laps: what these say of the clear-air gap is learned from the drivers who have both
    let greens: Vec<(&Race, BTreeMap<String, (f64, i32)>)> = races.iter().map(|r| (r, green(r))).collect();
    let id = |r: &Race, code: &str| r.entrants.iter().find(|e| e.code == code).map(|e| e.driver.clone());
    let both: Vec<(f64, f64)> = greens.iter().filter(|(r, _)| season_of(&r.event) <= LEARNED_THROUGH)
        .flat_map(|(r, g)| g.iter().filter_map(|(code, (q, _))| Some((*q, *gap.get(&(r.event.clone(), id(r, code)?))?))).collect::<Vec<_>>()).collect();
    let line = least_squares(&both.iter().map(|(q, _)| vec![1.0, q.clamp(-CLIP, CLIP)]).collect::<Vec<_>>(), &both.iter().map(|x| x.1).collect::<Vec<_>>(), 0.0);
    let Some(line) = line else { return out };
    let doubt = spread(&both.iter().map(|(q, g)| g - line[0] - line[1] * q).collect::<Vec<_>>()).unwrap_or(1.0).powi(2) + GREEN_DOUBT;
    for (r, g) in &greens {
        let unit = field.unit(&r.event);
        for (code, (q, laps)) in g {
            let Some(driver) = id(r, code) else { continue };
            let level = car(r, &driver);
            out.entry((r.event.clone(), driver)).or_insert_with(|| {
                let b = middle.get(r.event.as_str()).copied().unwrap_or(0.0) + level - (line[0] + line[1] * q) / unit;
                Beyond { units: b * v / (v + doubt) / one, pct: b * unit, laps: *laps, clear: false }
            });
        }
    }
    out
}

/// One drive for [`lean`]: the driver, his season, his team, the value and how slow the car was.
pub struct Leaning<'a> {
    pub driver: &'a str,
    pub season: i64,
    pub team: &'a str,
    pub value: f64,
    pub car: f64,
}

/// Races a driver needs in a season with a team to count here.
const LEAN_RACES: usize = 8;

/// How much a figure rises for the same driver when he moves to a slower car, per unit of the car: what is left in it of the car
/// and not of him. Learned from the drivers' own changes from season to season.
pub fn lean(drives: &[Leaning]) -> f64 {
    let one = sd(&drives.iter().map(|d| d.value).collect::<Vec<_>>());
    let mut by: BTreeMap<(&str, i64, &str), Vec<(f64, f64)>> = BTreeMap::new();
    for d in drives {
        by.entry((d.driver, d.season, d.team)).or_default().push((d.value, d.car));
    }
    let means: Vec<(&str, f64, f64)> = by.into_iter().filter(|(_, v)| v.len() >= LEAN_RACES).map(|((d, _, _), v)| {
        let n = v.len() as f64;
        (d, v.iter().map(|x| x.0).sum::<f64>() / n, v.iter().map(|x| x.1).sum::<f64>() / n)
    }).collect();
    let steps: Vec<(f64, f64)> = means.windows(2).filter(|w| w[0].0 == w[1].0).map(|w| (w[1].2 - w[0].2, (w[1].1 - w[0].1) / one)).collect();
    least_squares(&steps.iter().map(|s| vec![1.0, s.0]).collect::<Vec<_>>(), &steps.iter().map(|s| s.1).collect::<Vec<_>>(), 0.0).map_or(0.0, |b| b[1])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quantile_lies_between_its_neighbours() {
        assert!((quantile(&mut [4.0, 1.0, 2.0, 3.0, 5.0], 0.3) - 2.2).abs() < 1e-12);
        assert_eq!(quantile(&mut [7.0], 0.3), 7.0);
    }

    #[test]
    fn what_a_slower_car_adds_is_found_within_the_drivers() {
        // three drivers of different strength; each gains half a point per unit of slower car
        let mut v = vec![];
        for (k, d) in ["a", "b", "c"].iter().enumerate() {
            for s in 0..4i64 {
                let car = ((s as usize * (k + 2)) % 5) as f64 - 2.0;
                for r in 0..10 {
                    v.push(Leaning { driver: d, season: 2018 + s, team: "t", value: 2.0 * k as f64 + 0.5 * car + if r % 2 == 0 { 0.1 } else { -0.1 }, car });
                }
            }
        }
        let one = sd(&v.iter().map(|d| d.value).collect::<Vec<_>>());
        assert!((lean(&v) * one - 0.5).abs() < 1e-9);
    }
}
