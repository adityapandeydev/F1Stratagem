//! Generate: compute only the outputs whose inputs or algorithm changed.
//!
//! Every output kind (a set of measurements or a card) lists its targets: what it
//! would be computed for (a session, an event, a season as of an event) and the
//! versions of the data each target reads. The fingerprint of a target covers its
//! kind and input versions. A target is computed when no current
//! output has that fingerprint; otherwise it is up to date. The first run computes
//! everything; each later run only what a new event or a correction changed.

pub mod fingerprint;
pub mod plan;
mod queue;
pub mod run;
pub mod seal;
pub mod versions;

use anyhow::Result;

pub use fingerprint::Inputs;
pub use plan::{plan, PlanItem, Status};
pub use seal::{is_closed, is_sealed};
pub use versions::DataVersions;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Measurement,
    Card,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Stage::Measurement => "measurement",
            Stage::Card => "card",
        }
    }
}

/// What one output would be computed for, and the data it reads.
#[derive(Clone, Debug)]
pub struct Target {
    /// Session id, event key or season.
    pub scope_key: String,
    /// Season cards: the latest event included; empty otherwise.
    pub as_of_event: String,
    pub inputs: Inputs,
}

/// One kind of output. Several targets of a kind are computed at the same time.
pub trait Product: Send + Sync {
    /// Stable name, e.g. `results.event`.
    fn kind(&self) -> &'static str;
    fn stage(&self) -> Stage;
    /// Every target this kind is computed for, given the archive's data versions.
    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>>;
    /// Computes one target and writes its rows (or card payload) for `output_id`.
    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()>;
}

