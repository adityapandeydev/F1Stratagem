//! Team race pace in the pipeline: the adopted method ([`Recipe::race`]) run on
//! every race from 2018 (`pace.race`, one output per race, with intervals).
//!
//! It calls the same code as the `race` command; nothing of the method is decided here.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};

use super::entrants::Entrants;
use crate::laps::{self, Lap};
use crate::pace::{self, RacePace, Recipe};
use crate::pipeline::versions::SessionInfo;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::archive::Archive;
use crate::table::Table;
use crate::tyre_history::{self, WearHistory};

const FIRST_SEASON: i64 = 2018;
/// Stint resamples behind a race's intervals (the race command's default).
pub const RACE_RESAMPLES: usize = 200;

fn round_of(event_key: &str) -> Result<i32> {
    Ok(event_key.split_once('-').context("event key")?.1.parse()?)
}

/// Race sessions from 2018 by season, in round order.
fn races_by_season(data: &DataVersions) -> Result<BTreeMap<i64, Vec<(i32, &SessionInfo)>>> {
    let mut out: BTreeMap<i64, Vec<(i32, &SessionInfo)>> = BTreeMap::new();
    for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && s.session_type == "R") {
        out.entry(s.season).or_default().push((round_of(&s.event_key)?, s));
    }
    for races in out.values_mut() {
        races.sort_by_key(|(round, _)| *round);
    }
    Ok(out)
}

/// A car's number and ids.
#[derive(Clone, Debug, Default)]
struct Car {
    number: Option<String>,
    driver_id: Option<String>,
    team_id: Option<String>,
}

/// One race measured, with its cars by driver code.
struct Measured {
    pace: Option<RacePace>,
    cars: HashMap<String, Car>,
    /// Why historical tyre wear was not used, when the race needed it.
    wear_note: Option<String>,
}

/// Historical tyre wear and track layouts, built once per run.
#[derive(Default)]
struct Tyres {
    history: crate::threads::Once<WearHistory>,
}

impl Tyres {
    fn archive(data: &DataVersions) -> Result<Archive> {
        Archive::locate(Some(data.root()))
    }

    fn history(&self, data: &DataVersions) -> Result<&WearHistory> {
        self.history.get_or_make(|| WearHistory::build(&Self::archive(data)?, &Recipe::standard()))
    }

    /// What a race's historical tyre wear depends on: the tyre tables, the layout table
    /// and every earlier race from 2018 (the same layout lends its wear; every layout
    /// gives the typical differences between tyres).
    fn inputs(&self, inputs: &mut Inputs, data: &DataVersions, event: &str, races: &[&SessionInfo]) -> Result<()> {
        inputs.insert("config/tyres".to_string(), tyre_history::config_version());
        inputs.insert("config/held-up".to_string(), crate::held_up::identity());
        inputs.insert(format!("table/{}", tyre_history::LAYOUTS), data.table(tyre_history::LAYOUTS)?);
        for r in races.iter().filter(|r| r.event_key.as_str() < event) {
            let version = data.session_versions.get(&r.session_id).cloned().unwrap_or_else(|| "none".to_string());
            inputs.insert(format!("session/{}", r.session_id), version);
        }
        Ok(())
    }
}

fn measure(
    data: &DataVersions,
    entrants: &Entrants,
    history: &WearHistory,
    info: &SessionInfo,
    resamples: usize,
) -> Result<Measured> {
    let path = data
        .root()
        .join("sessions")
        .join(info.season.to_string())
        .join(&info.session_id)
        .join("normalized/laps.parquet");
    let t = Table::read(&path).with_context(|| path.display().to_string())?;
    let rows = laps::from_table(&t)?;
    let number = t.strings("DriverNumber")?;
    let ids = entrants.of(&info.session_id);
    let mut cars: HashMap<String, Car> = HashMap::new();
    for (i, lap) in &rows {
        let Some(n) = number[*i].clone() else { continue };
        cars.entry(lap.driver.clone()).or_insert_with(|| {
            let e = ids.get(n.as_str());
            Car { driver_id: e.and_then(|e| e.driver_id.clone()), team_id: e.and_then(|e| e.team_id.clone()), number: Some(n) }
        });
    }
    let session: Vec<Lap> = rows.into_iter().map(|(_, l)| l).collect();
    let seed = pace::seed_for(&info.session_id);
    let (pace, wear_note) =
        tyre_history::race_pace(&session, &Recipe::race(info.season), resamples, seed, &info.event_key, Some(history));
    Ok(Measured { pace, cars, wear_note })
}

fn race_inputs(inputs: &mut Inputs, data: &DataVersions, entrants: &Entrants, session_id: &str) {
    let version = data.session_versions.get(session_id).cloned().unwrap_or_else(|| "none".to_string());
    inputs.insert(format!("session/{session_id}"), version);
    inputs.insert(format!("entrants/{session_id}"), entrants.version(session_id));
}

