//! Driver, constructor, engine and nation statistics after every event: what each did at
//! the event, its season to date and its career to date. One row set per participant of
//! the event; the figures of anyone as of an event are their latest rows at or before it.
//! Engines (by the company that built them, as the engine standings) and nations (the
//! drivers' nationality) are counted like constructors, over every car of theirs; their
//! titles and runner-up places are the drivers' championship's (the champion's car's
//! engine in their last race of the season, the champion's nationality).
//!
//! Counting rules:
//! - a start is a Grand Prix row that is not a withdrawal (`W`); a driver who shared
//!   several cars in one race (1950s) has one start, and is credited with the best
//!   result among them (a shared win counts as a win for each driver);
//! - pole position: the car that started from grid position 1, so a fastest qualifier
//!   who took a grid penalty or was excluded from qualifying does not have it; on the
//!   2022 sprint weekends the fastest qualifier has it (the sprint set the grid); where
//!   no car started from grid position 1, the fastest qualifier; where drivers who shared the pole car all carry grid 1
//!   (1950s), the driver who started it (f1data's `config/history/pole-starters.csv`, from F1DB's starting grids);
//! - fastest laps: from the results source from 2004; before, from F1DB's fastest laps
//!   (f1data's `config/history/fastest-laps-1950-2003.csv`, every race, ties credited to each
//!   driver; a driver in several cars is credited in the car that set it);
//! - points are as awarded at each race and sprint, before dropped results;
//! - championship titles and runner-up places are credited at a season's finale, from
//!   the standings (constructors' from 1958). The finale is the last round of the
//!   season's schedule (`reference/events.parquet`, from 2018); earlier seasons are
//!   complete in the results source, so their last round is the finale;
//! - positions for averages over any range of events: classified finishes (and top tens,
//!   the worst), grid slots (pit-lane starts out), qualifying positions, places gained
//!   (grid minus finish); a driver's best car when they shared, every car of a group.
//!
//! Every event's version chains in the previous event's, so a corrected result
//! recomputes that event and every later one (their career figures changed).

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap};

use anyhow::{bail, Context, Result};

use super::results::{EventTable, Row};
use super::groups::{slug, Engines};
use super::standings::{self, Championship, Seasons};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};

// Row positions (see results::COMMON and RESULT).
const DRIVER: usize = 3;
const GIVEN: usize = 5;
const FAMILY: usize = 6;
const CONSTRUCTOR: usize = 10;
const NATIONALITY: usize = 7;
const CONSTRUCTOR_NAME: usize = 11;
const POSITION: usize = 13;
const POSITION_TEXT: usize = 14;
const GRID: usize = 15;
const POINTS: usize = 16;
const LAPS: usize = 17;
const CAR_NUMBER: usize = 9;
const FASTEST_LAP_RANK: usize = 21;

/// First season with fastest laps in the results source; earlier ones are curated.
const FASTEST_LAPS_FROM: i64 = 2004;

/// Fastest laps of the races before 2004 (F1DB): event key, driver id, car number (empty when the driver's car in
/// our results differs from F1DB's), time, F1DB driver id.
pub const EARLY_FASTEST_LAPS: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/fastest-laps-1950-2003.csv");

/// Event key -> [(driver id, car number)] of the races before 2004.
fn early_fastest_laps() -> Result<HashMap<String, Vec<(String, String)>>> {
    let mut out: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for line in EARLY_FASTEST_LAPS.lines().skip(1).filter(|l| !l.trim().is_empty()) {
        let f: Vec<&str> = line.split(',').collect();
        if f.len() < 3 {
            bail!("fastest-laps-1950-2003.csv: bad line {line:?}");
        }
        out.entry(f[0].trim().to_string()).or_default().push((f[1].trim().to_string(), f[2].trim().to_string()));
    }
    Ok(out)
}

/// Marks the race rows that set the fastest lap of a race before 2004 (as the results source does from 2004).
fn mark_fastest_laps(race: &[Row], laps: &[(String, String)]) -> Vec<Row> {
    let mut rows = race.to_vec();
    for r in rows.iter_mut() {
        let set = laps.iter().any(|(d, car)| {
            r[DRIVER].as_deref() == Some(d.as_str()) && (car.is_empty() || text(r, CAR_NUMBER) == Some(car.as_str()))
        });
        if set {
            r[FASTEST_LAP_RANK] = Some("1".into());
        }
    }
    rows
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Entity {
    Driver,
    Constructor,
    Engine,
    Nation,
}

impl Entity {
    pub fn as_str(self) -> &'static str {
        match self {
            Entity::Driver => "driver",
            Entity::Constructor => "constructor",
            Entity::Engine => "engine",
            Entity::Nation => "nation",
        }
    }
}

