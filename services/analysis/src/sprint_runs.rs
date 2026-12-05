//! A sprint race measured by the standard team race pace recipe on its dry-tyre and on its wet-tyre laps separately, for the
//! sprint teammate gaps. A run is kept only when it was tyre-corrected and at least half of the teams were measured.

use anyhow::Result;
use serde::Serialize;

use crate::archive::Archive;
use crate::pace::{self, Compounds, RaceFilter, RacePace, Recipe};

/// Stint resamples behind each run's ranges.
const RESAMPLES: usize = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Condition {
    Dry,
    Wet,
}

/// One sprint measured in one condition.
#[derive(Debug, Clone)]
pub struct RaceRun {
    pub event_key: String,
    pub condition: Condition,
    pub pace: RacePace,
}

fn condition_recipe(condition: Condition) -> Recipe {
    let mut recipe = Recipe::standard();
    recipe.filter = RaceFilter {
        compounds: match condition {
            Condition::Dry => Compounds::Slicks,
            Condition::Wet => Compounds::Inters,
        },
        ..recipe.filter
    };
    recipe
}

/// The sprint of one event, dry-tyre and wet-tyre runs; empty when the event has no sprint (or is sealed).
pub fn sprint_runs(archive: &Archive, event_key: &str) -> Result<Vec<RaceRun>> {
    if crate::pipeline::is_sealed(event_key) {
        return Ok(Vec::new());
    }
    let Some(s) = archive.session_of_type(event_key, "S")? else { return Ok(Vec::new()) };
    let laps = archive.laps(&s.session_id)?;
    let mut runs = Vec::new();
    for condition in [Condition::Dry, Condition::Wet] {
        let any = laps.iter().any(|l| match condition {
            Condition::Dry => l.is_slick(),
            Condition::Wet => l.is_wet_tyre(),
        });
        if !any {
            continue;
        }
        let seed = pace::seed_for(&format!("{}-{condition:?}", s.session_id));
        let Some(p) = pace::race_pace(&laps, &condition_recipe(condition), RESAMPLES, seed) else { continue };
        if p.tyre_corrected && 2 * p.teams.len() >= p.teams_in_race {
            runs.push(RaceRun { event_key: event_key.to_string(), condition, pace: p });
        }
    }
    Ok(runs)
}
