//! Pinned calibration versions. A calibration is method knowledge estimated from data (owner 2026-12-05): it is frozen as a
//! numbered version with the first event it applies to; a recalibration (season-end sweep) adds a new version effective from a
//! future weekend, so published cards keep the version they were made with. `calibration-values` prints today's data-derived
//! values to propose a new version.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Version {
    pub id: &'static str,
    /// First event key the version applies to.
    pub effective_from: &'static str,
    pub value: f64,
}

/// Car-only race pace: the measurement variance given to pre-2018 (times-only) teammate gaps = the median of the modern
/// Grand Prix rows' calibrated variances through 2025 (v1 = the value the adopted method computed, 2026-12-05).
pub const RACE_HISTORY_M2: &[Version] = &[Version { id: "race-history-m2/v1", effective_from: "1996-01", value: 0.18607804875796158 }];

/// Combined indexes: correlation of a driver's race-day and qualifying-day form (2019-2021 matched dry team-weekends).
pub const RHO_DAY: &[Version] = &[Version { id: "rho-day/v1", effective_from: "2018-01", value: 0.486670146373939 }];

/// The version in force at an event: the latest whose effective-from is not after it.
pub fn in_force(versions: &'static [Version], event: &str) -> &'static Version {
    versions.iter().filter(|v| v.effective_from <= event).max_by(|a, b| a.effective_from.cmp(b.effective_from)).unwrap_or(&versions[0])
}

/// Every version of a calibration, as one fingerprint input (a new version re-runs the season outputs; card versions change
/// only where the version in force changes).
pub fn identity(versions: &[Version]) -> String {
    versions.iter().map(|v| format!("{}@{}={:?}", v.id, v.effective_from, v.value)).collect::<Vec<_>>().join(";")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_graph_settings_match_the_pinned_rho() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../config/history/driver-graph-settings.json")).unwrap();
        assert!((config["shared_day_form_rho"]["value"].as_f64().unwrap() - RHO_DAY[0].value).abs() < 1e-15);
    }

    #[test]
    fn a_new_version_reaches_only_events_from_its_effective_event() {
        static V: &[Version] = &[Version { id: "x/v1", effective_from: "1996-01", value: 1.0 }, Version { id: "x/v2", effective_from: "2027-05", value: 2.0 }];
        assert_eq!(in_force(V, "2026-23").id, "x/v1");
        assert_eq!(in_force(V, "2027-04").id, "x/v1");
        assert_eq!(in_force(V, "2027-05").id, "x/v2");
        assert_eq!(in_force(V, "2028-01").id, "x/v2");
    }
}
