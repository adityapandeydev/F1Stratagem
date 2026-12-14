//! Team race pace in the pipeline: the adopted method ([`Recipe::standard`]) run on
//! every race from 2018 (`pace.race`, one output per race, with intervals), and the
//! season tables as of every event (`pace.season`, one output per season and event).
//!
//! Both kinds call the same code as the `race` and `season` commands; nothing of the
//! method is decided here. A season table as of an event uses the races up to and
//! including that event. The intervals do not change any gap, so the season tables
//! are built from the races measured without resamples.

use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use crate::laps::{self, Lap};
use crate::pace::{self, RacePace, Recipe};
use crate::pipeline::versions::SessionInfo;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::season::{self, RaceEntry, SeasonTable};
use crate::archive::Archive;
use crate::table::Table;
use crate::tyre_history::{self, WearHistory};

const FIRST_SEASON: i64 = 2018;
/// Stint resamples behind a race's intervals (the race command's default).
pub const RACE_RESAMPLES: usize = 200;
/// Why a race with no lap data in the archive is not in a season table.
const NO_LAP_DATA: &str = "no lap data in the archive";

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
    history: OnceCell<WearHistory>,
}

impl Tyres {
    fn archive(data: &DataVersions) -> Result<Archive> {
        Archive::locate(Some(data.root()))
    }

    fn history(&self, data: &DataVersions) -> Result<&WearHistory> {
        if let Some(h) = self.history.get() {
            return Ok(h);
        }
        let h = WearHistory::build(&Self::archive(data)?, &Recipe::standard())?;
        Ok(self.history.get_or_init(|| h))
    }

    /// What a race's historical tyre wear depends on: the tyre tables, the layout table
    /// and every earlier race from 2018 (the same layout lends its wear; every layout
    /// gives the typical differences between tyres).
    fn inputs(&self, inputs: &mut Inputs, data: &DataVersions, event: &str, races: &[&SessionInfo]) -> Result<()> {
        inputs.insert("config/tyres".to_string(), tyre_history::config_version());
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
        tyre_history::race_pace(&session, &Recipe::standard(), resamples, seed, &info.event_key, Some(history));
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
    entrants: OnceCell<Entrants>,
    tyres: Tyres,
}

impl RacePaceRace {
    pub fn new() -> Self {
        RacePaceRace { entrants: OnceCell::new(), tyres: Tyres::default() }
    }
}

impl Default for RacePaceRace {
    fn default() -> Self {
        Self::new()
    }
}

fn entrants<'a>(cell: &'a OnceCell<Entrants>, data: &DataVersions) -> Result<&'a Entrants> {
    if let Some(e) = cell.get() {
        return Ok(e);
    }
    let e = Entrants::load(data.root())?;
    Ok(cell.get_or_init(|| e))
}

impl Product for RacePaceRace {
    fn kind(&self) -> &'static str {
        "pace.race"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 4: stores each driver's wet-tyre laps of the final fit (values unchanged)
        // 5: a car crossing a timing line at the same instant counts as alongside (gap 0), not as no car ahead
        // 6: historical tyre wear carries its uncertainty: each team's wear band (gaps unchanged)
        6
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
        let reason = season::not_counted(m.pace.as_ref());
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
        let team = tx.prepare(
            "insert into analysis.race_pace_teams (output_id, session_id, event_key, season, round, position,
                 team_name, team_id, driver_code, driver_number, driver_id, gap_pct, gap_s, interval_pct_lo,
                 interval_pct_hi, interval_s_lo, interval_s_hi, p_quickest, wear_band_pct_lo, wear_band_pct_hi)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)",
        )?;
        for (k, t) in p.teams.iter().enumerate() {
            let car = m.cars.get(&t.driver).unwrap_or(&none);
            let ((pl, ph), (sl, sh)) = (bounds(t.interval_pct), bounds(t.interval_s));
            tx.execute(
                &team,
                &[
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
                ],
            )?;
        }
        let driver = tx.prepare(
            "insert into analysis.race_pace_drivers (output_id, session_id, event_key, season, round, position,
                 driver_code, driver_number, driver_id, team_name, team_id, gap_pct, gap_s, interval_pct_lo,
                 interval_pct_hi, interval_s_lo, interval_s_hi, laps, stints, overlap_laps, wet_laps)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)",
        )?;
        for (k, d) in p.drivers.iter().enumerate() {
            let car = m.cars.get(&d.driver).unwrap_or(&none);
            let ((pl, ph), (sl, sh)) = (bounds(d.interval_pct), bounds(d.interval_s));
            tx.execute(
                &driver,
                &[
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
                ],
            )?;
        }
        Ok(())
    }
}

