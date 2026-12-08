//! Teammate head-to-heads at every race since 1950: each pair of drivers who started
//! for one constructor, who was ahead in qualifying and in the race.
//!
//! - Qualifying: the better qualifying position when both have one; for a race with no
//!   qualifying classification in the results source, the better grid slot (pit-lane
//!   starts have none). A driver without a position leaves the pair undecided, with
//!   the reason.
//! - Race: the better classified finish, only when both were classified (a retirement
//!   or disqualification is an outside factor, so the pair is undecided, with the
//!   reason). A driver who shared cars counts with their best car.
//! - Three or more drivers of a constructor at a race make every pair.

use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::results::{EventTable, Row};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};

const DRIVER: usize = 3;
const CONSTRUCTOR: usize = 10;
const CONSTRUCTOR_NAME: usize = 11;
const POSITION: usize = 13;
const POSITION_TEXT: usize = 14;
const GRID: usize = 15;

fn int(r: &Row, i: usize) -> Option<i32> {
    r.get(i)?.as_deref()?.trim().parse().ok()
}

#[derive(Debug, PartialEq)]
pub struct Pair {
    pub constructor: String,
    pub constructor_name: String,
    pub a: String,
    pub b: String,
    pub quali_basis: Option<&'static str>,
    pub quali_winner: Option<String>,
    pub quali_reason: String,
    pub race_winner: Option<String>,
    pub race_reason: String,
}

/// A driver at a race: best classified finish, status letter of that car, best grid slot.
struct Car {
    finish: Option<i32>,
    status: String,
    grid: Option<i32>,
}

fn decide(a: (&str, Option<i32>), b: (&str, Option<i32>)) -> Option<String> {
    match (a.1, b.1) {
        (Some(x), Some(y)) if x != y => Some(if x < y { a.0 } else { b.0 }.to_string()),
        _ => None,
    }
}

/// The pairs of one race.
pub fn pairs(race: &[Row], qualifying: Option<&Vec<Row>>) -> Vec<Pair> {
    // constructor -> (name, driver -> car)
    let mut teams: BTreeMap<String, (String, BTreeMap<String, Car>)> = BTreeMap::new();
    for r in race.iter().filter(|r| r[POSITION_TEXT].as_deref() != Some("W")) {
        let (Some(c), Some(d)) = (r[CONSTRUCTOR].clone(), r[DRIVER].clone()) else { continue };
        let team = teams.entry(c).or_insert_with(|| (r[CONSTRUCTOR_NAME].clone().unwrap_or_default(), BTreeMap::new()));
        let finish = int(r, POSITION_TEXT).filter(|p| *p >= 1);
        let grid = int(r, GRID).filter(|g| *g >= 1);
        let status = r[POSITION_TEXT].clone().unwrap_or_default();
        let car = team.1.entry(d).or_insert(Car { finish: None, status: status.clone(), grid: None });
        if finish.is_some() && (car.finish.is_none() || finish < car.finish) {
            car.finish = finish;
            car.status = status;
        }
        if grid.is_some() && (car.grid.is_none() || grid < car.grid) {
            car.grid = grid;
        }
    }
    let quali_pos = |constructor: &str, driver: &str| -> Option<i32> {
        qualifying?
            .iter()
            .filter(|r| r[DRIVER].as_deref() == Some(driver) && r[CONSTRUCTOR].as_deref() == Some(constructor))
            .filter_map(|r| int(r, POSITION))
            .min()
    };
    let has_quali = qualifying.is_some_and(|q| !q.is_empty());
    let mut out = vec![];
    for (constructor, (name, drivers)) in &teams {
        let ids: Vec<&String> = drivers.keys().collect();
        for i in 0..ids.len() {
            for j in i + 1..ids.len() {
                let (a, b) = (ids[i].as_str(), ids[j].as_str());
                let (ca, cb) = (&drivers[a], &drivers[b]);
                let (basis, qa, qb) = if has_quali {
                    ("qualifying", quali_pos(constructor, a), quali_pos(constructor, b))
                } else {
                    ("grid", ca.grid, cb.grid)
                };
                let quali_winner = decide((a, qa), (b, qb));
                let quali_reason = match (qa, qb) {
                    (Some(_), Some(_)) => String::new(),
                    _ => format!("no {} position for {}", if has_quali { "qualifying" } else { "grid" },
                        [(a, qa), (b, qb)].iter().filter(|x| x.1.is_none()).map(|x| x.0).collect::<Vec<_>>().join(" and ")),
                };
                let race_winner = decide((a, ca.finish), (b, cb.finish));
                let why = |d: &str, c: &Car| match c.status.as_str() {
                    "D" => format!("{d} disqualified"),
                    "N" | "" => format!("{d} not classified"),
                    _ => format!("{d} retired"),
                };
                let race_reason = match (ca.finish, cb.finish) {
                    (Some(_), Some(_)) => String::new(),
                    (None, Some(_)) => why(a, ca),
                    (Some(_), None) => why(b, cb),
                    (None, None) => format!("{} and {}", why(a, ca), why(b, cb)),
                };
                out.push(Pair {
                    constructor: constructor.clone(),
                    constructor_name: name.clone(),
                    a: a.to_string(),
                    b: b.to_string(),
                    quali_basis: (qa.is_some() && qb.is_some()).then_some(basis),
                    quali_winner,
                    quali_reason,
                    race_winner,
                    race_reason,
                });
            }
        }
    }
    out
}