/// Counts for one scope (the event, the season to date, the career to date).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Counts {
    pub entries: i32,
    pub starts: i32,
    pub wins: i32,
    pub podiums: i32,
    pub poles: i32,
    /// None while any counted event predates fastest-lap data.
    pub fastest_laps: Option<i32>,
    pub points: f64,
    pub points_finishes: i32,
    pub classified: i32,
    pub retirements: i32,
    pub disqualifications: i32,
    pub laps: i64,
    pub sprint_starts: i32,
    pub sprint_wins: i32,
    pub sprint_podiums: i32,
    /// Constructors: events where its cars finished first and second.
    pub one_twos: i32,
    pub titles: i32,
    pub runner_ups: i32,
    pub best_finish: Option<i32>,
    pub best_grid: Option<i32>,
    /// Classified finishes in the top ten.
    pub top10s: i32,
    /// Cars started: every car of a constructor, engine or nation; a driver's one start.
    pub car_starts: i32,
    /// Sums and counts for averages: classified finishing positions, grid positions (pit-lane starts out), qualifying
    /// positions, places gained (grid minus finish, classified finishers with a grid slot).
    pub finish_sum: i64,
    pub finish_n: i32,
    pub grid_sum: i64,
    pub grid_n: i32,
    pub quali_sum: i64,
    pub quali_n: i32,
    pub gained_sum: i64,
    pub gained_n: i32,
    pub worst_finish: Option<i32>,
}

fn min_opt(a: Option<i32>, b: Option<i32>) -> Option<i32> {
    match (a, b) {
        (Some(x), Some(y)) => Some(x.min(y)),
        (x, None) => x,
        (None, y) => y,
    }
}

impl Counts {
    fn add(&mut self, e: &Counts) {
        self.entries += e.entries;
        self.starts += e.starts;
        self.wins += e.wins;
        self.podiums += e.podiums;
        self.poles += e.poles;
        self.fastest_laps = match (self.fastest_laps, e.fastest_laps) {
            (Some(a), Some(b)) => Some(a + b),
            _ => None,
        };
        self.points += e.points;
        self.points_finishes += e.points_finishes;
        self.classified += e.classified;
        self.retirements += e.retirements;
        self.disqualifications += e.disqualifications;
        self.laps += e.laps;
        self.sprint_starts += e.sprint_starts;
        self.sprint_wins += e.sprint_wins;
        self.sprint_podiums += e.sprint_podiums;
        self.one_twos += e.one_twos;
        self.titles += e.titles;
        self.runner_ups += e.runner_ups;
        self.best_finish = min_opt(self.best_finish, e.best_finish);
        self.best_grid = min_opt(self.best_grid, e.best_grid);
        self.top10s += e.top10s;
        self.car_starts += e.car_starts;
        self.finish_sum += e.finish_sum;
        self.finish_n += e.finish_n;
        self.grid_sum += e.grid_sum;
        self.grid_n += e.grid_n;
        self.quali_sum += e.quali_sum;
        self.quali_n += e.quali_n;
        self.gained_sum += e.gained_sum;
        self.gained_n += e.gained_n;
        self.worst_finish = self.worst_finish.max(e.worst_finish);
    }

    fn empty(season: i64) -> Counts {
        // every race has its fastest lap (curated before 2004); a season is counted from its start
        let _ = season;
        Counts { fastest_laps: Some(0), ..Default::default() }
    }
}

#[derive(Clone, Debug)]
pub struct StatRow {
    pub entity: Entity,
    pub id: String,
    pub name: String,
    /// "event", "season", "career".
    pub scope: &'static str,
    pub counts: Counts,
}

fn text(r: &Row, i: usize) -> Option<&str> {
    r[i].as_deref()
}

fn int(r: &Row, i: usize) -> Option<i32> {
    text(r, i).and_then(|s| s.trim().parse().ok())
}

fn finish(r: &Row) -> Option<i32> {
    int(r, POSITION_TEXT).filter(|p| *p >= 1)
}

fn num(r: &Row, i: usize) -> f64 {
    text(r, i).and_then(|s| s.parse().ok()).unwrap_or(0.0)
}

/// The drivers who started shared pole cars, by event: the source gives grid 1 to every driver of such a car.
pub const POLE_STARTERS: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/pole-starters.csv");

