//! The output database (Postgres): connection and schema migrations.
//!
//! The connection string is `DATABASE_URL`, read from the environment or the
//! repository's `.env`. It is never printed.

use std::time::SystemTime;

use anyhow::{Context, Result};
use postgres::{Client, NoTls};

/// Schema migrations in order; each runs once, in one transaction.
const MIGRATIONS: &[(&str, &str)] = &[
    ("0001_outputs", include_str!("../migrations/0001_outputs.sql")),
    ("0002_race_results", include_str!("../migrations/0002_race_results.sql")),
    ("0003_event_results", include_str!("../migrations/0003_event_results.sql")),
    ("0004_standings", include_str!("../migrations/0004_standings.sql")),
    ("0005_stats", include_str!("../migrations/0005_stats.sql")),
    ("0006_group_standings", include_str!("../migrations/0006_group_standings.sql")),
    ("0007_laps", include_str!("../migrations/0007_laps.sql")),
    ("0008_race_pace", include_str!("../migrations/0008_race_pace.sql")),
    ("0009_historical_wear", include_str!("../migrations/0009_historical_wear.sql")),
    ("0010_teammates_qualifying", include_str!("../migrations/0010_teammates_qualifying.sql")),
    ("0011_teammates_race_modern", include_str!("../migrations/0011_teammates_race_modern.sql")),
    ("0012_teammates_race_history", include_str!("../migrations/0012_teammates_race_history.sql")),
    ("0013_teammate_gaps", include_str!("../migrations/0013_teammate_gaps.sql")),
    ("0014_car_race_pace", include_str!("../migrations/0014_car_race_pace.sql")),
    ("0015_race_pace_wet_laps", include_str!("../migrations/0015_race_pace_wet_laps.sql")),
    ("0016_team_quali_pace", include_str!("../migrations/0016_team_quali_pace.sql")),
    ("0017_car_quali_pace", include_str!("../migrations/0017_car_quali_pace.sql")),
    ("0018_combined_pace", include_str!("../migrations/0018_combined_pace.sql")),
    ("0019_measure_tables", include_str!("../migrations/0019_measure_tables.sql")),
    ("0020_card_versions", include_str!("../migrations/0020_card_versions.sql")),
    ("0021_reasons_and_sweeps", include_str!("../migrations/0021_reasons_and_sweeps.sql")),
    ("0022_driver_skills", include_str!("../migrations/0022_driver_skills.sql")),
    ("0023_view_refresh", include_str!("../migrations/0023_view_refresh.sql")),
    ("0024_drop_superseded_season_tables", include_str!("../migrations/0024_drop_superseded_season_tables.sql")),
    ("0025_site_state", include_str!("../migrations/0025_site_state.sql")),
    ("0026_site_copy", include_str!("../migrations/0026_site_copy.sql")),
    ("0027_wear_band", include_str!("../migrations/0027_wear_band.sql")),
    ("0028_stats_engines_nations", include_str!("../migrations/0028_stats_engines_nations.sql")),
    ("0029_circuits", include_str!("../migrations/0029_circuits.sql")),
    ("0030_layout_map_pit", include_str!("../migrations/0030_layout_map_pit.sql")),
    ("0031_layout_map_zones", include_str!("../migrations/0031_layout_map_zones.sql")),
    ("0032_layout_map_source_kind", include_str!("../migrations/0032_layout_map_source_kind.sql")),
    ("0033_event_circuits_f1db_layout", include_str!("../migrations/0033_event_circuits_f1db_layout.sql")),
    ("0034_stats_positions", include_str!("../migrations/0034_stats_positions.sql")),
    ("0035_teammate_h2h", include_str!("../migrations/0035_teammate_h2h.sql")),
    ("0036_stats_car_starts", include_str!("../migrations/0036_stats_car_starts.sql")),
    ("0037_teammate_sprint_qualifying", include_str!("../migrations/0037_teammate_sprint_qualifying.sql")),
    ("0038_laps_qualifying", include_str!("../migrations/0038_laps_qualifying.sql")),
    ("0039_laps_session_check", include_str!("../migrations/0039_laps_session_check.sql")),
    ("0040_pit_stops", include_str!("../migrations/0040_pit_stops.sql")),
    ("0041_tyre_wear", include_str!("../migrations/0041_tyre_wear.sql")),
    ("0042_pit_undercuts", include_str!("../migrations/0042_pit_undercuts.sql")),
    ("0043_traffic", include_str!("../migrations/0043_traffic.sql")),
    ("0044_consistency", include_str!("../migrations/0044_consistency.sql")),
    ("0045_corners", include_str!("../migrations/0045_corners.sql")),
    ("0046_corner_left_out", include_str!("../migrations/0046_corner_left_out.sql")),
    ("0047_corner_traces", include_str!("../migrations/0047_corner_traces.sql")),
    ("0048_envelope", include_str!("../migrations/0048_envelope.sql")),
    ("0049_race_events", include_str!("../migrations/0049_race_events.sql")),
    ("0050_car_updates", include_str!("../migrations/0050_car_updates.sql")),
    ("0051_corner_run_laps", include_str!("../migrations/0051_corner_run_laps.sql")),
    ("0052_corner_run_left_out", include_str!("../migrations/0052_corner_run_left_out.sql")),
    ("0053_circuit_climate", include_str!("../migrations/0053_circuit_climate.sql")),
    ("0054_corner_trace_channels", include_str!("../migrations/0054_corner_trace_channels.sql")),
    ("0055_race_lap_traces", include_str!("../migrations/0055_race_lap_traces.sql")),
    ("0056_full_skills", include_str!("../migrations/0056_full_skills.sql")),
    ("0057_full_skill_noise", include_str!("../migrations/0057_full_skill_noise.sql")),
    ("0058_driver_ratings", include_str!("../migrations/0058_driver_ratings.sql")),
    ("0059_driver_ratings_v2", include_str!("../migrations/0059_driver_ratings_v2.sql")),
    ("0060_session_weather", include_str!("../migrations/0060_session_weather.sql")),
    ("0061_race_start_lap", include_str!("../migrations/0061_race_start_lap.sql")),
    ("0062_pass_places", include_str!("../migrations/0062_pass_places.sql")),
    ("0063_champions", include_str!("../migrations/0063_champions.sql")),
    ("0064_champions_basis", include_str!("../migrations/0064_champions_basis.sql")),
    ("0065_reliability", include_str!("../migrations/0065_reliability.sql")),
    ("0066_rookies", include_str!("../migrations/0066_rookies.sql")),
    ("0067_driver_ratings_v13", include_str!("../migrations/0067_driver_ratings_v13.sql")),
    ("0068_circuit_climate_by_weekend", include_str!("../migrations/0068_circuit_climate_by_weekend.sql")),
    ("0069_race_starts", include_str!("../migrations/0069_race_starts.sql")),
    ("0070_race_safety_car_luck", include_str!("../migrations/0070_race_safety_car_luck.sql")),
    ("0071_champions_race", include_str!("../migrations/0071_champions_race.sql")),
    ("0072_title_odds_fastest_drivers", include_str!("../migrations/0072_title_odds_fastest_drivers.sql")),
    ("0073_champion_second_starts", include_str!("../migrations/0073_champion_second_starts.sql")),
    ("0074_careers_pairs_grids", include_str!("../migrations/0074_careers_pairs_grids.sql")),
    ("0075_steady_laps", include_str!("../migrations/0075_steady_laps.sql")),
    ("0076_best_fifty_starts", include_str!("../migrations/0076_best_fifty_starts.sql")),
    ("0077_unpriced_stops", include_str!("../migrations/0077_unpriced_stops.sql")),
    ("0078_following", include_str!("../migrations/0078_following.sql")),
    ("0079_one_copy", include_str!("../migrations/0079_one_copy.sql")),
    ("0080_all_time_ratings", include_str!("../migrations/0080_all_time_ratings.sql")),
    ("0081_driver_ratings_six_parts", include_str!("../migrations/0081_driver_ratings_six_parts.sql")),
    ("0082_corner_speeds", include_str!("../migrations/0082_corner_speeds.sql")),
    ("0083_corner_turn_speeds", include_str!("../migrations/0083_corner_turn_speeds.sql")),
    ("0084_braking_points", include_str!("../migrations/0084_braking_points.sql")),
    ("0085_grid_penalties", include_str!("../migrations/0085_grid_penalties.sql")),
    ("0086_circuit_race_laps", include_str!("../migrations/0086_circuit_race_laps.sql")),
    ("0087_season_skills_and_swaps", include_str!("../migrations/0087_season_skills_and_swaps.sql")),
    ("0088_race_pace_left_out", include_str!("../migrations/0088_race_pace_left_out.sql")),
    ("0089_no_card_payloads", include_str!("../migrations/0089_no_card_payloads.sql")),
    ("0090_sprint_before_race", include_str!("../migrations/0090_sprint_before_race.sql")),
    ("0091_all_time_newcomers", include_str!("../migrations/0091_all_time_newcomers.sql")),
    ("0092_drop_unread", include_str!("../migrations/0092_drop_unread.sql")),
    ("0093_dominant_cars", include_str!("../migrations/0093_dominant_cars.sql")),
    ("0094_driver_speeds", include_str!("../migrations/0094_driver_speeds.sql")),
    ("0095_all_time_changes", include_str!("../migrations/0095_all_time_changes.sql")),
    ("0096_one_driver_skill", include_str!("../migrations/0096_one_driver_skill.sql")),
    ("0097_skill_race_by_race", include_str!("../migrations/0097_skill_race_by_race.sql")),
    ("0098_records", include_str!("../migrations/0098_records.sql")),
    ("0099_record_chances", include_str!("../migrations/0099_record_chances.sql")),
    ("0100_win_chance", include_str!("../migrations/0100_win_chance.sql")),
    ("0101_rewatch", include_str!("../migrations/0101_rewatch.sql")),
    ("0102_held_off", include_str!("../migrations/0102_held_off.sql")),
    ("0103_findings", include_str!("../migrations/0103_findings.sql")),
    ("0104_without_luck", include_str!("../migrations/0104_without_luck.sql")),
    ("0105_same_car", include_str!("../migrations/0105_same_car.sql")),
];

