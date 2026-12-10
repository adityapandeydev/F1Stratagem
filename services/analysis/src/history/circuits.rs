//! Every championship race's circuit facts: its layout, circuit type (street, permanent,
//! road), direction, lap length, turns, laps and race distance.
//!
//! - Facts: F1DB (f1data's `config/history/circuit-facts.csv`, written by `tools/circuit_facts.py`),
//!   with F1DB's layout id (which names the site's layout drawing).
//! - From 2018 the layout and its numbered turns are the signed-off layout registry's
//!   (`track-layouts/events.csv` in the archive); before 2018 the layout is F1DB's.
//! - A race F1DB does not list yet (a weekend after the last F1DB update) carries the
//!   facts of the latest race on the same layout, else at the same circuit.

use std::collections::{BTreeMap, HashMap};

use anyhow::{bail, Context, Result};

use super::results::{EventTable, Row};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};

pub const FACTS: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/circuit-facts.csv");
pub const LAYOUT_EVENTS: &str = "track-layouts/events.csv";
pub const LAYOUT_VERSIONS: &str = "track-layouts/versions.csv";

const CIRCUIT: usize = 1;
const DATE: usize = 2;

#[derive(Clone, Debug, PartialEq)]
pub struct Facts {
    pub date: String,
    pub f1db_layout: String,
    pub circuit_type: String,
    pub direction: String,
    pub length_km: Option<f64>,
    pub turns: Option<i32>,
    pub laps: Option<i32>,
    pub distance_km: Option<f64>,
}

/// A simple CSV (no quoted fields): header names -> rows of fields.
fn csv_rows(text: &str) -> (Vec<String>, Vec<Vec<String>>) {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let head: Vec<String> = lines.next().unwrap_or("").split(',').map(|s| s.trim().to_string()).collect();
    (head, lines.map(|l| l.split(',').map(|s| s.trim().to_string()).collect()).collect())
}

fn col(head: &[String], name: &str) -> Result<usize> {
    head.iter().position(|h| h == name).with_context(|| format!("no column {name}"))
}

pub fn facts() -> Result<HashMap<String, Facts>> {
    let (h, rows) = csv_rows(FACTS);
    let c = |n| col(&h, n);
    let (k, d, l, t, dir, len, tu, la, di) =
        (c("event_key")?, c("date")?, c("f1db_layout")?, c("type")?, c("direction")?, c("length_km")?, c("turns")?, c("laps")?, c("distance_km")?);
    let mut out = HashMap::new();
    for r in rows {
        out.insert(r[k].clone(), Facts {
            date: r[d].clone(),
            f1db_layout: r[l].clone(),
            circuit_type: r[t].clone(),
            direction: r[dir].clone(),
            length_km: r[len].parse().ok(),
            turns: r[tu].parse().ok(),
            laps: r[la].parse().ok(),
            distance_km: r[di].parse().ok(),
        });
    }
    Ok(out)
}

/// The signed-off layout registry: event key -> (layout version, numbered turns).
pub fn registry(text: &str) -> Result<HashMap<String, (String, Option<i32>)>> {
    let (h, rows) = csv_rows(text);
    let (e, v, t) = (col(&h, "event")?, col(&h, "version")?, col(&h, "numbered_turns")?);
    Ok(rows.into_iter().map(|r| (r[e].clone(), (r[v].clone(), r[t].parse().ok()))).collect())
}

#[derive(Clone, Debug, PartialEq)]
pub struct EventCircuit {
    pub event_key: String,
    pub circuit_id: String,
    pub layout_id: String,
    pub source: &'static str,
    pub facts: Facts,
}

/// Days between two yyyy-mm-dd dates.
fn days(a: &str, b: &str) -> Option<i64> {
    // days from 1970-01-01 (proleptic Gregorian)
    let civil = |s: &str| -> Option<i64> {
        let mut it = s.split('-').map(|x| x.parse::<i64>().ok());
        let (y, m, d) = (it.next()??, it.next()??, it.next()??);
        let y = if m <= 2 { y - 1 } else { y };
        let era = y.div_euclid(400);
        let yoe = y - era * 400;
        let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
        Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
    };
    Some((civil(a)? - civil(b)?).abs())
}

