//! F1Stratagem analysis service: measurements computed from the archive's raw data.
//!
//! Every number is a calculation on the recorded data of the session(s) it
//! describes: no priors, no weighting or smoothing across sessions.

pub mod all_time;
pub mod archive;
pub mod calibration;
pub mod car_quali;
pub mod champion_pace;
pub mod champions;
pub mod car_race;
pub mod calendar_climate;
pub mod car_updates;
pub mod circuit_maps;
pub mod circuit_race_laps;
pub mod cloud;
pub mod combined;
pub mod corner_speeds;
pub mod corners;
pub mod dominant_cars;
pub mod envelope;
pub mod careers;
pub mod fastest_drivers;
pub mod findings;
pub mod teammate_pairs;
pub mod full_skills;
pub mod held_up;
pub mod history;
pub mod laps;
pub mod level;
pub mod normals;
pub mod pace;
pub mod pass_places;
pub mod race_laps;
pub mod ratings;
pub mod pipeline;
pub mod rewatch;
pub mod rookies;
pub mod season_skills;
pub mod site_copy;
pub mod skills;
pub mod sprint_runs;
pub mod team_quali;
pub mod weekend_skills;
pub mod win_chance;
pub mod without_luck;
pub mod store;
pub mod swap;
pub mod sweeps;
pub mod rows;
pub mod threads;
pub mod table;
pub mod tables;
pub mod teammates;
pub mod timing;
pub mod title_odds;
pub mod tyre_history;
