//! Reliability: every car of every Grand Prix from 1950, its engine, and whether it broke down.
//!
//! - One row per car: drivers who shared a car are one car. A car that broke before the start counts as a breakdown; a car
//!   withdrawn before the start for any other reason is left out.
//! - The cause: from 2018 f1data's `config/retirements/retirements.csv` (the results only say "Retired" from 2023), before
//!   that the results' own status. A car still running at the end (classified or too far behind to be) kept running, and so
//!   did a disqualified one, whatever the reason.
//! - `config/breakdown-parts.csv` puts every cause into a part group (engine, systems, drive, chassis, unnamed) with the part's
//!   name (an oil leak and a failed oil pump are both the oil), or with the
//!   crashes, the stops for another reason (fuel, tyres, the driver), the finishers, or the retirements without a cause. A
//!   cause not listed there is stored as "no cause" with its words, and named when generating.
//! - The engine: as in the engine tables (`groups`).

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap};

use anyhow::{bail, Context, Result};

use super::groups::{slug, Engines};
use super::results::{rows_version, EventTable, Row};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::timing::race_events::causes;

pub const PARTS: &str = include_str!("../../config/breakdown-parts.csv");
/// First season whose causes come from the retirements file.
const CAUSES_FROM: i64 = 2018;

const DRIVER: usize = 3;
const NUMBER: usize = 9;
const CONSTRUCTOR: usize = 10;
const POSITION_TEXT: usize = 14;
const STATUS: usize = 18;

/// The groups that are a breakdown.
const BROKE: [&str; 5] = ["engine", "systems", "drive", "chassis", "unnamed"];

/// cause (lower case) -> its group and the part shown for it.
pub type Parts = HashMap<String, (&'static str, &'static str)>;

