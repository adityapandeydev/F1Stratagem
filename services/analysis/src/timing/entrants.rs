//! Driver and team ids of every session's cars, by car number, from
//! `reference/entrants.parquet`.

use std::collections::HashMap;
use std::path::Path;

use anyhow::Result;

use crate::pipeline::fingerprint::sha256;
use crate::table::Table;

#[derive(Clone, Debug, Default)]
pub struct Entrant {
    pub driver_id: Option<String>,
    pub team_id: Option<String>,
}

/// Session id -> (car number, ids, the row as text for the version).
pub struct Entrants(HashMap<String, Vec<(String, Entrant, String)>>);

impl Entrants {
    pub fn load(root: &Path) -> Result<Self> {
        let t = Table::read(&root.join("reference/entrants.parquet"))?;
        let (sid, num, drv, team) =
            (t.strings("session_id")?, t.strings("driver_number")?, t.strings("driver_id")?, t.strings("team_id")?);
        let mut out: HashMap<String, Vec<(String, Entrant, String)>> = HashMap::new();
        for i in 0..t.len() {
            let (Some(s), Some(n)) = (sid[i].clone(), num[i].clone()) else { continue };
            let text = format!("{n}\u{1f}{}\u{1f}{}", drv[i].as_deref().unwrap_or(""), team[i].as_deref().unwrap_or(""));
            out.entry(s).or_default().push((n, Entrant { driver_id: drv[i].clone(), team_id: team[i].clone() }, text));
        }
        Ok(Entrants(out))
    }

    /// Version of one session's entrant rows (independent of their order).
    pub fn version(&self, session_id: &str) -> String {
        let mut rows: Vec<&str> =
            self.0.get(session_id).map(|e| e.iter().map(|(_, _, t)| t.as_str()).collect()).unwrap_or_default();
        rows.sort_unstable();
        sha256(rows.join("\n").as_bytes())
    }

    /// One session's entrants by car number.
    pub fn of(&self, session_id: &str) -> HashMap<&str, &Entrant> {
        self.0.get(session_id).map(|v| v.iter().map(|(n, e, _)| (n.as_str(), e)).collect()).unwrap_or_default()
    }
}
