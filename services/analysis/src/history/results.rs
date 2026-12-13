//! Classifications per event, every season the results source covers: Grand Prix
//! results (from 1950), sprint results (from 2021) and qualifying (from 1994), from
//! `external/jolpica/tables`. One output per event and session; its version is the
//! content of that event's rows, so a correction to one event (a penalty, a
//! disqualification) recomputes only that event.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

/// Columns every classification has, in this order (also the order they are hashed in).
const COMMON: [&str; 15] = [
    "race_name",
    "circuit_id",
    "date",
    "Driver_driverId",
    "Driver_code",
    "Driver_givenName",
    "Driver_familyName",
    "Driver_nationality",
    "Driver_dateOfBirth",
    "number",
    "Constructor_constructorId",
    "Constructor_name",
    "Constructor_nationality",
    "position",
    "positionText",
];
/// Race and sprint columns after COMMON.
const RESULT: [&str; 10] = [
    "grid",
    "points",
    "laps",
    "status",
    "Time_millis",
    "Time_time",
    "FastestLap_rank",
    "FastestLap_lap",
    "FastestLap_Time_time",
    "",
];
/// Qualifying columns after COMMON.
const QUALIFYING: [&str; 3] = ["Q1", "Q2", "Q3"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Session {
    Race,
    Sprint,
    Qualifying,
}

pub(crate) type Row = Vec<Option<String>>;

/// `2024-05` from season and round.
pub fn event_key(season: i64, round: i64) -> String {
    format!("{season}-{round:02}")
}

pub struct EventTable {
    session: Session,
    /// Event key -> its rows, in source order.
    events: OnceCell<BTreeMap<String, Vec<Row>>>,
}

impl EventTable {
    pub fn race() -> Self {
        Self { session: Session::Race, events: OnceCell::new() }
    }

    pub fn sprint() -> Self {
        Self { session: Session::Sprint, events: OnceCell::new() }
    }

    pub fn qualifying() -> Self {
        Self { session: Session::Qualifying, events: OnceCell::new() }
    }

    pub(crate) fn file(&self) -> &'static str {
        match self.session {
            Session::Race => "results",
            Session::Sprint => "sprint_results",
            Session::Qualifying => "qualifying",
        }
    }

    fn columns(&self) -> Vec<&'static str> {
        let tail: &[&str] = match self.session {
            Session::Qualifying => &QUALIFYING,
            _ => &RESULT,
        };
        COMMON.iter().chain(tail).copied().filter(|c| !c.is_empty()).collect()
    }

    pub(crate) fn events(&self, data: &DataVersions) -> Result<&BTreeMap<String, Vec<Row>>> {
        if let Some(e) = self.events.get() {
            return Ok(e);
        }
        let path = format!("external/jolpica/tables/{}.parquet", self.file());
        let t = Table::read(&data.root().join(&path))?;
        let season = t.i64s("season")?;
        let round = t.i64s("round")?;
        let cols: Vec<Vec<Option<String>>> = self
            .columns()
            .iter()
            .map(|c| if t.has(c) { t.strings(c).with_context(|| format!("{path}: {c}")) } else { Ok(vec![None; t.len()]) })
            .collect::<Result<_>>()?;
        let mut events: BTreeMap<String, Vec<Row>> = BTreeMap::new();
        for i in 0..t.len() {
            let (Some(s), Some(r)) = (season[i], round[i]) else { continue };
            let key = event_key(s, r);
            if is_sealed(&key) {
                continue;
            }
            events.entry(key).or_default().push(cols.iter().map(|c| c[i].clone()).collect());
        }
        Ok(self.events.get_or_init(|| events))
    }
}

/// Version of an event's rows: SHA-256 over the rows' values, rows sorted, so a
/// reordered file does not count as a change.
pub(crate) fn rows_version(rows: &[Row]) -> String {
    let mut lines: Vec<String> = rows
        .iter()
        .map(|r| r.iter().map(|v| v.as_deref().unwrap_or("\u{0}")).collect::<Vec<_>>().join("\u{1f}"))
        .collect();
    lines.sort();
    sha256(lines.join("\u{1e}").as_bytes())
}

fn int(v: &Option<String>) -> Option<i32> {
    v.as_deref().and_then(|s| s.trim().parse().ok())
}