fn pole_starters() -> Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    for line in POLE_STARTERS.lines().skip(1).filter(|l| !l.trim().is_empty()) {
        let f: Vec<&str> = line.split(',').collect();
        if f.len() < 2 {
            bail!("pole-starters.csv: bad line {line:?}");
        }
        out.insert(f[0].trim().to_string(), f[1].trim().to_string());
    }
    Ok(out)
}

/// The distinct drivers on race rows with grid position 1.
fn grid_one_drivers(race: &[Row]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for r in race.iter().filter(|r| int(r, GRID) == Some(1)) {
        if let Some(d) = r[DRIVER].clone() {
            if !out.contains(&d) {
                out.push(d);
            }
        }
    }
    out
}

/// The engine and nation of a car: its engine's builder from the engines table, its driver's nationality.
pub struct Groups<'a> {
    pub engines: &'a Engines,
    pub round: i64,
}

impl Groups<'_> {
    fn of(&self, season: i64, entity: Entity, r: &Row) -> Option<(String, String)> {
        match entity {
            Entity::Engine => {
                let engine = self.engines.resolve(season, self.round, r[CONSTRUCTOR].as_deref()?, r[DRIVER].as_deref()?)?;
                let name = self.engines.builder(engine);
                Some((slug(name), name.to_string()))
            }
            Entity::Nation => {
                let n = text(r, NATIONALITY)?;
                Some((slug(n), n.to_string()))
            }
            _ => None,
        }
    }
}