/// Keeps the results tables loaded across a run's events.
pub struct TeammateH2H {
    race: EventTable,
    quali: EventTable,
}

impl TeammateH2H {
    pub fn new() -> Self {
        TeammateH2H { race: EventTable::race(), quali: EventTable::qualifying() }
    }
}

impl Default for TeammateH2H {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammateH2H {
    fn kind(&self) -> &'static str {
        "teammates.h2h"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let (races, qualis) = (self.race.events(data)?, self.quali.events(data)?);
        Ok(races
            .iter()
            .map(|(key, rows)| Target {
                scope_key: key.clone(),
                as_of_event: String::new(),
                inputs: Inputs::from([
                    ("results/race".to_string(), sha256(format!("{rows:?}").as_bytes())),
                    ("results/qualifying".to_string(), sha256(format!("{:?}", qualis.get(key)).as_bytes())),
                ]),
            })
            .collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let (races, qualis) = (self.race.events(data)?, self.quali.events(data)?);
        let key = &target.scope_key;
        let (season, round) = key.split_once('-').context("event key")?;
        let (season, round): (i32, i32) = (season.parse()?, round.parse()?);
        let insert = tx.prepare(
            "insert into analysis.teammate_h2h (output_id, event_key, season, round, constructor_id, constructor_name, driver_a,
                 driver_b, quali_basis, quali_winner, quali_reason, race_winner, race_reason)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
        )?;
        for p in pairs(&races[key], qualis.get(key)) {
            tx.execute(&insert, &[&output_id, key, &season, &round, &p.constructor, &p.constructor_name, &p.a, &p.b,
                &p.quali_basis, &p.quali_winner, &p.quali_reason, &p.race_winner, &p.race_reason])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(driver: &str, team: &str, pos: &str, grid: &str) -> Row {
        let mut r: Row = vec![None; 24];
        r[DRIVER] = Some(driver.into());
        r[CONSTRUCTOR] = Some(team.into());
        r[CONSTRUCTOR_NAME] = Some(team.to_uppercase());
        r[POSITION] = Some(pos.into());
        r[POSITION_TEXT] = Some(pos.into());
        r[GRID] = Some(grid.into());
        r
    }

    #[test]
    fn a_retirement_leaves_the_race_undecided_and_qualifying_uses_the_grid_without_a_classification() {
        let mut b = row("b", "x", "15", "1", );
        b[POSITION_TEXT] = Some("R".into());
        let race = vec![row("a", "x", "3", "4"), b, row("c", "y", "1", "2")];
        let p = pairs(&race, None);
        assert_eq!(p.len(), 1, "one pair: y has a single driver");
        assert_eq!((p[0].quali_basis, p[0].quali_winner.as_deref()), (Some("grid"), Some("b")));
        assert_eq!((p[0].race_winner.as_deref(), p[0].race_reason.as_str()), (None, "b retired"));
        // with a qualifying classification it decides, and a missing position is a reason
        let quali = vec![row("a", "x", "2", ""), row("c", "y", "1", "")];
        let p = pairs(&race, Some(&quali));
        assert_eq!((p[0].quali_winner.as_deref(), p[0].quali_reason.as_str()), (None, "no qualifying position for b"));
    }

    #[test]
    fn three_drivers_make_three_pairs_and_both_classified_decides() {
        let race = vec![row("a", "x", "5", "6"), row("b", "x", "2", "8"), row("c", "x", "9", "1")];
        let p = pairs(&race, None);
        assert_eq!(p.len(), 3);
        assert_eq!((p[0].a.as_str(), p[0].b.as_str(), p[0].race_winner.as_deref(), p[0].quali_winner.as_deref()), ("a", "b", Some("b"), Some("a")));
    }
}
