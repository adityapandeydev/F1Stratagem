//! Job `cars.updates`: the car updates each team declared to the FIA before each grand prix (the "Car Presentation
//! Submissions" document, published from the 2024 Saudi Arabian Grand Prix), as f1data extracted them
//! (`external/fia/tables/car_updates.parquet`, and `car_updates_none.parquet` for teams that declared none).
//!
//! Each document is placed at the grand prix whose race falls within 5 days after it was published. Per item: the
//! component, the team's primary reason, its group (performance, circuit specific, reliability, other), the geometric
//! change and the description, as written by the team.

use std::collections::HashMap;

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

/// Days since 1970-01-01 of a "YYYY-MM-DD..." date.
fn days(date: &str) -> Option<i64> {
    let (y, m, d): (i64, i64, i64) = (date.get(0..4)?.parse().ok()?, date.get(5..7)?.parse().ok()?, date.get(8..10)?.parse().ok()?);
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146097 + doe - 719468)
}

/// The reason's group from its wording ("Performance - Local Load", "Circuit specific - Drag Range", "Reliability").
pub fn reason_group(reason: &str) -> &'static str {
    let r = reason.to_lowercase();
    if r.starts_with("performance") {
        "performance"
    } else if r.starts_with("circuit specific") {
        "circuit"
    } else if r.starts_with("reliability") {
        "reliability"
    } else {
        "other"
    }
}

