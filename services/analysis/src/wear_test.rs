//! Test of a historical tyre-wear term (not adopted; for the owner's decision).
//!
//! Some races cannot measure tyre wear because nearly every car changed tyres on the
//! same lap: tyre age then moves in step with the lap number. The idea under test: give
//! such a race the wear its tyre compounds showed at the most recent earlier race on the
//! same track layout, matched by Pirelli compound (not by the soft/medium/hard label).
//!
//! The test borrows wear for races that DID measure their own, and compares the team
//! gaps from borrowed wear with the race's own gaps, next to the gaps of the current
//! fallback (no wear term). Intermediate and wet tyres are never borrowed.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use anyhow::{Context, Result};
use serde::Serialize;

use crate::archive::Archive;
use crate::pace::{self, Recipe};

const RESAMPLES: usize = 100;

/// Pirelli compound behind each soft/medium/hard label, per event (2018-2024).
fn compound_table(path: &Path) -> Result<HashMap<String, [String; 3]>> {
    let text = std::fs::read_to_string(path).with_context(|| path.display().to_string())?;
    let mut out = HashMap::new();
    for line in text.lines().skip(1) {
        let f: Vec<&str> = line.trim_end_matches('\r').split(',').collect();
        if f.len() >= 7 {
            out.insert(f[0].to_string(), [f[4].to_string(), f[5].to_string(), f[6].to_string()]);
        }
    }
    Ok(out)
}

/// The tyre specification a label stands for at an event: one key per physical tyre.
/// 2018 names are compounds themselves; 2019-21 C1-C5 are the 13-inch tyres; from 2022
/// the 18-inch tyres, where the 2022 C1 became the 2023 C0 and 2023 brought a new C1.
fn spec(season: i64, event: &str, label: &str, table: &HashMap<String, [String; 3]>) -> Option<String> {
    let label = label.to_ascii_uppercase();
    if season == 2018 {
        return matches!(label.as_str(), "HYPERSOFT" | "ULTRASOFT" | "SUPERSOFT" | "SOFT" | "MEDIUM" | "HARD" | "SUPERHARD")
            .then(|| format!("2018:{label}"));
    }
    let i = match label.as_str() {
        "HARD" => 0,
        "MEDIUM" => 1,
        "SOFT" => 2,
        _ => return None,
    };
    let c = table.get(event)?[i].to_ascii_uppercase();
    Some(match season {
        2019..=2021 => format!("13in:{c}"),
        2022 if c == "C1" => "18in:C1-2022".to_string(),
        _ if c == "C0" => "18in:C1-2022".to_string(),
        2023.. if c == "C1" => "18in:C1-2023".to_string(),
        _ => format!("18in:{c}"),
    })
}

fn layouts(path: &Path) -> Result<HashMap<String, String>> {
    let text = std::fs::read_to_string(path).with_context(|| path.display().to_string())?;
    Ok(text
        .lines()
        .skip(1)
        .filter_map(|l| {
            let f: Vec<&str> = l.split(',').collect();
            (f.len() > 3).then(|| (f[0].to_string(), f[3].to_string()))
        })
        .collect())
}

