//! Test harness (champions unification, section 1): the 1996-2017 times-only race method applied to 2018 on races, against
//! the published team race pace of the same races. The 2018 on laps are reduced to what the old seasons record (lap number, lap
//! time, the lap of each stop); each driver's term comes from the times-only fit; a team's figure is its quicker driver's
//! term, as % of the race's median kept lap behind the quickest team. Prints per-race and per-season agreement.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::Result;
use postgres::GenericClient;

use crate::teammates::race_history::{driver_terms, HistLap, THRESHOLD};

/// Team figures of one race (team -> % behind the quickest team) from the times-only fit.
pub fn times_only_teams(laps: &[HistLap], stops: &BTreeMap<String, Vec<i64>>) -> Option<BTreeMap<String, f64>> {
    let (terms, base) = driver_terms(laps, stops, THRESHOLD)?;
    let mut team: BTreeMap<String, f64> = BTreeMap::new();
    for (_, (t, v)) in terms {
        let Some(t) = t else { continue };
        let e = team.entry(t).or_insert(f64::INFINITY);
        *e = e.min(v);
    }
    let best = team.values().copied().fold(f64::INFINITY, f64::min);
    Some(team.into_iter().map(|(t, v)| (t, (v - best) / base * 100.0)).collect())
}

fn spearman(a: &[f64], b: &[f64]) -> f64 {
    let rank = |v: &[f64]| -> Vec<f64> {
        let mut i: Vec<usize> = (0..v.len()).collect();
        i.sort_by(|x, y| v[*x].total_cmp(&v[*y]));
        let mut r = vec![0.0; v.len()];
        for (k, &j) in i.iter().enumerate() {
            r[j] = k as f64;
        }
        r
    };
    let (ra, rb) = (rank(a), rank(b));
    let n = a.len() as f64;
    let m = (n - 1.0) / 2.0;
    let cov: f64 = ra.iter().zip(&rb).map(|(x, y)| (x - m) * (y - m)).sum();
    let var: f64 = ra.iter().map(|x| (x - m).powi(2)).sum();
    cov / var
}

fn median(v: &mut [f64]) -> f64 {
    crate::pace::median(v)
}

/// Rebased on the quickest team present in both.
fn rebase(m: &BTreeMap<String, f64>, common: &BTreeSet<String>) -> BTreeMap<String, f64> {
    let base = common.iter().map(|t| m[t]).fold(f64::INFINITY, f64::min);
    common.iter().map(|t| (t.clone(), m[t] - base)).collect()
}

