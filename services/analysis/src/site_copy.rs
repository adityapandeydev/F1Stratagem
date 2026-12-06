//! The site's catalog of published measures (`config/catalog.json`) and their reader-facing wording
//! (`config/wording.json`), published with the data: the API serves them from the database.

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};

pub const CATALOG: &str = include_str!("../config/catalog.json");
pub const WORDING: &str = include_str!("../config/wording.json");

pub struct SiteCopy;

impl SiteCopy {
    pub fn new() -> Self {
        SiteCopy
    }
}

impl Default for SiteCopy {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for SiteCopy {
    fn kind(&self) -> &'static str {
        "site.copy"
    }

    fn stage(&self) -> Stage {
        Stage::Card
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, _data: &DataVersions) -> Result<Vec<Target>> {
        Ok(vec![Target {
            scope_key: "site".into(),
            as_of_event: String::new(),
            inputs: Inputs::from([
                ("config/catalog".to_string(), sha256(CATALOG.as_bytes())),
                ("config/wording".to_string(), sha256(WORDING.as_bytes())),
            ]),
        }])
    }

    fn compute(&self, _target: &Target, _data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let catalog: serde_json::Value = serde_json::from_str(CATALOG).context("catalog.json")?;
        let wording: serde_json::Value = serde_json::from_str(WORDING).context("wording.json")?;
        tx.execute("insert into analysis.site_copy (output_id, catalog, wording) values ($1, $2, $3)",
                   &[&output_id, &catalog, &wording])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_names_known_measures_with_wording() {
        let c: serde_json::Value = serde_json::from_str(CATALOG).unwrap();
        let w: serde_json::Value = serde_json::from_str(WORDING).unwrap();
        let mut keys = std::collections::BTreeSet::new();
        for m in c["measures"].as_array().unwrap() {
            let key = m["key"].as_str().unwrap();
            assert!(keys.insert(key), "duplicate key {key}");
            assert!(key.chars().all(|ch| ch.is_ascii_lowercase() || ch == '-'), "key {key} is not a slug");
            if m["family"] == "pace" {
                assert!(w["measures"][m["measure"].as_str().unwrap()]["title"].is_string(), "no wording for {key}");
            }
        }
    }
}
