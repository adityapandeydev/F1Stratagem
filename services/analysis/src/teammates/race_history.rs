//! Race teammate gaps 1996-2017 from what the old seasons record: lap times, lap numbers and pit-stop laps only (the
//! times-only method). Per race (races without any recorded stop are left out: stops unknown):
//!  - finish-line crossing times = cumulative lap times (unknown after a missing lap time or a gap in the lap numbers);
//!  - a lap is kept unless it is lap 1, has no time, is a neutral lap (the whole field's median lap more than 5 % slower than
//!    the race's typical field median), is a stop lap or the lap after one, or the car crossed the line 2 s or less behind
//!    another car (unknown counts as not clear);
//!  - tyre age = laps since the driver's last stop; drivers need at least 5 laps;
//!  - fit: lap time = driver + one term per lap number + one tyre-age slope, least squares; then up to two 3-sigma (MAD) trims
//!    with the 5-lap minimum re-applied, and a final fit;
//!  - a teammate gap is reported only when the two drivers' difference is identified by the fit.
//! Gap % uses the race's median kept lap. Each row keeps the race's condition label (f1data config/history: dry, wet or
//! mixed, uncertain); the unified table applies the training rules.

use crate::archive::Archive;
use crate::table::Table;
use anyhow::Result;
use nalgebra::{DMatrix, DVector};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const THRESHOLD: f64 = 1.05;
const MIN_GAP_MS: i64 = 2000;
const MIN_LAPS: usize = 5;
const TRIM: f64 = 3.0;

#[derive(Debug, Clone)]
pub struct HistLap {
    pub driver: String,
    pub team: Option<String>,
    pub lap: i64,
    /// Milliseconds (NaN: no time).
    pub lap_ms: f64,
}

#[derive(Debug, Clone)]
pub struct Kept {
    pub driver: String,
    pub team: Option<String>,
    pub lap: i64,
    pub t: f64,
    pub age: i64,
}

#[derive(Debug, Clone)]
pub struct HistGap {
    pub event: String,
    pub season: i64,
    pub round: i64,
    pub team: String,
    pub driver_a: String,
    pub driver_b: String,
    pub gap_s: f64,
    pub gap_pct: f64,
    pub base_lap_s: f64,
    pub condition: String,
}

/// Per race: the intermediate results (for checks) and the gaps.
#[derive(Debug, Default)]
pub struct RaceResult {
    pub stops: BTreeMap<String, Vec<i64>>,
    pub neutral: BTreeSet<i64>,
    pub kept: Vec<Kept>,
    pub gaps: Vec<(String, String, String, f64)>,
    pub base: f64,
}

/// "s", "m:s" or "h:m:s" to milliseconds, unrounded (a lap through a red flag can last over an hour); NaN when missing.
pub fn lap_ms(t: Option<&str>) -> f64 {
    let Some(t) = t.filter(|s| !s.is_empty()) else { return f64::NAN };
    let mut total = 0.0f64;
    for part in t.split(':') {
        match part.parse::<f64>() {
            Ok(v) => total = total * 60.0 + v,
            Err(_) => return f64::NAN,
        }
    }
    total * 1000.0
}

/// A lap time in whole milliseconds (the archive records exactly three decimals), None when missing.
fn lap_int_ms(ms: f64) -> Option<i64> {
    (!ms.is_nan()).then(|| ms.round() as i64)
}

fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 }
}

/// Lap numbers on which the whole field ran slow: field median lap above `threshold` x the median of those medians.
pub fn neutral_laps(laps: &[HistLap], threshold: f64) -> BTreeSet<i64> {
    let mut by_lap: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for l in laps {
        by_lap.entry(l.lap).or_default().push(l.lap_ms);
    }
    let med: Vec<(i64, f64)> = by_lap
        .into_iter()
        .map(|(lap, v)| {
            let mut v: Vec<f64> = v.into_iter().filter(|x| !x.is_nan()).collect();
            (lap, median(&mut v))
        })
        .collect();
    let mut all: Vec<f64> = med.iter().map(|(_, m)| *m).filter(|m| !m.is_nan()).collect();
    let r = median(&mut all);
    med.into_iter().filter(|(_, m)| *m > threshold * r).map(|(l, _)| l).collect()
}

