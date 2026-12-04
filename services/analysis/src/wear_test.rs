//! Tests behind historical tyre wear (`analysis wear-test`). Every fit here is the
//! production fit ([`pace::race_pace_with_wear`]) and every lookup the production lookup
//! ([`WearHistory`]), so a test measures exactly what is published.
//!
//! On races that measured their own wear and could borrow every kept compound from an
//! earlier race on the same layout, the team gaps from borrowed wear are compared with the
//! race's own gaps, next to the gaps without a wear term:
//! - strict: every compound borrowed from the earlier race (the adopted rule);
//! - for each compound X in turn, pretending X has no earlier race: A leaves X's laps out
//!   (only when X holds at most 10 % of the kept laps), B estimates X's wear from the
//!   other compounds and the typical differences between tyres (the relation rule).

use std::collections::{BTreeMap, HashMap};

use anyhow::Result;
use serde::Serialize;

use crate::archive::Archive;
use crate::pace::{self, HistoricalWear, RacePace, Recipe};
use crate::tyre_history::{self, WearHistory};

const RESAMPLES: usize = 100;
/// A compound may be left out (A) when it holds at most this share of the kept laps.
pub const MAX_DROPPED_SHARE: f64 = 0.10;

type Gaps = Vec<(String, f64)>;

fn gaps(p: Option<RacePace>) -> Option<Gaps> {
    p.map(|p| p.teams.into_iter().map(|t| (t.team, t.gap_pct)).collect())
}

#[derive(Debug, Clone, Serialize)]
pub struct Case {
    pub event_key: String,
    /// The compound pretended to have no earlier race (none for the strict test).
    pub missing: Option<String>,
    pub share_of_laps: Option<f64>,
    pub test: Gaps,
    /// Every team of the race's own measurement is in `test`.
    pub all_teams: bool,
    pub estimated_rate: Option<f64>,
    pub own_rate: Option<f64>,
    pub own: Vec<(String, f64, Option<[f64; 2]>)>,
    pub no_wear: Gaps,
}

#[derive(Debug, Clone, Serialize)]
pub struct Summary {
    pub cases: usize,
    pub races: usize,
    /// Cases left out because a team of the race's own measurement is not in the test fit
    /// (compared by team name, not by count).
    pub cases_missing_a_team: usize,
    pub team_gaps: usize,
    /// Share of the scored team gaps whose own measurement has an 80 % interval.
    pub interval_available: Option<f64>,
    pub median_abs_pct: Option<f64>,
    pub p90_abs_pct: Option<f64>,
    pub no_wear_median_abs_pct: Option<f64>,
    pub inside_own_interval: Option<f64>,
    pub no_wear_inside_own_interval: Option<f64>,
    pub pair_order_agreement: Option<f64>,
    pub no_wear_pair_order_agreement: Option<f64>,
    /// Estimated (or borrowed) rate vs the race's own, s per lap: median, 90th percentile.
    pub rate_abs_diff_s: [Option<f64>; 2],
    /// The pass marks set before the test (closer to own than no wear, at least 80 % inside
    /// the own interval, at least 90 % of pairs in order); `None` when a score is unavailable.
    pub passes: Option<bool>,
}

/// The pre-set pass marks; unavailable when any score cannot be measured.
fn passes(median: Option<f64>, no_wear: Option<f64>, inside: Option<f64>, order: Option<f64>) -> Option<bool> {
    let (median, no_wear, inside, order) = (median?, no_wear?, inside?, order?);
    Some(median < no_wear && inside >= 0.80 && order >= 0.90)
}

#[derive(Debug, Clone, Serialize)]
pub struct RealRace {
    pub event_key: String,
    pub historical_wear: Option<Vec<HistoricalWear>>,
    pub why_not: Option<String>,
    pub gaps: Gaps,
    pub no_wear: Gaps,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub strict: Option<Summary>,
    pub dropped: Option<Summary>,
    pub related: Option<Summary>,
    /// A and B on exactly the same cases and teams.
    pub dropped_matched: Option<Summary>,
    pub related_matched: Option<Summary>,
    pub real: Vec<RealRace>,
    pub strict_cases: Vec<Case>,
    pub dropped_cases: Vec<Case>,
    pub related_cases: Vec<Case>,
}

