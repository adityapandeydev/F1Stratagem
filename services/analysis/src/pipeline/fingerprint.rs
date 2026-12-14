//! Fingerprints: a SHA-256 over an output's kind, algorithm version and input versions.

use std::collections::BTreeMap;

use sha2::{Digest, Sha256};

use super::versions::{status_starts_late, STATUS_RULE};

/// Input name (e.g. `session/2024-05-4`, `jolpica/results`) -> version.
pub type Inputs = BTreeMap<String, String>;

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha256(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// The fingerprint of one target. Inputs are hashed in name order, so the order they
/// were collected in never matters.
pub fn fingerprint(kind: &str, algorithm_version: i32, inputs: &Inputs) -> String {
    let mut h = Sha256::new();
    h.update(kind.as_bytes());
    h.update([0]);
    h.update(algorithm_version.to_le_bytes());
    for (name, version) in inputs {
        h.update(name.as_bytes());
        h.update([0]);
        h.update(version.as_bytes());
        h.update([0]);
    }
    hex(&h.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_changes_with_any_part() {
        let mut a = Inputs::new();
        a.insert("session/x".into(), "1".into());
        let base = fingerprint("k", 1, &a);
        assert_eq!(base, fingerprint("k", 1, &a.clone()));
        assert_ne!(base, fingerprint("k", 2, &a));
        assert_ne!(base, fingerprint("j", 1, &a));
        let mut b = a.clone();
        b.insert("session/x".into(), "2".into());
        assert_ne!(base, fingerprint("k", 1, &b));
        // names and versions cannot run into each other
        let mut c = Inputs::new();
        c.insert("session/x1".into(), String::new());
        let mut d = Inputs::new();
        d.insert("session/x".into(), "1".into());
        assert_ne!(fingerprint("k", 1, &c), fingerprint("k", 1, &d));
    }
}

/// Canonical text of what one card or weekend used, hashed (floats by their exact bits).
#[derive(Default)]
pub struct InputHash(String);

impl InputHash {
    pub fn new(label: &str) -> Self {
        InputHash(format!("{label}|"))
    }

    pub fn text(&mut self, s: &str) -> &mut Self {
        self.0.push_str(s);
        self.0.push('|');
        self
    }

    pub fn num(&mut self, v: f64) -> &mut Self {
        self.0.push_str(&format!("{:016x}|", v.to_bits()));
        self
    }

    pub fn opt(&mut self, v: Option<f64>) -> &mut Self {
        match v {
            Some(x) => self.num(x),
            None => self.text("-"),
        }
    }

    pub fn finish(&self) -> String {
        sha256(self.0.as_bytes())
    }
}

/// Insert one input hash row of an output.
pub fn record_input(tx: &mut postgres::Transaction, output_id: i64, kind: &str, event: &str, session: &str, hash: &str) -> anyhow::Result<()> {
    tx.execute("insert into analysis.event_inputs (output_id, kind, event_key, session, input_hash) values ($1,$2,$3,$4,$5)",
               &[&output_id, &kind, &event, &session, &hash])?;
    Ok(())
}

/// Upstream input hashes of the given outputs: (kind, event, session) -> hash.
pub fn upstream_inputs<C: postgres::GenericClient>(c: &mut C, outputs: &[i64]) -> anyhow::Result<std::collections::BTreeMap<(String, String, String), String>> {
    Ok(c.query("select kind, event_key, session, input_hash from analysis.event_inputs where output_id = any($1)", &[&outputs])?
        .iter()
        .map(|r| ((r.get(0), r.get(1), r.get(2)), r.get(3)))
        .collect())
}

/// What each race's pace output actually used, per event: its algorithm version, the checksum of the one session file it reads
/// (normalized/laps.parquet, from the session manifest) with how it is read ([`STATUS_RULE`]), the entrant list version, and the earlier-race tyre wear it borrowed
/// (donor events and rates). Narrower than the output fingerprint, which covers the whole session folder (a results-only
/// correction) and every earlier race (any could have lent tyre wear).
pub fn race_inputs_used<C: postgres::GenericClient>(c: &mut C, race_outputs: &[i64], root: &std::path::Path)
    -> anyhow::Result<std::collections::BTreeMap<String, String>> {
    let mut out = std::collections::BTreeMap::new();
    for r in c.query(
        "select p.event_key, p.session_id, p.season, o.algorithm_version, coalesce(o.inputs ->> ('entrants/' || p.session_id), 'none'),
                coalesce(p.historical_wear::text, '-')
         from analysis.race_pace p join analysis.outputs o on o.id = p.output_id where p.output_id = any($1)",
        &[&race_outputs],
    )? {
        let (ev, sid, season, v, ent, w): (String, String, i32, i32, String, String) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4), r.get(5));
        let dir = root.join("sessions").join(season.to_string()).join(&sid);
        let read_as = if status_starts_late(&dir)? { format!(", {STATUS_RULE}") } else { String::new() };
        let laps = std::fs::read(dir.join("manifest.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .and_then(|m| m["files"]["normalized/laps.parquet"]["sha256"].as_str().map(String::from))
            .unwrap_or_else(|| "none".into());
        out.insert(ev, format!("pace.race/v{v}|laps {laps}{read_as}|entrants {ent}|{w}"));
    }
    Ok(out)
}

/// The race pace output ids a target declares ("pace.race/<session id>" inputs), by fingerprint.
pub fn race_outputs<C: postgres::GenericClient>(c: &mut C, inputs: &Inputs) -> anyhow::Result<Vec<i64>> {
    let mut ids = Vec::new();
    for (k, fp) in inputs {
        let Some(sid) = k.strip_prefix("pace.race/") else { continue };
        if let Some(r) = c.query_opt("select id from analysis.outputs where kind = 'pace.race' and scope_key = $1 and fingerprint = $2 order by id desc limit 1",
                                     &[&sid, fp])? {
            ids.push(r.get(0));
        }
    }
    Ok(ids)
}