/// The laps the rules keep, in (driver, lap) order, with tyre ages.
pub fn kept_laps(laps: &[HistLap], stops: &BTreeMap<String, Vec<i64>>, threshold: f64) -> Vec<Kept> {
    let mut sorted: Vec<&HistLap> = laps.iter().collect();
    sorted.sort_by(|a, b| (&a.driver, a.lap).cmp(&(&b.driver, b.lap)));
    // crossing times per driver in whole milliseconds (the recorded precision): cumulative times, unknown after a missing time
    // or a gap in the lap numbers. Integers, so two cars whose recorded times add to the same total are exactly tied.
    let mut cross: Vec<Option<i64>> = vec![None; sorted.len()];
    let mut i = 0;
    while i < sorted.len() {
        let mut j = i;
        while j < sorted.len() && sorted[j].driver == sorted[i].driver {
            j += 1;
        }
        let (mut sum, mut broken) = (0i64, false);
        for (n, k) in (i..j).enumerate() {
            match lap_int_ms(sorted[k].lap_ms) {
                Some(t) if !broken => sum += t,
                _ => broken = true,
            }
            let contiguous = sorted[k].lap == (n as i64) + 1;
            cross[k] = if broken || !contiguous { None } else { Some(sum) };
        }
        i = j;
    }
    // milliseconds behind the last OTHER car to cross before (None: unknown; i64::MAX: nobody ahead); two cars crossing at the
    // same recorded time are side by side: each is 0 ms behind the other (owner-confirmed 2026-12-05)
    let mut order: Vec<usize> = (0..sorted.len()).filter(|&k| cross[k].is_some()).collect();
    order.sort_by_key(|&k| cross[k]);
    let mut gap: Vec<Option<i64>> = vec![None; sorted.len()];
    for (pos, &k) in order.iter().enumerate() {
        let ck = cross[k].unwrap();
        let tied = order[pos + 1..].iter().take_while(|&&j| cross[j] == Some(ck)).any(|&j| sorted[j].driver != sorted[k].driver)
            || order[..pos].iter().rev().take_while(|&&j| cross[j] == Some(ck)).any(|&j| sorted[j].driver != sorted[k].driver);
        let ahead = order[..pos].iter().rev().find(|&&j| sorted[j].driver != sorted[k].driver);
        gap[k] = Some(if tied { 0 } else { ahead.map_or(i64::MAX, |&j| ck - cross[j].unwrap()) });
    }
    let neutral = neutral_laps(laps, threshold);
    let none = Vec::new();
    let mut out = Vec::new();
    for (k, l) in sorted.iter().enumerate() {
        let s = stops.get(&l.driver).unwrap_or(&none);
        if l.lap == 1 || l.lap_ms.is_nan() || neutral.contains(&l.lap) || s.contains(&l.lap) || s.contains(&(l.lap - 1))
            || !gap[k].is_some_and(|g| g > MIN_GAP_MS)
        {
            continue;
        }
        let last = s.iter().copied().filter(|&x| x < l.lap).max().unwrap_or(0);
        out.push(Kept { driver: l.driver.clone(), team: l.team.clone(), lap: l.lap, t: l.lap_ms / 1000.0, age: l.lap - last });
    }
    out
}

fn at_least_min_laps(k: Vec<Kept>) -> Vec<Kept> {
    let mut n: HashMap<String, usize> = HashMap::new();
    for x in &k {
        *n.entry(x.driver.clone()).or_default() += 1;
    }
    k.into_iter().filter(|x| n[&x.driver] >= MIN_LAPS).collect()
}

struct Fit {
    x: DMatrix<f64>,
    beta: DVector<f64>,
    di: HashMap<String, usize>,
    solved: crate::teammates::lsq::Solved,
}

