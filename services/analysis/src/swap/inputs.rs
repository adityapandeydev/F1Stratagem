//! What a swap is made from: the season's measured pace, the skills race by race as known at its end, what broke and who was sent back on the
//! grid (all from the tables, [`super::measured`]), and how the races of the season run (a file of the prediction engine,
//! `race-settings/1`).

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};

/// One value for race pace and one for qualifying pace.
#[derive(Debug, Clone, Serialize)]
pub struct Kinds<T> {
    pub race: T,
    pub qualifying: T,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Race,
    Qualifying,
}

pub const KINDS: [Kind; 2] = [Kind::Race, Kind::Qualifying];

impl<T> Kinds<T> {
    pub fn get(&self, kind: Kind) -> &T {
        match kind {
            Kind::Race => &self.race,
            Kind::Qualifying => &self.qualifying,
        }
    }

    pub fn get_mut(&mut self, kind: Kind) -> &mut T {
        match kind {
            Kind::Race => &mut self.race,
            Kind::Qualifying => &mut self.qualifying,
        }
    }
}

/// How far measured pace is from the truth, and the form of a day, in % of a lap.
#[derive(Debug, Clone, Serialize)]
pub struct Spreads {
    pub c: f64,
    pub tau: f64,
    pub tau_q_dry: f64,
    pub tau_q_wet: f64,
}

/// A driver's skill (`season` given) or wet adjustment (`season` none) at every race of the season; its place in the list is its row in the
/// covariance. `sd_pct`: how unsure the average over the season is.
#[derive(Debug, Clone, Serialize)]
pub struct Param {
    pub driver: String,
    pub season: Option<i64>,
    pub by_race: Vec<f64>,
    pub sd_pct: f64,
}

/// The covariance of a driver's race skill (`race`, its place in the list) and qualifying skill.
#[derive(Debug, Clone, Serialize)]
pub struct Cross {
    pub race: usize,
    pub qualifying: usize,
    pub cov: f64,
}

