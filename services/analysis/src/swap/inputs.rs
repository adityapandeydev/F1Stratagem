//! What a swap is made from: the season's measured pace, the skills as known at its end, what broke and who was sent back on the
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

/// A fitted skill (`season` given) or wet adjustment (`season` none); its place in the list is its row in the covariance.
#[derive(Debug, Clone, Serialize)]
pub struct Param {
    pub driver: String,
    pub season: Option<i64>,
    pub mean_pct: f64,
    pub sd_pct: f64,
}

/// The covariance of a driver's race skill (`race`, its place in the list) and qualifying skill.
#[derive(Debug, Clone, Serialize)]
pub struct Cross {
    pub race: usize,
    pub qualifying: usize,
    pub cov: f64,
    pub correlation: f64,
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
    pub mean_pct: f64,
    pub sd_pct: f64,
    /// Mean, spread and covariance with the skill of the wet adjustment.
    pub wet: Option<[f64; 3]>,
}

/// A driver as good as at the end of another season.
#[derive(Debug, Clone)]
pub struct Guest {
    pub driver: String,
    pub year: i64,
    pub skill: Kinds<Skill>,
    /// What carries the skill to the scale of the season's own fit.
    pub shift: Kinds<f64>,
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
            let mut block = vec![vec![skill.sd_pct * skill.sd_pct]];
            params.push(Param { driver: guest.driver.clone(), season: Some(guest.year), mean_pct: skill.mean_pct + guest.shift.get(kind), sd_pct: skill.sd_pct });
            if let Some([mean, sd, cov]) = skill.wet {
                params.push(Param { driver: guest_name(&guest.driver, guest.year), season: None, mean_pct: mean, sd_pct: sd });
                block[0].push(cov);
                block.push(vec![cov, sd * sd]);
            }
            let cov = out.cov.get_mut(kind);
            cov.iter_mut().for_each(|row| row.resize(size + block.len(), 0.0));
            cov.extend(block.into_iter().map(|b| [vec![0.0; size], b].concat()));
        }
        ensure!(!self.together.is_empty(), "no driver with a race and a qualifying skill");
        let correlation = crate::all_time::contests::median(self.together.iter().map(|c| c.correlation).collect());
        let (race, qualifying) = (self.params.race.len(), self.params.qualifying.len());
        out.together.push(Cross { race, qualifying, cov: correlation * guest.skill.race.sd_pct * guest.skill.qualifying.sd_pct, correlation });
        Ok(out)
    }
}