/// Least squares (minimum norm, numpy's default cut-off) of lap time on driver, lap number (first lap the baseline) and age.
fn fit(k: &[Kept]) -> Fit {
    let drivers: BTreeSet<&str> = k.iter().map(|x| x.driver.as_str()).collect();
    let lapn: BTreeSet<i64> = k.iter().map(|x| x.lap).collect();
    let di: HashMap<String, usize> = drivers.iter().enumerate().map(|(i, d)| (d.to_string(), i)).collect();
    let li: HashMap<i64, usize> = lapn.iter().enumerate().map(|(i, l)| (*l, i)).collect();
    let cols = drivers.len() + lapn.len() - 1 + 1;
    let mut x = DMatrix::<f64>::zeros(k.len(), cols);
    for (row, r) in k.iter().enumerate() {
        x[(row, di[&r.driver])] = 1.0;
        if li[&r.lap] > 0 {
            x[(row, drivers.len() + li[&r.lap] - 1)] = 1.0;
        }
        x[(row, cols - 1)] = r.age as f64;
    }
    let y = DVector::from_iterator(k.len(), k.iter().map(|r| r.t));
    let solved = crate::teammates::lsq::solve(&x, &y);
    let beta = solved.beta.clone();
    Fit { x, beta, di, solved }
}

/// The kept laps after the 5-lap minimum and up to two 3-sigma (MAD) trims (empty: nothing left).
fn trimmed(kept_all: Vec<Kept>) -> Vec<Kept> {
    let mut k = at_least_min_laps(kept_all);
    if k.is_empty() {
        return k;
    }
    for _ in 0..2 {
        let f = fit(&k);
        let pred = &f.x * &f.beta;
        let resid: Vec<f64> = k.iter().zip(pred.iter()).map(|(r, p)| r.t - p).collect();
        let mut absr: Vec<f64> = resid.iter().map(|r| r.abs()).collect();
        let sigma = 1.4826 * median(&mut absr);
        let t: Vec<Kept> = k.iter().zip(&resid).filter(|(_, r)| r.abs() <= TRIM * sigma).map(|(x, _)| x.clone()).collect();
        let t = at_least_min_laps(t);
        if t.len() == k.len() {
            break;
        }
        k = t;
        if k.is_empty() {
            return k;
        }
    }
    k
}

/// Every driver's term of one race's times-only fit (seconds, relative: only differences mean anything), each driver's team,
/// and the median kept lap; None when no lap is left.
pub fn driver_terms(laps: &[HistLap], stops: &BTreeMap<String, Vec<i64>>, threshold: f64) -> Option<(BTreeMap<String, (Option<String>, f64)>, f64)> {
    let k = trimmed(kept_laps(laps, stops, threshold));
    if k.is_empty() {
        return None;
    }
    let f = fit(&k);
    let mut out = BTreeMap::new();
    for x in &k {
        out.entry(x.driver.clone()).or_insert((x.team.clone(), f.beta[f.di[&x.driver]]));
    }
    let mut ts: Vec<f64> = k.iter().map(|x| x.t).collect();
    Some((out, median(&mut ts)))
}

/// Teammate gaps of one race: (team, driver_a, driver_b, gap in s) and the median kept lap.
pub fn teammate_gaps(laps: &[HistLap], stops: &BTreeMap<String, Vec<i64>>, threshold: f64) -> RaceResult {
    let kept_all = kept_laps(laps, stops, threshold);
    let mut res = RaceResult { stops: stops.clone(), neutral: neutral_laps(laps, threshold), kept: kept_all.clone(), ..Default::default() };
    let k = trimmed(kept_all);
    if k.is_empty() {
        res.base = f64::NAN;
        return res;
    }
    let f = fit(&k);
    let mut teams: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for x in &k {
        if let Some(t) = &x.team {
            teams.entry(t.clone()).or_default().insert(x.driver.clone());
        }
    }
    for (team, ds) in teams {
        if ds.len() != 2 {
            continue;
        }
        let ds: Vec<String> = ds.into_iter().collect();
        let mut c = DVector::<f64>::zeros(f.x.ncols());
        c[f.di[&ds[0]]] = 1.0;
        c[f.di[&ds[1]]] = -1.0;
        if !f.solved.identifies(&c) {
            continue;
        }
        let gap = f.beta[f.di[&ds[1]]] - f.beta[f.di[&ds[0]]];
        res.gaps.push((team, ds[0].clone(), ds[1].clone(), gap));
    }
    let mut ts: Vec<f64> = k.iter().map(|x| x.t).collect();
    res.base = median(&mut ts);
    res
}

