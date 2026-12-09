//! The weather the timing feed reported during every race, sprint, qualifying and sprint qualifying from 2018, one
//! output per session: one row per reading (about one a minute) with the session time it was taken at, air and track
//! temperature (°C), humidity (%), air pressure (mbar), whether it was raining, wind speed (m/s) and direction (degrees).
//! Readings are stored as reported, except that a temperature of exactly 0 °C is a dropped reading (the feed sends 0 for
//! a moment while the air is 16-33 °C; no session has run at 0 °C) and is stored as missing. A reading with neither
//! temperature is left out.

use anyhow::{Context, Result};

use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const NS_PER_S: f64 = 1e9;
const FIRST_SEASON: i64 = 2018;

pub struct SessionWeather;

fn session_name(session_type: &str) -> &'static str {
    match session_type {
        "Q" => "qualifying",
        "SQ" => "sprint_qualifying",
        "S" => "sprint",
        _ => "race",
    }
}

/// One reading of the session's weather.
#[derive(Debug, Clone, PartialEq)]
pub struct Reading {
    pub t_s: f64,
    pub air_c: Option<f64>,
    pub track_c: Option<f64>,
    pub humidity: Option<f64>,
    pub pressure: Option<f64>,
    pub rain: Option<bool>,
    pub wind_speed: Option<f64>,
    pub wind_dir: Option<i32>,
}

/// The readings of one session's weather table, in session time order; readings without a time or without either
/// temperature are left out.
pub fn readings(t: &Table) -> Result<Vec<Reading>> {
    let time = t.i64s("Time")?;
    let f = |name: &str| -> Result<Vec<Option<f64>>> { if t.has(name) { t.f64s(name) } else { Ok(vec![None; t.len()]) } };
    // a temperature of exactly 0 is a dropped reading
    let temp = |name: &str| -> Result<Vec<Option<f64>>> { Ok(f(name)?.into_iter().map(|v| v.filter(|c| *c != 0.0)).collect()) };
    let (air, track) = (temp("AirTemp")?, temp("TrackTemp")?);
    let (hum, press, wind) = (f("Humidity")?, f("Pressure")?, f("WindSpeed")?);
    let rain = if t.has("Rainfall") { t.bools("Rainfall")? } else { vec![None; t.len()] };
    let dir = if t.has("WindDirection") { t.i64s("WindDirection")? } else { vec![None; t.len()] };
    let mut out: Vec<Reading> = (0..t.len())
        .filter_map(|i| {
            let ns = time[i]?;
            if air[i].is_none() && track[i].is_none() {
                return None;
            }
            Some(Reading {
                t_s: ns as f64 / NS_PER_S,
                air_c: air[i],
                track_c: track[i],
                humidity: hum[i],
                pressure: press[i],
                rain: rain[i],
                wind_speed: wind[i],
                wind_dir: dir[i].map(|d| d as i32),
            })
        })
        .collect();
    out.sort_by(|a, b| a.t_s.total_cmp(&b.t_s));
    Ok(out)
}

impl Product for SessionWeather {
    fn kind(&self) -> &'static str {
        "weather.session"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut out = vec![];
        for s in data.sessions.values() {
            if s.season < FIRST_SEASON || !matches!(s.session_type.as_str(), "R" | "S" | "Q" | "SQ") {
                continue;
            }
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let path = data.root().join("sessions").join(s.season.to_string()).join(&s.session_id).join("normalized/weather.parquet");
            if !path.exists() {
                continue;
            }
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let path = data
            .root()
            .join("sessions")
            .join(info.season.to_string())
            .join(&info.session_id)
            .join("normalized/weather.parquet");
        let t = Table::read(&path).with_context(|| path.display().to_string())?;
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let insert = tx.prepare(
            "insert into analysis.weather (output_id, session_id, event_key, season, round, session, t_s, air_c, track_c,
                 humidity, pressure, rain, wind_speed, wind_dir)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
        )?;
        for r in readings(&t)? {
            tx.execute(
                &insert,
                &[
                    &output_id,
                    &info.session_id,
                    &info.event_key,
                    &(info.season as i32),
                    &round,
                    &session_name(&info.session_type),
                    &r.t_s,
                    &r.air_c,
                    &r.track_c,
                    &r.humidity,
                    &r.pressure,
                    &r.rain,
                    &r.wind_speed,
                    &r.wind_dir,
                ],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::Archive;

    #[test]
    fn readings_from_the_archive() {
        let Ok(archive) = Archive::locate(None) else { return };
        // 2026-17 race: one reading in the feed has the track at 0 °C (a dropout)
        for (event, kind) in [("2024-05", "R"), ("2026-03", "Q"), ("2019-11", "R"), ("2026-17", "R")] {
            let Ok(Some(s)) = archive.session_of_type(event, kind) else { continue };
            let path = archive.session_dir(&s.session_id).unwrap().join("normalized/weather.parquet");
            let t = Table::read(&path).unwrap();
            let r = readings(&t).unwrap();
            assert!(r.len() > 30, "{event} {kind}: {} readings", r.len());
            assert!(r.windows(2).all(|w| w[0].t_s <= w[1].t_s));
            for x in &r {
                let Some(track) = x.track_c else { continue };
                assert!((5.0..70.0).contains(&track), "{event} {kind}: track {track}");
            }
            eprintln!("{event} {kind}: {} readings, track {:.1}-{:.1}", r.len(),
                r.iter().filter_map(|x| x.track_c).fold(f64::MAX, f64::min), r.iter().filter_map(|x| x.track_c).fold(f64::MIN, f64::max));
        }
    }
}
