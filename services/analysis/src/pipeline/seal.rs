//! Which events may be read. A sealed round (f1data's list, the project's only one) is never read and never computed until the data
//! folder of a replay opens it: its race is then among the folder's opened sessions. A race's result and the championship after it are
//! computed at once, everything else [`ANALYSIS_AFTER`] after its start; until then the event is held back.

use std::collections::HashSet;
use std::path::Path;
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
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

/// Seconds since 1970 of a replay's clock, written like 2026-10-09T10:35Z.
fn clock_time(text: &str) -> Result<i64> {
    let n: Vec<i64> = text.trim().trim_end_matches('Z').split(['-', 'T', ':']).map(str::parse).collect::<Result<_, _>>().context("the replay's clock")?;
    let &[y, m, d, h, min] = &n[..] else { anyhow::bail!("the replay's clock says {text:?}") };
    // days since 1970-01-01 in the Gregorian calendar, the year counted from March
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 1 - 719_468;
    Ok(((days * 24 + h) * 60 + min) * 60)
}

fn replay_root() -> Option<std::ffi::OsString> {
    std::env::var_os("REPLAY_ROOT").filter(|r| !r.is_empty())
}

/// Whether this run belongs to a replay of a past weekend.
pub fn replayed() -> bool {
    replay_root().is_some()
}

fn now() -> Result<i64> {
    if let Some(root) = replay_root() {
        let path = Path::new(&root).join("clock.txt");
        return clock_time(&std::fs::read_to_string(&path).with_context(|| path.display().to_string())?);
    }
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64)
}

/// Read what is sealed and held back in this archive; called as the archive is opened.
pub fn load(root: &Path) -> Result<()> {
    let mut closed = listed();
    let opened = root.join("opened-sessions.json");
    if opened.exists() {
        let v: Value = serde_json::from_slice(&std::fs::read(&opened)?).with_context(|| opened.display().to_string())?;
        closed.retain(|event| v.get(format!("{event}-5")).is_none());
    }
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

    #[test]
    fn a_clock_is_read() {
        assert_eq!(clock_time("1970-01-01T00:00Z\n").unwrap(), 0);
        assert_eq!(clock_time("2026-10-09T10:35Z").unwrap(), 1_791_542_100);
        assert_eq!(clock_time("2024-02-29T00:00Z").unwrap(), 1_709_164_800);
        assert!(clock_time("tomorrow").is_err());
    }
}