/// One race 1996-2017 with recorded stops, as the times-only method reads it.
pub struct Race {
    pub event: String,
    pub season: i64,
    pub round: i64,
    pub laps: Vec<HistLap>,
    pub stops: BTreeMap<String, Vec<i64>>,
    pub condition: String,
}

/// The condition label of a race run wholly or partly in the wet.
pub const WET: &str = "wet or mixed";

/// Every race 1996-2017 with recorded stops, in order.
pub fn load(archive: &Archive) -> Result<Vec<Race>> {
    let root = archive.root();
    let laps = Table::read(&root.join("external/jolpica/tables/laps.parquet"))?;
    let (ls, lr, ll, ld, lt) = (laps.i64s("season")?, laps.i64s("round")?, laps.i64s("lap")?, laps.strings("driverId")?, laps.strings("time")?);
    let res = Table::read(&root.join("external/jolpica/tables/results.parquet"))?;
    let (rs, rr, rd, rc) = (res.i64s("season")?, res.i64s("round")?, res.strings("Driver_driverId")?, res.strings("Constructor_constructorId")?);
    let mut teams: HashMap<(i64, i64), HashMap<String, String>> = HashMap::new();
    for i in 0..res.len() {
        if let (Some(s), Some(r), Some(d), Some(c)) = (rs[i], rr[i], rd[i].clone(), rc[i].clone()) {
            teams.entry((s, r)).or_default().insert(d, c);
        }
    }
    let ev = Table::read(&root.join("external/f1db/tables/pit_stop_events.parquet"))?;
    let coverage: HashMap<String, String> =
        ev.strings("event_key")?.into_iter().zip(ev.strings("coverage")?).filter_map(|(k, c)| Some((k?, c.unwrap_or_default()))).collect();
    let pits = Table::read(&root.join("external/f1db/tables/pit_stops.parquet"))?;
    let (pe, pd, pl, prl) = (pits.strings("event_key")?, pits.strings("driver_id")?, pits.i64s("lap")?, pits.f64s("results_source_lap")?);
    let mut stops: HashMap<String, BTreeMap<String, Vec<i64>>> = HashMap::new();
    for i in 0..pits.len() {
        let (Some(e), Some(d)) = (pe[i].clone(), pd[i].clone()) else { continue };
        let Some(lap) = pl[i].or(prl[i].map(|v| v as i64)) else { continue };
        stops.entry(e).or_default().entry(d).or_default().push(lap);
    }
    for m in stops.values_mut() {
        for v in m.values_mut() {
            v.sort();
        }
    }
    let conditions: HashMap<String, String> =
        crate::teammates::qualifying::read_csv(&crate::teammates::qualifying::history_dir(archive).join(CONDITIONS))?
            .into_iter()
            .map(|r| (r["event"].clone(), r["condition"].clone()))
            .collect();
    let mut by_race: BTreeMap<(i64, i64), Vec<HistLap>> = BTreeMap::new();
    for i in 0..laps.len() {
        let (Some(s), Some(r), Some(lap), Some(d)) = (ls[i], lr[i], ll[i], ld[i].clone()) else { continue };
        if !(1996..=2017).contains(&s) {
            continue;
        }
        let team = teams.get(&(s, r)).and_then(|m| m.get(&d)).cloned();
        by_race.entry((s, r)).or_default().push(HistLap { driver: d, team, lap, lap_ms: lap_ms(lt[i].as_deref()) });
    }
    let mut out = Vec::new();
    for ((season, round), laps) in by_race {
        let event = format!("{season}-{round:02}");
        if crate::pipeline::is_sealed(&event) || coverage.get(&event).map_or("none", |c| c.as_str()) == "none" {
            continue;
        }
        let stops = stops.remove(&event).unwrap_or_default();
        let condition = conditions.get(&event).cloned().unwrap_or_else(|| "uncertain".into());
        out.push(Race { event, season, round, laps, stops, condition });
    }
    Ok(out)
}

