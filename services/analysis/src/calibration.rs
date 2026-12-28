//! Pinned settings. A setting estimated from data is frozen with the first event it applies to; a recalibration (season-end
//! sweep) adds one that starts at a future weekend, so earlier weekends keep the settings they were made with.
//! `calibration-values` prints today's data-derived values to propose the next.

use anyhow::Result;
use postgres::Transaction;

use crate::level::skill::Kind;
use crate::level::speeds::Source;
use crate::pipeline::DataVersions;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pinned<T: 'static> {
    pub id: &'static str,
    /// First event key the settings apply to.
    pub effective_from: &'static str,
    pub value: T,
}

/// A pinned number.
pub type Version = Pinned<f64>;

/// What a race's speeds vary by from one race to the next: the variance of a gap between teammates is `c` times that of its two stated
/// ranges plus `tau` squared.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RaceNoise {
    pub c: f64,
    pub tau: f64,
}

/// The spread (%) of a gap between teammates on one lap from one session to the next.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct QualiNoise {
    pub dry: f64,
    pub wet: f64,
}

/// Fitted on the dry races of 2018-2025 round each pair's own level of the season; the same values hold for 2018-2021 and for
/// 2022-2025.
pub const RACE_NOISE: &[Pinned<RaceNoise>] = &[Pinned { id: "race-noise/2018", effective_from: "2018-01", value: RaceNoise { c: 2.5, tau: 0.18 } }];

const fn quali(id: &'static str, effective_from: &'static str, dry: f64, wet: f64) -> Pinned<QualiNoise> {
    Pinned { id, effective_from, value: QualiNoise { dry, wet } }
}

/// Set at every season's end from the three seasons before ([`qualifying`]), for the next season's first event on.
pub const QUALI_NOISE: &[Pinned<QualiNoise>] = &[
    quali("quali-noise/1996", "1996-01", 0.45, 1.40),
    quali("quali-noise/1997", "1997-01", 0.5238836494974874, 1.4),
    quali("quali-noise/1998", "1998-01", 0.6183923348950394, 1.4),
    quali("quali-noise/1999", "1999-01", 0.6459124735593751, 1.4),
    quali("quali-noise/2000", "2000-01", 0.6490727180752275, 1.4),
    quali("quali-noise/2001", "2001-01", 0.5894422241410407, 1.4),
    quali("quali-noise/2002", "2002-01", 0.5722646021977051, 1.4),
    quali("quali-noise/2003", "2003-01", 0.5459657511765399, 1.4),
    quali("quali-noise/2004", "2004-01", 0.5603336190538413, 1.4),
    quali("quali-noise/2005", "2005-01", 0.584079701078856, 1.4),
    quali("quali-noise/2006", "2006-01", 0.5969827044946726, 1.4),
    quali("quali-noise/2007", "2007-01", 0.6221876531978019, 1.4),
    quali("quali-noise/2008", "2008-01", 0.5686243758929911, 1.4),
    quali("quali-noise/2009", "2009-01", 0.5475974867992068, 1.4),
    quali("quali-noise/2010", "2010-01", 0.48097402274105516, 1.4),
    quali("quali-noise/2011", "2011-01", 0.4694559288800375, 1.4),
    quali("quali-noise/2012", "2012-01", 0.52060744691712, 1.4),
    quali("quali-noise/2013", "2013-01", 0.5318567562124622, 1.4),
    quali("quali-noise/2014", "2014-01", 0.5492319672980394, 1.4),
    quali("quali-noise/2015", "2015-01", 0.5275292503424666, 1.4),
    quali("quali-noise/2016", "2016-01", 0.5306414107953854, 1.4),
    quali("quali-noise/2017", "2017-01", 0.52758752750797, 1.4),
    quali("quali-noise/2018", "2018-01", 0.5363544593979971, 1.4),
    quali("quali-noise/2019", "2019-01", 0.5067737700804326, 1.4568654981709002),
    quali("quali-noise/2020", "2020-01", 0.4987043480693339, 1.4568654981709002),
    quali("quali-noise/2021", "2021-01", 0.44981629763963676, 1.4709911105049576),
    quali("quali-noise/2022", "2022-01", 0.4989576219156224, 1.398738345721688),
    quali("quali-noise/2023", "2023-01", 0.5076625037538823, 1.3740888190650191),
    quali("quali-noise/2024", "2024-01", 0.5435515315720024, 1.3632285152524939),
    quali("quali-noise/2025", "2025-01", 0.5004541559147242, 1.3944647735369948),
    quali("quali-noise/2026", "2026-01", 0.4571687157787628, 1.4214865272661845),
];

/// The race noise in force at an event.
pub fn race_noise(event: &str) -> &'static Pinned<RaceNoise> {
    in_force(RACE_NOISE, event)
}

/// The qualifying noise in force at an event.
pub fn quali_noise(event: &str) -> &'static Pinned<QualiNoise> {
    in_force(QUALI_NOISE, event)
}

/// All of both, as one fingerprint input.
pub fn noise_identity() -> String {
    format!("{};{}", identity(RACE_NOISE), identity(QUALI_NOISE))
}

/// Seasons behind a qualifying noise, and the gaps that weigh as much as the first value.
const SEASONS: i64 = 3;
const GAPS: f64 = 300.0;

/// The qualifying noise for the season after `season`: every gap between teammates of the three seasons up to it against what was known
/// before its weekend. The variance is the mean of the squared surprise less what the skills were unsure by, drawn towards the first
/// value.
pub fn qualifying(data: &DataVersions, tx: &mut Transaction, season: i64) -> Result<QualiNoise> {
    let years = data.skills.years(data, tx, season)?;
    let mut surprise: [Vec<f64>; 2] = Default::default();
    for (_, year) in years.range(season - SEASONS + 1..=season) {
        for s in year.sessions.iter().filter(|s| matches!(s.source, Source::Lap | Source::WetLap)) {
            let known = data.skills.weekend(data, tx, &s.event)?;
            let wet = s.source == Source::WetLap;
            for (a, b, gap) in s.pairs() {
                let (m, v) = known.terms(Kind::Lap, &[&a.driver, &b.driver], &[f64::from(u8::from(wet)); 2]);
                surprise[usize::from(wet)].push((gap - (m[1] - m[0])).powi(2) - (v[(0, 0)] + v[(1, 1)] - 2.0 * v[(0, 1)]));
            }
        }
    }
    let first = QUALI_NOISE[0].value;
    let of = |e: &[f64], first: f64| {
        let n = e.len() as f64;
        ((e.iter().sum::<f64>() + GAPS * first * first) / (n + GAPS)).max(0.0).sqrt()
    };
    Ok(QualiNoise { dry: of(&surprise[0], first.dry), wet: of(&surprise[1], first.wet) })
}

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
        assert_eq!(quali_noise("1996-01").value.wet, 1.40);
        assert_eq!(quali_noise("2026-05").id, "quali-noise/2026");
        assert_eq!(quali_noise("2025-24").id, "quali-noise/2025");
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
