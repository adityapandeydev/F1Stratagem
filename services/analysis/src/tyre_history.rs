//! Historical tyre wear (adopted by the owner 2026-12-04).
//!
//! A race whose cars cannot be compared with the tyre-wear term (nearly every car changed
//! tyres on the same lap, so tyre age moves in step with the lap number) takes, for each
//! compound of its kept laps, the wear that compound showed at the most recent earlier race
//! on the same track layout (`track-layouts/events.csv`) with the same physical tyre
//! (f1data `config/tyres/`), from races that measured their own wear. Intermediate and wet
//! tyres are never borrowed. When any kept compound has no such race, the race stays
//! measured without the wear term and does not count in a season. The test behind the
//! adoption (borrowed gaps closer to each race's own than the no-wear gaps) is recorded in
//! the private research notes; the test code was removed once the rule was adopted.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};

use crate::archive::Archive;
use crate::laps::Lap;
use crate::pace::{self, HistoricalWear, RacePace, Recipe};
use crate::pipeline::fingerprint::sha256;

const COMPOUNDS: &str = include_str!("../../../packages/f1data/src/f1data/config/tyres/compounds.csv");
const SPECS: &str = include_str!("../../../packages/f1data/src/f1data/config/tyres/compound-specs.csv");
/// Track layout of every event, under the archive root.
pub const LAYOUTS: &str = "track-layouts/events.csv";
const FIRST_SEASON: i64 = 2018;

fn lines(text: &str) -> impl Iterator<Item = &str> {
    text.lines().skip(1).map(|l| l.trim_end_matches('\r')).filter(|l| !l.is_empty())
}

/// Version of the embedded tyre tables (independent of line endings).
pub fn config_version() -> String {
    let all: Vec<&str> = lines(COMPOUNDS).chain(lines(SPECS)).collect();
    sha256(all.join("\n").as_bytes())
}

/// The first `n` comma-separated fields (the tables quote only their last field).
fn fields(line: &str, n: usize) -> Vec<&str> {
    line.splitn(n + 1, ',').take(n).collect()
}

/// Event key -> layout version.
pub fn layouts(archive: &Archive) -> Result<HashMap<String, String>> {
    let path = archive.root().join(LAYOUTS);
    let text = std::fs::read_to_string(&path).with_context(|| path.display().to_string())?;
    Ok(lines(&text)
        .filter_map(|l| {
            let f = fields(l, 4);
            (f.len() == 4).then(|| (f[0].to_string(), f[3].to_string()))
        })
        .collect())
}

/// One race that measured its own wear: each physical tyre's rate.
#[derive(Debug, Clone)]
pub struct Record {
    pub event: String,
    pub layout: String,
    pub rates: BTreeMap<String, f64>,
}

pub struct WearHistory {
    layouts: HashMap<String, String>,
    /// Event key -> compound names of its hard, medium and soft.
    nominations: HashMap<String, [String; 3]>,
    /// (season, compound name) -> physical tyre.
    specs: HashMap<(i64, String), String>,
    /// Races with a known layout that measured their own wear, in race order.
    records: Vec<Record>,
}

/// Earlier races that measured both tyres, needed for their typical difference.
pub const MIN_PAIRS: usize = 3;

/// Earlier layout-and-tyre pairs needed for the uncertainty of a borrowed rate.
pub const MIN_SD_PAIRS: usize = 10;

impl WearHistory {
    fn empty(layouts: HashMap<String, String>) -> Self {
        WearHistory {
            layouts,
            nominations: lines(COMPOUNDS)
                .filter_map(|l| {
                    let f = fields(l, 7);
                    (f.len() == 7).then(|| (f[0].to_string(), [f[4].to_string(), f[5].to_string(), f[6].to_string()]))
                })
                .collect(),
            specs: lines(SPECS)
                .filter_map(|l| {
                    let f = fields(l, 3);
                    Some(((f.first()?.parse().ok()?, f.get(1)?.to_ascii_lowercase()), f.get(2)?.to_string()))
                })
                .collect(),
            records: vec![],
        }
    }