pub fn part_groups() -> Result<Parts> {
    let mut lines = PARTS.lines();
    if lines.next() != Some("cause,group,part") {
        bail!("breakdown parts file: unexpected header");
    }
    let mut out = HashMap::new();
    for l in lines.filter(|l| !l.trim().is_empty()) {
        let [cause, group, part] = l.split(',').collect::<Vec<_>>()[..] else { bail!("breakdown parts file: {l:?}") };
        if !["engine", "systems", "drive", "chassis", "unnamed", "crash", "other", "ran", "no_cause"].contains(&group) {
            bail!("breakdown parts file: unknown group in {l:?}");
        }
        if BROKE.contains(&group) == part.is_empty() {
            bail!("breakdown parts file: a breakdown names its part, nothing else does: {l:?}");
        }
        if out.insert(cause.to_lowercase(), (group, part)).is_some() {
            bail!("breakdown parts file: {cause:?} twice");
        }
    }
    Ok(out)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Car {
    pub driver: String,
    pub constructor: String,
    pub number: Option<String>,
    pub started: bool,
    pub outcome: &'static str,
    pub part_group: Option<&'static str>,
    pub part: Option<&'static str>,
    pub cause: Option<String>,
}

/// The cars of one Grand Prix. `known`: car number -> cause, for the seasons the retirements file covers.
pub fn cars(rows: &[Row], known: &HashMap<String, String>, groups: &Parts) -> Vec<Car> {
    let mut out: Vec<Car> = vec![];
    let text = |r: &Row, i: usize| r[i].as_deref().unwrap_or("").to_string();
    // the cars that started first, so a withdrawn entry never takes the place of the car that raced under its number
    let (raced, withdrawn): (Vec<&Row>, Vec<&Row>) = rows.iter().partition(|r| r[POSITION_TEXT].as_deref() != Some("W"));
    for (r, started) in raced.into_iter().map(|r| (r, true)).chain(withdrawn.into_iter().map(|r| (r, false))) {
        let number = r[NUMBER].clone().filter(|n| !n.is_empty());
        let words = number.as_ref().and_then(|n| known.get(n)).cloned().unwrap_or_else(|| text(r, STATUS));
        let place = text(r, POSITION_TEXT);
        // "+3 Laps": running at the end
        let (group, part) =
            if words.starts_with('+') || place == "D" { ("ran", "") } else { groups.get(&words.to_lowercase()).copied().unwrap_or(("no_cause", "")) };
        let broke = BROKE.contains(&group);
        if !started && !broke {
            continue;
        }
        let car = Car {
            driver: text(r, DRIVER),
            constructor: text(r, CONSTRUCTOR),
            number,
            started,
            outcome: if broke { "broke" } else { group },
            part_group: broke.then_some(group),
            part: broke.then_some(part),
            cause: (group != "ran").then_some(words),
        };
        match out.iter_mut().find(|c| c.number.is_some() && c.number == car.number && c.constructor == car.constructor) {
            // a shared car: its breakdown is on whichever driver was in it
            Some(c) if started && broke && c.outcome != "broke" => *c = car,
            Some(_) => {}
            None => out.push(car),
        }
    }
    out
}

pub struct Reliability {
    races: EventTable,
    engines: OnceCell<Engines>,
}

impl Reliability {
    pub fn new() -> Self {
        Reliability { races: EventTable::race(), engines: OnceCell::new() }
    }

    fn engines(&self) -> Result<&Engines> {
        if self.engines.get().is_none() {
            let e = Engines::load()?;
            let _ = self.engines.set(e);
        }
        Ok(self.engines.get().expect("engines"))
    }
}

impl Default for Reliability {
    fn default() -> Self {
        Self::new()
    }
}

fn season_round(key: &str) -> Result<(i64, i64)> {
    let (s, r) = key.split_once('-').context("event key")?;
    Ok((s.parse()?, r.parse()?))
}

fn known(season: i64, round: i64) -> HashMap<String, String> {
    if season < CAUSES_FROM { HashMap::new() } else { causes(season, round as i32, "race") }
}

impl Product for Reliability {
    fn kind(&self) -> &'static str {
        "results.reliability"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let (engines, groups) = (self.engines()?, part_groups()?);
        let parts = sha256(PARTS.lines().collect::<Vec<_>>().join("\n").as_bytes());
        let mut versions: HashMap<i64, String> = HashMap::new();
        let mut unlisted: BTreeMap<String, usize> = BTreeMap::new();
        let mut out = vec![];
        for (key, rows) in self.races.events(data)? {
            let (season, round) = season_round(key)?;
            let mut inputs = Inputs::from([(format!("jolpica/{}/{key}", self.races.file()), rows_version(rows))]);
            inputs.insert(format!("config/engines/{season}"), versions.entry(season).or_insert_with(|| engines.season_version(season)).clone());
            inputs.insert("config/breakdown-parts".into(), parts.clone());
            let mut c: Vec<String> = known(season, round).into_iter().map(|(k, v)| format!("{k}={v}")).collect();
            if !c.is_empty() {
                c.sort();
                inputs.insert(format!("retirements/{key}"), c.join(";"));
            }
            for car in cars(rows, &known(season, round), &groups) {
                if let Some(w) = car.cause.filter(|w| !groups.contains_key(&w.to_lowercase())) {
                    *unlisted.entry(w).or_default() += 1;
                }
            }
            out.push(Target { scope_key: key.clone(), as_of_event: String::new(), inputs });
        }
        if !unlisted.is_empty() {
            eprintln!("reliability: causes missing from config/breakdown-parts.csv, counted as without a cause: {unlisted:?}");
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let key = &target.scope_key;
        let (season, round) = season_round(key)?;
        let engines = self.engines()?;
        let insert = tx.prepare(
            "insert into analysis.reliability (output_id, event_key, season, round, driver_id, constructor_id, car_number, engine,
                 engine_id, engine_builder, started, outcome, part_group, part, cause)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
        )?;
        for c in cars(&self.races.events(data)?[key], &known(season, round), &part_groups()?) {
            let engine = engines
                .resolve(season, round, &c.constructor, &c.driver)
                .with_context(|| format!("no engine for {} / {} in {key}", c.constructor, c.driver))?;
            let builder = engines.builder(engine);
            tx.execute(
                &insert,
                &[&output_id, key, &(season as i32), &(round as i32), &c.driver, &c.constructor, &c.number, &engine, &slug(builder),
                  &builder, &c.started, &c.outcome, &c.part_group, &c.part, &c.cause],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(driver: &str, team: &str, number: &str, place: &str, status: &str) -> Row {
        let mut r: Row = vec![None; 24];
        for (i, v) in [(DRIVER, driver), (CONSTRUCTOR, team), (NUMBER, number), (POSITION_TEXT, place), (STATUS, status)] {
            r[i] = Some(v.into());
        }
        r
    }

    #[test]
    fn outcomes() {
        let g = part_groups().unwrap();
        let rows = [
            row("a", "x", "1", "1", "Finished"),
            row("b", "x", "2", "R", "Retired"),
            row("c", "y", "3", "17", "Lapped"),
            row("d", "y", "4", "W", "Did not start"),
            row("e", "z", "5", "W", "Did not start"),
            row("f", "z", "6", "D", "Disqualified"),
            row("g", "w", "7", "R", "Retired"),
            row("h", "w", "8", "R", "Lapped"),
        ];
        let known: HashMap<String, String> =
            [("2", "Gearbox"), ("3", "Power unit"), ("4", "Hydraulics"), ("5", "Accident"), ("6", "Fuel")].map(|(a, b)| (a.into(), b.into())).into();
        let c = cars(&rows, &known, &g);
        let of = |d: &str| c.iter().find(|x| x.driver == d).map(|x| (x.started, x.outcome, x.part_group));
        assert_eq!(of("a"), Some((true, "ran", None)));
        assert_eq!(of("b"), Some((true, "broke", Some("drive"))));
        assert_eq!(of("c"), Some((true, "broke", Some("engine")))); // classified although it stopped
        assert_eq!(of("d"), Some((false, "broke", Some("drive"))));
        assert_eq!(of("e"), None); // damaged before the start: never a starter
        assert_eq!(of("f"), Some((true, "ran", None))); // disqualified for its fuel, not stopped by it
        assert_eq!(of("g"), Some((true, "no_cause", None)));
        assert_eq!(of("h"), Some((true, "ran", None))); // running at the end, too far behind to be classified
    }

    #[test]
    fn a_shared_car_is_one_car() {
        let g = part_groups().unwrap();
        // Monza 1958: the Vanwall of Brooks and Lewis-Evans; Silverstone 1961: an entry withdrawn under a number that raced
        let rows = [
            row("brooks", "vanwall", "12", "R", "Engine"),
            row("lewis-evans", "vanwall", "12", "R", "Engine"),
            row("herrmann", "porsche", "14", "W", "Engine"),
            row("beaufort", "porsche", "14", "R", "Overheating"),
        ];
        let c = cars(&rows, &HashMap::new(), &g);
        assert_eq!(c.len(), 2);
        assert_eq!((c[1].driver.as_str(), c[1].part_group), ("beaufort", Some("systems")));
    }

    #[test]
    fn every_listed_retirement_cause_has_a_group() {
        let g = part_groups().unwrap();
        for l in crate::timing::race_events::RETIREMENTS.lines().skip(1) {
            let c: Vec<&str> = l.splitn(8, ',').collect();
            if c.len() == 8 {
                assert!(g.contains_key(&c[7].trim_matches('"').to_lowercase()), "{l}");
            }
        }
    }
}
