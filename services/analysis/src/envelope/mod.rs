//! Car performance envelope from qualifying telemetry.
//!
//! Per driver per dry qualifying and sprint qualifying session: acceleration at full
//! throttle in five speed bands, braking in three entry-speed bands, cornering
//! (lateral acceleration at the apex) in three apex-speed bands, the 2026 deployment
//! fade, and each session's circuit demand. Values are means over the driver's
//! fastest free-air laps (at most 3, within 1% of the best; a lap whose speed feed froze is passed
//! over, see `corners::frozen_speed`), measured on the session's
//! reference lap (median of the 5 fastest drivers' traces).
//!
//! Absolute values are this program's measure: car telemetry is sampled at about 4 Hz,
//! braking is taken over the whole zone and curvature from the smoothed path, so g
//! levels read low. Comparisons are made as deviations from the session's field.

pub mod extract;
pub mod numeric;
pub mod rng;
pub mod track;
pub mod validate;

use std::fs::File;
use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use arrow_array::{ArrayRef, BooleanArray, Float64Array, Int64Array, RecordBatch, StringArray};
use parquet::arrow::ArrowWriter;

use crate::archive::Archive;
use extract::{DriverRow, SessionRow, BINS};

fn write(path: &Path, columns: Vec<(&str, ArrayRef)>) -> Result<()> {
    let batch = RecordBatch::try_from_iter(columns)?;
    let mut writer = ArrowWriter::try_new(File::create(path)?, batch.schema(), None)?;
    writer.write(&batch)?;
    writer.close()?;
    Ok(())
}

fn strings<T>(rows: &[T], f: impl Fn(&T) -> Option<String>) -> ArrayRef {
    Arc::new(StringArray::from(rows.iter().map(f).collect::<Vec<_>>()))
}

fn floats<T>(rows: &[T], f: impl Fn(&T) -> f64) -> ArrayRef {
    Arc::new(Float64Array::from(rows.iter().map(f).collect::<Vec<_>>()))
}

fn ints<T>(rows: &[T], f: impl Fn(&T) -> i64) -> ArrayRef {
    Arc::new(Int64Array::from(rows.iter().map(f).collect::<Vec<_>>()))
}

pub fn write_driver_rows(path: &Path, rows: &[DriverRow]) -> Result<()> {
    let mut cols: Vec<(&str, ArrayRef)> = vec![
        ("season", ints(rows, |r| r.season)),
        ("event_key", strings(rows, |r| Some(r.event_key.clone()))),
        ("session_id", strings(rows, |r| Some(r.session_id.clone()))),
        ("session_type", strings(rows, |r| Some(r.session_type.clone()))),
        ("driver_number", strings(rows, |r| Some(r.driver_number.clone()))),
        ("driver_id", strings(rows, |r| r.driver_id.clone())),
        ("lineage_id", strings(rows, |r| r.lineage_id.clone())),
        ("laps_used", ints(rows, |r| r.laps_used)),
    ];
    for (b, name) in BINS.iter().enumerate() {
        cols.push((name, floats(rows, |r| r.bins[b])));
    }
    cols.push(("fade", floats(rows, |r| r.fade)));
    write(path, cols)
}

pub fn write_session_rows(path: &Path, rows: &[SessionRow]) -> Result<()> {
    let opt = |v: Option<i64>| v.map_or(f64::NAN, |x| x as f64);
    let mut cols: Vec<(&str, ArrayRef)> = vec![
        ("season", ints(rows, |r| r.season)),
        ("event_key", strings(rows, |r| Some(r.event_key.clone()))),
        ("session_id", strings(rows, |r| Some(r.session_id.clone()))),
        ("session_type", strings(rows, |r| Some(r.session_type.clone()))),
        ("entrants", ints(rows, |r| r.entrants)),
        ("dry", Arc::new(BooleanArray::from(rows.iter().map(|r| r.dry).collect::<Vec<_>>()))),
        ("measured", Arc::new(BooleanArray::from(rows.iter().map(|r| r.measured).collect::<Vec<_>>()))),
        ("reason", strings(rows, |r| Some(r.reason.clone()))),
        ("sample_hz", floats(rows, |r| r.sample_hz)),
        ("zones", floats(rows, |r| opt(r.zones))),
        ("corners", floats(rows, |r| opt(r.corners))),
        ("drivers_measured", floats(rows, |r| opt(r.drivers_measured))),
        ("reference_drivers", strings(rows, |r| r.reference_drivers.clone())),
    ];
    let names: Vec<String> = BINS.iter().map(|b| format!("dem_{b}")).collect();
    for (b, name) in names.iter().enumerate() {
        cols.push((name.as_str(), floats(rows, |r| r.demand[b])));
    }
    write(path, cols)
}

/// Extract one season: every scheduled Q/SQ session, a failure recorded as the
/// session's reason (never silently dropped). Writes bins_<season>.parquet and
/// sessions_<season>.parquet into `out`.
pub fn extract_season(archive: &Archive, season: i64, out: &Path) -> Result<(usize, usize, usize)> {
    let sessions = extract::scheduled_sessions(archive, season)?;
    let entrants = extract::entrants(archive)?;
    let none = Vec::new();
    let (mut rows, mut srows) = (Vec::new(), Vec::new());
    for s in &sessions {
        let ent = entrants.get(&s.session_id).unwrap_or(&none);
        match extract::session_rows(archive, s, ent) {
            Ok((r, sr)) => {
                rows.extend(r);
                srows.push(sr);
            }
            Err(error) => srows.push(SessionRow {
                season,
                event_key: s.event_key.clone(),
                session_id: s.session_id.clone(),
                session_type: s.session_type.clone(),
                entrants: ent.len() as i64,
                dry: true,
                measured: false,
                reason: format!("error: {error:#}"),
                sample_hz: f64::NAN,
                zones: None,
                corners: None,
                drivers_measured: None,
                reference_drivers: None,
                demand: [f64::NAN; 11],
            }),
        }
    }
    std::fs::create_dir_all(out)?;
    write_driver_rows(&out.join(format!("bins_{season}.parquet")), &rows)?;
    write_session_rows(&out.join(format!("sessions_{season}.parquet")), &srows)?;
    let measured = srows.iter().filter(|s| s.measured).count();
    Ok((sessions.len(), measured, rows.len()))
}