/// Every race 1996-2017 with recorded stops: (event, race result), and the teammate gaps.
pub fn compute(archive: &Archive) -> Result<(BTreeMap<String, RaceResult>, Vec<HistGap>)> {
    let (mut results, mut gaps) = (BTreeMap::new(), Vec::new());
    for r in load(archive)? {
        let out = teammate_gaps(&r.laps, &r.stops, THRESHOLD);
        for (team, a, b, g) in &out.gaps {
            gaps.push(HistGap {
                event: r.event.clone(),
                season: r.season,
                round: r.round,
                team: team.clone(),
                driver_a: a.clone(),
                driver_b: b.clone(),
                gap_s: *g,
                gap_pct: g / out.base * 100.0,
                base_lap_s: out.base,
                condition: r.condition.clone(),
            });
        }
        results.insert(r.event, out);
    }
    Ok((results, gaps))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(d: &str, n: i64, ms: f64) -> HistLap {
        HistLap { driver: d.into(), team: Some("t".into()), lap: n, lap_ms: ms }
    }

    #[test]
    fn lap_times_parse_with_hours() {
        assert!((lap_ms(Some("1:23.456")) - 83456.0).abs() < 1e-6);
        assert!((lap_ms(Some("1:02:03.5")) - 3_723_500.0).abs() < 1e-6);
        assert!(lap_ms(None).is_nan());
    }

    #[test]
    fn stop_laps_and_the_lap_after_are_dropped_and_age_counts_from_the_stop() {
        let mut laps = Vec::new();
        for n in 1..=8 {
            laps.push(lap("a", n, 90_000.0));
            laps.push(lap("b", n, 95_000.0)); // 5 s a lap behind: always clear of car a
        }
        let mut stops = BTreeMap::new();
        stops.insert("a".to_string(), vec![4]);
        let k = kept_laps(&laps, &stops, THRESHOLD);
        let a: Vec<(i64, i64)> = k.iter().filter(|x| x.driver == "a").map(|x| (x.lap, x.age)).collect();
        assert_eq!(a, vec![(2, 2), (3, 3), (6, 2), (7, 3), (8, 4)]);
    }

    #[test]
    fn cars_crossing_at_the_same_time_are_both_in_traffic() {
        let mut laps = Vec::new();
        for n in 1..=6 {
            laps.push(lap("a", n, 90_000.0));
            laps.push(lap("b", n, 90_000.0)); // identical crossings every lap
            laps.push(lap("c", n, 99_000.0));
        }
        let k = kept_laps(&laps, &BTreeMap::new(), THRESHOLD);
        assert!(k.iter().all(|x| x.driver == "c"));
    }

    #[test]
    fn a_slow_field_lap_is_neutral() {
        let mut laps = Vec::new();
        for n in 1..=6 {
            let t = if n == 3 { 120_000.0 } else { 90_000.0 };
            laps.push(lap("a", n, t));
            laps.push(lap("b", n, t + 500.0));
        }
        assert_eq!(neutral_laps(&laps, THRESHOLD), BTreeSet::from([3]));
    }
}

