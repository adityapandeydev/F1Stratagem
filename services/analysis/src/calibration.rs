//! Pinned calibration versions. A calibration is method knowledge estimated from data (owner 2026-12-05): it is frozen as a
//! numbered version with the first event it applies to; a recalibration (season-end sweep) adds a new version effective from a
//! future weekend, so published cards keep the version they were made with. `calibration-values` prints today's data-derived
//! values to propose a new version.

use crate::skills::Settings;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pinned<T: 'static> {
    pub id: &'static str,
    /// First event key the version applies to.
    pub effective_from: &'static str,
    pub value: T,
}

/// A pinned number.
pub type Version = Pinned<f64>;

/// Race skill model settings (D14 adopted: c, tau, drift D, shrinkage L, wet W, extra variance of 1996-2017 times-only gaps).
pub const RACE_SKILL: &[Pinned<Settings>] = &[Pinned {
    id: "race-skill/v1",
    effective_from: "1996-01",
    value: Settings { c: 0.33, tau: 0.36, drift_d: 0.1, shrink_l: 0.5, wet_w: 0.25, history_extra_var: 0.29 * 0.29, tau_q_dry: 0.0, tau_q_wet: 0.0,
                     exp_sd: EXP_SD },
}];

/// Prior SD of the experience effects in both skill models (test C1, adopted 2026-12-08).
pub const EXP_SD: f64 = 0.5;

const fn quali(id: &'static str, effective_from: &'static str, tau_q_dry: f64, tau_q_wet: f64) -> Pinned<Settings> {
    Pinned {
        id,
        effective_from,
        value: Settings { c: 0.0, tau: 0.0, drift_d: 0.1, shrink_l: 0.375, wet_w: 0.25, history_extra_var: 0.0, tau_q_dry, tau_q_wet, exp_sd: EXP_SD },
    }
}

/// Qualifying skill model settings: v1 = D13 correction (pair spreads 0.45 % dry and 1.40 % wet segments); from 1997 the dry
/// and wet spreads recalibrated at each season end from the three seasons before (test B3, adopted 2026-12-08;
/// `skills::quali_noise_recalibration`, printed by `calibration-values`), each applying from the next season's first event.
pub const QUALI_SKILL: &[Pinned<Settings>] = &[
    quali("quali-skill/v1", "1996-01", 0.45, 1.40),
    quali("quali-skill/1997", "1997-01", 0.5236938387784422, 1.4),
    quali("quali-skill/1998", "1998-01", 0.6185005619475958, 1.4),
    quali("quali-skill/1999", "1999-01", 0.6461518413937858, 1.4),
    quali("quali-skill/2000", "2000-01", 0.6491911289620181, 1.4),
    quali("quali-skill/2001", "2001-01", 0.5895577709461767, 1.4),
    quali("quali-skill/2002", "2002-01", 0.5721490037912688, 1.4),
    quali("quali-skill/2003", "2003-01", 0.5461280105295282, 1.4),
    quali("quali-skill/2004", "2004-01", 0.5600193659559365, 1.4),
    quali("quali-skill/2005", "2005-01", 0.5841349083576957, 1.4),
    quali("quali-skill/2006", "2006-01", 0.5967833571247884, 1.4),
    quali("quali-skill/2007", "2007-01", 0.622440054005808, 1.4),
    quali("quali-skill/2008", "2008-01", 0.5689848287927118, 1.4),
    quali("quali-skill/2009", "2009-01", 0.5480362351462282, 1.4),
    quali("quali-skill/2010", "2010-01", 0.48159456569654235, 1.4),
    quali("quali-skill/2011", "2011-01", 0.46984249175580745, 1.4),
    quali("quali-skill/2012", "2012-01", 0.5208192361882327, 1.4),
    quali("quali-skill/2013", "2013-01", 0.532298551370814, 1.4),
    quali("quali-skill/2014", "2014-01", 0.5495571692461038, 1.4),
    quali("quali-skill/2015", "2015-01", 0.52811006975424, 1.4),
    quali("quali-skill/2016", "2016-01", 0.530639549883514, 1.4),
    quali("quali-skill/2017", "2017-01", 0.5282112743493415, 1.4),
    quali("quali-skill/2018", "2018-01", 0.536597603536082, 1.4),
    quali("quali-skill/2019", "2019-01", 0.5071064166167129, 1.456875510295476),
    quali("quali-skill/2020", "2020-01", 0.4983205433710284, 1.456875510295476),
    quali("quali-skill/2021", "2021-01", 0.4497288036616347, 1.471037367764044),
    quali("quali-skill/2022", "2022-01", 0.4987800134362364, 1.3987706554854646),
    quali("quali-skill/2023", "2023-01", 0.5076170371408056, 1.374137222298061),
    quali("quali-skill/2024", "2024-01", 0.5433213641410479, 1.3632414643047004),
    quali("quali-skill/2025", "2025-01", 0.5003595272542402, 1.394457825179952),
    quali("quali-skill/2026", "2026-01", 0.45686031634695157, 1.4214789232580016),
];

