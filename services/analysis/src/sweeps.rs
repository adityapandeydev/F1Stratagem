//! What `f1data race sweep SEASON` left behind: `sweeps/SEASON.json` in the archive.

use std::path::Path;

use anyhow::{ensure, Context, Result};
use serde::Deserialize;

#[derive(Deserialize)]
struct Sweep {
    season: i32,
    through: Option<String>,
    finished_utc: Option<String>,
}

/// The last event the season's sweep covered; an error while it is not finished.
pub fn finished(root: &Path, season: i32) -> Result<String> {
    let path = root.join("sweeps").join(format!("{season}.json"));
    let text = std::fs::read(&path).with_context(|| format!("{}: run `f1data race sweep {season}` first", path.display()))?;
    let s: Sweep = serde_json::from_slice(&text).with_context(|| path.display().to_string())?;
    ensure!(s.season == season && s.finished_utc.is_some(), "the sweep of {season} is not finished: run `f1data race sweep {season}` again");
    s.through.with_context(|| format!("{}: no last event", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_finished_sweep_counts() {
        let root = std::env::temp_dir().join(format!("sweeps-{}", std::process::id()));
        std::fs::create_dir_all(root.join("sweeps")).unwrap();
        let write = |text: &str| std::fs::write(root.join("sweeps/2027.json"), text).unwrap();
        assert!(finished(&root, 2027).is_err());
        write(r#"{"season": 2027, "through": "2027-13", "checked": ["2027-01"]}"#);
        assert!(finished(&root, 2027).is_err());
        write(r#"{"season": 2027, "through": "2027-13", "checked": [], "finished_utc": "2027-08-18T05:00:00+00:00"}"#);
        assert_eq!(finished(&root, 2027).unwrap(), "2027-13");
        std::fs::remove_dir_all(root).unwrap();
    }
}