// ---------- check export: intermediates and gaps (stops, neutral laps, kept laps, gaps) ----------
pub fn write_check(results: &BTreeMap<String, RaceResult>, gaps: &[HistGap], dir: &std::path::Path) -> Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut st = String::from("event,driver_id,stop_laps
");
    let mut ne = String::from("event,neutral_laps
");
    let mut ke = String::from("event,driver_id,team_id,lap,t,age
");
    for (ev, r) in results {
        for (d, v) in &r.stops {
            st += &format!("{ev},{d},{}
", v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("|"));
        }
        ne += &format!("{ev},{}
", r.neutral.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("|"));
        let mut k = r.kept.clone();
        k.sort_by(|a, b| (&a.driver, a.lap).cmp(&(&b.driver, b.lap)));
        for x in &k {
            ke += &format!("{ev},{},{},{},{:?},{}
", x.driver, x.team.clone().unwrap_or_default(), x.lap, x.t, x.age);
        }
    }
    std::fs::write(dir.join("stops.csv"), st)?;
    std::fs::write(dir.join("neutral.csv"), ne)?;
    std::fs::write(dir.join("kept.csv"), ke)?;
    let mut g = String::from("event,season,round,team,driver_a,driver_b,gap_s,gap_pct,base_lap_s,eligibility
");
    let mut gs = gaps.to_vec();
    gs.sort_by(|a, b| (&a.event, &a.team).cmp(&(&b.event, &b.team)));
    for x in &gs {
        g += &format!("{},{},{},{},{},{},{:?},{:?},{:?},{}
", x.event, x.season, x.round, x.team, x.driver_a, x.driver_b, x.gap_s, x.gap_pct,
                      x.base_lap_s, x.condition);
    }
    std::fs::write(dir.join("gaps.csv"), g)?;
    Ok(())
}

// ---------- pipeline output: `teammates.race_history`, one target per season 1996-2017 ----------
use crate::pipeline::fingerprint::{sha256, Inputs};
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use std::cell::OnceCell;

pub const CONDITIONS: &str = "race-conditions-1996-2017.csv";
pub const INPUT_TABLES: [&str; 4] = [
    "external/jolpica/tables/laps.parquet",
    "external/jolpica/tables/results.parquet",
    "external/f1db/tables/pit_stops.parquet",
    "external/f1db/tables/pit_stop_events.parquet",
];

pub struct TeammatesRaceHistory {
    out: OnceCell<Vec<HistGap>>,
}

impl TeammatesRaceHistory {
    pub fn new() -> Self {
        TeammatesRaceHistory { out: OnceCell::new() }
    }
}

impl Default for TeammatesRaceHistory {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatesRaceHistory {
    fn kind(&self) -> &'static str {
        "teammates.race_history"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: crossings in whole milliseconds; identical crossings are both traffic (owner-confirmed 2026-12-05)
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let archive = Archive::locate(Some(data.root()))?;
        let config = crate::teammates::qualifying::history_dir(&archive).join(CONDITIONS);
        let config_version = sha256(&std::fs::read(&config)?);
        let mut inputs = Inputs::new();
        for t in INPUT_TABLES {
            inputs.insert(t.into(), data.table(t)?);
        }
        inputs.insert("f1data/history/race-conditions-1996-2017".into(), config_version);
        Ok((1996..=2017).map(|s| Target { scope_key: s.to_string(), as_of_event: String::new(), inputs: inputs.clone() }).collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        if self.out.get().is_none() {
            let archive = Archive::locate(Some(data.root()))?;
            let _ = self.out.set(compute(&archive)?.1);
        }
        let season: i64 = target.scope_key.parse()?;
        for g in self.out.get().unwrap().iter().filter(|g| g.season == season) {
            tx.execute(
                "insert into analysis.teammate_race_history_gaps (output_id, event_key, season, round, team_id, driver_a, driver_b,
                     gap_s, gap_pct, base_lap_s, condition) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
                &[&output_id, &g.event, &(g.season as i32), &(g.round as i32), &g.team, &g.driver_a, &g.driver_b, &g.gap_s, &g.gap_pct,
                  &g.base_lap_s, &g.condition],
            )?;
        }
        Ok(())
    }
}