/// One event's counts per driver, constructor, and (with `groups`) engine and nation. `starter`: who started the
/// pole car when several drivers of a shared car carry grid 1.
fn event_counts(
    season: i64,
    race: &[Row],
    sprint: Option<&Vec<Row>>,
    qualifying: Option<&Vec<Row>>,
    starter: Option<&str>,
    groups: Option<&Groups>,
) -> BTreeMap<(Entity, String), (String, Counts)> {
    let mut out: BTreeMap<(Entity, String), (String, Counts)> = BTreeMap::new();
    let fastest_qualifier =
        || qualifying.and_then(|q| q.iter().find(|r| int(r, POSITION) == Some(1)).and_then(|r| r[DRIVER].clone()));
    let pole: Option<String> = if season == 2022 && sprint.is_some() {
        fastest_qualifier()
    } else {
        starter.map(str::to_string).or_else(|| grid_one_drivers(race).into_iter().next()).or_else(fastest_qualifier)
    };
    let pole_of = |r: &Row| -> bool { pole.is_some() && r[DRIVER] == pole };
    let key = |entity: Entity, r: &Row| -> Option<(String, String)> {
        match entity {
            Entity::Driver => Some((
                r[DRIVER].clone()?,
                format!("{} {}", text(r, GIVEN).unwrap_or(""), text(r, FAMILY).unwrap_or("")).trim().to_string(),
            )),
            Entity::Constructor => Some((r[CONSTRUCTOR].clone()?, text(r, CONSTRUCTOR_NAME).unwrap_or("").to_string())),
            _ => groups?.of(season, entity, r),
        }
    };
    let fl_known = season >= FASTEST_LAPS_FROM || race.iter().any(|r| text(r, FASTEST_LAP_RANK) == Some("1"));
    for entity in [Entity::Driver, Entity::Constructor, Entity::Engine, Entity::Nation] {
        let mut by: BTreeMap<String, (String, Vec<&Row>)> = BTreeMap::new();
        for r in race {
            if let Some((id, name)) = key(entity, r) {
                by.entry(id).or_insert_with(|| (name, vec![])).1.push(r);
            }
        }
        for (id, (name, rows)) in by {
            let started: Vec<&&Row> = rows.iter().filter(|r| text(r, POSITION_TEXT) != Some("W")).collect();
            let best = started.iter().filter_map(|r| finish(r)).min();
            let mut c = Counts::empty(season);
            c.entries = 1;
            c.starts = (!started.is_empty()) as i32;
            c.best_finish = best;
            c.best_grid = started.iter().filter_map(|r| int(r, GRID)).filter(|g| *g >= 1).min();
            c.points = rows.iter().map(|r| num(r, POINTS)).sum();
            c.laps = started.iter().map(|r| int(r, LAPS).unwrap_or(0) as i64).sum();
            c.poles = rows.iter().any(|r| pole_of(r)) as i32;
            if fl_known {
                c.fastest_laps = Some(rows.iter().any(|r| text(r, FASTEST_LAP_RANK) == Some("1")) as i32);
            }
            // positions: a driver's best car (shared drives), every car of a constructor, engine or nation
            let cars: Vec<&&Row> = if entity == Entity::Driver {
                started.iter().min_by_key(|r| finish(r).unwrap_or(i32::MAX)).into_iter().copied().collect()
            } else {
                started.clone()
            };
            c.car_starts = cars.len() as i32;
            for r in &cars {
                let (f, g) = (finish(r), int(r, GRID).filter(|g| *g >= 1));
                if let Some(f) = f {
                    c.top10s += (f <= 10) as i32;
                    c.finish_sum += f as i64;
                    c.finish_n += 1;
                    c.worst_finish = c.worst_finish.max(Some(f));
                    if let Some(g) = g {
                        c.gained_sum += (g - f) as i64;
                        c.gained_n += 1;
                    }
                }
                if let Some(g) = g {
                    c.grid_sum += g as i64;
                    c.grid_n += 1;
                }
            }
            let qualified: Vec<i32> = qualifying
                .map(|q| q.iter().filter(|r| key(entity, r).is_some_and(|(k, _)| k == id)).filter_map(|r| int(r, POSITION)).collect())
                .unwrap_or_default();
            let qualified = if entity == Entity::Driver { qualified.into_iter().min().into_iter().collect() } else { qualified };
            c.quali_sum = qualified.iter().map(|&q| q as i64).sum();
            c.quali_n = qualified.len() as i32;
            match entity {
                Entity::Driver => {
                    c.wins = (best == Some(1)) as i32;
                    c.podiums = best.is_some_and(|b| b <= 3) as i32;
                    c.points_finishes = (c.points > 0.0) as i32;
                    c.classified = best.is_some() as i32;
                    c.retirements = (best.is_none() && started.iter().any(|r| text(r, POSITION_TEXT) == Some("R"))) as i32;
                    c.disqualifications = rows.iter().any(|r| text(r, POSITION_TEXT) == Some("D")) as i32;
                }
                Entity::Constructor | Entity::Engine | Entity::Nation => {
                    let finishes: Vec<i32> = started.iter().filter_map(|r| finish(r)).collect();
                    c.wins = finishes.contains(&1) as i32;
                    c.podiums = finishes.iter().filter(|p| **p <= 3).count() as i32;
                    c.one_twos = (finishes.contains(&1) && finishes.contains(&2)) as i32;
                    c.points_finishes = rows.iter().filter(|r| num(r, POINTS) > 0.0).count() as i32;
                    c.classified = finishes.len() as i32;
                    c.retirements = started.iter().filter(|r| text(r, POSITION_TEXT) == Some("R")).count() as i32;
                    c.disqualifications = rows.iter().filter(|r| text(r, POSITION_TEXT) == Some("D")).count() as i32;
                }
            }
            out.insert((entity, id), (name, c));
        }
        for r in sprint.map(|s| s.as_slice()).unwrap_or(&[]) {
            let Some((id, name)) = key(entity, r) else { continue };
            let e = out.entry((entity, id)).or_insert_with(|| (name, Counts::empty(season)));
            let pos = finish(r);
            e.1.points += num(r, POINTS);
            e.1.sprint_starts = 1;
            if entity == Entity::Driver {
                e.1.sprint_wins = (pos == Some(1)) as i32;
                e.1.sprint_podiums = pos.is_some_and(|p| p <= 3) as i32;
            } else {
                e.1.sprint_wins = e.1.sprint_wins.max((pos == Some(1)) as i32);
                e.1.sprint_podiums += pos.is_some_and(|p| p <= 3) as i32;
            }
        }
    }
    out
}

/// Every event's rows of statistics, in event order.
pub struct History {
    pub events: BTreeMap<String, Vec<StatRow>>,
    /// Event key -> version of its own inputs (results, sprint, qualifying, rules,
    /// whether it closed a finished season), before chaining.
    pub own_versions: BTreeMap<String, String>,
}

/// Last scheduled round of every season the schedule covers (testing excluded).
fn scheduled_finales(data: &DataVersions) -> Result<BTreeMap<i64, i64>> {
    let t = crate::table::Table::read(&data.root().join("reference/events.parquet"))?;
    let (season, round, testing) = (t.i64s("season")?, t.i64s("round")?, t.bools("is_testing")?);
    let mut out: BTreeMap<i64, i64> = BTreeMap::new();
    for i in 0..t.len() {
        let (Some(s), Some(r)) = (season[i], round[i]) else { continue };
        if testing[i] == Some(true) || r < 1 {
            continue;
        }
        let e = out.entry(s).or_default();
        *e = (*e).max(r);
    }
    Ok(out)
}