/// `pace.season`: a season's team race pace tables as of one event.
pub struct RacePaceSeason {
    entrants: OnceCell<Entrants>,
    tyres: Tyres,
    /// Races measured without resamples in this run, by session id.
    measured: RefCell<HashMap<String, Rc<Measured>>>,
}

impl RacePaceSeason {
    pub fn new() -> Self {
        RacePaceSeason { entrants: OnceCell::new(), tyres: Tyres::default(), measured: RefCell::new(HashMap::new()) }
    }

    fn measured(&self, data: &DataVersions, info: &SessionInfo) -> Result<Rc<Measured>> {
        if let Some(m) = self.measured.borrow().get(&info.session_id) {
            return Ok(m.clone());
        }
        let m = Rc::new(measure(data, entrants(&self.entrants, data)?, self.tyres.history(data)?, info, 0)?);
        self.measured.borrow_mut().insert(info.session_id.clone(), m.clone());
        Ok(m)
    }
    /// The season tables over the races up to and including round `as_of_round`, and
    /// each team's id (from its quicker driver; the latest race wins). Teams merged for the
    /// season (f1data's `config/season-team-merges.csv`) are one team.
    fn season_as_of(
        &self,
        data: &DataVersions,
        season: i64,
        as_of_round: i32,
    ) -> Result<(season::SeasonPace, HashMap<String, Option<String>>)> {
        let all = races_by_season(data)?;
        let races = all.get(&season).context("season without races")?;
        let mut entries: Vec<RaceEntry> = vec![];
        let mut team_ids: HashMap<String, Option<String>> = HashMap::new();
        for (_, info) in races.iter().filter(|(r, _)| *r <= as_of_round) {
            if !data.session_versions.contains_key(&info.session_id) {
                entries.push(RaceEntry {
                    event_key: info.event_key.clone(),
                    session_id: info.session_id.clone(),
                    counted: false,
                    reason: Some(NO_LAP_DATA.to_string()),
                    pace: None,
                });
                continue;
            }
            let m = self.measured(data, info)?;
            if let Some(p) = &m.pace {
                for t in &p.teams {
                    team_ids.insert(season::season_team(season, &t.team), m.cars.get(&t.driver).and_then(|c| c.team_id.clone()));
                }
            }
            entries.push(season::race_entry(info.event_key.clone(), info.session_id.clone(), m.pace.clone()));
        }
        Ok((season::summarise(season, entries), team_ids))
    }
}

