//! Historical tyre wear (adopted by the owner 2026-12-04).
//!
//! A race whose cars cannot be compared with the tyre-wear term (nearly every car changed
//! tyres on the same lap, so tyre age moves in step with the lap number) takes, for each
//! compound of its kept laps, the wear that compound showed at the most recent earlier race
//! on the same track layout (`track-layouts/events.csv`) with the same physical tyre
//! (f1data `config/tyres/`), from races that measured their own wear. Intermediate and wet
//! tyres are never borrowed. When any kept compound has no such race, the race stays
//! measured without the wear term and does not count in a season. The test behind the
//! adoption: `wear-test` (borrowed gaps closer to each race's own than the no-wear gaps).

use std::collections::{BTreeSet, HashMap};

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

pub struct WearHistory {
    layouts: HashMap<String, String>,
    /// Event key -> compound names of its hard, medium and soft.
    nominations: HashMap<String, [String; 3]>,
    /// (season, compound name) -> physical tyre.
    specs: HashMap<(i64, String), String>,
    /// (layout, spec) -> (event, rate) of races that measured their own wear, in race order.
    rates: HashMap<(String, String), Vec<(String, f64)>>,
}

impl WearHistory {
    /// Every race from 2018 (sealed rounds excluded) fitted under `recipe`.
    pub fn build(archive: &Archive, recipe: &Recipe) -> Result<Self> {
        let mut h = WearHistory {
            layouts: layouts(archive)?,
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
            rates: HashMap::new(),
        };
        let last = h.nominations.keys().filter_map(|k| k.split('-').next()?.parse::<i64>().ok()).max().unwrap_or(FIRST_SEASON);
        for season in FIRST_SEASON..=last {
            for event in archive.season_events(season)? {
                if crate::pipeline::is_sealed(&event) {
                    continue;
                }
                let Some(race) = archive.session_of_type(&event, "R")? else { continue };
                let Ok(laps) = archive.laps(&race.session_id) else { continue };
                let Some(w) = pace::race_wear(&laps, recipe) else { continue };
                if !w.tyre_corrected {
                    continue;
                }
                let layout = h.layouts.get(&event).cloned().unwrap_or_default();
                for (compound, rate) in &w.wear {
                    if let Some(spec) = h.spec(&event, compound) {
                        h.rates.entry((layout.clone(), spec)).or_default().push((event.clone(), *rate));
                    }
                }
            }
        }
        Ok(h)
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

    /// The wear to use for a race's kept compounds, or why there is none.
    pub fn borrow(&self, event: &str, compounds: &BTreeSet<String>) -> std::result::Result<Vec<HistoricalWear>, String> {
        let layout = self.layouts.get(event).cloned().unwrap_or_default();
        let mut out = vec![];
        let mut missing = vec![];
        for c in compounds {
            let Some(spec) = self.spec(event, c) else {
                missing.push(format!("{c}: no dry compound data"));
                continue;
            };
            let earlier = self
                .rates
                .get(&(layout.clone(), spec.clone()))
                .and_then(|v| v.iter().filter(|(e, _)| e.as_str() < event).next_back());
            match earlier {
                Some((from, rate)) => {
                    out.push(HistoricalWear { compound: c.clone(), spec, from_event: from.clone(), rate: *rate })
                }
                None => missing.push(format!("{c} ({spec}): no earlier race on this layout measured it")),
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

/// Races from 2018 on the same layout as `event` and before it: their data decides the
/// historical wear `event` may take.
pub fn earlier_on_layout<'a>(layouts: &HashMap<String, String>, event: &str, races: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let Some(layout) = layouts.get(event) else { return vec![] };
    races.filter(|e| *e < event && layouts.get(*e) == Some(layout)).collect()
}

/// Seasons' compound names check: every nominated compound has a physical tyre.
pub fn unmapped() -> Vec<String> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_nominated_compound_is_a_known_tyre() {
        assert!(unmapped().is_empty(), "{:?}", unmapped());
    }

    #[test]
    fn labels_resolve_to_physical_tyres() {
        let archive = Archive::locate(None).unwrap();
        let h = WearHistory { layouts: layouts(&archive).unwrap(), nominations: HashMap::new(), specs: HashMap::new(), rates: HashMap::new() };
        let h = WearHistory {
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
            ..h
        };
        assert_eq!(h.spec("2020-04", "HARD").as_deref(), Some("13in-C1"));
        assert_eq!(h.spec("2018-01", "ULTRASOFT").as_deref(), Some("2018-ultrasoft"));
        assert_eq!(h.spec("2020-04", "INTERMEDIATE"), None);
        assert_eq!(h.spec("2025-21", "SOFT").as_deref(), Some("18in-C4"));
        assert_eq!(h.spec("2026-05", "HARD").map(|s| s.starts_with("2026-")), Some(true));
    }
}
