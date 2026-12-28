//! Who takes part in a Grand Prix, and which gaps between teammates are counted.

use anyhow::Result;

/// Half the width of an 80 % range, in standard deviations.
const Z80: f64 = 1.2816;

/// A race-result row that is a start: not somebody withdrawn, injured or disqualified before a lap.
pub const STARTED: &str = "not (coalesce(laps, 0) = 0 and (position_text = 'W'
     or (coalesce(grid, 0) = 0 and (position_text = 'D' or status in ('Injury', 'Injured', 'Did not start')))))";

/// The rows of the unified teammate table that count as a comparison.
pub const GAP_FILTER: &str = "skill_training_eligible and available_utc is not null";
/// A fixed row order, so that sums come out the same on every rebuild.
pub const GAP_ORDER: &str = "season, event_key, session, team_id, driver_a, driver_b";

/// A weekend's qualifying entry list: every driver in the qualifying classification (with or without a time) and every
/// driver with a valid qualifying time (sorted, unique). Known on Saturday, so a race result never changes who is
/// in it. By the FIA rule every driver who starts the race took part in qualifying.
pub fn qualifying_entries<C: postgres::GenericClient>(c: &mut C, classification: &[i64], quali: &[i64], event: &str) -> Result<Vec<String>> {
    let mut out: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for r in c.query("select driver_id from analysis.qualifying_results where output_id = any($1) and event_key = $2 and driver_id is not null",
                     &[&classification, &event])? {
        out.insert(r.get(0));
    }
    for r in c.query("select driver_id from analysis.qualifying_valid_times where output_id = any($1) and event_key = $2", &[&quali, &event])? {
        out.insert(r.get(0));
    }
    Ok(out.into_iter().collect())
}

/// A weekend's race entry list: the qualifying entry list and the race result's drivers (the same drivers by the FIA rule;
/// the race result only guards against gaps in old qualifying records).
pub fn entry_list<C: postgres::GenericClient>(c: &mut C, results: &[i64], classification: &[i64], quali: &[i64], event: &str) -> Result<Vec<String>> {
    let mut out: std::collections::BTreeSet<String> = qualifying_entries(c, classification, quali, event)?.into_iter().collect();
    for r in c.query("select driver_id from analysis.event_results where output_id = any($1) and event_key = $2 and session = 'race' and driver_id is not null",
                     &[&results, &event])? {
        out.insert(r.get(0));
    }
    Ok(out.into_iter().collect())
}

/// Variance of one stated 80 % range expressed as a normal variance.
pub fn range_var(width: Option<f64>) -> f64 {
    width.map_or(0.0, |w| (w / (2.0 * Z80)).powi(2))
}
