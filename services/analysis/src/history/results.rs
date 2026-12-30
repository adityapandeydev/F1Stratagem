//! Classifications per event, every season the results source covers: Grand Prix
//! results (from 1950), sprint results (from 2021) and qualifying (from 1994), from
//! `external/jolpica/tables`. One output per event and session; its version is the
//! content of that event's rows, so a correction to one event (a penalty, a
//! disqualification) recomputes only that event. A qualifying session whose times
//! the results source does not have at all (2025-06) takes them from F1DB
//! (`external/f1db/tables/qualifying_times`), matched by driver. Grand Prix results the
//! source has wrong or lacks are put right first (`corrections`).

use std::collections::BTreeMap;

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_closed, DataVersions, Inputs, Product, Stage, Target};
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
    events: crate::threads::Once<BTreeMap<String, Vec<Row>>>,
}

impl EventTable {
    pub fn race() -> Self {
        Self { session: Session::Race, events: crate::threads::Once::new() }
    }

    pub fn sprint() -> Self {
        Self { session: Session::Sprint, events: crate::threads::Once::new() }
    }

    pub fn qualifying() -> Self {
        Self { session: Session::Qualifying, events: crate::threads::Once::new() }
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
        self.events.get_or_make(|| {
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
                if is_closed(&key) {
                    continue;
                }
                events.entry(key).or_default().push(cols.iter().map(|c| c[i].clone()).collect());
            }
            if self.session != Session::Qualifying {
                let session = if self.session == Session::Race { "race" } else { "sprint" };
                for x in super::corrections::apply(&mut events, session, &self.columns())? {
                    eprintln!("results: the source has {x} right by itself now; its line in config/history is no longer needed");
                }
            }
            if self.session != Session::Qualifying {
                events.iter_mut().filter(|(key, _)| key.as_str() >= PIT_LANE_LAST).for_each(|(_, rows)| pit_lane_starts(rows));
            }
            if self.session == Session::Qualifying {
                let path = data.root().join(F1DB_TIMES);
                if path.exists() {
                    fill_times(&mut events, &f1db_times(&Table::read(&path)?)?);
                }
            }
            Ok(events)
        })
    }
}

/// From here on the results source writes a start from the pit lane as the place behind the last car (23 in a field of 22); before, as 0.
const PIT_LANE_LAST: &str = "2026";

/// A start from the pit lane is 0 in every season.
fn pit_lane_starts(rows: &mut [Row]) {
    let cars = rows.len() as i32;
    for r in rows {
        if int(&r[GRID]).is_some_and(|g| g > cars) {
            r[GRID] = Some("0".into());
        }
    }
}

/// The first column after the common ones: the grid place in a race or sprint.
const GRID: usize = COMMON.len();
const F1DB_TIMES: &str = "external/f1db/tables/qualifying_times.parquet";
/// Where Q1 starts in a qualifying row, and the driver id.
const Q1: usize = COMMON.len();
const DRIVER: usize = 3;

/// (event, driver, part 0-2) -> the time in ms, of the Grand Prix qualifying sessions run in three parts.
fn f1db_times(t: &Table) -> Result<BTreeMap<(String, String, usize), i64>> {
    let (ev, session, part, driver, ms) = (t.strings("event_key")?, t.strings("session")?, t.strings("segment")?, t.strings("driver_id")?, t.i64s("time_ms")?);
    Ok((0..t.len()).filter_map(|i| {
        let k = ["Q1", "Q2", "Q3"].iter().position(|p| part[i].as_deref() == Some(p))?;
        (session[i].as_deref() == Some("qualifying")).then_some(())?;
        Some(((ev[i].clone()?, driver[i].clone()?, k), ms[i]?))
    }).collect())
}

/// `1:26.204`, as the results source writes a time.
fn clock(ms: i64) -> String {
    format!("{}:{:02}.{:03}", ms / 60_000, ms / 1000 % 60, ms % 1000)
}

/// Fills a session no driver has a time in; a session with any time is the results source's own and stays as it is (a
/// driver without a time there set none).
fn fill_times(events: &mut BTreeMap<String, Vec<Row>>, times: &BTreeMap<(String, String, usize), i64>) {
    for (event, rows) in events.iter_mut() {
        if rows.iter().any(|r| (Q1..Q1 + 3).any(|c| r[c].as_deref().is_some_and(|v| !v.is_empty()))) {
            continue;
        }
        for r in rows.iter_mut() {
            let Some(driver) = r[DRIVER].clone() else { continue };
            for k in 0..3 {
                if let Some(ms) = times.get(&(event.clone(), driver.clone(), k)) {
                    r[Q1 + k] = Some(clock(*ms));
                }
            }
        }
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
    fn a_place_behind_the_last_car_is_a_pit_lane_start() {
        let row = |grid: &str| -> Row { (0..COMMON.len() + RESULT.len()).map(|i| Some(if i == GRID { grid.into() } else { String::new() })).collect() };
        let mut rows = vec![row("1"), row("2"), row("4")];
        pit_lane_starts(&mut rows);
        assert_eq!(rows.iter().map(|r| r[GRID].clone().unwrap()).collect::<Vec<_>>(), ["1", "2", "0"]);
    }

    #[test]
    fn only_a_session_without_any_time_is_filled() {
        let row = |d: &str, q1: &str| -> Row { (0..18).map(|i| match i { DRIVER => Some(d.into()), 15 => Some(q1.into()), _ => Some(String::new()) }).collect() };
        let mut ev = BTreeMap::from([("2025-06".to_string(), vec![row("a", ""), row("b", "")]), ("2025-07".to_string(), vec![row("a", "1:15.000"), row("b", "")])]);
        let t = BTreeMap::from([(("2025-06".to_string(), "a".to_string(), 0), 86_204), (("2025-06".into(), "a".into(), 1), 60_007), (("2025-07".into(), "b".into(), 0), 75_100)]);
        fill_times(&mut ev, &t);
        assert_eq!(ev["2025-06"][0][15..18], [Some("1:26.204".to_string()), Some("1:00.007".into()), Some(String::new())]);
        assert_eq!(ev["2025-06"][1][15].as_deref(), Some(""));
        // b set no time in a session that has times: he stays without one
        assert_eq!(ev["2025-07"][1][15].as_deref(), Some(""));
    }

    #[test]
    fn column_layouts() {
        assert_eq!(EventTable::race().columns().len(), 24);
        assert_eq!(EventTable::qualifying().columns().len(), 18);
        assert_eq!(EventTable::race().columns()[16], "points");
    }
}