fn bounds(i: Option<[f64; 2]>) -> (Option<f64>, Option<f64>) {
    (i.map(|v| v[0]), i.map(|v| v[1]))
}

/// `pace.race`: one race's team race pace with intervals and evidence.
pub struct RacePaceRace {
    entrants: crate::threads::Once<Entrants>,
    tyres: Tyres,
}

impl RacePaceRace {
    pub fn new() -> Self {
        RacePaceRace { entrants: crate::threads::Once::new(), tyres: Tyres::default() }
    }
}

impl Default for RacePaceRace {
    fn default() -> Self {
        Self::new()
    }
}

fn entrants<'a>(cell: &'a crate::threads::Once<Entrants>, data: &DataVersions) -> Result<&'a Entrants> {
    cell.get_or_make(|| Entrants::load(data.root()))
}

/// Why a measured race does not count in a season, if it does not.
fn not_counted(pace: Option<&RacePace>) -> Option<String> {
    match pace {
        None => Some("no laps could be measured".to_string()),
        Some(p) if !p.tyre_corrected && p.historical_wear.is_none() => {
            Some("cars could only be compared without the tyre-wear term".to_string())
        }
        Some(p) if 2 * p.teams.len() < p.teams_in_race => Some("fewer than half of the teams measured".to_string()),
        Some(_) => None,
    }
}