#[derive(Debug, Clone, Serialize)]
pub struct TeamRow {
    pub team: String,
    pub own_pct: Option<f64>,
    pub own_interval_pct: Option<[f64; 2]>,
    pub borrowed_pct: Option<f64>,
    pub no_wear_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Borrowed {
    pub compound: String,
    pub spec: String,
    pub from_event: String,
    pub rate: f64,
    /// The race's own rate, when it measured one.
    pub own_rate: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RaceRow {
    pub event_key: String,
    pub layout: String,
    pub tyre_corrected: bool,
    pub compounds: Vec<String>,
    /// Why no borrowed figure, if none.
    pub not_borrowed: Option<String>,
    pub borrowed: Vec<Borrowed>,
    pub teams: Vec<TeamRow>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Summary {
    pub races: usize,
    pub team_gaps: usize,
    pub borrowed_median_abs_pct: f64,
    pub borrowed_p90_abs_pct: f64,
    pub no_wear_median_abs_pct: f64,
    pub no_wear_p90_abs_pct: f64,
    pub borrowed_inside_own_interval: f64,
    pub no_wear_inside_own_interval: f64,
    pub borrowed_pair_order_agreement: f64,
    pub no_wear_pair_order_agreement: f64,
    pub rate_median_abs_diff_s: f64,
    pub rates_compared: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub races: Vec<RaceRow>,
    /// Races that measured their own wear and could also borrow it: the test set.
    pub substitution: Option<Summary>,
}

fn pct(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    sorted[((sorted.len() - 1) as f64 * q).round() as usize]
}

pub fn run(archive: &Archive, seasons: std::ops::RangeInclusive<i64>, compounds_csv: &Path) -> Result<Report> {
    let table = compound_table(compounds_csv)?;
    let layout = layouts(&archive.root().join("track-layouts/events.csv"))?;
    let recipe = Recipe::standard();
    // (layout, spec) -> (event, rate) of earlier races, in order
    let mut history: HashMap<(String, String), Vec<(String, f64)>> = HashMap::new();
    let mut races = vec![];
    for season in seasons {
        for event in archive.season_events(season)? {
            if crate::pipeline::is_sealed(&event) {
                continue;
            }
            let Some(session) = archive.session_of_type(&event, "R")? else { continue };
            let Ok(laps) = archive.laps(&session.session_id) else { continue };
            let Some(own) = pace::race_pace(&laps, &recipe, RESAMPLES, pace::seed_for(&session.session_id)) else { continue };
            let Some(w) = pace::race_wear(&laps, &recipe) else { continue };
            let lay = layout.get(&event).cloned().unwrap_or_default();
            let mut borrowed = vec![];
            let mut missing = vec![];
            for c in &w.compounds {
                match spec(season, &event, c, &table) {
                    None => missing.push(format!("{c}: no dry compound specification")),
                    Some(sp) => match history.get(&(lay.clone(), sp.clone())).and_then(|h| h.last()) {
                        None => missing.push(format!("{c} ({sp}): no earlier race on this layout")),
                        Some((from, rate)) => borrowed.push(Borrowed {
                            compound: c.clone(),
                            spec: sp,
                            from_event: from.clone(),
                            rate: *rate,
                            own_rate: w.wear.get(c).copied(),
                        }),
                    },
                }
            }
            let rates: BTreeMap<String, f64> = borrowed.iter().map(|b| (b.compound.clone(), b.rate)).collect();
            let with_borrowed = if missing.is_empty() { pace::team_gaps_with_wear(&laps, &recipe, &rates) } else { None };
            let zeros: BTreeMap<String, f64> = w.compounds.iter().map(|c| (c.clone(), 0.0)).collect();
            let no_wear = pace::team_gaps_with_wear(&laps, &recipe, &zeros);
            let find = |v: &Option<Vec<(String, f64, f64)>>, team: &str| {
                v.as_ref().and_then(|v| v.iter().find(|t| t.0 == team).map(|t| t.1))
            };
            let mut names: BTreeSet<String> = own.teams.iter().map(|t| t.team.clone()).collect();
            for v in [&with_borrowed, &no_wear].into_iter().flatten() {
                names.extend(v.iter().map(|t| t.0.clone()));
            }
            let teams = names
                .into_iter()
                .map(|team| {
                    let o = own.teams.iter().find(|t| t.team == team);
                    TeamRow {
                        own_pct: o.map(|t| t.gap_pct),
                        own_interval_pct: o.and_then(|t| t.interval_pct),
                        borrowed_pct: find(&with_borrowed, &team),
                        no_wear_pct: find(&no_wear, &team),
                        team,
                    }
                })
                .collect();
            let not_borrowed = if !missing.is_empty() {
                Some(missing.join("; "))
            } else if with_borrowed.is_none() {
                Some("no car could be compared".into())
            } else {
                None
            };
            if w.tyre_corrected {
                for (c, rate) in &w.wear {
                    if let Some(sp) = spec(season, &event, c, &table) {
                        history.entry((lay.clone(), sp)).or_default().push((event.clone(), *rate));
                    }
                }
            }
            races.push(RaceRow {
                event_key: event,
                layout: lay,
                tyre_corrected: w.tyre_corrected,
                compounds: w.compounds.into_iter().collect(),
                not_borrowed,
                borrowed,
                teams,
            });
        }
    }
    let substitution = summarise(&races);
    Ok(Report { races, substitution })
}

fn summarise(races: &[RaceRow]) -> Option<Summary> {
    let test: Vec<&RaceRow> = races.iter().filter(|r| r.tyre_corrected && r.not_borrowed.is_none()).collect();
    if test.is_empty() {
        return None;
    }
    let (mut db, mut dn, mut inside_b, mut inside_n, mut n) = (vec![], vec![], 0usize, 0usize, 0usize);
    let (mut agree_b, mut agree_n, mut pairs) = (0usize, 0usize, 0usize);
    let mut rate_diffs = vec![];
    for r in &test {
        let rows: Vec<(&TeamRow, f64, f64, f64)> = r
            .teams
            .iter()
            .filter_map(|t| Some((t, t.own_pct?, t.borrowed_pct?, t.no_wear_pct?)))
            .collect();
        for (t, own, b, nw) in &rows {
            n += 1;
            db.push((b - own).abs());
            dn.push((nw - own).abs());
            if let Some([lo, hi]) = t.own_interval_pct {
                inside_b += usize::from(*b >= lo && *b <= hi);
                inside_n += usize::from(*nw >= lo && *nw <= hi);
            }
        }
        for i in 0..rows.len() {
            for j in i + 1..rows.len() {
                let own = rows[i].1 - rows[j].1;
                if own == 0.0 {
                    continue;
                }
                pairs += 1;
                agree_b += usize::from(own.signum() == (rows[i].2 - rows[j].2).signum());
                agree_n += usize::from(own.signum() == (rows[i].3 - rows[j].3).signum());
            }
        }
        for b in &r.borrowed {
            if let Some(o) = b.own_rate {
                rate_diffs.push((b.rate - o).abs());
            }
        }
    }
    for v in [&mut db, &mut dn, &mut rate_diffs] {
        v.sort_by(|a, b| a.total_cmp(b));
    }
    Some(Summary {
        races: test.len(),
        team_gaps: n,
        borrowed_median_abs_pct: pct(&db, 0.5),
        borrowed_p90_abs_pct: pct(&db, 0.9),
        no_wear_median_abs_pct: pct(&dn, 0.5),
        no_wear_p90_abs_pct: pct(&dn, 0.9),
        borrowed_inside_own_interval: inside_b as f64 / n as f64,
        no_wear_inside_own_interval: inside_n as f64 / n as f64,
        borrowed_pair_order_agreement: agree_b as f64 / pairs as f64,
        no_wear_pair_order_agreement: agree_n as f64 / pairs as f64,
        rate_median_abs_diff_s: pct(&rate_diffs, 0.5),
        rates_compared: rate_diffs.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_map_to_physical_tyres() {
        let mut t = HashMap::new();
        t.insert("2022-03".to_string(), ["C1".into(), "C3".into(), "C5".into()]);
        t.insert("2023-03".to_string(), ["C0".into(), "C1".into(), "C4".into()]);
        t.insert("2020-04".to_string(), ["C1".into(), "C2".into(), "C3".into()]);
        assert_eq!(spec(2022, "2022-03", "HARD", &t).as_deref(), Some("18in:C1-2022"));
        assert_eq!(spec(2023, "2023-03", "HARD", &t).as_deref(), Some("18in:C1-2022"), "the 2022 C1 is the 2023 C0");
        assert_eq!(spec(2023, "2023-03", "MEDIUM", &t).as_deref(), Some("18in:C1-2023"));
        assert_eq!(spec(2020, "2020-04", "HARD", &t).as_deref(), Some("13in:C1"));
        assert_eq!(spec(2018, "2018-01", "ULTRASOFT", &t).as_deref(), Some("2018:ULTRASOFT"));
        assert_eq!(spec(2020, "2020-04", "INTERMEDIATE", &t), None);
        assert_eq!(spec(2025, "2025-01", "HARD", &t), None, "no table yet");
    }
}

/// Part 2: a compound with no history at the layout. See docs PLAN.md, part 2.
pub mod missing {
    use std::collections::{BTreeMap, HashMap};

    use anyhow::Result;
    use serde::Serialize;

    use crate::archive::Archive;
    use crate::pace::{self, Recipe};
    use crate::tyre_history::{self, WearHistory};

    /// A compound may be left out when it holds at most this share of the kept laps.
    pub const MAX_DROPPED_SHARE: f64 = 0.10;
    /// Earlier races needed for a typical difference between two compounds.
    pub const MIN_PAIRS: usize = 3;

    #[derive(Debug, Clone, Serialize)]
    pub struct Case {
        pub event_key: String,
        pub missing: String,
        pub spec: String,
        pub share_of_laps: f64,
        /// A: the compound's laps left out (when eligible).
        pub dropped: Option<Vec<(String, f64)>>,
        /// B: the compound's wear estimated from the others.
        pub related: Option<Vec<(String, f64)>>,
        pub related_rate: Option<f64>,
        pub own_rate: Option<f64>,
        pub own: Vec<(String, f64, Option<[f64; 2]>)>,
        pub no_wear: Vec<(String, f64)>,
    }

    #[derive(Debug, Clone, Serialize)]
    pub struct Summary {
        pub cases: usize,
        pub team_gaps: usize,
        pub median_abs_pct: f64,
        pub p90_abs_pct: f64,
        pub no_wear_median_abs_pct: f64,
        pub inside_own_interval: f64,
        pub no_wear_inside_own_interval: f64,
        pub pair_order_agreement: f64,
        pub no_wear_pair_order_agreement: f64,
    }

    #[derive(Debug, Clone, Serialize)]
    pub struct RealRace {
        pub event_key: String,
        pub strict: String,
        pub dropped: Option<Vec<(String, f64)>>,
        pub related: Option<Vec<(String, f64)>>,
        pub related_rates: Vec<(String, f64)>,
        pub no_wear: Vec<(String, f64)>,
    }

    #[derive(Debug, Clone, Serialize)]
    pub struct Report {
        pub cases: Vec<Case>,
        pub dropped: Option<Summary>,
        pub related: Option<Summary>,
        /// B's estimated rate vs the race's own: median and 90th percentile of the difference.
        pub related_rate_abs_diff_s: [f64; 2],
        pub real: Vec<RealRace>,
    }

    fn gaps(v: Option<Vec<(String, f64, f64)>>) -> Option<Vec<(String, f64)>> {
        v.map(|v| v.into_iter().map(|(t, p, _)| (t, p)).collect())
    }

    fn median(v: &mut [f64]) -> f64 {
        v.sort_by(|a, b| a.total_cmp(b));
        let n = v.len();
        if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 }
    }

    fn q(sorted: &[f64], p: f64) -> f64 {
        if sorted.is_empty() {
            return f64::NAN;
        }
        sorted[((sorted.len() - 1) as f64 * p).round() as usize]
    }

    /// One measured race: its layout and each physical tyre's own wear.
    struct Record {
        layout: String,
        rates: BTreeMap<String, f64>,
    }

    /// The wear of `spec` at the most recent earlier race on `layout`.
    fn strict(records: &[Record], layout: &str, spec: &str) -> Option<f64> {
        records.iter().rev().find(|r| r.layout == layout && r.rates.contains_key(spec)).map(|r| r.rates[spec])
    }

    /// B: the wear of `target` from the other compounds' borrowed wear plus the typical
    /// difference (earlier races that measured both).
    fn related(records: &[Record], target: &str, borrowed: &BTreeMap<String, f64>) -> Option<f64> {
        let mut estimates = vec![];
        for (other, rate) in borrowed {
            let mut diffs: Vec<f64> = records
                .iter()
                .filter_map(|r| Some(r.rates.get(target)? - r.rates.get(other)?))
                .collect();
            if diffs.len() >= super::missing::MIN_PAIRS {
                estimates.push(rate + median(&mut diffs));
            }
        }
        (!estimates.is_empty()).then(|| estimates.iter().sum::<f64>() / estimates.len() as f64)
    }

    pub fn run(archive: &Archive) -> Result<Report> {
        let recipe = Recipe::standard();
        let history = WearHistory::build(archive, &recipe)?;
        let layouts = tyre_history::layouts(archive)?;
        let mut records: Vec<Record> = vec![];
        let mut cases = vec![];
        let mut real = vec![];
        for season in 2018..=2026 {
            for event in archive.season_events(season)? {
                if crate::pipeline::is_sealed(&event) {
                    continue;
                }
                let Some(session) = archive.session_of_type(&event, "R")? else { continue };
                let Ok(laps) = archive.laps(&session.session_id) else { continue };
                let Some(w) = pace::race_wear(&laps, &recipe) else { continue };
                let layout = layouts.get(&event).cloned().unwrap_or_default();
                let specs: BTreeMap<String, Option<String>> =
                    w.compounds.iter().map(|c| (c.clone(), history.spec(&event, c))).collect();
                let all_dry = specs.values().all(Option::is_some);
                let label_rates = |rates: &BTreeMap<String, f64>| -> BTreeMap<String, f64> {
                    specs.iter().filter_map(|(c, s)| Some((c.clone(), *rates.get(s.as_ref()?)?))).collect()
                };
                // strict borrowing by physical tyre
                let mut borrowed_by_spec: BTreeMap<String, f64> = BTreeMap::new();
                for s in specs.values().flatten() {
                    if let Some(r) = strict(&records, &layout, s) {
                        borrowed_by_spec.insert(s.clone(), r);
                    }
                }
                let zeros: BTreeMap<String, f64> = w.compounds.iter().map(|c| (c.clone(), 0.0)).collect();
                if w.tyre_corrected && all_dry && borrowed_by_spec.len() == specs.len() {
                    let seed = pace::seed_for(&session.session_id);
                    if let Some(own) = pace::race_pace(&laps, &recipe, super::RESAMPLES, seed) {
                        let no_wear = gaps(pace::team_gaps_with_wear(&laps, &recipe, &zeros)).unwrap_or_default();
                        let own_rows: Vec<(String, f64, Option<[f64; 2]>)> =
                            own.teams.iter().map(|t| (t.team.clone(), t.gap_pct, t.interval_pct)).collect();
                        let total: usize = w.laps.values().sum();
                        for (x, sx) in &specs {
                            let sx = sx.clone().unwrap();
                            let mut others = borrowed_by_spec.clone();
                            others.remove(&sx);
                            let share = w.laps[x] as f64 / total as f64;
                            let dropped = (share <= MAX_DROPPED_SHARE)
                                .then(|| gaps(pace::team_gaps_dropping(&laps, &recipe, &label_rates(&others))))
                                .flatten()
                                .filter(|g| g.len() == own_rows.len());
                            let est = related(&records, &sx, &others);
                            let related_gaps = est.and_then(|e| {
                                let mut all = others.clone();
                                all.insert(sx.clone(), e);
                                gaps(pace::team_gaps_with_wear(&laps, &recipe, &label_rates(&all)))
                            });
                            cases.push(Case {
                                event_key: event.clone(),
                                missing: x.clone(),
                                spec: sx.clone(),
                                share_of_laps: share,
                                dropped,
                                related: related_gaps,
                                related_rate: est,
                                own_rate: w.wear.get(x).copied(),
                                own: own_rows.clone(),
                                no_wear: no_wear.clone(),
                            });
                        }
                    }
                }
                if !w.tyre_corrected && all_dry && borrowed_by_spec.len() < specs.len() && !borrowed_by_spec.is_empty() {
                    // a real race the strict rule cannot help
                    let missing: Vec<String> = specs.values().flatten().filter(|s| !borrowed_by_spec.contains_key(*s)).cloned().collect();
                    let mut filled = borrowed_by_spec.clone();
                    let mut related_rates = vec![];
                    for m in &missing {
                        if let Some(e) = related(&records, m, &borrowed_by_spec) {
                            filled.insert(m.clone(), e);
                            related_rates.push((m.clone(), e));
                        }
                    }
                    let total: usize = w.laps.values().sum();
                    let missing_laps: usize = specs.iter().filter(|(_, s)| missing.contains(s.as_ref().unwrap())).map(|(c, _)| w.laps[c]).sum();
                    real.push(RealRace {
                        event_key: event.clone(),
                        strict: format!("no history for {}", missing.join(", ")),
                        dropped: ((missing_laps as f64) <= MAX_DROPPED_SHARE * total as f64)
                            .then(|| gaps(pace::team_gaps_dropping(&laps, &recipe, &label_rates(&borrowed_by_spec))))
                            .flatten(),
                        related: (filled.len() == specs.len())
                            .then(|| gaps(pace::team_gaps_with_wear(&laps, &recipe, &label_rates(&filled))))
                            .flatten(),
                        related_rates,
                        no_wear: gaps(pace::team_gaps_with_wear(&laps, &recipe, &zeros)).unwrap_or_default(),
                    });
                }
                if w.tyre_corrected {
                    let rates = w.wear.iter().filter_map(|(c, r)| Some((history.spec(&event, c)?, *r))).collect();
                    records.push(Record { layout, rates });
                }
            }
        }
        let summarise = |pick: &dyn Fn(&Case) -> Option<&Vec<(String, f64)>>| -> Option<Summary> {
            let used: Vec<&Case> = cases.iter().filter(|c| pick(c).is_some()).collect();
            if used.is_empty() {
                return None;
            }
            let (mut d, mut dn, mut inside, mut inside_n, mut n) = (vec![], vec![], 0usize, 0usize, 0usize);
            let (mut agree, mut agree_n, mut pairs) = (0usize, 0usize, 0usize);
            for c in &used {
                let test: HashMap<&str, f64> = pick(c).unwrap().iter().map(|(t, p)| (t.as_str(), *p)).collect();
                let nw: HashMap<&str, f64> = c.no_wear.iter().map(|(t, p)| (t.as_str(), *p)).collect();
                let rows: Vec<(f64, f64, f64, Option<[f64; 2]>)> = c
                    .own
                    .iter()
                    .filter_map(|(t, own, i)| Some((*own, *test.get(t.as_str())?, *nw.get(t.as_str())?, *i)))
                    .collect();
                for (own, t, w, i) in &rows {
                    n += 1;
                    d.push((t - own).abs());
                    dn.push((w - own).abs());
                    if let Some([lo, hi]) = i {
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
            d.sort_by(|a, b| a.total_cmp(b));
            dn.sort_by(|a, b| a.total_cmp(b));
            Some(Summary {
                cases: used.len(),
                team_gaps: n,
                median_abs_pct: q(&d, 0.5),
                p90_abs_pct: q(&d, 0.9),
                no_wear_median_abs_pct: q(&dn, 0.5),
                inside_own_interval: inside as f64 / n as f64,
                no_wear_inside_own_interval: inside_n as f64 / n as f64,
                pair_order_agreement: agree as f64 / pairs as f64,
                no_wear_pair_order_agreement: agree_n as f64 / pairs as f64,
            })
        };
        let dropped = summarise(&|c: &Case| c.dropped.as_ref());
        let related_s = summarise(&|c: &Case| c.related.as_ref());
        let mut rd: Vec<f64> = cases.iter().filter_map(|c| Some((c.related_rate? - c.own_rate?).abs())).collect();
        rd.sort_by(|a, b| a.total_cmp(b));
        Ok(Report { dropped, related: related_s, related_rate_abs_diff_s: [q(&rd, 0.5), q(&rd, 0.9)], cases, real })
    }
}