impl Product for EventTable {
    fn kind(&self) -> &'static str {
        match self.session {
            Session::Race => "results.race",
            Session::Sprint => "results.sprint",
            Session::Qualifying => "results.qualifying",
        }
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let source = self.file();
        Ok(self
            .events(data)?
            .iter()
            .map(|(key, rows)| Target {
                scope_key: key.clone(),
                as_of_event: String::new(),
                inputs: Inputs::from([(format!("jolpica/{source}/{key}"), rows_version(rows))]),
            })
            .collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let rows = &self.events(data)?[&target.scope_key];
        let (season, round) = target.scope_key.split_once('-').context("event key")?;
        let (season, round): (i32, i32) = (season.parse()?, round.parse()?);
        let common = "output_id, event_key, season, round, race_name, circuit_id, race_date, driver_id, driver_code,
             driver_given_name, driver_family_name, driver_nationality, driver_date_of_birth, car_number, constructor_id,
             constructor_name, constructor_nationality, position";
        let common_values = "$1, $2, $3, $4, $5, $6, $7::text::date, $8, $9, $10, $11, $12, $13::text::date, $14, $15, $16, $17, $18";
        let sql = match self.session {
            Session::Qualifying => {
                format!("insert into analysis.qualifying_results ({common}, q1, q2, q3) values ({common_values}, $19, $20, $21)")
            }
            _ => format!(
                "insert into analysis.event_results ({common}, position_text, grid, points, laps, status, time_ms, time_text,
                     fastest_lap_rank, fastest_lap_number, fastest_lap_time, session)
                 values ({common_values}, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)"
            ),
        };
        let insert = tx.prepare(&sql)?;
        let session = if self.session == Session::Sprint { "sprint" } else { "race" };
        for r in rows {
            let driver = r[3].clone().context("row without a driver id")?;
            let mut params: Vec<Box<dyn postgres::types::ToSql + Sync>> = vec![
                Box::new(output_id),
                Box::new(target.scope_key.clone()),
                Box::new(season),
                Box::new(round),
            ];
            for (i, v) in r.iter().enumerate().take(13) {
                params.push(if i == 3 { Box::new(driver.clone()) } else { Box::new(v.clone()) });
            }
            params.push(Box::new(int(&r[13])));
            match self.session {
                Session::Qualifying => {
                    for v in &r[15..18] {
                        params.push(Box::new(v.clone()));
                    }
                }
                _ => {
                    params.push(Box::new(r[14].clone()));
                    params.push(Box::new(int(&r[15])));
                    params.push(Box::new(r[16].as_deref().and_then(|s| s.parse::<f64>().ok())));
                    params.push(Box::new(int(&r[17])));
                    params.push(Box::new(r[18].clone()));
                    params.push(Box::new(r[19].as_deref().and_then(|s| s.parse::<i64>().ok())));
                    params.push(Box::new(r[20].clone()));
                    params.push(Box::new(int(&r[21])));
                    params.push(Box::new(int(&r[22])));
                    params.push(Box::new(r[23].clone()));
                    params.push(Box::new(session.to_string()));
                }
            }
            let refs: Vec<&(dyn postgres::types::ToSql + Sync)> = params.iter().map(|p| p.as_ref()).collect();
            tx.execute(&insert, &refs)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_keys_pad_the_round() {
        assert_eq!(event_key(1950, 1), "1950-01");
        assert_eq!(event_key(2024, 20), "2024-20");
    }

    #[test]
    fn row_order_does_not_change_the_version() {
        let a: Row = (0..5).map(|i| Some(format!("a{i}"))).collect();
        let mut b: Row = (0..5).map(|i| Some(format!("b{i}"))).collect();
        assert_eq!(rows_version(&[a.clone(), b.clone()]), rows_version(&[b.clone(), a.clone()]));
        b[2] = Some("25".into());
        assert_ne!(rows_version(&[a.clone(), b.clone()]), rows_version(&[a]));
    }

    #[test]
    fn column_layouts() {
        assert_eq!(EventTable::race().columns().len(), 24);
        assert_eq!(EventTable::qualifying().columns().len(), 18);
        assert_eq!(EventTable::race().columns()[16], "points");
    }
}