/// Tidy text: dashes as " - ", single spaces; a component name with capitalised words ("Rear wing" -> "Rear Wing").
fn tidy(s: &str) -> String {
    s.replace(['\u{2013}', '\u{2014}'], "-").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn title(s: &str) -> String {
    tidy(s).split(' ').map(|w| {
        let mut c = w.chars();
        match c.next() {
            Some(f) if w.chars().all(|x| x.is_lowercase() || !x.is_alphabetic()) => f.to_uppercase().collect::<String>() + c.as_str(),
            _ => w.to_string(),
        }
    }).collect::<Vec<_>>().join(" ")
}

pub struct CarUpdates;

impl CarUpdates {
    pub fn new() -> Self {
        CarUpdates
    }
}

impl Default for CarUpdates {
    fn default() -> Self {
        Self::new()
    }
}

const FILES: [&str; 3] = ["external/fia/tables/car_updates.parquet", "external/fia/tables/car_updates_none.parquet", "reference/events.parquet"];

impl Product for CarUpdates {
    fn kind(&self) -> &'static str {
        "cars.updates"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut inputs = Inputs::new();
        for f in FILES {
            let bytes = std::fs::read(data.root().join(f)).with_context(|| f.to_string())?;
            inputs.insert(f.to_string(), sha256(&bytes));
        }
        inputs.insert("entrants".into(), sha256(&std::fs::read(data.root().join("reference/entrants.parquet"))?));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: String::new(), inputs }])
    }

    fn compute(&self, _target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let root = data.root();
        // grands prix by race day
        let ev = Table::read(&root.join("reference/events.parquet"))?;
        let (keys, dates, testing) = (ev.strings("event_key")?, ev.strings("race_date")?, ev.bools("is_testing")?);
        let races: Vec<(String, i64)> = (0..ev.len())
            .filter(|&i| testing[i] != Some(true))
            .filter_map(|i| Some((keys[i].clone()?, days(dates[i].as_deref()?)?)))
            .collect();
        let event_of = |published: &str| -> Option<String> {
            let p = days(published)?;
            races.iter().filter(|(_, d)| *d >= p && *d <= p + 5).min_by_key(|(_, d)| *d).map(|(k, _)| k.clone())
        };
        // our team name per event and team id
        let en = Table::read(&root.join("reference/entrants.parquet"))?;
        let (eek, etid, etn) = (en.strings("event_key")?, en.strings("team_id")?, en.strings("team_name")?);
        let mut names: HashMap<(String, String), String> = HashMap::new();
        for i in 0..en.len() {
            if let (Some(k), Some(t), Some(n)) = (&eek[i], &etid[i], &etn[i]) {
                names.entry((k.clone(), t.clone())).or_insert_with(|| n.clone());
            }
        }
        let insert_status = |tx: &mut postgres::Transaction, key: &str, team: &str, fia: &str, items: i32, url: &str| -> Result<()> {
            let season: i32 = key[..4].parse()?;
            let round: i32 = key[5..].parse()?;
            let name = names.get(&(key.to_string(), team.to_string())).cloned().unwrap_or_else(|| fia.to_string());
            tx.execute(
                "insert into analysis.car_update_events (output_id, event_key, season, round, team_id, team_name, items, document_url)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[&output_id, &key, &season, &round, &team, &name, &items, &url],
            )?;
            Ok(())
        };
        let up = Table::read(&root.join(FILES[0]))?;
        let s = |c: &str| up.strings(c);
        let (publ, team, fia, item, comp, reason, geo, desc, url) =
            (s("published_utc")?, s("team_id")?, s("team")?, up.i64s("item")?, s("component")?, s("primary_reason")?, s("geometric_difference")?, s("description")?, s("url")?);
        let mut per: HashMap<(String, String), (i32, String, String)> = HashMap::new();
        for i in 0..up.len() {
            let (Some(p), Some(t)) = (publ[i].as_deref(), team[i].clone()) else { continue };
            let Some(key) = event_of(p) else { continue };
            if crate::pipeline::is_sealed(&key) {
                continue;
            }
            let r = tidy(reason[i].as_deref().unwrap_or(""));
            let season: i32 = key[..4].parse()?;
            let round: i32 = key[5..].parse()?;
            tx.execute(
                "insert into analysis.car_updates (output_id, event_key, season, round, team_id, item, component, reason, reason_group,
                     geometric_difference, description)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
                &[&output_id, &key, &season, &round, &t, &(item[i].unwrap_or(0) as i32), &title(comp[i].as_deref().unwrap_or("")), &r,
                  &reason_group(&r), &tidy(geo[i].as_deref().unwrap_or("")), &tidy(desc[i].as_deref().unwrap_or(""))],
            )?;
            let e = per.entry((key, t)).or_insert((0, fia[i].clone().unwrap_or_default(), url[i].clone().unwrap_or_default()));
            e.0 += 1;
        }
        for ((key, t), (n, fia, url)) in &per {
            insert_status(tx, key, t, fia, *n, url)?;
        }
        let none = Table::read(&root.join(FILES[1]))?;
        let (np, nt, nf, nu) = (none.strings("published_utc")?, none.strings("team_id")?, none.strings("team")?, none.strings("url")?);
        for i in 0..none.len() {
            let (Some(p), Some(t)) = (np[i].as_deref(), nt[i].clone()) else { continue };
            let Some(key) = event_of(p) else { continue };
            if crate::pipeline::is_sealed(&key) || per.contains_key(&(key.clone(), t.clone())) {
                continue;
            }
            insert_status(tx, &key, &t, nf[i].as_deref().unwrap_or(""), 0, nu[i].as_deref().unwrap_or(""))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_reasons_and_names() {
        assert_eq!(days("1970-01-01"), Some(0));
        assert_eq!(days("2024-03-09").unwrap() - days("2024-03-07T11:20:00+00:00").unwrap(), 2);
        assert_eq!(days("2024-03-01").unwrap() - days("2024-02-28").unwrap(), 2);
        assert_eq!(reason_group("Performance \u{2013} Local Load"), "performance");
        assert_eq!(reason_group("Circuit specific - Drag Range"), "circuit");
        assert_eq!(tidy("Performance \u{2013}  Local Load"), "Performance - Local Load");
        assert_eq!(title("Rear wing"), "Rear Wing");
        assert_eq!(title("Coke/Engine Cover"), "Coke/Engine Cover");
    }
}
