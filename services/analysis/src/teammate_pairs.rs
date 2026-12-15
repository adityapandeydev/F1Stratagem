//! Teammate pairs, from the closest to the most one-sided: every two drivers with [`MIN_SESSIONS`] counted sessions together or more,
//! since 1996. Qualifying: dry Grand Prix qualifying. Race: dry races and races of undecided weather.
//!
//! A pair's gap: the mean over its sessions. Its variance: the scatter of one session's gap (around each pair's mean of the season,
//! within three seasons) over the sessions. The gap is pulled towards level by that uncertainty (normal prior, its variance from all
//! pairs), because the largest of many gaps is partly luck; 80 % range from the same figures. Most one-sided: the largest gap.
//! Closest: the smallest gap still possible (the gap plus its range), so a pair is not called close for lack of data.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::Result;
use postgres::Transaction;

use crate::champion_pace::MAX_PAIR_PCT;
use crate::fastest_drivers::SESSIONS;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills;

pub const MIN_SESSIONS: usize = 15;
/// Half the width of an 80 % range, in standard deviations.
const Z80: f64 = 1.281_551_565_544_6;

/// One session of two teammates.
#[derive(Debug, Clone)]
pub struct Gap {
    pub season: i64,
    pub team: String,
    pub a: String,
    pub b: String,
    /// b's gap to a, % of lap time.
    pub pct: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Pair {
    /// The quicker driver.
    pub a: String,
    pub b: String,
    pub first: i64,
    pub last: i64,
    pub main_season: i64,
    pub team: String,
    /// Every team they shared, in order.
    pub teams: Vec<String>,
    pub sessions: i32,
    /// Sessions in which the quicker driver was ahead.
    pub ahead: i32,
    pub gap: f64,
    pub lo: f64,
    pub hi: f64,
    pub one_sided: i32,
    pub closest: i32,
}

fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len() as f64
}

/// (season, team, the second driver's gap to the first)
type Meeting<'a> = (i64, &'a str, f64);

pub fn pairs(gaps: &[Gap]) -> Vec<Pair> {
    let mut by: BTreeMap<(String, String), Vec<Meeting>> = BTreeMap::new();
    for g in gaps.iter().filter(|g| g.pct.abs() < MAX_PAIR_PCT) {
        let (k, v) = if g.a <= g.b { ((g.a.clone(), g.b.clone()), g.pct) } else { ((g.b.clone(), g.a.clone()), -g.pct) };
        by.entry(k).or_default().push((g.season, &g.team, v));
    }
    // per season: squared scatter around the pairs' means, and its degrees of freedom
    let mut scatter: BTreeMap<i64, (f64, f64)> = BTreeMap::new();
    for v in by.values() {
        let mut years: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
        for x in v {
            years.entry(x.0).or_default().push(x.2);
        }
        for (s, x) in years.iter().filter(|x| x.1.len() > 1) {
            let (m, e) = (mean(x), scatter.entry(*s).or_default());
            e.0 += x.iter().map(|g| (g - m).powi(2)).sum::<f64>();
            e.1 += x.len() as f64 - 1.0;
        }
    }
    let var = |s: i64| {
        let (ss, df) = scatter.range(s - 3..=s + 3).fold((0.0, 0.0), |t, (_, x)| (t.0 + x.0, t.1 + x.1));
        if df > 0.0 { ss / df } else { 0.0 }
    };
    // with the mean gap and its variance
    let known: Vec<(&(String, String), &Vec<Meeting>, f64, f64)> = by
        .iter()
        .filter(|(_, v)| v.len() >= MIN_SESSIONS)
        .map(|(k, v)| {
            let n = v.len() as f64;
            (k, v, v.iter().map(|x| x.2).sum::<f64>() / n, v.iter().map(|x| var(x.0)).sum::<f64>() / n / n)
        })
        .collect();
    if known.is_empty() {
        return vec![];
    }
    let spread = mean(&known.iter().map(|x| x.2 * x.2 - x.3).collect::<Vec<_>>()).max(0.005);
    let mut out: Vec<Pair> = known
        .into_iter()
        .map(|((a, b), v, m, var)| {
            let (gap, sd) = (m * spread / (spread + var), (spread * var / (spread + var)).sqrt());
            let quicker = gap >= 0.0;
            let mut seasons: BTreeMap<(i64, &str), usize> = BTreeMap::new();
            let mut teams: Vec<String> = Vec::new();
            for x in v {
                *seasons.entry((x.0, x.1)).or_default() += 1;
                if !teams.iter().any(|t| t == x.1) {
                    teams.push(x.1.to_string());
                }
            }
            let main = seasons.iter().max_by_key(|x| (*x.1, x.0 .0)).unwrap().0;
            let (a, b) = if quicker { (a, b) } else { (b, a) };
            Pair {
                a: a.clone(), b: b.clone(), first: v.iter().map(|x| x.0).min().unwrap(), last: v.iter().map(|x| x.0).max().unwrap(),
                main_season: main.0, team: main.1.to_string(), teams, sessions: v.len() as i32,
                ahead: v.iter().filter(|x| if quicker { x.2 > 0.0 } else { x.2 < 0.0 }).count() as i32,
                gap: gap.abs(), lo: gap.abs() - Z80 * sd, hi: gap.abs() + Z80 * sd, one_sided: 0, closest: 0,
            }
        })
        .collect();
    out.sort_by(|x, y| x.hi.total_cmp(&y.hi));
    for (i, p) in out.iter_mut().enumerate() {
        p.closest = i as i32 + 1;
    }
    out.sort_by(|x, y| y.gap.total_cmp(&x.gap));
    for (i, p) in out.iter_mut().enumerate() {
        p.one_sided = i as i32 + 1;
    }
    out
}