/// Every race's circuit facts, in event order.
pub fn event_circuits(
    races: &BTreeMap<String, Vec<Row>>,
    facts: &HashMap<String, Facts>,
    registry: &HashMap<String, (String, Option<i32>)>,
) -> Result<Vec<EventCircuit>> {
    let mut out: Vec<EventCircuit> = vec![];
    for (key, rows) in races {
        let first = rows.first().with_context(|| format!("{key}: no rows"))?;
        let circuit = first[CIRCUIT].clone().with_context(|| format!("{key}: no circuit"))?;
        let date = first[DATE].clone().unwrap_or_default();
        let version = registry.get(key);
        let (layout_id, source, mut f) = match facts.get(key) {
            Some(f) => {
                if days(&f.date, &date).is_none_or(|d| d > 1) {
                    bail!("{key}: F1DB's race date {} is not ours ({date}): circuit-facts.csv is out of step", f.date);
                }
                match version {
                    Some((v, _)) => (v.clone(), "f1db+track-layouts", f.clone()),
                    None => (format!("{circuit}/{}", f.f1db_layout), "f1db", f.clone()),
                }
            }
            None => {
                // not in F1DB yet: the latest race on the same layout, else at the same circuit
                let earlier = out
                    .iter()
                    .rev()
                    .find(|e| version.is_some_and(|(v, _)| &e.layout_id == v))
                    .or_else(|| out.iter().rev().find(|e| e.circuit_id == circuit))
                    .with_context(|| format!("{key}: no F1DB facts and no earlier race at {circuit}"))?;
                let layout = version.map(|(v, _)| v.clone()).unwrap_or_else(|| earlier.layout_id.clone());
                let mut f = earlier.facts.clone();
                f.date = date.clone();
                f.laps = None;
                f.distance_km = None;
                (layout, "carried", f)
            }
        };
        if let Some((_, Some(turns))) = version {
            f.turns = Some(*turns);
        }
        out.push(EventCircuit { event_key: key.clone(), circuit_id: circuit, layout_id, source, facts: f });
    }
    Ok(out)
}

pub struct CircuitFacts;

impl CircuitFacts {
    pub fn new() -> Self {
        CircuitFacts
    }
}

impl Default for CircuitFacts {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for CircuitFacts {
    fn kind(&self) -> &'static str {
        "circuits.facts"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let table = EventTable::race();
        let races = table.events(data)?;
        let ours: String = races
            .iter()
            .map(|(k, rows)| format!("{k} {:?} {:?}\n", rows.first().and_then(|r| r[CIRCUIT].clone()), rows.first().and_then(|r| r[DATE].clone())))
            .collect();
        Ok(vec![Target {
            scope_key: "circuits".into(),
            as_of_event: String::new(),
            inputs: Inputs::from([
                ("config/circuit-facts".to_string(), sha256(FACTS.as_bytes())),
                (LAYOUT_EVENTS.to_string(), data.table(LAYOUT_EVENTS)?),
                ("results/circuits".to_string(), sha256(ours.as_bytes())),
            ]),
        }])
    }

    fn compute(&self, _target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let table = EventTable::race();
        let races = table.events(data)?;
        let text = std::fs::read_to_string(data.root().join(LAYOUT_EVENTS)).context("track-layouts/events.csv")?;
        let rows = event_circuits(races, &facts()?, &registry(&text)?)?;
        let insert = tx.prepare(
            "insert into analysis.event_circuits (output_id, event_key, season, round, circuit_id, layout_id, facts_source,
                 circuit_type, direction, length_km, turns, laps, distance_km, f1db_layout)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
        )?;
        for e in rows {
            let (season, round) = e.event_key.split_once('-').context("event key")?;
            let (season, round): (i32, i32) = (season.parse()?, round.parse()?);
            let f = &e.facts;
            tx.execute(&insert, &[&output_id, &e.event_key, &season, &round, &e.circuit_id, &e.layout_id, &e.source,
                &f.circuit_type, &f.direction, &f.length_km, &f.turns, &f.laps, &f.distance_km, &f.f1db_layout])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn race(circuit: &str, date: &str) -> Vec<Row> {
        let mut r: Row = vec![None; 24];
        r[CIRCUIT] = Some(circuit.into());
        r[DATE] = Some(date.into());
        vec![r]
    }

    #[test]
    fn layouts_come_from_the_registry_from_2018_and_new_races_carry_their_layouts_facts() {
        let f = facts().unwrap();
        let mut races = BTreeMap::new();
        races.insert("2017-01".to_string(), race("albert_park", "2017-03-26"));
        races.insert("2025-01".to_string(), race("albert_park", "2025-03-16"));
        races.insert("2027-01".to_string(), race("albert_park", "2027-03-07"));
        let reg = HashMap::from([
            ("2025-01".to_string(), ("albert_park/2022".to_string(), Some(14))),
            ("2027-01".to_string(), ("albert_park/2022".to_string(), Some(14))),
        ]);
        let out = event_circuits(&races, &f, &reg).unwrap();
        assert_eq!(out[0].layout_id, format!("albert_park/{}", f["2017-01"].f1db_layout));
        assert_eq!((out[1].layout_id.as_str(), out[1].source, out[1].facts.turns), ("albert_park/2022", "f1db+track-layouts", Some(14)));
        assert_eq!((out[2].source, out[2].facts.length_km, out[2].facts.laps), ("carried", out[1].facts.length_km, None));
        assert_eq!(out[1].facts.circuit_type, "street");
    }

    #[test]
    fn days_between_dates() {
        assert_eq!(days("2024-03-01", "2024-02-28"), Some(2));
        assert_eq!(days("1970-01-01", "1969-12-31"), Some(1));
    }

    #[test]
    fn a_date_out_of_step_with_f1db_stops() {
        let mut races = BTreeMap::new();
        races.insert("2017-01".to_string(), race("albert_park", "2017-05-26"));
        assert!(event_circuits(&races, &facts().unwrap(), &HashMap::new()).is_err());
    }
}
