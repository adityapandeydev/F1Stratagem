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
    quali("quali-noise/1997", "1997-01", 0.782849469305357, 1.4),
    quali("quali-noise/1998", "1998-01", 0.6931811874347358, 1.4),
    quali("quali-noise/1999", "1999-01", 0.5652089753988639, 1.4),
    quali("quali-noise/2000", "2000-01", 0.5750587635130956, 1.4),
    quali("quali-noise/2001", "2001-01", 0.5396212386679271, 1.4),
    quali("quali-noise/2002", "2002-01", 0.5304972268011869, 1.4),
    quali("quali-noise/2003", "2003-01", 0.5283389042770839, 1.4),
    quali("quali-noise/2004", "2004-01", 0.5898816725924797, 1.4),
    quali("quali-noise/2005", "2005-01", 0.627174266008146, 1.4),
    quali("quali-noise/2006", "2006-01", 0.6453887579490224, 1.4),
    quali("quali-noise/2007", "2007-01", 0.6125862725887876, 1.4),
    quali("quali-noise/2008", "2008-01", 0.5403674939972449, 1.4),
    quali("quali-noise/2009", "2009-01", 0.5075036918423041, 1.4),
    quali("quali-noise/2010", "2010-01", 0.45327918525972377, 1.4),
    quali("quali-noise/2011", "2011-01", 0.46634746870160165, 1.4),
    quali("quali-noise/2012", "2012-01", 0.5271846619292108, 1.4),
    quali("quali-noise/2013", "2013-01", 0.5534639764352935, 1.4),
    quali("quali-noise/2014", "2014-01", 0.5661145000473647, 1.4),
    quali("quali-noise/2015", "2015-01", 0.5518593446008494, 1.4),
    quali("quali-noise/2016", "2016-01", 0.5601548022470509, 1.4),
    quali("quali-noise/2017", "2017-01", 0.5552861874051856, 1.4),
    quali("quali-noise/2018", "2018-01", 0.5650648649871753, 1.4),
    quali("quali-noise/2019", "2019-01", 0.5437342927815484, 1.4156439415478457),
    quali("quali-noise/2020", "2020-01", 0.5388049215896238, 1.4156439415478457),
    quali("quali-noise/2021", "2021-01", 0.49714356331231874, 1.438604342636793),
    quali("quali-noise/2022", "2022-01", 0.5574012803259505, 1.408804445211261),
    quali("quali-noise/2023", "2023-01", 0.5561963220578033, 1.3929474380620552),
    quali("quali-noise/2024", "2024-01", 0.5931469946178956, 1.3818172855839779),
    quali("quali-noise/2025", "2025-01", 0.5124442186681532, 1.4058442714300472),
    quali("quali-noise/2026", "2026-01", 0.4691085279780453, 1.4245665142504906),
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
