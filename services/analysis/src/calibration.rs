//! Pinned settings. A setting estimated from data is frozen with the first event it applies to; a recalibration (season-end
//! sweep) adds one that starts at a future weekend, so earlier weekends keep the settings they were made with.
//! `calibration-values` prints today's data-derived values to propose the next.

use crate::skills::Settings;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pinned<T: 'static> {
    pub id: &'static str,
    /// First event key the settings apply to.
    pub effective_from: &'static str,
    pub value: T,
}

/// A pinned number.
pub type Version = Pinned<f64>;

/// The whole variance of a 1996-2017 times-only teammate gap: in the dry, and in a wet, mixed or undecided race.
const HISTORY_DRY_VAR: f64 = 0.27510655609012;
const HISTORY_WET_VAR: f64 = 1.13190655609012;
/// The variance of a gap between teammates from 2018 is `C` times that of its two ranges plus `TAU` squared. Fitted on the dry races of
/// 2018-2025 round each pair's own level of the season; the same values hold for 2018-2021 and for 2022-2025.
const C: f64 = 2.5;
const TAU: f64 = 0.18;
/// The median variance of the two ranges of a teammate gap from 2018 to 2025.
const PAIR_M2: f64 = 0.0386;

/// Race skill model settings: c, tau, drift D, shrinkage L, wet W, and what the 1996-2017 times-only gaps have in variance beyond a
/// usual gap of the later years (wet, mixed and undecided races enter as wet observations). Settings are named by the season they
/// start with.
pub const RACE_SKILL: &[Pinned<Settings>] = &[Pinned {
    id: "race-skill/1996",
    effective_from: "1996-01",
    value: Settings { c: C, tau: TAU, drift_d: 0.1, shrink_l: 0.5, wet_w: 0.25, history_extra_var: HISTORY_DRY_VAR - C * PAIR_M2 - TAU * TAU,
                     history_wet_extra_var: HISTORY_WET_VAR - C * PAIR_M2 - TAU * TAU,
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

/// Qualifying skill model settings: 1996 = pair spreads 0.45 % dry and 1.40 % wet; from 1997 the dry
/// and wet spreads recalibrated at each season end from the three seasons before (test B3, adopted 2026-12-08;
/// `skills::quali_noise_recalibration`, printed by `calibration-values`), each applying from the next season's first event.
pub const QUALI_SKILL: &[Pinned<Settings>] = &[
    quali("quali-skill/1996", "1996-01", 0.45, 1.40),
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

/// All of both skill settings, as one fingerprint input.
pub fn skills_identity() -> String {
    format!("{};{}", identity(RACE_SKILL), identity(QUALI_SKILL))
}

/// Car-only race pace: the measurement variance given to pre-2018 (times-only) teammate gaps.
pub const RACE_HISTORY_M2: &[Version] = &[Version { id: "race-history-m2/1996", effective_from: "1996-01", value: PAIR_M2 }];

/// Combined indexes: correlation of a driver's race-day and qualifying-day form (2019-2021 matched dry team-weekends).
pub const RHO_DAY: &[Version] = &[Version { id: "rho-day/2018", effective_from: "2018-01", value: 0.486670146373939 }];

/// The settings in force at an event: the latest whose effective-from is not after it.
pub fn in_force<T>(versions: &'static [Pinned<T>], event: &str) -> &'static Pinned<T> {
    versions.iter().filter(|v| v.effective_from <= event).max_by(|a, b| a.effective_from.cmp(b.effective_from)).unwrap_or(&versions[0])
}

/// All of a setting's values, as one fingerprint input.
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
    fn the_settings_in_force_follow_the_season() {
        assert_eq!(race_skill("2026-20").value.c, C);
        assert_eq!(quali_skill("1996-01").value.tau_q_wet, 1.40);
        assert_eq!(quali_skill("2026-05").id, "quali-skill/2026");
        assert_eq!(quali_skill("2025-24").id, "quali-skill/2025");
    }

    #[test]
    fn new_settings_reach_only_events_from_their_first_event() {
        static V: &[Version] = &[Version { id: "x/1996", effective_from: "1996-01", value: 1.0 }, Version { id: "x/2027", effective_from: "2027-05", value: 2.0 }];
        assert_eq!(in_force(V, "2026-23").id, "x/1996");
        assert_eq!(in_force(V, "2027-04").id, "x/1996");
        assert_eq!(in_force(V, "2027-05").id, "x/2027");
        assert_eq!(in_force(V, "2028-01").id, "x/2027");
    }
}