pub struct TeammatePairs {
    up: OnceCell<BTreeMap<String, String>>,
}

const UP: &str = "teammates.unified";

impl TeammatePairs {
    pub fn new() -> Self {
        TeammatePairs { up: OnceCell::new() }
    }
}

impl Default for TeammatePairs {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatePairs {
    fn kind(&self) -> &'static str {
        "teammates.pairs"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        if self.up.get().is_none() {
            let p = crate::teammates::unified::TeammatesUnified::new();
            let _ = self.up.set(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect());
        }
        let up = self.up.get().unwrap();
        let Some(latest) = data.sessions.values().filter(|s| s.session_type == "R" && !is_sealed(&s.event_key)).map(|s| s.event_key.clone()).max() else {
            return Ok(vec![]);
        };
        let inputs: Inputs = up.iter().map(|(s, f)| (format!("{UP}/{s}"), f.clone())).collect();
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, _: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let fps: BTreeMap<String, String> =
            target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(UP)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
        let ids: Vec<i64> = crate::champions::output_ids(tx, UP, &fps)?.into_values().collect();
        for (session, which) in SESSIONS.iter().zip(["session in ('qualifying', 'qualifying_1') and fit_condition = 'dry'",
                                                     "session = 'race' and fit_condition in ('dry', 'uncertain')"]) {
            let gaps: Vec<Gap> = tx
                .query(&format!("select event_key, season, team_id, driver_a, driver_b, gap_pct from analysis.teammate_gaps where output_id = any($1) and {}
                                 and {which} order by {}", skills::GAP_FILTER, skills::GAP_ORDER), &[&ids])?
                .iter()
                .filter(|r| !is_sealed(r.get(0)))
                .map(|r| Gap { season: r.get::<_, i32>(1) as i64, team: r.get(2), a: r.get(3), b: r.get(4), pct: r.get(5) })
                .collect();
            for p in pairs(&gaps) {
                tx.execute(
                    "insert into analysis.teammate_pairs (output_id, session, driver_a, driver_b, first_season, last_season, main_season, team_id, teams, sessions,
                         ahead, gap_pct, gap_lo, gap_hi, one_sided_rank, closest_rank) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
                    &[&out_id, session, &p.a, &p.b, &(p.first as i32), &(p.last as i32), &(p.main_season as i32), &p.team, &p.teams, &p.sessions, &p.ahead,
                      &p.gap, &p.lo, &p.hi, &p.one_sided, &p.closest],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(a: &str, b: &str, n: i64, gap: f64, noise: f64) -> Vec<Gap> {
        (0..n)
            .map(|i| Gap { season: 2010 + i / 10, team: if i < 10 { "x" } else { "y" }.into(), a: a.into(), b: b.into(),
                           pct: gap + if i % 2 == 0 { noise } else { -noise } })
            .collect()
    }

    #[test]
    fn pairs_are_ordered_both_ways_with_the_quicker_driver_first() {
        let p = pairs(&[run("a", "b", 20, -0.5, 0.1), run("c", "d", 40, 0.0, 0.1), run("e", "f", 16, 0.0, 0.1), run("g", "h", 14, 2.0, 0.1)].concat());
        assert_eq!(p.len(), 3, "14 sessions are too few");
        assert_eq!((p[0].a.as_str(), p[0].b.as_str(), p[0].ahead, p[0].sessions), ("b", "a", 20, 20));
        assert!(p[0].gap < 0.5 && p[0].gap > 0.49, "pulled towards level: {}", p[0].gap);
        let of = |d: &str| p.iter().find(|x| x.a == d || x.b == d).unwrap();
        assert!(of("c").closest == 1 && of("e").closest == 2, "the same gap, but more sessions: surer to be close");
        assert_eq!((p[0].main_season, p[0].team.as_str(), p[0].teams.as_slice()), (2011, "y", ["x".to_string(), "y".to_string()].as_slice()));
    }
}
