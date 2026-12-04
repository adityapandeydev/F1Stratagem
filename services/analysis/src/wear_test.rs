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