/// Every registered output kind, each after the kinds whose outputs it reads. A target names those outputs in its
/// inputs (`pace.race/2024-15-5`), and the run computes it only when they are finished.
pub fn products() -> Vec<Box<dyn Product>> {
    use crate::history::results::EventTable;
    use crate::history::standings::{Standings, StandingsNotes};
    use crate::history::groups::GroupStandings;
    use crate::timing::race_pace::RacePaceRace;
    use crate::timing::session_laps::SessionLaps;
    use crate::history::stats::Stats;
    vec![Box::new(EventTable::race()), Box::new(EventTable::sprint()), Box::new(EventTable::qualifying()),
        Box::new(Standings::new()),
        Box::new(StandingsNotes::new()),
        Box::new(GroupStandings::new()),
        Box::new(Stats::new()),
        // after results.race and stats.event: reads their exact outputs by fingerprint
        Box::new(crate::history::records::Records),
        Box::new(crate::history::reliability::Reliability::new()),
        Box::new(crate::history::circuits::CircuitFacts::new()),
        Box::new(crate::history::teammates_h2h::TeammateH2H::new()),
        Box::new(crate::circuit_maps::LayoutMaps::new()),
        Box::new(SessionLaps::new()),
        // after the results, the qualifying results, circuits.facts and laps.session: reads their exact outputs by fingerprint
        Box::new(crate::win_chance::WinChance),
        Box::new(crate::timing::session_weather::SessionWeather),
        Box::new(crate::timing::pit_stops::PitStops::new()),
        Box::new(crate::timing::pit_stops::UnpricedStops),
        Box::new(crate::timing::race_events::RaceEvents::new()),
        Box::new(crate::timing::grid_penalties::GridPenalties),
        Box::new(crate::timing::starts::RaceStarts::new()),
        Box::new(crate::timing::sc_luck::SafetyCarLuck::new()),
        Box::new(crate::car_updates::CarUpdates::new()),
        Box::new(crate::calendar_climate::CalendarClimate),
        Box::new(crate::timing::tyre_wear::TyreWear::new()),
        Box::new(crate::timing::undercuts::Undercuts::new()),
        Box::new(crate::timing::traffic::Traffic::new()),
        Box::new(crate::timing::following::Following),
        Box::new(crate::timing::steady_laps::SteadyLaps),
        Box::new(crate::corners::Corners::new()),
        // after telemetry.corners: reads the exact outputs of the season's sessions by fingerprint
        Box::new(crate::corner_speeds::CornerSpeeds),
        Box::new(crate::pass_places::PassPlaces::new()),
        Box::new(crate::race_laps::RaceLaps::new()),
        Box::new(crate::envelope::job::Envelope::new()),
        Box::new(crate::teammates::qualifying::TeammatesQualifying::new()),
        Box::new(crate::teammates::qualifying::TeammatesSprintQualifying::new()),
        // after teammates.qualifying: reads its exact season output by fingerprint
        Box::new(crate::team_quali::TeamQualifyingPace::new()),
        Box::new(crate::teammates::race_history::TeammatesRaceHistory::new()),
        Box::new(RacePaceRace::new()),
        // after circuits.facts and pace.race: reads their exact outputs by fingerprint
        Box::new(crate::circuit_race_laps::CircuitRaceLaps),
        // after pace.race: reads the exact pace.race output its fingerprint names (made earlier in the same run)
        Box::new(crate::teammates::race_modern::TeammatesRaceModern::new()),
        // after its three upstreams (qualifying, race_history, race_modern): reads their exact outputs by fingerprint
        Box::new(crate::teammates::unified::TeammatesUnified::new()),
        // after the results, teammates.unified, pace.race and pace.team_qualifying: the measured speeds behind every driver skill
        Box::new(crate::level::speeds::DriverSpeeds::new()),
        // after pace.race and skills.speeds: reads their exact outputs by fingerprint
        Box::new(crate::car_race::CarRacePace::new()),
        // after teammates.unified and results.race: driver skills before every weekend
        Box::new(crate::weekend_skills::WeekendSkills::new()),
        Box::new(crate::full_skills::FullSkills::new()),
        Box::new(crate::season_skills::SeasonSkills::new()),
        Box::new(crate::fastest_drivers::FastestDrivers::new()),
        Box::new(crate::careers::Careers::new()),
        Box::new(crate::teammate_pairs::TeammatePairs::new()),
        // after teammates.unified and skills.full: reads their exact outputs by fingerprint
        Box::new(crate::rookies::Rookies::new()),
        // after teammates.qualifying, pace.team_qualifying and teammates.unified: reads their exact outputs by fingerprint
        Box::new(crate::car_quali::CarQualifyingPace::new()),
        Box::new(crate::champions::Champions::new()),
        Box::new(crate::dominant_cars::DominantCars::new()),
        // after pace.race, pace.team_qualifying, pace.car_race and pace.car_qualifying: reads their exact outputs by fingerprint
        Box::new(crate::combined::CombinedPace::new()),
        // after laps, race events, pit stops, traffic, pace.race, pace.car_qualifying, teammates.qualifying, skills.weekend
        Box::new(crate::ratings::DriverRatings::new()),
        // after laps, race events, pace.race, skills.weekend and circuits.facts
        Box::new(crate::ratings::held_off::HeldOff),
        // after results, reliability, race events, grid penalties, pace.race, pace.car_qualifying and skills.season_end
        Box::new(crate::swap::job::SeasonSwaps),
        // after the results and reliability of every race, sprint and qualifying
        Box::new(crate::all_time::AllTime::new()),
        // after the win chances, race events and the measured speeds (rain): reads their exact outputs by fingerprint
        Box::new(crate::rewatch::Rewatch),
        // after Rewatch, held off, pit stops, undercuts, safety car luck, traffic and pass places: reads their exact outputs by fingerprint
        Box::new(crate::findings::Findings),
        // after Rewatch, held off, pit stops, safety car luck, reliability and the standings: reads their exact outputs by fingerprint
        Box::new(crate::without_luck::WithoutLuck),
        // after the results, reliability, the measured speeds and skills.full: reads their exact outputs by fingerprint
        Box::new(crate::same_car::SameCar),
        // the site's catalog and wording (configuration only)
        Box::new(crate::site_copy::SiteCopy::new()),
        // last: reads the exact outputs of all six measurements by fingerprint
        Box::new(crate::tables::MeasurementTables::new()),
    ]
}