/// The race skill settings in force at an event.
pub fn race_skill(event: &str) -> &'static Pinned<Settings> {
    in_force(RACE_SKILL, event)
}

/// The qualifying skill settings in force at an event.
pub fn quali_skill(event: &str) -> &'static Pinned<Settings> {
    in_force(QUALI_SKILL, event)
}

/// Every version of both skill settings, as one fingerprint input.
pub fn skills_identity() -> String {
    format!("{};{}", identity(RACE_SKILL), identity(QUALI_SKILL))
}

/// The skill settings' part of a weekend's card hash: empty under the first versions (they are part of the methods'
/// algorithm versions), else the ids in force, so a later version revises only the cards of the weekends it applies to.
pub fn skill_card_id(event: &str) -> String {
    let (r, q) = (race_skill(event), quali_skill(event));
    if r.id == RACE_SKILL[0].id && q.id == QUALI_SKILL[0].id { String::new() } else { format!("{};{}", r.id, q.id) }
}

/// Car-only race pace: the measurement variance given to pre-2018 (times-only) teammate gaps = the median of the modern
/// Grand Prix rows' calibrated variances through 2025 (v1 = the value the adopted method computed, 2026-12-05).
pub const RACE_HISTORY_M2: &[Version] = &[Version { id: "race-history-m2/v1", effective_from: "1996-01", value: 0.18607804875796158 }];

/// Combined indexes: correlation of a driver's race-day and qualifying-day form (2019-2021 matched dry team-weekends).
pub const RHO_DAY: &[Version] = &[Version { id: "rho-day/v1", effective_from: "2018-01", value: 0.486670146373939 }];

/// The version in force at an event: the latest whose effective-from is not after it.
pub fn in_force<T>(versions: &'static [Pinned<T>], event: &str) -> &'static Pinned<T> {
    versions.iter().filter(|v| v.effective_from <= event).max_by(|a, b| a.effective_from.cmp(b.effective_from)).unwrap_or(&versions[0])
}

/// Every version of a calibration, as one fingerprint input (a new version re-runs the season outputs; card versions change
/// only where the version in force changes).
pub fn identity<T: std::fmt::Debug>(versions: &[Pinned<T>]) -> String {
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
    fn first_skill_versions_leave_card_hashes_unchanged() {
        assert_eq!(skill_card_id("1996-05"), "");
        assert_eq!(skill_card_id("2026-20"), "race-skill/v1;quali-skill/2026");
        assert_eq!(race_skill("2026-20").value.c, 0.33);
        assert_eq!(quali_skill("1996-01").value.tau_q_wet, 1.40);
        assert_eq!(quali_skill("2026-05").id, "quali-skill/2026");
        assert_eq!(quali_skill("2025-24").id, "quali-skill/2025");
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