impl Product for RacePaceRace {
    fn kind(&self) -> &'static str {
        "pace.race"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = entrants(&self.entrants, data)?;
        let all: Vec<&SessionInfo> = races_by_season(data)?.into_values().flatten().map(|(_, i)| i).collect();
        let mut out = vec![];
        for info in &all {
            if !data.session_versions.contains_key(&info.session_id) {
                continue;
            }
            let mut inputs = Inputs::new();
            race_inputs(&mut inputs, data, entrants, &info.session_id);
            self.tyres.inputs(&mut inputs, data, &info.event_key, &all)?;
            out.push(Target { scope_key: info.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let m = measure(data, entrants(&self.entrants, data)?, self.tyres.history(data)?, info, RACE_RESAMPLES)?;
        let round = round_of(&info.event_key)?;
        let season = info.season as i32;
        let reason = not_counted(m.pace.as_ref());
        let p = m.pace.as_ref();
        let int = |v: Option<usize>| v.map(|v| v as i32);
        tx.execute(
            "insert into analysis.race_pace (output_id, session_id, event_key, season, round, measured, counted,
                 reason, tyre_corrected, base_lap_s, percent_base_s, laps_candidates, laps_unknown_traffic, laps_kept,
                 teams_in_race, teams_measured, resamples, resamples_used, historical_wear, wear_note)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)",
            &[
                &output_id,
                &info.session_id,
                &info.event_key,
                &season,
                &round,
                &p.is_some(),
                &reason.is_none(),
                &reason,
                &p.map(|p| p.tyre_corrected),
                &p.map(|p| p.base_lap_s),
                &p.map(|p| p.percent_base_s),
                &int(p.map(|p| p.laps.candidates)),
                &int(p.map(|p| p.laps.unknown_traffic)),
                &int(p.map(|p| p.laps.kept)),
                &int(p.map(|p| p.teams_in_race)),
                &(p.map_or(0, |p| p.teams.len()) as i32),
                &(RACE_RESAMPLES as i32),
                &int(p.map(|p| p.resamples_used)),
                &p.and_then(|p| p.historical_wear.as_ref()).map(serde_json::to_value).transpose()?,
                &m.wear_note,
            ],
        )?;
        let Some(p) = p else { return Ok(()) };
        let none = Car::default();
        let mut race_pace_teams_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_pace_teams",
            "output_id, session_id, event_key, season, round, position, team_name, team_id, driver_code,
             driver_number, driver_id, gap_pct, gap_s, interval_pct_lo, interval_pct_hi, interval_s_lo,
             interval_s_hi, p_quickest, wear_band_pct_lo, wear_band_pct_hi",
        )?;
        for (k, t) in p.teams.iter().enumerate() {
            let car = m.cars.get(&t.driver).unwrap_or(&none);
            let ((pl, ph), (sl, sh)) = (bounds(t.interval_pct), bounds(t.interval_s));
            race_pace_teams_rows.add(&[
                    &output_id,
                    &info.session_id,
                    &info.event_key,
                    &season,
                    &round,
                    &(k as i32 + 1),
                    &t.team,
                    &car.team_id,
                    &t.driver,
                    &car.number,
                    &car.driver_id,
                    &t.gap_pct,
                    &t.gap_s,
                    &pl,
                    &ph,
                    &sl,
                    &sh,
                    &t.p_quickest,
                    &t.wear_interval_pct.map(|b| b[0]),
                    &t.wear_interval_pct.map(|b| b[1]),
                ])?;
        }
        race_pace_teams_rows.save(tx)?;
        let mut race_pace_drivers_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_pace_drivers",
            "output_id, session_id, event_key, season, round, position, driver_code, driver_number, driver_id,
             team_name, team_id, gap_pct, gap_s, interval_pct_lo, interval_pct_hi, interval_s_lo, interval_s_hi,
             laps, stints, overlap_laps, wet_laps",
        )?;
        for (k, d) in p.drivers.iter().enumerate() {
            let car = m.cars.get(&d.driver).unwrap_or(&none);
            let ((pl, ph), (sl, sh)) = (bounds(d.interval_pct), bounds(d.interval_s));
            race_pace_drivers_rows.add(&[
                    &output_id,
                    &info.session_id,
                    &info.event_key,
                    &season,
                    &round,
                    &(k as i32 + 1),
                    &d.driver,
                    &car.number,
                    &car.driver_id,
                    &d.team,
                    &car.team_id,
                    &d.gap_pct,
                    &d.gap_s,
                    &pl,
                    &ph,
                    &sl,
                    &sh,
                    &(d.laps as i32),
                    &(d.stints as i32),
                    &(d.overlap_laps as i32),
                    &(d.wet_laps as i32),
                ])?;
        }
        race_pace_drivers_rows.save(tx)?;
        for d in &p.left_out {
            let car = m.cars.get(&d.driver).unwrap_or(&none);
            tx.execute(
                "insert into analysis.race_pace_left_out (output_id, session_id, event_key, season, driver_code, driver_id, team_id, half_pct)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[&output_id, &info.session_id, &info.event_key, &season, &d.driver, &car.driver_id, &car.team_id, &d.half_pct],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::Archive;

    fn data() -> (Archive, DataVersions) {
        let archive = Archive::locate(None).unwrap();
        let data = DataVersions::load(&archive).unwrap();
        (archive, data)
    }

    fn json<T: serde::Serialize>(v: &T) -> String {
        serde_json::to_string(v).unwrap()
    }

    #[test]
    fn race_targets_are_the_races_with_lap_data() {
        let (_, data) = data();
        let targets = RacePaceRace::new().targets(&data).unwrap();
        assert!(targets.iter().all(|t| data.session_versions.contains_key(&t.scope_key)));
        assert!(targets.iter().all(|t| data.sessions[&t.scope_key].session_type == "R" && data.sessions[&t.scope_key].season >= 2018));
        assert!(targets.iter().any(|t| t.scope_key == "2024-05-5"));
    }

    #[test]
    fn a_race_is_measured_exactly_as_the_race_command_measures_it() {
        let (archive, data) = data();
        let entrants = Entrants::load(data.root()).unwrap();
        let history = WearHistory::build(&archive, &Recipe::standard()).unwrap();
        for id in ["2018-01-5", "2020-04-5", "2021-12-5", "2024-05-5"] {
            let info = &data.sessions[id];
            let m = measure(&data, &entrants, &history, info, RACE_RESAMPLES).unwrap();
            let laps = archive.laps(id).unwrap();
            let (cli, _) = tyre_history::race_pace(&laps, &Recipe::race(info.season), RACE_RESAMPLES, pace::seed_for(id), &info.event_key, Some(&history));
            assert_eq!(json(&m.pace), json(&cli), "{id}");
            if let Some(p) = &m.pace {
                for d in &p.drivers {
                    let car = &m.cars[&d.driver];
                    assert!(car.number.is_some() && car.driver_id.is_some() && car.team_id.is_some(), "{id} {}", d.driver);
                }
            }
        }
    }

}

#[cfg(test)]
mod historical_wear {
    use super::*;

    #[test]
    fn britain_2020_counts_with_the_wear_of_silverstone_2019() {
        let archive = Archive::locate(None).unwrap();
        let history = WearHistory::build(&archive, &Recipe::standard()).unwrap();
        let laps = archive.laps("2020-04-5").unwrap();
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::race(2020), 0, 1, "2020-04", Some(&history));
        let p = p.unwrap();
        assert!(why.is_none() && !p.tyre_corrected);
        let w = p.historical_wear.as_ref().unwrap();
        assert!(w.iter().all(|h| h.from_event.as_deref() == Some("2019-10")), "{w:?}");
        assert!(not_counted(Some(&p)).is_none());
        // Monaco 2022 has no earlier race on the 18-inch tyres there, and measures its own wear (its tyre records are complete)
        let laps = archive.laps("2022-07-5").unwrap();
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::race(2022), 0, 1, "2022-07", Some(&history));
        let p = p.unwrap();
        assert!(p.tyre_corrected && p.historical_wear.is_none() && why.is_none());
        // Australia 2023: hard and medium from 2022, the C4 soft by the relation rule
        let laps = archive.laps("2023-03-5").unwrap();
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::race(2023), 0, 1, "2023-03", Some(&history));
        let w = p.unwrap().historical_wear.unwrap();
        assert!(why.is_none());
        let soft = w.iter().find(|h| h.compound == "SOFT").unwrap();
        assert!(soft.from_event.is_none() && soft.related_to.is_some(), "{soft:?}");
    }
}