/// Whether `round` is the finale of `season`: the schedule's last round where the
/// schedule covers the season (a season still running, or with its finale sealed, has
/// no finale yet); otherwise the last round in the results source.
fn is_finale(season: i64, round: i64, last_in_results: i64, finales: &BTreeMap<i64, i64>) -> bool {
    match finales.get(&season) {
        Some(&finale) => round == finale,
        None => finales.keys().next().is_none_or(|&first| season < first) && round == last_in_results,
    }
}

fn split(key: &str) -> Result<(i64, i64)> {
    let (s, r) = key.split_once('-').context("event key")?;
    Ok((s.parse()?, r.parse()?))
}

impl History {
    pub fn build(data: &DataVersions) -> Result<History> {
        let (race, sprint, quali) = (EventTable::race(), EventTable::sprint(), EventTable::qualifying());
        let (races, sprints, qualis) = (race.events(data)?, sprint.events(data)?, quali.events(data)?);
        let version = |t: &EventTable| -> Result<HashMap<String, String>> {
            Ok(t.targets(data)?.into_iter().map(|x| (x.scope_key, x.inputs.into_values().next().unwrap_or_default())).collect())
        };
        let (rv, sv, qv) = (version(&race)?, version(&sprint)?, version(&quali)?);
        let seasons = Seasons::load(data)?;
        let (rules, penalties) = (standings::rules()?, standings::penalties()?);
        let finales = scheduled_finales(data)?;
        let starters = pole_starters()?;
        let engines = Engines::load()?;
        let early = early_fastest_laps()?;
        let mut last_round: BTreeMap<i64, i64> = BTreeMap::new();
        for k in races.keys() {
            let (s, r) = split(k)?;
            let e = last_round.entry(s).or_default();
            *e = (*e).max(r);
        }
        let mut season_tot: HashMap<(Entity, String), Counts> = HashMap::new();
        let mut career: HashMap<(Entity, String), Counts> = HashMap::new();
        let mut names: HashMap<(Entity, String), String> = HashMap::new();
        let mut events = BTreeMap::new();
        let mut own_versions = BTreeMap::new();
        let mut current_season = 0;
        for (key, rows) in races {
            let (season, round) = split(key)?;
            if season != current_season {
                season_tot.clear();
                current_season = season;
            }
            let starter = starters.get(key).map(String::as_str);
            let on_grid_one = grid_one_drivers(rows);
            if on_grid_one.len() > 1 && !starter.is_some_and(|d| on_grid_one.iter().any(|x| x == d)) {
                bail!("{key}: drivers {on_grid_one:?} all have grid 1; add the one who started to f1data's config/history/pole-starters.csv");
            }
            let groups = Groups { engines: &engines, round };
            let marked;
            let rows = if season < FASTEST_LAPS_FROM {
                let laps = early.get(key).with_context(|| format!("{key}: no fastest lap in fastest-laps-1950-2003.csv"))?;
                marked = mark_fastest_laps(rows, laps);
                if !marked.iter().any(|r| text(r, FASTEST_LAP_RANK) == Some("1")) {
                    bail!("{key}: the fastest lap in fastest-laps-1950-2003.csv matches no car");
                }
                &marked
            } else {
                rows
            };
            let mut counts = event_counts(season, rows, sprints.get(key), qualis.get(key), starter, Some(&groups));
            let closes = is_finale(season, round, last_round[&season], &finales);
            if closes {
                for (c, table) in seasons.tables(season, round, &rules, &penalties) {
                    let entity = if c == Championship::Drivers { Entity::Driver } else { Entity::Constructor };
                    for e in table {
                        let slot = match e.position {
                            Some(1) => 0,
                            Some(2) => 1,
                            _ => continue,
                        };
                        let mut credited = vec![(entity, e.id.clone(), e.name.clone())];
                        if entity == Entity::Driver {
                            // the champion's (runner-up's) engine and nation: from their last race of the season
                            let last = races
                                .range(..=key.clone())
                                .rev()
                                .take_while(|(k, _)| split(k).is_ok_and(|(s, _)| s == season))
                                .find_map(|(k, rs)| {
                                    let r = rs.iter().find(|r| r[DRIVER].as_deref() == Some(e.id.as_str()))?;
                                    Some((split(k).ok()?.1, r))
                                });
                            if let Some((rd, r)) = last {
                                let g = Groups { engines: &engines, round: rd };
                                for group in [Entity::Engine, Entity::Nation] {
                                    if let Some((id, name)) = g.of(season, group, r) {
                                        credited.push((group, id, name));
                                    }
                                }
                            }
                        }
                        for (entity, id, name) in credited {
                            let entry = counts.entry((entity, id)).or_insert_with(|| (name, Counts::empty(season)));
                            if slot == 0 {
                                entry.1.titles += 1;
                            } else {
                                entry.1.runner_ups += 1;
                            }
                        }
                    }
                }
            }
            let mut out = vec![];
            for ((entity, id), (name, c)) in counts {
                let k = (entity, id.clone());
                names.insert(k.clone(), name.clone());
                let s = season_tot.entry(k.clone()).or_insert_with(|| Counts::empty(season));
                s.add(&c);
                let cr = career.entry(k).or_insert_with(|| Counts::empty(season));
                cr.add(&c);
                for (scope, counts) in [("event", c.clone()), ("season", s.clone()), ("career", cr.clone())] {
                    out.push(StatRow { entity, id: id.clone(), name: name.clone(), scope, counts });
                }
            }
            let mut own = vec![
                format!("results {}", rv.get(key).cloned().unwrap_or_default()),
                format!("sprint {}", sv.get(key).cloned().unwrap_or_default()),
                format!("qualifying {}", qv.get(key).cloned().unwrap_or_default()),
                format!("closes_season {closes}"),
                if closes { format!("rules {}", standings::season_config(season, &rules, &penalties)?) } else { String::new() },
                format!("engines {}", sha256(engines.season_version(season).as_bytes())),
            ];
            // only events with a curated starter carry it, so every other event keeps its version
            if let Some(d) = starter {
                own.push(format!("pole_starter {d}"));
            }
            if let Some(laps) = early.get(key) {
                own.push(format!("fastest_laps {laps:?}"));
            }
            own_versions.insert(key.clone(), sha256(own.join("\n").as_bytes()));
            events.insert(key.clone(), out);
        }
        Ok(History { events, own_versions })
    }
}

