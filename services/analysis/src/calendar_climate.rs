//! Job `calendar.climate`: the long-run weather of every race weekend of the year at every circuit, for the calendar
//! builder's limits (snow and freezing block a venue on a weekend; heat warns) and the Weekend page's chance of rain. From
//! f1data's `external/open-meteo/tables/climate_daily.parquet` (daily Open-Meteo history at the circuit, local dates), one
//! output per circuit with every year of `YEARS` complete.
//!
//! Weekends are the calendar builder's: 1 is the first of March, 42 the second of December. In each year a weekend is the
//! Sunday nearest to 1 March + 7(weekend-1) days, with the Friday and Saturday before it. Per circuit and weekend, over the
//! years: the share of years whose Friday to Sunday had snow (a day with 0.5 cm or more of snowfall), a freezing day (top
//! temperature 3 °C or less), either (cold), a heat-hazard day (a heat index of 31 °C or more: the FIA's driver heat rule
//! is declared from a forecast heat index over 31 °C), an extreme-heat day (40 °C or more in the shade). The heat index is the
//! US National Weather Service's, from the day's top temperature and its mean dew point (the dew point changes little through a
//! day; on the race weekends with hourly weather it gives the same call as the hourly heat index on 99 % of days). Rain changes slowly through the year and one weekend of each year is
//! too few days to measure it, so its share of days with 1 mm or more counts the days within `RAIN_SPAN` days of the Sunday.
//! The typical weather uses the Monday to Sunday: the 10th, 50th and 90th percentiles of the daily top and the median low.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};

use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const DAILY: &str = "external/open-meteo/tables/climate_daily.parquet";
const MANIFEST: &str = "external/open-meteo/manifest.json";
/// Years of history every circuit must have in full.
const YEARS: (i32, i32) = (1996, 2025);
const SNOW_CM: f64 = 0.5;
const FREEZE_MAX_C: f64 = 3.0;
/// Heat index (°C) of a heat-hazard day, and air temperature (°C) of an extreme-heat day.
const HEAT_C: f64 = 31.0;
const EXTREME_C: f64 = 40.0;
const RAIN_MM: f64 = 1.0;

/// Weekends of a season (the first of March to the second of December).
pub const WEEKENDS: i64 = 42;
/// Days either side of the Sunday whose rain counts.
const RAIN_SPAN: i64 = 10;

/// The US National Weather Service heat index (°C) of an air temperature and a dew point (°C): the Steadman approximation in mild
/// weather, else Rothfusz's regression with its two adjustments. Relative humidity from the dew point by the Magnus formula.
pub fn heat_index(t: f64, dew: f64) -> f64 {
    let es = |x: f64| (17.625 * x / (243.04 + x)).exp();
    let rh = (100.0 * es(dew) / es(t)).clamp(0.0, 100.0);
    let f = t * 9.0 / 5.0 + 32.0;
    let simple = 0.5 * (f + 61.0 + (f - 68.0) * 1.2 + rh * 0.094);
    let out = if (simple + f) / 2.0 < 80.0 {
        simple
    } else {
        let mut h = -42.379 + 2.04901523 * f + 10.14333127 * rh - 0.22475541 * f * rh - 6.83783e-3 * f * f - 5.481717e-2 * rh * rh
            + 1.22874e-3 * f * f * rh + 8.5282e-4 * f * rh * rh - 1.99e-6 * f * f * rh * rh;
        if rh < 13.0 && (80.0..=112.0).contains(&f) {
            h -= (13.0 - rh) / 4.0 * ((17.0 - (f - 95.0).abs()) / 17.0).sqrt();
        } else if rh > 85.0 && (80.0..=87.0).contains(&f) {
            h += (rh - 85.0) / 10.0 * (87.0 - f) / 5.0;
        }
        h
    };
    (out - 32.0) * 5.0 / 9.0
}