    /// Every race from 2018 (sealed rounds excluded) fitted under `recipe`. A race with an
    /// unknown layout never lends its wear.
    pub fn build(archive: &Archive, recipe: &Recipe) -> Result<Self> {
        let mut h = Self::empty(layouts(archive)?);
        let last = h.nominations.keys().filter_map(|k| k.split('-').next()?.parse::<i64>().ok()).max().unwrap_or(FIRST_SEASON);
        for season in FIRST_SEASON..=last {
            for event in archive.season_events(season)? {
                if crate::pipeline::is_sealed(&event) {
                    continue;
                }
                let Some(layout) = h.layout(&event).map(str::to_string) else { continue };
                let Some(race) = archive.session_of_type(&event, "R")? else { continue };
                let Ok(laps) = archive.laps(&race.session_id) else { continue };
                let Some(w) = pace::race_wear(&laps, recipe) else { continue };
                if !w.tyre_corrected {
                    continue;
                }
                let rates = w.wear.iter().filter_map(|(c, r)| Some((h.spec(&event, c)?, *r))).collect();
                h.records.push(Record { event, layout, rates });
            }
        }
        Ok(h)
    }

    /// The event's track layout, when known.
    pub fn layout(&self, event: &str) -> Option<&str> {
        self.layouts.get(event).map(String::as_str).filter(|l| !l.is_empty())
    }

    /// The physical tyre a race's compound label stood for; `None` for intermediate and
    /// wet tyres and for events without compound data.
    pub fn spec(&self, event: &str, label: &str) -> Option<String> {
        let season: i64 = event.split('-').next()?.parse().ok()?;
        let label = label.to_ascii_lowercase();
        let name = if season <= 2018 {
            label
        } else {
            let i = ["hard", "medium", "soft"].iter().position(|l| *l == label)?;
            self.nominations.get(event)?[i].to_ascii_lowercase()
        };
        self.specs.get(&(season, name)).cloned()
    }

    /// Strict rule: the wear of `spec` at the most recent race before `event` on its layout.
    pub fn earlier(&self, event: &str, spec: &str) -> Option<(&str, f64)> {
        let layout = self.layout(event)?;
        self.records
            .iter()
            .rev()
            .filter(|r| r.event.as_str() < event && r.layout == layout)
            .find_map(|r| Some((r.event.as_str(), *r.rates.get(spec)?)))
    }

    /// Relation rule: the wear of `spec` from other tyres' wear at this race (`others`,
    /// spec -> rate) plus the typical difference between the two tyres: the median of
    /// (rate of `spec` - rate of the other) over races before `event` that measured both,
    /// when there are at least [`MIN_PAIRS`]; averaged over the other tyres. Returns the
    /// rate, the tyres it came from and the fewest races behind a difference.
    pub fn related(&self, event: &str, spec: &str, others: &BTreeMap<String, f64>) -> Option<(f64, Vec<String>, usize)> {
        let mut estimates = vec![];
        let mut used = vec![];
        let mut fewest = usize::MAX;
        for (other, rate) in others {
            let mut diffs: Vec<f64> = self
                .records
                .iter()
                .filter(|r| r.event.as_str() < event)
                .filter_map(|r| Some(r.rates.get(spec)? - r.rates.get(other)?))
                .collect();
            if diffs.len() >= MIN_PAIRS {
                fewest = fewest.min(diffs.len());
                estimates.push(rate + pace::median(&mut diffs));
                used.push(other.clone());
            }
        }
        (!estimates.is_empty()).then(|| (estimates.iter().sum::<f64>() / estimates.len() as f64, used, fewest))
    }

    /// How far a borrowed rate is from the rate the race itself would measure (one standard deviation, robust): from
    /// every earlier pair of races on one layout with one physical tyre, the later race's rate minus the rate it would
    /// have borrowed. `None` with fewer than [`MIN_SD_PAIRS`] pairs.
    pub fn predictive_sd(&self, event: &str) -> Option<f64> {
        let mut diffs = vec![];
        for (i, r) in self.records.iter().enumerate().filter(|(_, r)| r.event.as_str() < event) {
            for (spec, rate) in &r.rates {
                let earlier = self.records[..i].iter().rev().filter(|p| p.layout == r.layout).find_map(|p| p.rates.get(spec));
                if let Some(e) = earlier {
                    diffs.push((rate - e).abs());
                }
            }
        }
        (diffs.len() >= MIN_SD_PAIRS).then(|| 1.4826 * pace::median(&mut diffs))
    }

