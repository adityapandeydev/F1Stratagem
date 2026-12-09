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

/// Race skill model settings (D14 adopted: c, tau, drift D, shrinkage L, wet W, extra variance of 1996-2017 times-only gaps);
/// v2: the 1996-2017 wet, mixed and undecided-weather races enter as wet observations with extra variance 0.97^2 (test 2,
/// adopted 2026-12-09).
pub const RACE_SKILL: &[Pinned<Settings>] = &[Pinned {
    id: "race-skill/v2",
    effective_from: "1996-01",
    value: Settings { c: 0.33, tau: 0.36, drift_d: 0.1, shrink_l: 0.5, wet_w: 0.25, history_extra_var: 0.29 * 0.29, history_wet_extra_var: 0.97 * 0.97,
                     tau_q_dry: 0.0, tau_q_wet: 0.0, exp_sd: EXP_SD },
}];

/// Prior SD of the experience effects in both skill models (test C1, adopted 2026-12-08).
pub const EXP_SD: f64 = 0.5;

const fn quali(id: &'static str, effective_from: &'static str, tau_q_dry: f64, tau_q_wet: f64) -> Pinned<Settings> {
    Pinned {
        id,
        effective_from,
        value: Settings { c: 0.0, tau: 0.0, drift_d: 0.1, shrink_l: 0.375, wet_w: 0.25, history_extra_var: 0.0, history_wet_extra_var: 0.0, tau_q_dry, tau_q_wet, exp_sd: EXP_SD },
    }
}

/// Qualifying skill model settings: v1 = D13 correction (pair spreads 0.45 % dry and 1.40 % wet segments); from 1997 the dry
/// and wet spreads recalibrated at each season end from the three seasons before (test B3, adopted 2026-12-08;
/// `skills::quali_noise_recalibration`, printed by `calibration-values`), each applying from the next season's first event.
pub const QUALI_SKILL: &[Pinned<Settings>] = &[
    quali("quali-skill/v1", "1996-01", 0.45, 1.40),
    quali("quali-skill/1997", "1997-01", 0.5238836494974874, 1.4),
    quali("quali-skill/1998", "1998-01", 0.6183923348950394, 1.4),
    quali("quali-skill/1999", "1999-01", 0.6459124735593751, 1.4),
    quali("quali-skill/2000", "2000-01", 0.6490727180752275, 1.4),
    quali("quali-skill/2001", "2001-01", 0.5894422241410407, 1.4),
    quali("quali-skill/2002", "2002-01", 0.5722646021977051, 1.4),
    quali("quali-skill/2003", "2003-01", 0.5459657511765399, 1.4),
    quali("quali-skill/2004", "2004-01", 0.5603336190538413, 1.4),
    quali("quali-skill/2005", "2005-01", 0.584079701078856, 1.4),
    quali("quali-skill/2006", "2006-01", 0.5969827044946726, 1.4),
    quali("quali-skill/2007", "2007-01", 0.6221876531978019, 1.4),
    quali("quali-skill/2008", "2008-01", 0.5686243758929911, 1.4),
    quali("quali-skill/2009", "2009-01", 0.5475974867992068, 1.4),
    quali("quali-skill/2010", "2010-01", 0.48097402274105516, 1.4),
    quali("quali-skill/2011", "2011-01", 0.4694559288800375, 1.4),
    quali("quali-skill/2012", "2012-01", 0.52060744691712, 1.4),
    quali("quali-skill/2013", "2013-01", 0.5318567562124622, 1.4),
    quali("quali-skill/2014", "2014-01", 0.5492319672980394, 1.4),
    quali("quali-skill/2015", "2015-01", 0.5275292503424666, 1.4),
    quali("quali-skill/2016", "2016-01", 0.5306414107953854, 1.4),
    quali("quali-skill/2017", "2017-01", 0.52758752750797, 1.4),
    quali("quali-skill/2018", "2018-01", 0.5363544593979971, 1.4),
    quali("quali-skill/2019", "2019-01", 0.5067737700804326, 1.4568654981709002),
    quali("quali-skill/2020", "2020-01", 0.4987043480693339, 1.4568654981709002),
    quali("quali-skill/2021", "2021-01", 0.44981629763963676, 1.4709911105049576),
    quali("quali-skill/2022", "2022-01", 0.4989576219156224, 1.398738345721688),
    quali("quali-skill/2023", "2023-01", 0.5076625037538823, 1.3740888190650191),
    quali("quali-skill/2024", "2024-01", 0.5435515315720024, 1.3632285152524939),
    quali("quali-skill/2025", "2025-01", 0.5004541559147242, 1.3944647735369948),
    quali("quali-skill/2026", "2026-01", 0.4571687157787628, 1.4214865272661845),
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
/// Race cards carry only the race settings and qualifying cards only the qualifying settings, so a qualifying pin never
/// reissues a race card (and the reverse); the stored skills (both kinds) carry both.
pub fn race_card_id(event: &str) -> String {
    first_or_id(RACE_SKILL, race_skill(event).id)
}

pub fn quali_card_id(event: &str) -> String {
    first_or_id(QUALI_SKILL, quali_skill(event).id)
}

pub fn skill_card_id(event: &str) -> String {
    let (r, q) = (race_card_id(event), quali_card_id(event));
    if r.is_empty() && q.is_empty() { String::new() } else { format!("{};{}", race_skill(event).id, quali_skill(event).id) }
}

fn first_or_id<T>(versions: &[Pinned<T>], id: &'static str) -> String {
    if id == versions[0].id { String::new() } else { id.to_string() }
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
        assert_eq!(skill_card_id("2026-20"), "race-skill/v2;quali-skill/2026");
    }

    #[test]
    fn a_qualifying_pin_leaves_race_card_hashes_alone() {
        // every season from 1997 has its own qualifying pin, the race settings are still the first version
        for ev in ["1996-05", "1997-01", "2025-24", "2026-20"] {
            assert_eq!(race_card_id(ev), "", "{ev}");
        }
        assert_eq!((quali_card_id("1996-05").as_str(), quali_card_id("2026-20").as_str()), ("", "quali-skill/2026"));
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
