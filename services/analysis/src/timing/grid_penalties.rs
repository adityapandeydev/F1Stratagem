//! Job `results.grid_penalties`: every grid penalty served in a race or sprint from 2018, and whether it was the car's (parts, settings,
//! work on the car) or the driver's (an offence).
//!
//! From 2019 the stewards' decisions, as f1data reads them: the penalty from `reference/grid_penalties.parquet`, whose it is and the fact
//! from `external/fia/tables/grid_penalty_reasons.parquet`. A decision replaced by a later one is left out, and one published twice counts
//! once. So is the penalty of a driver who did not race there (a practice driver, a seat lost over the winter): it was never served. The FIA's site has no decisions of 2018: those are f1data's `config/penalties/grid-penalties-2018.csv`.

use std::collections::{BTreeSet, HashMap};

use anyhow::{bail, Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const PENALTIES: &str = "reference/grid_penalties.parquet";
const REASONS: &str = "external/fia/tables/grid_penalty_reasons.parquet";
const ENTRANTS: &str = "reference/entrants.parquet";
const SEASON_2018: &str = include_str!("../../../../packages/f1data/src/f1data/config/penalties/grid-penalties-2018.csv");

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Penalty {
    event: String,
    session: &'static str,
    /// Car number, or the driver's code in 2018.
    car: String,
    places: Option<i32>,
    back: bool,
    pit: bool,
    whose: String,
    reason: String,
    source: String,
}

fn of_2018(csv: &str) -> Result<Vec<Penalty>> {
    let mut lines = csv.lines();
    if lines.next() != Some("season,round,driver_code,places,back_of_grid,pit_lane,whose,reason,source") {
        bail!("grid penalties of 2018: unexpected header");
    }
    lines.filter(|l| !l.is_empty()).map(|l| {
        let [season, round, code, places, back, pit, whose, reason, source] = l.split(',').collect::<Vec<_>>()[..] else { bail!("grid penalties of 2018: {l:?}") };
        let p = Penalty {
            event: format!("{season}-{:02}", round.parse::<i32>()?), session: "race", car: code.into(),
            places: if places.is_empty() { None } else { Some(places.parse()?) }, back: back == "yes", pit: pit == "yes",
            whose: whose.into(), reason: reason.into(), source: source.into(),
        };
        if p.places.is_none() && !p.back && !p.pit {
            bail!("grid penalties of 2018: no penalty in {l:?}");
        }
        Ok(p)
    }).collect()
}

/// Which decision this is: a document number starts again at every event.
type Decision = (i64, i64, String, String);

fn decisions(penalties: &Table, reasons: &Table) -> Result<Vec<Penalty>> {
    let season = |s: &str| -> Result<i64> { Ok(s.parse::<f64>()? as i64) };
    let mut known: HashMap<Decision, (Option<String>, String, String)> = HashMap::new();
    let (y, doc, num, dec, whose, fact, url) = (reasons.strings("season")?, reasons.i64s("doc_number")?, reasons.strings("driver_number")?,
        reasons.strings("decision")?, reasons.strings("whose")?, reasons.strings("fact")?, reasons.strings("url")?);
    for i in 0..reasons.len() {
        let (Some(y), Some(d), Some(n), Some(c)) = (&y[i], doc[i], &num[i], &dec[i]) else { continue };
        known.insert((season(y)?, d, n.clone(), c.clone()), (whose[i].clone(), fact[i].clone().unwrap_or_default(), url[i].clone().unwrap_or_default()));
    }
    let (y, doc, num, dec, event, served, places, back, pit, replaced) = (penalties.i64s("season")?, penalties.i64s("doc_number")?,
        penalties.strings("driver_number")?, penalties.strings("decision")?, penalties.strings("event_key")?, penalties.strings("served")?,
        penalties.i64s("places")?, penalties.bools("back_of_grid")?, penalties.bools("pit_lane")?, penalties.i64s("superseded_utc")?);
    let mut out: Vec<Penalty> = vec![];
    for i in 0..penalties.len() {
        let (Some(y), Some(d), Some(n), Some(c), Some(event)) = (y[i], doc[i], &num[i], &dec[i], &event[i]) else { continue };
        if is_sealed(event) || replaced[i].is_some() {
            continue;
        }
        let (whose, fact, url) = known.get(&(y, d, n.clone(), c.clone()))
            .with_context(|| format!("no reason for the grid penalty of car {n} at {event}: run `f1data fia extract`"))?;
        let whose = whose.clone().with_context(|| format!("grid penalty of car {n} at {event}: neither the car's nor the driver's: {fact:?}"))?;
        let p = Penalty { event: event.clone(), session: if served[i].as_deref() == Some("S") { "sprint" } else { "race" }, car: n.clone(),
            places: places[i].map(|x| x as i32), back: back[i] == Some(true), pit: pit[i] == Some(true), whose, reason: fact.clone(), source: url.clone() };
        let same = |o: &Penalty| Penalty { source: String::new(), ..o.clone() } == Penalty { source: String::new(), ..p.clone() };
        if !out.iter().any(same) {
            out.push(p);
        }
    }
    out.sort();
    Ok(out)
}

pub struct GridPenalties;

impl Product for GridPenalties {
    fn kind(&self) -> &'static str {
        "results.grid_penalties"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut inputs = Inputs::from([("config/grid-penalties-2018".to_string(), sha256(SEASON_2018.lines().collect::<Vec<_>>().join("\n").as_bytes()))]);
        for f in [PENALTIES, REASONS, ENTRANTS] {
            inputs.insert(f.into(), data.table(f)?);
        }
        Ok(vec![Target { scope_key: "all".into(), as_of_event: String::new(), inputs }])
    }

    fn compute(&self, _target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let root = data.root();
        let en = Table::read(&root.join(ENTRANTS))?;
        let (event, number, code, driver, team) =
            (en.strings("event_key")?, en.strings("driver_number")?, en.strings("abbreviation")?, en.strings("driver_id")?, en.strings("team_id")?);
        // the last session a car was entered in decides, as a driver can take over a car during a weekend
        let mut who: HashMap<(String, String), (String, String, String)> = HashMap::new();
        for i in 0..en.len() {
            if let (Some(e), Some(n), Some(d), Some(t)) = (&event[i], &number[i], &driver[i], &team[i]) {
                for k in [Some(n), code[i].as_ref()].into_iter().flatten() {
                    who.insert((e.clone(), k.clone()), (d.clone(), t.clone(), n.clone()));
                }
            }
        }
        let mut all = of_2018(SEASON_2018)?;
        all.extend(decisions(&Table::read(&root.join(PENALTIES))?, &Table::read(&root.join(REASONS))?)?);
        let entered: BTreeSet<&str> = who.keys().map(|k| k.0.as_str()).collect();
        let mut rows = crate::rows::Rows::of(tx, "analysis.grid_penalties",
            "output_id, event_key, season, round, session, driver_id, team_id, car_number, places, back_of_grid, pit_lane, whose, reason, source")?;
        for p in all {
            let Some((driver, team, number)) = who.get(&(p.event.clone(), p.car.clone())) else {
                anyhow::ensure!(entered.contains(p.event.as_str()), "grid penalties: no entrants of {}", p.event);
                continue;
            };
            let (season, round): (i32, i32) = (p.event[..4].parse()?, p.event[5..].parse()?);
            rows.add(&[&output_id, &p.event, &season, &round, &p.session, driver, team, number, &p.places, &p.back, &p.pit, &p.whose, &p.reason, &p.source])?;
        }
        rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_of_2018_is_complete_and_readable() {
        let p = of_2018(SEASON_2018).unwrap();
        assert_eq!(p.len(), 47);
        assert!(p.iter().all(|p| p.event.starts_with("2018-") && ["car", "driver"].contains(&p.whose.as_str()) && p.source.starts_with("https://")));
        // one weekend, one driver, a penalty of each kind
        let monza: Vec<_> = p.iter().filter(|p| p.event == "2018-14" && p.car == "HUL").map(|p| (p.places, p.whose.as_str())).collect();
        assert_eq!(monza, [(Some(30), "car"), (Some(10), "driver")]);
        assert!(of_2018("season,round\n").is_err());
    }
}