    /// Spread (variance, robust) of the typical-difference estimates behind a relation-rule rate, averaged over the tyres
    /// it came from.
    fn relation_var(&self, event: &str, spec: &str, others: &[String]) -> f64 {
        let vars: Vec<f64> = others
            .iter()
            .map(|other| {
                let mut d: Vec<f64> = self
                    .records
                    .iter()
                    .filter(|r| r.event.as_str() < event)
                    .filter_map(|r| Some(r.rates.get(spec)? - r.rates.get(other)?))
                    .collect();
                let m = pace::median(&mut d);
                let mut dev: Vec<f64> = d.iter().map(|x| (x - m).abs()).collect();
                (1.4826 * pace::median(&mut dev)).powi(2)
            })
            .collect();
        if vars.is_empty() { 0.0 } else { vars.iter().sum::<f64>() / vars.len() as f64 }
    }

    /// The wear to use for a race's kept compounds, or why there is none: each compound's
    /// wear at the most recent earlier race on the layout; a compound without one takes
    /// the relation rule from the compounds that have one.
    pub fn borrow(&self, event: &str, compounds: &BTreeSet<String>) -> std::result::Result<Vec<HistoricalWear>, String> {
        if self.layout(event).is_none() {
            return Err("no track layout for this event".into());
        }
        let mut specs = vec![];
        let mut missing = vec![];
        for c in compounds {
            match self.spec(event, c) {
                Some(s) => specs.push((c.clone(), s)),
                None => missing.push(format!("{c}: no dry compound data")),
            }
        }
        if !missing.is_empty() {
            return Err(missing.join("; "));
        }
        let mut out = vec![];
        let mut strict: BTreeMap<String, f64> = BTreeMap::new();
        let mut unborrowed = vec![];
        for (c, s) in &specs {
            match self.earlier(event, s) {
                Some((from, rate)) => {
                    strict.insert(s.clone(), rate);
                    out.push(HistoricalWear {
                        compound: c.clone(),
                        spec: s.clone(),
                        rate,
                        from_event: Some(from.to_string()),
                        related_to: None,
                        related_races: None,
                        sd: self.predictive_sd(event),
                    });
                }
                None => unborrowed.push((c, s)),
            }
        }
        for (c, s) in unborrowed {
            match self.related(event, s, &strict) {
                Some((rate, others, races)) => {
                    let sd = self.predictive_sd(event).map(|p| (p * p + self.relation_var(event, s, &others)).sqrt());
                    out.push(HistoricalWear {
                        compound: c.clone(),
                        spec: s.clone(),
                        rate,
                        from_event: None,
                        related_to: Some(others),
                        related_races: Some(races),
                        sd,
                    })
                }
                None => missing.push(format!("{c} ({s}): no earlier race on this layout measured it, nor a tyre related to it")),
            }
        }
        if missing.is_empty() {
            Ok(out)
        } else {
            Err(missing.join("; "))
        }
    }
}