fn refs(v: &[Case]) -> Vec<&Case> {
    v.iter().collect()
}

/// A quantile; `None` when there is nothing to measure.
fn q(sorted: &[f64], p: f64) -> Option<f64> {
    (!sorted.is_empty()).then(|| sorted[((sorted.len() - 1) as f64 * p).round() as usize])
}

/// A share; `None` when nothing could be scored.
fn share(part: usize, whole: usize) -> Option<f64> {
    (whole > 0).then(|| part as f64 / whole as f64)
}

/// Scores the cases in which every team of the race's own measurement is in the test fit;
/// `only` limits each case to those teams (for comparisons on the same teams).
pub fn summarise(all: &[&Case], only: Option<&dyn Fn(&Case) -> Vec<String>>) -> Option<Summary> {
    let cases: Vec<&Case> = all.iter().copied().filter(|c| c.all_teams).collect();
    if cases.is_empty() {
        return None;
    }
    let (mut d, mut dn, mut inside, mut inside_n, mut n) = (vec![], vec![], 0usize, 0usize, 0usize);
    let mut with_interval = 0usize;
    let (mut agree, mut agree_n, mut pairs) = (0usize, 0usize, 0usize);
    for c in &cases {
        let keep: Option<Vec<String>> = only.map(|f| f(c));
        let test: HashMap<&str, f64> = c.test.iter().map(|(t, p)| (t.as_str(), *p)).collect();
        let nw: HashMap<&str, f64> = c.no_wear.iter().map(|(t, p)| (t.as_str(), *p)).collect();
        let rows: Vec<(f64, f64, f64, Option<[f64; 2]>)> = c
            .own
            .iter()
            .filter(|(t, _, _)| keep.as_ref().is_none_or(|k| k.contains(t)))
            .filter_map(|(t, own, i)| Some((*own, *test.get(t.as_str())?, *nw.get(t.as_str())?, *i)))
            .collect();
        for (own, t, w, i) in &rows {
            n += 1;
            d.push((t - own).abs());
            dn.push((w - own).abs());
            if let Some([lo, hi]) = i {
                with_interval += 1;
                inside += usize::from(t >= lo && t <= hi);
                inside_n += usize::from(w >= lo && w <= hi);
            }
        }
        for a in 0..rows.len() {
            for b in a + 1..rows.len() {
                let own = rows[a].0 - rows[b].0;
                if own == 0.0 {
                    continue;
                }
                pairs += 1;
                agree += usize::from(own.signum() == (rows[a].1 - rows[b].1).signum());
                agree_n += usize::from(own.signum() == (rows[a].2 - rows[b].2).signum());
            }
        }
    }
    let mut rd: Vec<f64> = cases.iter().filter_map(|c| Some((c.estimated_rate? - c.own_rate?).abs())).collect();
    for v in [&mut d, &mut dn, &mut rd] {
        v.sort_by(|a, b| a.total_cmp(b));
    }
    let races: std::collections::BTreeSet<&str> = cases.iter().map(|c| c.event_key.as_str()).collect();
    let pass = passes(q(&d, 0.5), q(&dn, 0.5), share(inside, with_interval), share(agree, pairs));
    Some(Summary {
        passes: pass,
        cases: cases.len(),
        races: races.len(),
        cases_missing_a_team: all.iter().filter(|c| !c.all_teams).count(),
        team_gaps: n,
        interval_available: share(with_interval, n),
        median_abs_pct: q(&d, 0.5),
        p90_abs_pct: q(&d, 0.9),
        no_wear_median_abs_pct: q(&dn, 0.5),
        inside_own_interval: share(inside, with_interval),
        no_wear_inside_own_interval: share(inside_n, with_interval),
        pair_order_agreement: share(agree, pairs),
        no_wear_pair_order_agreement: share(agree_n, pairs),
        rate_abs_diff_s: [q(&rd, 0.5), q(&rd, 0.9)],
    })
}