impl Default for RacePaceSeason {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for RacePaceSeason {
    fn kind(&self) -> &'static str {
        "pace.season"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        4
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = entrants(&self.entrants, data)?;
        let mut out = vec![];
        let by_season = races_by_season(data)?;
        let all: Vec<&SessionInfo> = by_season.values().flatten().map(|(_, i)| *i).collect();
        for (season, races) in &by_season {
            let season = *season;
            let mut inputs = Inputs::new();
            inputs.insert("config/season-team-merges".to_string(), season::merges_version(season));
            for (_, info) in races {
                race_inputs(&mut inputs, data, entrants, &info.session_id);
                self.tyres.inputs(&mut inputs, data, &info.event_key, &all)?;
                out.push(Target { scope_key: season.to_string(), as_of_event: info.event_key.clone(), inputs: inputs.clone() });
            }
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let as_of_round = round_of(&target.as_of_event)?;
        let (s, team_ids) = self.season_as_of(data, season, as_of_round)?;
        let season32 = season as i32;

        let row = tx.prepare(
            "insert into analysis.season_pace (output_id, season, as_of_event, as_of_round, races, position,
                 team_name, team_id, races_measured, races_in_table, pct_mean, pct_median, pct_mean_rebased,
                 pct_median_rebased, s_mean, s_median, s_mean_rebased, s_median_rebased)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)",
        )?;
        let tables: [(&str, &SeasonTable); 2] = [("all", &s.all_races), ("common", &s.common_races)];
        for (name, table) in tables {
            for (k, t) in table.teams.iter().enumerate() {
                tx.execute(
                    &row,
                    &[
                        &output_id,
                        &season32,
                        &target.as_of_event,
                        &as_of_round,
                        &name,
                        &(k as i32 + 1),
                        &t.team,
                        &team_ids.get(&t.team).cloned().flatten(),
                        &(t.races_measured as i32),
                        &(table.races.len() as i32),
                        &t.pct.mean,
                        &t.pct.median,
                        &t.pct.mean_rebased,
                        &t.pct.median_rebased,
                        &t.s.mean,
                        &t.s.median,
                        &t.s.mean_rebased,
                        &t.s.median_rebased,
                    ],
                )?;
            }
        }
        let race = tx.prepare(
            "insert into analysis.season_pace_races (output_id, season, as_of_event, as_of_round, event_key,
                 session_id, round, counted, reason, in_common, teams_measured, historical_wear)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        )?;
        for r in &s.races {
            tx.execute(
                &race,
                &[
                    &output_id,
                    &season32,
                    &target.as_of_event,
                    &as_of_round,
                    &r.event_key,
                    &r.session_id,
                    &round_of(&r.event_key)?,
                    &r.counted,
                    &r.reason,
                    &s.common_races.races.contains(&r.event_key),
                    &(r.pace.as_ref().map_or(0, |p| p.teams.len()) as i32),
                    &r.pace.as_ref().is_some_and(|p| p.historical_wear.is_some()),
                ],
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
    fn season_targets_read_the_races_up_to_their_event_only() {
        let (_, data) = data();
        let targets = RacePaceSeason::new().targets(&data).unwrap();
        let races: usize = races_by_season(&data).unwrap().values().map(Vec::len).sum();
        assert_eq!(targets.len(), races, "one target per race from 2018");
        assert!(targets.iter().all(|t| !crate::pipeline::is_sealed(&t.as_of_event)));
        assert!(targets.iter().all(|t| t.inputs.keys().all(|k| !k.contains("2026-21") && !k.contains("2026-22") && !k.contains("2026-23"))));
        let t = targets.iter().find(|t| t.as_of_event == "2024-05").unwrap();
        let rounds: Vec<i32> = t
            .inputs
            .keys()
            .filter_map(|k| k.strip_prefix("session/2024-"))
            .map(|r| r.split('-').next().unwrap().parse().unwrap())
            .collect();
        assert_eq!(rounds, vec![1, 2, 3, 4, 5]);
        // a session and an entrants version per race, the season's team merges, the tyre and
        // layout tables, and earlier races on the same layouts
        assert!(t.inputs.contains_key("config/tyres") && t.inputs.contains_key("config/season-team-merges"));
        assert!(t.inputs.contains_key("session/2022-03-5") && t.inputs.contains_key("session/2018-01-5"), "earlier races lend wear");
        assert!(!t.inputs.contains_key("session/2024-06-5"), "later races never do");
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
            let (cli, _) = tyre_history::race_pace(&laps, &Recipe::standard(), RACE_RESAMPLES, pace::seed_for(id), &info.event_key, Some(&history));
            assert_eq!(json(&m.pace), json(&cli), "{id}");
            if let Some(p) = &m.pace {
                for d in &p.drivers {
                    let car = &m.cars[&d.driver];
                    assert!(car.number.is_some() && car.driver_id.is_some() && car.team_id.is_some(), "{id} {}", d.driver);
                }
            }
        }
    }

    fn same_as_season_command(archive: &Archive, data: &DataVersions, history: &WearHistory, season: i64) {
        let product = RacePaceSeason::new();
        let last = *races_by_season(data).unwrap()[&season].iter().map(|(r, _)| r).max().unwrap();
        let (ours, ids) = product.season_as_of(data, season, last).unwrap();
        let cli = season::season_pace(archive, season, &Recipe::standard(), 0, Some(history)).unwrap();
        assert_eq!(json(&ours.all_races), json(&cli.all_races), "{season} all races");
        assert_eq!(json(&ours.common_races), json(&cli.common_races), "{season} common races");
        let keys = |s: &season::SeasonPace| s.races.iter().map(|r| (r.event_key.clone(), r.counted)).collect::<Vec<_>>();
        assert_eq!(keys(&ours), keys(&cli), "{season} races");
        assert!(ours.all_races.teams.iter().all(|t| ids.get(&t.team).is_some_and(|i| i.is_some())), "{season} team ids");
    }

    #[test]
    fn season_tables_are_the_season_commands_tables() {
        let (archive, data) = data();
        let history = WearHistory::build(&archive, &Recipe::standard()).unwrap();
        same_as_season_command(&archive, &data, &history, 2024);
    }

    #[test]
    fn a_season_as_of_an_event_uses_only_the_races_so_far() {
        let (_, data) = data();
        let product = RacePaceSeason::new();
        let (s, _) = product.season_as_of(&data, 2024, 5).unwrap();
        let rounds: Vec<i32> = s.races.iter().map(|r| round_of(&r.event_key).unwrap()).collect();
        assert_eq!(rounds, vec![1, 2, 3, 4, 5]);
        assert!(s.all_races.races.iter().all(|e| round_of(e).unwrap() <= 5));
    }

    #[test]
    fn force_india_and_racing_point_are_one_team_in_2018() {
        let (_, data) = data();
        let (s, ids) = RacePaceSeason::new().season_as_of(&data, 2018, 21).unwrap();
        let names: Vec<&str> = s.all_races.teams.iter().map(|t| t.team.as_str()).collect();
        assert!(names.contains(&"Racing Point Force India"), "{names:?}");
        assert!(!names.contains(&"Force India") && !names.contains(&"Racing Point"), "{names:?}");
        let rpfi = s.all_races.teams.iter().find(|t| t.team == "Racing Point Force India").unwrap();
        assert_eq!(rpfi.races_measured, 19, "11 races as Force India and 8 as Racing Point");
        assert!(!s.common_races.races.is_empty());
        assert!(ids["Racing Point Force India"].is_some());
        // races keep the name they were entered under
        let r5 = s.races.iter().find(|r| r.event_key == "2018-05").unwrap();
        assert!(r5.pace.as_ref().unwrap().teams.iter().any(|t| t.team == "Force India"));
        // other seasons have no merges
        assert_eq!(season::season_team(2019, "Racing Point"), "Racing Point");
        assert_eq!(season::season_team(2018, "Racing Point"), "Racing Point Force India");
    }

    /// Every season from 2018 (about a minute in release mode).
    #[test]
    #[ignore]
    fn every_season_table_is_the_season_commands_table() {
        let (archive, data) = data();
        let history = WearHistory::build(&archive, &Recipe::standard()).unwrap();
        for season in races_by_season(&data).unwrap().keys() {
            same_as_season_command(&archive, &data, &history, *season);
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
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::standard(), 0, 1, "2020-04", Some(&history));
        let p = p.unwrap();
        assert!(why.is_none() && !p.tyre_corrected);
        let w = p.historical_wear.as_ref().unwrap();
        assert!(w.iter().all(|h| h.from_event.as_deref() == Some("2019-10")), "{w:?}");
        assert!(season::not_counted(Some(&p)).is_none());
        // Monaco 2022 has no earlier race on the 18-inch tyres there, and measures its own wear (its tyre records are complete)
        let laps = archive.laps("2022-07-5").unwrap();
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::standard(), 0, 1, "2022-07", Some(&history));
        let p = p.unwrap();
        assert!(p.tyre_corrected && p.historical_wear.is_none() && why.is_none());
        // Australia 2023: hard and medium from 2022, the C4 soft by the relation rule
        let laps = archive.laps("2023-03-5").unwrap();
        let (p, why) = tyre_history::race_pace(&laps, &Recipe::standard(), 0, 1, "2023-03", Some(&history));
        let w = p.unwrap().historical_wear.unwrap();
        assert!(why.is_none());
        let soft = w.iter().find(|h| h.compound == "SOFT").unwrap();
        assert!(soft.from_event.is_none() && soft.related_to.is_some(), "{soft:?}");
    }
}