pub fn connect() -> Result<Client> {
    let env = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.env");
    if env.exists() {
        dotenvy::from_path(&env).ok();
    }
    let url = std::env::var("DATABASE_URL").context("DATABASE_URL is not set (environment or the repository's .env)")?;
    Client::connect(&url, NoTls).context("connecting to the output database")
}

/// Applies the migrations not yet applied; returns their names.
pub fn migrate(client: &mut Client) -> Result<Vec<String>> {
    client.batch_execute(
        "create schema if not exists analysis_meta;
         create table if not exists analysis_meta.migrations (
             name text primary key, applied_at timestamptz not null default now())",
    )?;
    let mut applied = Vec::new();
    for (name, sql) in MIGRATIONS {
        let done = client.query_opt("select 1 from analysis_meta.migrations where name = $1", &[name])?.is_some();
        if done {
            continue;
        }
        let mut tx = client.transaction()?;
        tx.batch_execute(sql).with_context(|| format!("migration {name}"))?;
        tx.execute("insert into analysis_meta.migrations (name) values ($1)", &[name])?;
        tx.commit()?;
        applied.push(name.to_string());
    }
    Ok(applied)
}

/// Applied migrations, and counts of outputs, cards and jobs.
pub struct Status {
    pub database: String,
    pub migrations: Vec<(String, SystemTime)>,
    pub outputs: i64,
    pub jobs: i64,
}

pub fn status(client: &mut Client) -> Result<Status> {
    let database: String = client.query_one("select current_database()", &[])?.get(0);
    let migrations = client
        .query("select name, applied_at from analysis_meta.migrations order by name", &[])?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let count = |client: &mut Client, table: &str| -> Result<i64> {
        Ok(client.query_one(&format!("select count(*) from {table}"), &[])?.get(0))
    };
    Ok(Status {
        database,
        migrations,
        outputs: count(client, "analysis.outputs")?,
        jobs: count(client, "analysis.jobs")?,
    })
}
