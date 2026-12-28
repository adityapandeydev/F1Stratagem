//! Versions of the archive's data, read without re-hashing large files: a session's
//! version comes from the sha256 of each file in its manifest (written by f1data);
//! a table's version is the SHA-256 of its file.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;

use super::fingerprint::sha256;
use super::is_sealed;
use crate::archive::Archive;

/// A session listed in `reference/sessions.parquet`.
#[derive(Clone, Debug)]
pub struct SessionInfo {
    pub session_id: String,
    pub event_key: String,
    pub season: i64,
    pub session_type: String,
}

pub struct DataVersions {
    root: PathBuf,
    /// Sessions of non-sealed events, by id.
    pub sessions: BTreeMap<String, SessionInfo>,
    /// Session id -> version (absent when the session has no manifest yet).
    pub session_versions: HashMap<String, String>,
    tables: crate::threads::Kept<String, String>,
    /// The driver skills, made once a run.
    pub skills: crate::level::skill::Skills,
}

/// A session's version: SHA-256 over its manifest's (file, sha256) pairs in file order.
fn session_version(manifest: &Path) -> Result<Option<String>> {
    if !manifest.exists() {
        return Ok(None);
    }
    let m: Value = serde_json::from_slice(&std::fs::read(manifest)?).with_context(|| manifest.display().to_string())?;
    let Some(files) = m.get("files").and_then(Value::as_object) else { return Ok(None) };
    let mut pairs: Vec<(&String, &str)> =
        files.iter().map(|(name, f)| (name, f.get("sha256").and_then(Value::as_str).unwrap_or(""))).collect();
    pairs.sort();
    let joined: String = pairs.iter().map(|(n, s)| format!("{n}\0{s}\0")).collect();
    Ok(Some(sha256(joined.as_bytes())))
}

/// How the laps of such a session are read: named in every version made from them.
pub const STATUS_RULE: &str = "clear and accurate before the first track status";

/// Whether the session's first recorded track status came after its start: the laps before it are read as clear
/// ([`crate::laps::status_and_accuracy`]), which is part of what its outputs are made from.
pub fn status_starts_late(dir: &Path) -> Result<bool> {
    let (status, session) = (dir.join("normalized/track_status.parquet"), dir.join("normalized/session_status.parquet"));
    if !status.exists() || !session.exists() {
        return Ok(false);
    }
    let first = crate::table::Table::read(&status)?.i64s("Time")?.into_iter().flatten().min();
    let s = crate::table::Table::read(&session)?;
    let start = s.strings("Status")?.into_iter().zip(s.i64s("Time")?).filter(|(k, _)| k.as_deref() == Some("Started")).filter_map(|(_, t)| t).min();
    Ok(first.zip(start).is_some_and(|(f, s)| f > s))
}

impl DataVersions {
    pub fn load(archive: &Archive) -> Result<Self> {
        let t = crate::table::Table::read(&archive.root().join("reference/sessions.parquet"))?;
        let ids = t.strings("session_id")?;
        let events = t.strings("event_key")?;
        let seasons = t.i64s("season")?;
        let types = t.strings("session_type")?;
        let mut sessions = BTreeMap::new();
        let mut session_versions = HashMap::new();
        for i in 0..t.len() {
            let (Some(id), Some(event)) = (ids[i].clone(), events[i].clone()) else { continue };
            if is_sealed(&event) {
                continue;
            }
            let dir = archive.session_dir(&id)?;
            if let Some(v) = session_version(&dir.join("manifest.json"))? {
                let v = if status_starts_late(&dir)? { sha256(format!("{v} {STATUS_RULE}").as_bytes()) } else { v };
                session_versions.insert(id.clone(), v);
            }
            sessions.insert(
                id.clone(),
                SessionInfo {
                    session_id: id,
                    event_key: event,
                    season: seasons[i].unwrap_or(0),
                    session_type: types[i].clone().unwrap_or_default(),
                },
            );
        }
        Ok(Self { root: archive.root().to_path_buf(), sessions, session_versions, tables: Default::default(), skills: Default::default() })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Version of a table file under the archive root (e.g. `external/jolpica/tables/results.parquet`),
    /// hashed once per run.
    pub fn table(&self, relative: &str) -> Result<String> {
        let v = self.tables.get_or_make(&relative.to_string(), || {
            let path = self.root.join(relative);
            Ok(sha256(&std::fs::read(&path).with_context(|| format!("reading {}", path.display()))?))
        })?;
        Ok(v.as_ref().clone())
    }
}

#[cfg(test)]
impl DataVersions {
    pub fn empty() -> Self {
        Self {
            root: PathBuf::new(),
            sessions: BTreeMap::new(),
            session_versions: HashMap::new(),
            tables: Default::default(),
            skills: Default::default(),
        }
    }
}
