//! Grand Prix results per event, every season from 1950, as recorded by the results
//! source (`external/jolpica/tables/results.parquet`). One output per event; its
//! version is the content of that event's rows, so a correction to one race (a
//! penalty, a disqualification) recomputes only that race.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const TABLE: &str = "external/jolpica/tables/results.parquet";

/// Text columns read from the source, in this order (also the order they are hashed in).
const COLUMNS: [&str; 24] = [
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
    "grid",
    "position",
    "positionText",
    "points",
    "laps",
    "status",
    "Time_millis",
    "Time_time",
    "FastestLap_rank",
    "FastestLap_lap",
    "FastestLap_Time_time",
];

type Row = [Option<String>; 24];

/// `2024-05` from season and round.
pub fn event_key(season: i64, round: i64) -> String {
    format!("{season}-{round:02}")
}

#[derive(Default)]
pub struct RaceResults {
    /// Event key -> its rows, in source order.
    events: OnceCell<BTreeMap<String, Vec<Row>>>,
}

impl RaceResults {
    fn events(&self, data: &DataVersions) -> Result<&BTreeMap<String, Vec<Row>>> {
        if let Some(e) = self.events.get() {
            return Ok(e);
        }
        let t = Table::read(&data.root().join(TABLE))?;
        let season = t.i64s("season")?;
        let round = t.i64s("round")?;
        let cols: Vec<Vec<Option<String>>> =
            COLUMNS.iter().map(|c| t.strings(c).with_context(|| format!("{TABLE}: {c}"))).collect::<Result<_>>()?;
        let mut events: BTreeMap<String, Vec<Row>> = BTreeMap::new();
        for i in 0..t.len() {
            let (Some(s), Some(r)) = (season[i], round[i]) else { continue };
            let key = event_key(s, r);
            if is_sealed(&key) {
                continue;
            }
            let row: Row = std::array::from_fn(|c| cols[c][i].clone());
            events.entry(key).or_default().push(row);
        }
        Ok(self.events.get_or_init(|| events))
    }
}

/// Version of an event's rows: SHA-256 over the rows' values, rows sorted, so a
/// reordered file does not count as a change.
fn rows_version(rows: &[Row]) -> String {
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

impl Product for RaceResults {
    fn kind(&self) -> &'static str {
        "results.event"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        Ok(self
            .events(data)?
            .iter()
            .map(|(key, rows)| Target {
                scope_key: key.clone(),
                as_of_event: String::new(),
                inputs: Inputs::from([(format!("jolpica/results/{key}"), rows_version(rows))]),
            })
            .collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let rows = &self.events(data)?[&target.scope_key];
        let (season, round) = target.scope_key.split_once('-').context("event key")?;
        let (season, round): (i32, i32) = (season.parse()?, round.parse()?);
        let insert = tx.prepare(
            "insert into analysis.race_results (output_id, event_key, season, round, race_name, circuit_id, race_date,
                 driver_id, driver_code, driver_given_name, driver_family_name, driver_nationality, driver_date_of_birth,
                 car_number, constructor_id, constructor_name, constructor_nationality, grid, position, position_text,
                 points, laps, status, time_ms, time_text, fastest_lap_rank, fastest_lap_number, fastest_lap_time)
             values ($1, $2, $3, $4, $5, $6, $7::text::date, $8, $9, $10, $11, $12, $13::text::date, $14, $15, $16, $17,
                 $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)",
        )?;
        for r in rows {
            let driver = r[3].clone().context("result row without a driver id")?;
            let points: Option<f64> = r[16].as_deref().and_then(|s| s.parse().ok());
            let time_ms: Option<i64> = r[19].as_deref().and_then(|s| s.parse().ok());
            tx.execute(
                &insert,
                &[
                    &output_id,
                    &target.scope_key,
                    &season,
                    &round,
                    &r[0],
                    &r[1],
                    &r[2],
                    &driver,
                    &r[4],
                    &r[5],
                    &r[6],
                    &r[7],
                    &r[8],
                    &r[9],
                    &r[10],
                    &r[11],
                    &r[12],
                    &int(&r[13]),
                    &int(&r[14]),
                    &r[15],
                    &points,
                    &int(&r[17]),
                    &r[18],
                    &time_ms,
                    &r[20],
                    &int(&r[21]),
                    &int(&r[22]),
                    &r[23],
                ],
            )?;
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
        let a: Row = std::array::from_fn(|i| Some(format!("a{i}")));
        let mut b: Row = std::array::from_fn(|i| Some(format!("b{i}")));
        assert_eq!(rows_version(&[a.clone(), b.clone()]), rows_version(&[b.clone(), a.clone()]));
        b[16] = Some("25".into());
        assert_ne!(rows_version(&[a.clone(), b.clone()]), rows_version(&[a, b.clone()][..1]));
    }
}
