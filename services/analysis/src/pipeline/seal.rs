//! Which events may be read. A sealed round (f1data's list, the project's only one) is never read and never computed. A race's
//! result and the championship after it are computed at once, everything else [`ANALYSIS_AFTER`] after its start; until then the event is
//! held back.

use std::collections::HashSet;
use std::path::Path;
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::Result;
use serde_json::Value;

use crate::table::Table;

const SEALED: &str = include_str!("../../../../packages/f1data/src/f1data/config/sealed-rounds.json");
/// Seconds from a race's start to its analysis: three days after the race. The API's timetable starts the job then.
const ANALYSIS_AFTER: i64 = 66 * 3600;

struct Seal {
    closed: HashSet<String>,
    held: HashSet<String>,
}

static SEAL: RwLock<Option<Seal>> = RwLock::new(None);

fn listed() -> HashSet<String> {
    let v: Value = serde_json::from_str(SEALED).expect("sealed-rounds.json");
    v["rounds"].as_array().expect("sealed-rounds.json names its rounds").iter().map(|r| r.as_str().expect("an event key").to_string()).collect()
}

fn now() -> Result<i64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64)
}

/// Read what is sealed and held back in this archive; called as the archive is opened.
pub fn load(root: &Path) -> Result<()> {
    let closed = listed();
    let mut held = HashSet::new();
    let sessions = root.join("reference/sessions.parquet");
    if sessions.exists() {
        let (t, now) = (Table::read(&sessions)?, now()?);
        // nanoseconds, as f1data writes them
        let (events, kinds, starts) = (t.strings("event_key")?, t.strings("session_type")?, t.i64s("scheduled_start_utc")?);
        for i in (0..t.len()).filter(|&i| kinds[i].as_deref() == Some("R")) {
            if let (Some(event), Some(start)) = (&events[i], starts[i]) {
                if start / 1_000_000_000 + ANALYSIS_AFTER > now {
                    held.insert(event.clone());
                }
            }
        }
    }
    *SEAL.write().unwrap() = Some(Seal { closed, held });
    Ok(())
}

fn ask(f: impl Fn(&Seal) -> bool) -> bool {
    if let Some(seal) = SEAL.read().unwrap().as_ref() {
        return f(seal);
    }
    // no archive opened: the list alone
    f(&Seal { closed: listed(), held: HashSet::new() })
}

/// Whether an event (`2026-21`) is sealed. For the results and the championship; everything else asks [`is_sealed`].
pub fn is_closed(event_key: &str) -> bool {
    ask(|s| s.closed.contains(event_key))
}

/// Whether an event is not to be analysed: sealed, or its race too recent.
pub fn is_sealed(event_key: &str) -> bool {
    ask(|s| s.closed.contains(event_key) || s.held.contains(event_key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_sealed() {
        let rounds = listed();
        assert!(rounds.iter().all(|r| is_sealed(r) && is_closed(r)));
        assert!(!is_sealed("2025-22"));
    }
}