pub fn run<C: GenericClient>(c: &mut C, seasons: &[i32]) -> Result<()> {
    let mut per_season: BTreeMap<i32, (Vec<f64>, Vec<f64>, BTreeMap<String, (Vec<f64>, Vec<f64>)>, usize, usize)> = BTreeMap::new();
    println!("event    teams  mean|diff|%  max|diff|%  rank corr  same quickest");
    for &season in seasons {
        let events: Vec<String> = c
            .query("select distinct event_key from analysis.race_pace_teams_current where season = $1 order by 1", &[&season])?
            .iter().map(|r| r.get(0)).collect();
        for ev in events {
            let mut laps = Vec::new();
            let mut stops: BTreeMap<String, Vec<i64>> = BTreeMap::new();
            for r in c.query("select driver_id, team_id, lap_number, lap_time_s, pit_in from analysis.laps_current
                              where event_key = $1 and session = 'race' and driver_id is not null order by driver_id, lap_number", &[&ev])? {
                let (d, t, lap, s, pit): (String, Option<String>, i32, Option<f64>, bool) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
                laps.push(HistLap { driver: d.clone(), team: t, lap: lap as i64, lap_ms: s.map_or(f64::NAN, |x| (x * 1000.0).round()) });
                if pit {
                    stops.entry(d).or_default().push(lap as i64);
                }
            }
            let e = per_season.entry(season).or_default();
            e.4 += 1;
            // the old method leaves out races with no recorded stop
            if stops.is_empty() {
                continue;
            }
            let Some(old) = times_only_teams(&laps, &stops) else { continue };
            let rich: BTreeMap<String, f64> = c
                .query("select team_id, gap_pct from analysis.race_pace_teams_current where event_key = $1 and team_id is not null", &[&ev])?
                .iter().map(|r| (r.get(0), r.get(1))).collect();
            let common: BTreeSet<String> = old.keys().filter(|t| rich.contains_key(*t)).cloned().collect();
            if common.len() < 4 {
                continue;
            }
            let (o, r) = (rebase(&old, &common), rebase(&rich, &common));
            let d: Vec<f64> = common.iter().map(|t| (o[t] - r[t]).abs()).collect();
            let (ov, rv): (Vec<f64>, Vec<f64>) = common.iter().map(|t| (o[t], r[t])).unzip();
            let rho = spearman(&ov, &rv);
            let q = |m: &BTreeMap<String, f64>| m.iter().min_by(|a, b| a.1.total_cmp(b.1)).map(|x| x.0.clone());
            let same = q(&o) == q(&r);
            println!("{ev}  {:>5}  {:>11.3}  {:>10.3}  {:>9.2}  {}", common.len(), d.iter().sum::<f64>() / d.len() as f64,
                     d.iter().copied().fold(0.0, f64::max), rho, if same { "yes" } else { "NO" });
            e.0.push(d.iter().sum::<f64>() / d.len() as f64);
            e.1.push(rho);
            e.3 += 1;
            for t in &common {
                let x = e.2.entry(t.clone()).or_default();
                x.0.push(o[t]);
                x.1.push(r[t]);
            }
        }
    }
    println!("\nseason  races used/with rich pace  mean per-race |diff| %  median rank corr");
    for (s, (d, rho, _, used, all)) in &per_season {
        let mut r = rho.clone();
        println!("{s}    {used:>3} / {all:<3}                  {:>6.3}                 {:>5.2}", d.iter().sum::<f64>() / d.len().max(1) as f64, median(&mut r));
    }
    println!("\nseason medians (% behind the quickest team), times-only vs rich");
    for (s, (_, _, teams, _, _)) in &per_season {
        let mut rows: Vec<(String, f64, f64, usize)> = teams.iter().map(|(t, (o, r))| (t.clone(), median(&mut o.clone()), median(&mut r.clone()), o.len())).collect();
        let (bo, br) = (rows.iter().map(|x| x.1).fold(f64::INFINITY, f64::min), rows.iter().map(|x| x.2).fold(f64::INFINITY, f64::min));
        rows.sort_by(|a, b| a.2.total_cmp(&b.2));
        let (ov, rv): (Vec<f64>, Vec<f64>) = rows.iter().map(|x| (x.1, x.2)).unzip();
        println!("{s}: rank corr {:.2}", spearman(&ov, &rv));
        for (t, o, r, n) in rows {
            println!("   {t:<16} times-only {:>6.2}   rich {:>6.2}   diff {:>+6.2}   races {n}", o - bo, r - br, (o - bo) - (r - br));
        }
    }
    Ok(())
}

/// Whether the times-only method, as the code now stands, gives exactly the stored 1996-2017 race teammate gaps.
pub fn history_identity<C: GenericClient>(c: &mut C, archive: &crate::archive::Archive) -> Result<()> {
    let (_, gaps) = crate::teammates::race_history::compute(archive)?;
    let stored: BTreeMap<(String, String, String), f64> = c
        .query("select g.event_key, g.driver_a, g.driver_b, g.gap_s from analysis.teammate_race_history_gaps g
                join analysis.outputs o on o.id = g.output_id and o.current", &[])?
        .iter().map(|r| ((r.get(0), r.get(1), r.get(2)), r.get(3))).collect();
    let mut same = 0;
    let mut differ = Vec::new();
    for g in &gaps {
        match stored.get(&(g.event.clone(), g.driver_a.clone(), g.driver_b.clone())) {
            Some(s) if s.to_bits() == g.gap_s.to_bits() => same += 1,
            other => differ.push(format!("{} {} {}: now {} stored {:?}", g.event, g.driver_a, g.driver_b, g.gap_s, other)),
        }
    }
    println!("recomputed {} gaps, stored {}: {} bit-identical, {} differ", gaps.len(), stored.len(), same, differ.len());
    for d in differ.iter().take(10) {
        println!("  {d}");
    }
    Ok(())
}
