//! Job `calendar.climate`: the long-run weather of every week of the year at every circuit, for the calendar builder's
//! limits (snow and freezing block a venue-week; heat warns). From f1data's `external/open-meteo/tables/climate_daily.parquet`
//! (daily Open-Meteo history at the circuit, local dates), one output per circuit with every year of `YEARS` complete.
//!
//! Week w of the year = its days 7(w-1)+1 .. 7w (week 52 also takes the last 8 or 9 days). A race weekend is Friday to
//! Sunday, so the hazards count only the week's Friday, Saturday and Sunday (a hot Tuesday says nothing about the race).
//! Per circuit and week, over the years: the share of years whose race weekend had snow (a day with 0.5 cm or more of
//! snowfall), a freezing day (top temperature 3 °C or less), either (cold), a heat-hazard day (31 °C or more: the level
//! at which the FIA's driver heat rule is expected), an extreme-heat day (40 °C or more); the share of weekend days with
//! 1 mm of rain or more. The typical weather of the week uses all its days: the 10th, 50th and 90th percentiles of the
//! daily top temperature and the median low.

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
const HEAT_C: f64 = 31.0;
const EXTREME_C: f64 = 40.0;
const RAIN_MM: f64 = 1.0;

/// The week of the year (1-52) of a local date "YYYY-MM-DD".
pub fn week_of(date: &str) -> Option<(i32, usize)> {
    let (y, m, d): (i32, u32, u32) = (date.get(0..4)?.parse().ok()?, date.get(5..7)?.parse().ok()?, date.get(8..10)?.parse().ok()?);
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][(m - 1) as usize] + if leap && m > 2 { 1 } else { 0 };
    let doy = before + d as usize;
    Some((y, ((doy - 1) / 7 + 1).min(52)))
}

/// Friday, Saturday or Sunday (Sakamoto's day of the week: 0 = Sunday).
pub fn is_weekend(date: &str) -> Option<bool> {
    let (mut y, m, d): (i32, usize, i32) = (date.get(0..4)?.parse().ok()?, date.get(5..7)?.parse().ok()?, date.get(8..10)?.parse().ok()?);
    const T: [i32; 12] = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    if m < 3 {
        y -= 1;
    }
    let dow = (y + y / 4 - y / 100 + y / 400 + T[m - 1] + d).rem_euclid(7);
    Some(dow == 0 || dow >= 5)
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
        if let (Some(rest), Some(sha)) = (k.strip_prefix("climate/"), e["sha256"].as_str()) {
            let circuit = rest.split('/').next().unwrap_or_default().to_string();
            out.entry(circuit).or_default().push(format!("{rest}={sha}"));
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
        2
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
        // week -> year -> days (tmax, tmin, rain, snow, Friday to Sunday)
        type Day = (f64, f64, f64, f64, bool);
        let mut weeks: BTreeMap<usize, HashMap<i32, Vec<Day>>> = BTreeMap::new();
        let mut zone = String::new();
        for i in 0..t.len() {
            if cid[i].as_deref() != Some(target.scope_key.as_str()) {
                continue;
            }
            let (Some(d), Some(hi), Some(lo)) = (date[i].as_deref(), tmax[i], tmin[i]) else { continue };
            let (Some((y, w)), Some(weekend)) = (week_of(d), is_weekend(d)) else { continue };
            if y < YEARS.0 || y > YEARS.1 {
                continue;
            }
            if zone.is_empty() {
                zone = tz[i].clone().unwrap_or_default();
            }
            weeks.entry(w).or_default().entry(y).or_default().push((hi, lo, rain[i].unwrap_or(0.0), snow[i].unwrap_or(0.0), weekend));
        }
        anyhow::ensure!(weeks.len() == 52, "{}: {} weeks with data", target.scope_key, weeks.len());
        for (w, years) in &weeks {
            let n = years.len() as f64;
            // the share of years whose race weekend (Friday to Sunday of the week) had a day like this
            let share = |f: &dyn Fn(&Day) -> bool| years.values().filter(|d| d.iter().any(|x| x.4 && f(x))).count() as f64 / n;
            let days: Vec<&Day> = years.values().flatten().collect();
            let weekend: Vec<&&Day> = days.iter().filter(|d| d.4).collect();
            anyhow::ensure!(!weekend.is_empty(), "{} week {w}: no Friday to Sunday", target.scope_key);
            let mut hi: Vec<f64> = days.iter().map(|d| d.0).collect();
            let mut lo: Vec<f64> = days.iter().map(|d| d.1).collect();
            let rain_days = weekend.iter().filter(|d| d.2 >= RAIN_MM).count() as f64 / weekend.len() as f64;
            tx.execute(
                "insert into analysis.circuit_climate (output_id, circuit_id, week, years, snow_share, freeze_share, cold_share, heat_share,
                     extreme_heat_share, rain_day_share, tmax_p10, tmax_median, tmax_p90, tmin_median, timezone)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
                &[&output_id, &target.scope_key, &(*w as i32), &(years.len() as i32), &share(&|d| d.3 >= SNOW_CM), &share(&|d| d.0 <= FREEZE_MAX_C),
                  &share(&|d| d.3 >= SNOW_CM || d.0 <= FREEZE_MAX_C), &share(&|d| d.0 >= HEAT_C), &share(&|d| d.0 >= EXTREME_C), &rain_days,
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
    fn race_weekend_days() {
        assert_eq!(is_weekend("2027-03-05"), Some(true)); // Friday
        assert_eq!(is_weekend("2027-03-06"), Some(true)); // Saturday
        assert_eq!(is_weekend("2027-03-07"), Some(true)); // Sunday
        assert_eq!(is_weekend("2027-03-08"), Some(false)); // Monday
        assert_eq!(is_weekend("2027-03-04"), Some(false)); // Thursday
        assert_eq!(is_weekend("2024-02-29"), Some(false)); // Thursday, leap day
        assert_eq!(is_weekend("2000-01-01"), Some(true)); // Saturday
        assert_eq!(is_weekend("1996-12-13"), Some(true)); // Friday
        // every 7-day week of the year holds exactly one Friday, Saturday and Sunday
        for doy in [1u32, 8, 50, 200, 351] {
            let n = (0..7).filter(|k| {
                let d = chrono_free(2025, doy + k);
                is_weekend(&d).unwrap()
            }).count();
            assert_eq!(n, 3);
        }
    }

    // a date "YYYY-MM-DD" from a day of the (non-leap) year, for the test
    fn chrono_free(y: i32, doy: u32) -> String {
        let len = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        let (mut m, mut d) = (0, doy);
        while d > len[m] {
            d -= len[m];
            m += 1;
        }
        format!("{y}-{:02}-{d:02}", m + 1)
    }

    #[test]
    fn weeks_of_the_year() {
        assert_eq!(week_of("2024-01-01"), Some((2024, 1)));
        assert_eq!(week_of("2024-01-07"), Some((2024, 1)));
        assert_eq!(week_of("2024-01-08"), Some((2024, 2)));
        assert_eq!(week_of("2023-12-17"), Some((2023, 51)));
        assert_eq!(week_of("2023-12-24"), Some((2023, 52)));
        assert_eq!(week_of("2023-12-31"), Some((2023, 52)));
        assert_eq!(week_of("2024-12-31"), Some((2024, 52)));
        assert_eq!(week_of("2024-03-01"), Some((2024, 9)));
    }
}
