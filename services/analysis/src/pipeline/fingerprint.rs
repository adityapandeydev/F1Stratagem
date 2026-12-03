//! Fingerprints: a SHA-256 over an output's kind, algorithm version and input versions.

use std::collections::BTreeMap;

use sha2::{Digest, Sha256};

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