/// A measured gap to the quickest, % of a lap. `range_var`: the variance its stated range stands for.
#[derive(Debug, Clone, Serialize)]
pub struct RacePace {
    pub gap_pct: f64,
    pub range_var: f64,
    pub wet_share: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct QualifyingPace {
    pub gap_pct: f64,
    /// The part of qualifying it was set in was wet.
    pub wet: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeatPace {
    pub driver: String,
    pub team: String,
    pub race: Option<RacePace>,
    pub qualifying: Option<QualifyingPace>,
}

/// A car without its drivers: `raw_pct`, from which the skills of the drivers it was measured with are taken (`coef`, by their place
/// in the list of skills).
#[derive(Debug, Clone, Serialize)]
pub struct CarPace {
    pub raw_pct: f64,
    pub wet_share: f64,
    pub noise_var: f64,
    pub coef: BTreeMap<usize, f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Car {
    pub team: String,
    pub race: Option<CarPace>,
    pub qualifying: Option<CarPace>,
}

impl Car {
    pub fn get(&self, kind: Kind) -> Option<&CarPace> {
        match kind {
            Kind::Race => self.race.as_ref(),
            Kind::Qualifying => self.qualifying.as_ref(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MeasuredRace {
    pub event_key: String,
    pub seats: Vec<SeatPace>,
    pub cars: Vec<Car>,
}

/// A season's measured pace and the skills as known at its end.
#[derive(Debug, Clone, Serialize)]
pub struct Season {
    pub season: i64,
    pub spreads: Spreads,
    pub params: Kinds<Vec<Param>>,
    pub cov: Kinds<Vec<Vec<f64>>>,
    pub together: Vec<Cross>,
    pub races: Vec<MeasuredRace>,
}

#[derive(Debug, Clone)]
pub struct Skill {
    pub by_race: Vec<f64>,
    pub sd_pct: f64,
    /// What the rain adds: at every race, its spread, and its covariance with the skill.
    pub wet: Vec<f64>,
    pub wet_sd: f64,
    pub both: f64,
}

/// A driver as good as in another season, race by race ([`carried`]), in % of a lap of the season they are put in.
#[derive(Debug, Clone)]
pub struct Guest {
    pub driver: String,
    pub year: i64,
    pub skill: Kinds<Skill>,
    /// The covariance of the race and the qualifying skill.
    pub other: f64,
    /// None: before 2018, or no race with a place to fight for; then the average.
    pub traits: Option<Traits>,
}

/// A car that broke down in a Grand Prix or sprint, after so many laps.
#[derive(Debug, Clone, Serialize)]
pub struct Breakdown {
    pub event_key: String,
    pub sprint: bool,
    pub driver: String,
    pub laps: i32,
}

/// A drop on the grid; `of_car`: the car's (parts, work on it), else the driver's.
#[derive(Debug, Clone, Serialize)]
pub struct Penalty {
    pub event_key: String,
    pub sprint: bool,
    pub driver: String,
    pub places: Option<i32>,
    pub back_of_grid: bool,
    pub pit_lane: bool,
    pub of_car: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Points {
    pub race: Vec<f64>,
    pub sprint: Vec<f64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BySlot {
    pub level: f64,
    pub slope: f64,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub struct Traits {
    pub attack: f64,
    pub defence: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Disqualified {
    pub event_key: String,
    pub session: String,
    pub driver_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NeutralLaps {
    pub sc: Vec<usize>,
    pub vsc: Vec<usize>,
    pub red: Vec<usize>,
}

/// A car that took the start.
#[derive(Debug, Clone, Deserialize)]
pub struct Starter {
    pub driver_id: String,
    pub accident: f64,
    pub wear_team: Option<usize>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RaceSettings {
    pub event_key: String,
    pub sprint: bool,
    pub points_share: f64,
    pub grid_rule: String,
    pub laps: usize,
    pub lap_seconds: f64,
    pub pass_coef: Vec<f64>,
    pub exit_shift: f64,
    pub circuit_term: f64,
    pub neutral_hazard: Vec<f64>,
    pub neutral_kinds: [f64; 3],
    pub neutral_laps: NeutralLaps,
    pub red_end: f64,
    pub wear: f64,
    pub pit_loss: f64,
    pub neutral_stop_ratio: f64,
    pub stops: f64,
    pub team_wear_mean: Vec<f64>,
    pub team_wear_sd: Vec<f64>,
    pub cars: Vec<Starter>,
}

/// How the races of a season run: everything the simulator reads besides pace, grid and drivers.
#[derive(Debug, Clone, Deserialize)]
pub struct Settings {
    pub schema: String,
    pub season: i64,
    pub points: Points,
    pub fastest_lap_point: bool,
    pub fastest_by_place: Vec<f64>,
    pub sprint_sets_grid: bool,
    pub sprint_accident_share: f64,
    pub accident_by_slot: BySlot,
    pub start_spacing: f64,
    pub lap_noise_pct: f64,
    pub battle_gap: f64,
    pub min_follow: f64,
    pub sc_gap: f64,
    pub stop_window: usize,
    pub stop_bands: [usize; 2],
    pub slow_stops: Vec<f64>,
    pub stop_changes: Vec<[f64; 3]>,
    pub follow: Vec<f64>,
    pub follow_release: f64,
    pub stop_shares: Vec<f64>,
    pub drivers: HashMap<String, Traits>,
    pub disqualified: Vec<Disqualified>,
    pub races: Vec<RaceSettings>,
}

/// Where the prediction engine puts the settings of a season's races, under the archive's root.
pub fn settings_file(season: i64) -> String {
    format!("simulations/race-settings/{season}.json")
}

pub fn read_settings(root: &Path, season: i64) -> Result<Settings> {
    let path = root.join(settings_file(season));
    let bytes = std::fs::read(&path).with_context(|| path.display().to_string())?;
    let s: Settings = serde_json::from_slice(&bytes).with_context(|| path.display().to_string())?;
    ensure!(s.schema == "race-settings/1" && s.season == season, "{}: {} of {}", path.display(), s.schema, s.season);
    Ok(s)
}

/// Straight between the values, `x` counted from the first; held at the ends.
fn between(v: &[(f64, f64)], x: f64) -> f64 {
    let i = v.partition_point(|p| p.0 <= x);
    match (i.checked_sub(1).map(|i| v[i]), v.get(i)) {
        (Some(a), Some(b)) => a.1 + (b.1 - a.1) * (x - a.0) / (b.0 - a.0),
        (Some(a), None) => a.1,
        (None, b) => b.map_or(f64::NAN, |b| b.1),
    }
}

/// A driver's figure at every race of their season: one they missed lies between the races around it.
pub fn every_race(v: &[Option<f64>]) -> Vec<f64> {
    let known: Vec<(f64, f64)> = v.iter().enumerate().filter_map(|(i, x)| Some((i as f64, (*x)?))).collect();
    (0..v.len()).map(|i| between(&known, i as f64)).collect()
}

/// A driver's own races of one season over the `n` races of another: the first at the first, the last at the last, stretched between.
pub fn carried(v: &[Option<f64>], n: usize) -> Vec<f64> {
    let own: Vec<(f64, f64)> = v.iter().flatten().enumerate().map(|(i, x)| (i as f64, *x)).collect();
    let step = if n > 1 { own.len().saturating_sub(1) as f64 / (n - 1) as f64 } else { 0.0 };
    (0..n).map(|i| between(&own, i as f64 * step)).collect()
}

/// The name of a driver as good as in another season: they can meet themselves in one race.
pub fn guest_name(driver: &str, year: i64) -> String {
    format!("{driver}@{year}")
}

impl Season {
    /// The season with the skill of a driver of another one, who is independent of everybody in it.
    pub fn with_guest(&self, guest: &Guest) -> Result<Season> {
        let mut out = self.clone();
        for kind in KINDS {
            let skill = guest.skill.get(kind);
            let params = out.params.get_mut(kind);
            let size = params.len();
            let (sd, both) = (skill.wet_sd, skill.both);
            let block = [[skill.sd_pct * skill.sd_pct, both], [both, sd * sd]];
            params.push(Param { driver: guest.driver.clone(), season: Some(guest.year), by_race: skill.by_race.clone(), sd_pct: skill.sd_pct });
            params.push(Param { driver: guest_name(&guest.driver, guest.year), season: None, by_race: skill.wet.clone(), sd_pct: sd });
            let cov = out.cov.get_mut(kind);
            cov.iter_mut().for_each(|row| row.resize(size + block.len(), 0.0));
            cov.extend(block.into_iter().map(|b| [vec![0.0; size], b.to_vec()].concat()));
        }
        let (race, qualifying) = (self.params.race.len(), self.params.qualifying.len());
        out.together.push(Cross { race, qualifying, cov: guest.other });
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missed_race_lies_between_the_ones_around_it() {
        assert_eq!(every_race(&[None, Some(1.0), None, None, Some(4.0), None]), [1.0, 1.0, 2.0, 3.0, 4.0, 4.0]);
    }

    #[test]
    fn another_season_is_carried_over_from_its_first_race_to_its_last() {
        assert_eq!(carried(&[Some(0.0), None, Some(1.0), Some(4.0)], 5), [0.0, 0.5, 1.0, 2.5, 4.0]);
        assert_eq!(carried(&[None, Some(2.0)], 3), [2.0; 3]);
        assert_eq!(carried(&[Some(3.0), Some(5.0)], 1), [3.0]);
    }
}