/// A race's team race pace under the adopted method: its own fit, or, when the cars could
/// only be compared without the wear term, the fit with historical wear when every kept
/// compound has it. The second value says why historical wear was not used, if needed.
pub fn race_pace(
    laps: &[Lap],
    recipe: &Recipe,
    resamples: usize,
    seed: u64,
    event: &str,
    history: Option<&WearHistory>,
) -> (Option<RacePace>, Option<String>) {
    let own = pace::race_pace(laps, recipe, resamples, seed);
    let (Some(p), Some(h)) = (&own, history) else { return (own, None) };
    if p.tyre_corrected {
        return (own, None);
    }
    let Some(w) = pace::race_wear(laps, recipe) else { return (own, None) };
    match h.borrow(event, &w.compounds) {
        Ok(wear) => match pace::race_pace_with_wear(laps, recipe, resamples, seed, &wear) {
            Some(with) => (Some(with), None),
            None => (own, Some("no car could be compared with the historical wear".into())),
        },
        Err(why) => (own, Some(why)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Seasons' compound names check: every nominated compound has a physical tyre.
    fn unmapped() -> Vec<String> {
        let specs: BTreeSet<(String, String)> = lines(SPECS)
            .filter_map(|l| {
                let f = fields(l, 2);
                Some((f.first()?.to_string(), f.get(1)?.to_ascii_lowercase()))
            })
            .collect();
        let mut out = vec![];
        for l in lines(COMPOUNDS) {
            let f = fields(l, 7);
            if f.len() < 7 {
                continue;
            }
            for c in &f[4..7] {
                if !specs.contains(&(f[1].to_string(), c.to_ascii_lowercase())) {
                    out.push(format!("{} {c}", f[0]));
                }
            }
        }
        out
    }

    #[test]
    fn every_nominated_compound_is_a_known_tyre() {
        assert!(unmapped().is_empty(), "{:?}", unmapped());
    }

    #[test]
    fn labels_resolve_to_physical_tyres() {
        let archive = Archive::locate(None).unwrap();
        let h = WearHistory::empty(layouts(&archive).unwrap());
        assert_eq!(h.spec("2020-04", "HARD").as_deref(), Some("13in-C1"));
        assert_eq!(h.spec("2018-01", "ULTRASOFT").as_deref(), Some("2018-ultrasoft"));
        assert_eq!(h.spec("2020-04", "INTERMEDIATE"), None);
        assert_eq!(h.spec("2025-21", "SOFT").as_deref(), Some("18in-C4-2025"), "the 2025 C4 was modified");
        assert_eq!(h.spec("2025-21", "MEDIUM").as_deref(), Some("18in-C3"), "the 2025 C3 is the 2023-24 tyre");
        assert_eq!(h.spec("2026-05", "HARD").map(|s| s.starts_with("2026-")), Some(true));
    }

    fn record(event: &str, layout: &str, rates: &[(&str, f64)]) -> Record {
        Record { event: event.into(), layout: layout.into(), rates: rates.iter().map(|(s, r)| (s.to_string(), *r)).collect() }
    }

    #[test]
    fn strict_then_related_wear_and_unknown_layouts() {
        let mut layouts = HashMap::new();
        for (e, l) in [("2022-01", "a"), ("2022-02", "b"), ("2022-03", "c"), ("2022-04", "a"), ("2022-05", "")] {
            layouts.insert(e.to_string(), l.to_string());
        }
        let mut h = WearHistory::empty(layouts);
        h.records = vec![
            record("2022-01", "a", &[("x2", 0.02), ("x3", 0.05)]),
            record("2022-02", "b", &[("x2", 0.01), ("x3", 0.05), ("x4", 0.09)]),
            record("2022-03", "c", &[("x3", 0.04), ("x4", 0.07)]),
        ];
        assert_eq!(h.earlier("2022-04", "x2"), Some(("2022-01", 0.02)));
        assert_eq!(h.earlier("2022-04", "x4"), None, "no earlier race on layout a ran x4");
        assert_eq!(h.earlier("2022-01", "x2"), None, "only earlier races lend");
        assert_eq!(h.earlier("2022-05", "x2"), None, "an unknown layout never borrows");
        // x4 from x3 at layout a (0.05) + typical x4 - x3; only 2 races measured both
        let others: BTreeMap<String, f64> = [("x3".to_string(), 0.05)].into();
        assert_eq!(h.related("2022-04", "x4", &others), None, "fewer than MIN_PAIRS races");
        h.records.insert(2, record("2022-025", "d", &[("x3", 0.06), ("x4", 0.09)]));
        let (rate, used, races) = h.related("2022-04", "x4", &others).unwrap();
        assert!((rate - (0.05 + 0.03)).abs() < 1e-12, "{rate}");
        assert_eq!((used, races), (vec!["x3".to_string()], 3));
    }
}