pub fn run(archive: &Archive, seasons: std::ops::RangeInclusive<i64>) -> Result<Report> {
    let recipe = Recipe::standard();
    let history = WearHistory::build(archive, &recipe)?;
    let (mut strict_cases, mut dropped_cases, mut related_cases, mut real) = (vec![], vec![], vec![], vec![]);
    for season in seasons {
        for event in archive.season_events(season)? {
            if crate::pipeline::is_sealed(&event) {
                continue;
            }
            let Some(session) = archive.session_of_type(&event, "R")? else { continue };
            let Ok(laps) = archive.laps(&session.session_id) else { continue };
            let Some(w) = pace::race_wear(&laps, &recipe) else { continue };
            let seed = pace::seed_for(&session.session_id);
            let zeros: Vec<HistoricalWear> = w
                .compounds
                .iter()
                .map(|c| HistoricalWear { compound: c.clone(), spec: String::new(), rate: 0.0, from_event: None, related_to: None, related_races: None })
                .collect();
            let no_wear = gaps(pace::race_pace_with_wear(&laps, &recipe, 0, seed, &zeros)).unwrap_or_default();
            if !w.tyre_corrected {
                let (p, why) = tyre_history::race_pace(&laps, &recipe, 0, seed, &event, Some(&history));
                let historical_wear = p.as_ref().and_then(|p| p.historical_wear.clone());
                real.push(RealRace { event_key: event.clone(), historical_wear, why_not: why, gaps: gaps(p).unwrap_or_default(), no_wear });
                continue;
            }
            // strict borrowing for every kept compound
            let specs: Option<BTreeMap<String, String>> =
                w.compounds.iter().map(|c| Some((c.clone(), history.spec(&event, c)?))).collect();
            let Some(specs) = specs else { continue };
            let strict: Option<BTreeMap<String, (String, f64)>> = specs
                .iter()
                .map(|(c, s)| history.earlier(&event, s).map(|(from, r)| (c.clone(), (from.to_string(), r))))
                .collect();
            let Some(strict) = strict else { continue };
            let Some(own) = pace::race_pace(&laps, &recipe, RESAMPLES, seed) else { continue };
            let own_rows: Vec<(String, f64, Option<[f64; 2]>)> =
                own.teams.iter().map(|t| (t.team.clone(), t.gap_pct, t.interval_pct)).collect();
            let wear_of = |c: &str, rate: f64| HistoricalWear {
                compound: c.to_string(),
                spec: specs[c].clone(),
                rate,
                from_event: None,
                related_to: None,
                related_races: None,
            };
            let case = |missing: Option<&String>, share: Option<f64>, test: Gaps, est: Option<f64>| Case {
                event_key: event.clone(),
                missing: missing.cloned(),
                share_of_laps: share,
                all_teams: own_rows.iter().all(|(t, _, _)| test.iter().any(|(u, _)| u == t)),
                test,
                estimated_rate: est,
                own_rate: missing.and_then(|m| w.wear.get(m).copied()),
                own: own_rows.clone(),
                no_wear: no_wear.clone(),
            };
            let all: Vec<HistoricalWear> = strict.iter().map(|(c, (_, r))| wear_of(c, *r)).collect();
            if let Some(g) = gaps(pace::race_pace_with_wear(&laps, &recipe, 0, seed, &all)) {
                strict_cases.push(case(None, None, g, None));
            }
            let total: usize = w.laps.values().sum();
            for x in strict.keys() {
                let others: Vec<HistoricalWear> = strict.iter().filter(|(c, _)| *c != x).map(|(c, (_, r))| wear_of(c, *r)).collect();
                let share = w.laps[x] as f64 / total as f64;
                if share <= MAX_DROPPED_SHARE {
                    if let Some(g) = gaps(pace::race_pace_dropping(&laps, &recipe, 0, seed, &others)) {
                        dropped_cases.push(case(Some(x), Some(share), g, None));
                    }
                }
                let by_spec: BTreeMap<String, f64> = others.iter().map(|h| (h.spec.clone(), h.rate)).collect();
                if let Some((rate, _, _)) = history.related(&event, &specs[x], &by_spec) {
                    let mut with = others.clone();
                    with.push(wear_of(x, rate));
                    if let Some(g) = gaps(pace::race_pace_with_wear(&laps, &recipe, 0, seed, &with)) {
                        related_cases.push(case(Some(x), Some(share), g, Some(rate)));
                    }
                }
            }
        }
    }
    // A and B on the same cases (both eligible: every team still compared) and the same teams
    let pair = |r: &Case| dropped_cases.iter().find(|d| d.all_teams && d.event_key == r.event_key && d.missing == r.missing);
    let matched_b: Vec<&Case> = related_cases.iter().filter(|r| r.all_teams && pair(r).is_some()).collect();
    let matched_a: Vec<&Case> = matched_b.iter().map(|r| pair(r).unwrap()).collect();
    let common = |c: &Case| -> Vec<String> {
        let other: Vec<&Case> = if c.estimated_rate.is_some() {
            pair(c).into_iter().collect()
        } else {
            related_cases.iter().filter(|r| r.event_key == c.event_key && r.missing == c.missing).collect()
        };
        c.test.iter().map(|(t, _)| t.clone()).filter(|t| other.iter().all(|o| o.test.iter().any(|(u, _)| u == t))).collect()
    };
    Ok(Report {
        strict: summarise(&refs(&strict_cases), None),
        dropped: summarise(&refs(&dropped_cases), None),
        related: summarise(&refs(&related_cases), None),
        dropped_matched: summarise(&matched_a, Some(&common)),
        related_matched: summarise(&matched_b, Some(&common)),
        real,
        strict_cases,
        dropped_cases,
        related_cases,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn case(own: &[(&str, f64, Option<[f64; 2]>)], test: &[(&str, f64)], all_teams: bool) -> Case {
        Case {
            event_key: "2024-01".into(),
            missing: None,
            share_of_laps: None,
            test: test.iter().map(|(t, p)| (t.to_string(), *p)).collect(),
            all_teams,
            estimated_rate: None,
            own_rate: None,
            own: own.iter().map(|(t, p, i)| (t.to_string(), *p, *i)).collect(),
            no_wear: test.iter().map(|(t, p)| (t.to_string(), *p)).collect(),
        }
    }

    #[test]
    fn a_case_that_swaps_a_team_is_left_out_and_missing_intervals_are_not_misses() {
        let lost = case(&[("X", 0.0, None), ("Y", 1.0, None)], &[("X", 0.0), ("Z", 1.0)], false);
        let kept = case(&[("X", 0.0, Some([0.0, 0.0])), ("Y", 1.0, None)], &[("X", 0.0), ("Y", 1.2)], true);
        let s = summarise(&[&lost, &kept], None).unwrap();
        assert_eq!((s.cases, s.cases_missing_a_team, s.team_gaps), (1, 1, 2));
        assert_eq!(s.interval_available, Some(0.5));
        assert_eq!(s.inside_own_interval, Some(1.0), "the team without an interval is not scored as a miss");
        // nothing to score: unavailable, not a number
        let alone = case(&[("X", 0.0, None)], &[("X", 0.0)], true);
        let s = summarise(&[&alone], None).unwrap();
        assert_eq!((s.inside_own_interval, s.pair_order_agreement), (None, None));
        assert_eq!(s.rate_abs_diff_s, [None, None]);
        assert_eq!(s.passes, None, "no pass without a measurable score");
    }
}