pub struct Stats {
    history: OnceCell<History>,
}

impl Stats {
    pub fn new() -> Self {
        Stats { history: OnceCell::new() }
    }

    fn history(&self, data: &DataVersions) -> Result<&History> {
        if let Some(h) = self.history.get() {
            return Ok(h);
        }
        let h = History::build(data)?;
        Ok(self.history.get_or_init(|| h))
    }
}

impl Default for Stats {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for Stats {
    fn kind(&self) -> &'static str {
        "stats.event"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        7
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let h = self.history(data)?;
        let mut chain = String::new();
        let mut out = vec![];
        for (key, own) in &h.own_versions {
            chain = sha256(format!("{chain}\n{key} {own}").as_bytes());
            out.push(Target {
                scope_key: key.clone(),
                as_of_event: String::new(),
                inputs: Inputs::from([(format!("history/{key}"), own.clone()), ("history/chain".to_string(), chain.clone())]),
            });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let h = self.history(data)?;
        let (season, round) = split(&target.scope_key)?;
        let insert = tx.prepare(
            "insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
                 entries, starts, wins, podiums, poles, fastest_laps, points, points_finishes, classified, retirements,
                 disqualifications, laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups,
                 best_finish, best_grid, top10s, finish_sum, finish_n, grid_sum, grid_n, quali_sum, quali_n, gained_sum,
                 gained_n, worst_finish, car_starts)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
                 $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39)",
        )?;
        for r in &h.events[&target.scope_key] {
            let c = &r.counts;
            tx.execute(
                &insert,
                &[
                    &output_id,
                    &target.scope_key,
                    &(season as i32),
                    &(round as i32),
                    &r.entity.as_str(),
                    &r.id,
                    &r.name,
                    &r.scope,
                    &c.entries,
                    &c.starts,
                    &c.wins,
                    &c.podiums,
                    &c.poles,
                    &c.fastest_laps,
                    &c.points,
                    &c.points_finishes,
                    &c.classified,
                    &c.retirements,
                    &c.disqualifications,
                    &c.laps,
                    &c.sprint_starts,
                    &c.sprint_wins,
                    &c.sprint_podiums,
                    &c.one_twos,
                    &c.titles,
                    &c.runner_ups,
                    &c.best_finish,
                    &c.best_grid,
                    &c.top10s,
                    &c.finish_sum,
                    &c.finish_n,
                    &c.grid_sum,
                    &c.grid_n,
                    &c.quali_sum,
                    &c.quali_n,
                    &c.gained_sum,
                    &c.gained_n,
                    &c.worst_finish,
                    &c.car_starts,
                ],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(driver: &str, constructor: &str, pos: &str, grid: &str, pts: &str) -> Row {
        let mut r: Row = vec![None; 24];
        r[DRIVER] = Some(driver.into());
        r[CONSTRUCTOR] = Some(constructor.into());
        r[POSITION] = Some(pos.into());
        r[POSITION_TEXT] = Some(pos.into());
        r[GRID] = Some(grid.into());
        r[POINTS] = Some(pts.into());
        r[LAPS] = Some("50".into());
        r
    }

    #[test]
    fn shared_cars_count_one_start_and_the_best_result() {
        let mut r3 = row("a", "x", "3", "4", "2");
        r3[POSITION_TEXT] = Some("3".into());
        let race = vec![row("a", "x", "1", "1", "4"), r3, row("b", "y", "2", "2", "6")];
        let c = event_counts(1955, &race, None, None, None, None);
        let a = &c[&(Entity::Driver, "a".into())].1;
        assert_eq!((a.starts, a.wins, a.podiums, a.poles, a.points, a.laps), (1, 1, 1, 1, 6.0, 100));
        assert_eq!(a.fastest_laps, Some(0), "no fastest lap marked");
        let x = &c[&(Entity::Constructor, "x".into())].1;
        assert_eq!((x.wins, x.podiums, x.one_twos), (1, 2, 0));
    }

    #[test]
    fn position_sums_use_a_drivers_best_car_and_every_car_of_a_constructor() {
        let mut a2 = row("a", "y", "7", "9", "0");
        a2[POSITION_TEXT] = Some("9".into());
        let mut b = row("b", "x", "12", "4", "0");
        b[POSITION_TEXT] = Some("R".into());
        let race = vec![row("a", "x", "2", "3", "6"), a2, b];
        let c = event_counts(1955, &race, None, None, None, None);
        let a = &c[&(Entity::Driver, "a".into())].1;
        assert_eq!((a.finish_sum, a.finish_n, a.grid_sum, a.gained_sum, a.top10s, a.worst_finish), (2, 1, 3, 1, 1, Some(2)));
        let x = &c[&(Entity::Constructor, "x".into())].1;
        assert_eq!((x.finish_n, x.grid_sum, x.grid_n, x.gained_n), (1, 7, 2, 1), "the retired car has a grid slot, no finish");
        assert_eq!((x.starts, x.car_starts, a.car_starts), (1, 2, 1), "a constructor's weekend start, its two cars; a driver's best car");
    }

    #[test]
    fn early_fastest_laps_credit_the_car_that_set_them_and_every_tied_driver() {
        let car = |mut r: Row, n: &str| {
            r[CAR_NUMBER] = Some(n.into());
            r
        };
        // a shared two cars (4 for x, 8 for y); b tied the fastest lap
        let race = vec![car(row("a", "x", "1", "1", "8"), "4"), car(row("a", "y", "5", "6", "0"), "8"), car(row("b", "z", "2", "2", "6"), "12")];
        let marked = mark_fastest_laps(&race, &[("a".into(), "8".into()), ("b".into(), "".into())]);
        let c = event_counts(1954, &marked, None, None, None, None);
        assert_eq!(c[&(Entity::Driver, "a".into())].1.fastest_laps, Some(1));
        assert_eq!(c[&(Entity::Driver, "b".into())].1.fastest_laps, Some(1));
        assert_eq!(c[&(Entity::Constructor, "y".into())].1.fastest_laps, Some(1), "the car that set it");
        assert_eq!(c[&(Entity::Constructor, "x".into())].1.fastest_laps, Some(0));
        let early = early_fastest_laps().unwrap();
        assert_eq!(early["1954-05"].len(), 7, "seven drivers shared the 1954 British GP fastest lap");
        assert_eq!(early.keys().filter(|k| k.as_str() < "2004").count(), early.len());
    }

    #[test]
    fn pole_is_grid_one_except_2022_sprint_weekends() {
        let race = vec![row("a", "x", "1", "1", "25"), row("b", "y", "2", "2", "18")];
        let quali = vec![row("b", "y", "1", "", ""), row("a", "x", "2", "", "")];
        let sprint = vec![row("a", "x", "1", "2", "3")];
        let c = event_counts(2019, &race, None, Some(&quali), None, None);
        assert_eq!(c[&(Entity::Driver, "a".into())].1.poles, 1, "the fastest qualifier took a grid penalty");
        let c = event_counts(2022, &race, Some(&sprint), Some(&quali), None, None);
        assert_eq!(c[&(Entity::Driver, "b".into())].1.poles, 1, "2022 sprint weekend: the fastest qualifier");
        let c = event_counts(2021, &race, Some(&sprint), Some(&quali), None, None);
        assert_eq!(c[&(Entity::Driver, "a".into())].1.poles, 1, "2021 sprint weekend: grid position 1");
        assert_eq!(c[&(Entity::Driver, "a".into())].1.points, 28.0);
        assert_eq!(c[&(Entity::Driver, "a".into())].1.sprint_wins, 1);
        let no_grid_one = vec![row("a", "x", "1", "2", "25"), row("b", "y", "2", "3", "18")];
        let c = event_counts(2010, &no_grid_one, None, Some(&quali), None, None);
        assert_eq!(c[&(Entity::Driver, "b".into())].1.poles, 1, "nobody started from grid 1");
    }

    #[test]
    fn a_shared_pole_car_credits_the_driver_who_started_it() {
        let race = vec![row("farina", "x", "2", "1", "2"), row("gonzalez", "x", "2", "1", "2"), row("fangio", "y", "1", "3", "8")];
        let c = event_counts(1955, &race, None, None, Some("gonzalez"), None);
        assert_eq!(c[&(Entity::Driver, "gonzalez".into())].1.poles, 1);
        assert_eq!(c[&(Entity::Driver, "farina".into())].1.poles, 0);
        assert_eq!(grid_one_drivers(&race), vec!["farina".to_string(), "gonzalez".to_string()]);
        let starters = pole_starters().unwrap();
        assert_eq!(starters["1955-01"], "gonzalez");
        assert_eq!(starters.len(), 9);
    }

    #[test]
    fn engines_and_nations_count_like_constructors_over_their_cars() {
        let nat = |mut r: Row, n: &str| {
            r[NATIONALITY] = Some(n.into());
            r
        };
        let race = vec![
            nat(row("hamilton", "mercedes", "1", "1", "26"), "British"),
            nat(row("max_verstappen", "red_bull", "2", "2", "18"), "Dutch"),
            nat(row("bottas", "mercedes", "3", "3", "15"), "Finnish"),
            nat(row("norris", "mclaren", "4", "4", "12"), "British"),
        ];
        let engines = Engines::load().unwrap();
        let groups = Groups { engines: &engines, round: 1 };
        let c = event_counts(2019, &race, None, None, None, Some(&groups));
        let mercedes = &c[&(Entity::Engine, "mercedes".into())];
        assert_eq!((mercedes.0.as_str(), mercedes.1.wins, mercedes.1.podiums, mercedes.1.poles), ("Mercedes", 1, 2, 1));
        assert_eq!(mercedes.1.points, 41.0);
        assert_eq!(c[&(Entity::Engine, "honda".into())].1.podiums, 1);
        let british = &c[&(Entity::Nation, "british".into())];
        assert_eq!((british.0.as_str(), british.1.wins, british.1.podiums, british.1.starts), ("British", 1, 1, 1));
        assert_eq!(british.1.points, 38.0);
        // without groups (as in the other tests) only drivers and constructors are counted
        let plain = event_counts(2019, &race, None, None, None, None);
        assert!(plain.keys().all(|(e, _)| matches!(e, Entity::Driver | Entity::Constructor)));
    }

    #[test]
    fn titles_wait_for_the_scheduled_finale() {
        let finales: BTreeMap<i64, i64> = [(2018, 21), (2026, 23)].into();
        assert!(is_finale(1999, 16, 16, &finales), "before the schedule: the last round in the results");
        assert!(is_finale(2018, 21, 21, &finales));
        assert!(!is_finale(2026, 20, 20, &finales), "2026 has three more scheduled rounds");
        assert!(is_finale(2026, 23, 23, &finales), "closes as soon as the finale is in");
        assert!(!is_finale(2027, 5, 5, &finales), "a season after the schedule's coverage never closes early");
    }

    #[test]
    fn withdrawals_are_not_starts() {
        let mut w = row("a", "x", "W", "0", "0");
        w[POSITION] = Some("20".into());
        let c = event_counts(2010, &[w], None, None, None, None);
        let a = &c[&(Entity::Driver, "a".into())].1;
        assert_eq!((a.entries, a.starts, a.retirements), (1, 0, 0));
    }
}