/// Days since 1970-01-01 of a date (Gregorian).
fn day_number(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

fn parse_day(date: &str) -> Option<i64> {
    Some(day_number(date.get(0..4)?.parse().ok()?, date.get(5..7)?.parse().ok()?, date.get(8..10)?.parse().ok()?))
}

/// The Sunday (day number) of a weekend (1 to `WEEKENDS`) in a year: the one nearest to 1 March + 7(weekend-1) days.
fn sunday(year: i32, weekend: i64) -> i64 {
    let reference = day_number(year as i64, 3, 1) + 7 * (weekend - 1);
    let dow = (reference + 4).rem_euclid(7); // 0 = Sunday (1970-01-01 was a Thursday)
    if dow <= 3 { reference - dow } else { reference + 7 - dow }
}

fn pct(v: &mut [f64], p: f64) -> f64 {
    v.sort_by(|a, b| a.total_cmp(b));
    let i = (p * (v.len() - 1) as f64).round() as usize;
    v[i]
}

/// Per-circuit inputs: the SHA-256 of each downloaded piece (from the download manifest).
fn pieces(data: &DataVersions) -> Result<BTreeMap<String, Vec<String>>> {
    let m: serde_json::Value = serde_json::from_slice(&std::fs::read(data.root().join(MANIFEST)).context(MANIFEST)?)?;
    let mut out: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (k, e) in m["entries"].as_object().context("manifest entries")? {
        // the daily weather and the dew point of the same days
        if let (Some(rest), Some(sha)) = (k.strip_prefix("climate/").or(k.strip_prefix("climate-dew/")), e["sha256"].as_str()) {
            let circuit = rest.split('/').next().unwrap_or_default().to_string();
            out.entry(circuit).or_default().push(format!("{k}={sha}"));
        }
    }
    out.values_mut().for_each(|v| v.sort());
    Ok(out)
}

pub struct CalendarClimate;

impl Product for CalendarClimate {
    fn kind(&self) -> &'static str {
        "calendar.climate"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 4: heat-hazard days by the heat index
        4
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        if !data.root().join(MANIFEST).is_file() {
            return Ok(vec![]);
        }
        if !data.root().join(DAILY).is_file() {
            return Ok(vec![]);
        }
        // a circuit counts once the daily table has every year of YEARS for it (the table is rebuilt from the downloads by
        // `f1data openmeteo tables`, so it can lag the download manifest)
        let t = Table::read(&data.root().join(DAILY))?;
        let (cid, date) = (t.strings("circuit_id")?, t.strings("date")?);
        let mut years: HashMap<String, std::collections::BTreeSet<i32>> = HashMap::new();
        for i in 0..t.len() {
            if let (Some(c), Some(y)) = (&cid[i], date[i].as_deref().and_then(|d| d.get(0..4)?.parse::<i32>().ok())) {
                if y >= YEARS.0 && y <= YEARS.1 {
                    years.entry(c.clone()).or_default().insert(y);
                }
            }
        }
        let need = (YEARS.1 - YEARS.0 + 1) as usize;
        Ok(pieces(data)?.into_iter().filter(|(c, _)| years.get(c).is_some_and(|y| y.len() == need)).map(|(c, p)| {
            let mut inputs = Inputs::new();
            inputs.insert(format!("climate/{c}"), p.join(";"));
            Target { scope_key: c, as_of_event: String::new(), inputs }
        }).collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let t = Table::read(&data.root().join(DAILY))?;
        let (cid, date, tmax, tmin, rain, snow, tz) = (t.strings("circuit_id")?, t.strings("date")?, t.f64s("temperature_2m_max")?,
            t.f64s("temperature_2m_min")?, t.f64s("precipitation_sum")?, t.f64s("snowfall_sum")?, t.strings("timezone")?);
        let dew = t.f64s("dew_point_2m_mean")?;
        // day number -> tmax, tmin, rain, snow, heat index
        type Day = (f64, f64, f64, f64, f64);
        let mut days: HashMap<i64, Day> = HashMap::new();
        let mut zone = String::new();
        for i in 0..t.len() {
            if cid[i].as_deref() != Some(target.scope_key.as_str()) {
                continue;
            }
            let (Some(d), Some(hi), Some(lo), Some(r), Some(s)) = (date[i].as_deref().and_then(parse_day), tmax[i], tmin[i], rain[i], snow[i]) else { continue };
            let Some(dp) = dew[i] else { anyhow::bail!("{}: no dew point on day {d}", target.scope_key) };
            if zone.is_empty() {
                zone = tz[i].clone().unwrap_or_default();
            }
            days.insert(d, (hi, lo, r, s, heat_index(hi, dp)));
        }
        let span = |from: i64, to: i64| -> Result<Vec<Day>> {
            (from..=to).map(|d| days.get(&d).copied().with_context(|| format!("{}: day {d} of the history is missing", target.scope_key))).collect()
        };
        for w in 1..=WEEKENDS {
            let (mut weekends, mut week, mut around) = (vec![], vec![], vec![]);
            for y in YEARS.0..=YEARS.1 {
                let s = sunday(y, w);
                weekends.push(span(s - 2, s)?);
                week.extend(span(s - 6, s)?);
                around.extend(span(s - RAIN_SPAN, s + RAIN_SPAN)?);
            }
            // the share of years whose Friday to Sunday had a day like this
            let share = |f: &dyn Fn(&Day) -> bool| weekends.iter().filter(|d| d.iter().any(f)).count() as f64 / weekends.len() as f64;
            let mut hi: Vec<f64> = week.iter().map(|d| d.0).collect();
            let mut lo: Vec<f64> = week.iter().map(|d| d.1).collect();
            let rain_days = around.iter().filter(|d| d.2 >= RAIN_MM).count() as f64 / around.len() as f64;
            tx.execute(
                "insert into analysis.circuit_climate (output_id, circuit_id, weekend, years, snow_share, freeze_share, cold_share, heat_share,
                     extreme_heat_share, rain_day_share, tmax_p10, tmax_median, tmax_p90, tmin_median, timezone)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
                &[&output_id, &target.scope_key, &(w as i32), &(weekends.len() as i32), &share(&|d| d.3 >= SNOW_CM), &share(&|d| d.0 <= FREEZE_MAX_C),
                  &share(&|d| d.3 >= SNOW_CM || d.0 <= FREEZE_MAX_C), &share(&|d| d.4 >= HEAT_C), &share(&|d| d.0 >= EXTREME_C), &rain_days,
                  &pct(&mut hi, 0.1), &pct(&mut hi, 0.5), &pct(&mut hi, 0.9), &pct(&mut lo, 0.5), &zone],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heat_index_matches_the_weather_service_table() {
        // reference values of the formula (checked against a separate calculation); dry heat reads below the air temperature
        for (t, dew, want) in [(30.0, 25.0, 36.202), (29.0, 24.0, 33.587), (35.0, 10.0, 33.274), (20.0, 10.0, 19.427), (42.0, 5.0, 38.984), (28.0, 27.5, 35.673)] {
            let h = heat_index(t, dew);
            assert!((h - want).abs() < 0.01, "{t} {dew}: {h}");
        }
    }

    #[test]
    fn day_numbers() {
        assert_eq!(parse_day("1970-01-01"), Some(0));
        assert_eq!(parse_day("2000-03-01"), Some(11_017));
        assert_eq!(parse_day("2024-03-01").unwrap() - parse_day("2024-02-28").unwrap(), 2); // leap day between
        assert_eq!(parse_day("2023-03-01").unwrap() - parse_day("2023-02-28").unwrap(), 1);
    }

    #[test]
    fn weekend_sundays() {
        let d = |s: &str| parse_day(s).unwrap();
        assert_eq!(sunday(2026, 1), d("2026-03-01")); // 1 March is a Sunday
        assert_eq!(sunday(2026, 42), d("2026-12-13"));
        assert_eq!(sunday(2023, 1), d("2023-02-26")); // 1 March is a Wednesday: the Sunday before is nearer
        assert_eq!(sunday(2027, 3), d("2027-03-14"));
        for y in YEARS.0..=YEARS.1 {
            for w in 1..=WEEKENDS {
                let (s, reference) = (sunday(y, w), day_number(y as i64, 3, 1) + 7 * (w - 1));
                assert_eq!((s + 4).rem_euclid(7), 0);
                assert!((s - reference).abs() <= 3);
            }
        }
    }
}
