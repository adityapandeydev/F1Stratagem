//! Race and sprint lap traces (2025 on): every lap of every driver with car telemetry, placed every 10 m on the session's
//! own reference lap (the median of the five quickest drivers' quickest green laps, as the qualifying corners do), with
//! speed, throttle, gear, brake, height and the time from the line, and the lap's facts (position, tyres, pit, track
//! status). Feeds the lap explorer, where any two laps of a weekend can be ridden side by side.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};

use crate::circuit_maps::event_layouts;
use crate::corners::{frozen_while_moving, Channels, Gears, Placer};
use crate::envelope::extract::{read_laps, Telemetry, TimedLap};
use crate::envelope::numeric::interp;
use crate::envelope::track::Trace;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::timing::entrants::Entrants;

/// Race laps are kept for the latest seasons only (owner, 2026-12-09: 2025 and 2026).
const FIRST_SEASON: i64 = 2025;
/// Laps that define the reference: the quickest green lap of the five quickest drivers.
const REFERENCE: usize = 5;
/// Drivers tried for the reference before giving up (a frozen speed feed or no telemetry skips a driver).
const REFERENCE_TRIES: usize = 10;
const STEP_M: f64 = 10.0;

pub struct RaceLaps {
    entrants: std::cell::OnceCell<Entrants>,
    layouts: std::cell::OnceCell<BTreeMap<String, String>>,
}

impl RaceLaps {
    pub fn new() -> Self {
        RaceLaps { entrants: std::cell::OnceCell::new(), layouts: std::cell::OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if self.entrants.get().is_none() {
            let _ = self.entrants.set(Entrants::load(data.root())?);
        }
        Ok(self.entrants.get().unwrap())
    }

    fn layouts(&self, data: &DataVersions) -> Result<&BTreeMap<String, String>> {
        if self.layouts.get().is_none() {
            let _ = self.layouts.set(event_layouts(data.root())?);
        }
        Ok(self.layouts.get().unwrap())
    }
}

impl Default for RaceLaps {
    fn default() -> Self {
        Self::new()
    }
}

/// A lap that can define the reference: timed, green throughout, not an in or out lap.
fn green(l: &TimedLap) -> bool {
    l.lap_time.is_some() && l.start_date.is_some() && !l.pit_in && !l.pit_out && l.accurate && !l.deleted && l.track_status == "1"
}

impl Product for RaceLaps {
    fn kind(&self) -> &'static str {
        "telemetry.race_laps"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let layouts = self.layouts(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            if !layouts.contains_key(&s.event_key) {
                continue;
            }
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("entrants/{}", s.session_id), entrants.version(&s.session_id));
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        let reason = |why: &str, tx: &mut postgres::Transaction| -> Result<()> {
            tx.execute(
                "insert into analysis.race_lap_sessions (output_id, session_id, event_key, season, round, session, reason)
                 values ($1, $2, $3, $4, $5, $6, $7)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &why],
            )?;
            Ok(())
        };
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let path = dir.join("normalized/laps.parquet");
        if !path.exists() {
            return reason("no laps", tx);
        }
        let laps = read_laps(&path)?;
        if laps.is_empty() {
            return reason("no laps", tx);
        }
        // the facts read_laps does not carry, row for row
        let t = crate::table::Table::read(&path)?;
        let num = |name: &str| -> Result<Vec<Option<f64>>> { if t.has(name) { t.f64s(name) } else { Ok(vec![None; t.len()]) } };
        let (lap_no, position, tyre_life, stint) = (num("LapNumber")?, num("Position")?, num("TyreLife")?, num("Stint")?);
        let (codes, teams) = (t.strings("Driver")?, t.strings("Team")?);
        let names: HashMap<String, (String, String)> = (0..t.len())
            .map(|i| (laps[i].driver.clone(), (codes[i].clone().unwrap_or_default(), teams[i].clone().unwrap_or_default())))
            .collect();
        let code_of = |number: &str| names.get(number).map(|n| n.0.clone()).unwrap_or_else(|| number.to_string());

        // the reference: each driver's quickest green lap, the quickest drivers first
        let mut best: BTreeMap<&str, usize> = BTreeMap::new();
        for (i, l) in laps.iter().enumerate().filter(|(_, l)| green(l)) {
            let e = best.entry(l.driver.as_str()).or_insert(i);
            if l.lap_time < laps[*e].lap_time {
                *e = i;
            }
        }
        let mut order: Vec<usize> = best.into_values().collect();
        order.sort_by_key(|&i| laps[i].lap_time);
        let mut telemetry = Telemetry::new(&dir);
        let mut defining: Vec<(usize, Trace)> = vec![];
        for &i in order.iter().take(REFERENCE_TRIES) {
            if let Some(tr) = telemetry.trace(&laps[i])? {
                if !frozen_while_moving(&tr) {
                    defining.push((i, tr));
                }
            }
            if defining.len() == REFERENCE {
                break;
            }
        }
        if defining.len() < REFERENCE {
            return reason("fewer than 5 drivers with a green lap and its telemetry", tx);
        }
        let placer = Placer::new(&defining.iter().map(|d| &d.1).collect::<Vec<_>>());
        let length = placer.reference.length();
        // the sector lines on the reference: where the defining laps crossed them (median)
        let sector_at = |which: usize| -> Option<f64> {
            let at: Vec<f64> = defining.iter().filter_map(|(i, tr)| {
                let l = &laps[*i];
                let start = l.time? - l.lap_time?;
                let line = if which == 1 { l.s1? } else { l.s2? };
                Some(interp((line - start) as f64 / 1e9, &tr.time, &placer.place(tr)))
            }).collect();
            (!at.is_empty()).then(|| crate::envelope::numeric::median(&at))
        };
        let (sector1, sector2) = (sector_at(1), sector_at(2));

        let grid: Vec<f64> = (0..=(length / STEP_M) as usize).map(|k| k as f64 * STEP_M).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let mut gears = Gears::new(&dir);
        let mut missing: BTreeMap<String, (Vec<i32>, Vec<i32>)> = BTreeMap::new(); // driver -> laps (no telemetry, frozen)
        let mut stored = 0;
        for (i, l) in laps.iter().enumerate() {
            let (Some(lt), Some(sd), Some(lap)) = (l.lap_time, l.start_date, lap_no[i]) else { continue };
            let tr = match telemetry.trace(l)? {
                None => { missing.entry(l.driver.clone()).or_default().0.push(lap.round() as i32); continue }
                Some(tr) if frozen_while_moving(&tr) => { missing.entry(l.driver.clone()).or_default().1.push(lap.round() as i32); continue }
                Some(tr) => tr,
            };
            let at_ref = placer.place(&tr);
            let on = |v: &[f64]| -> Vec<f64> { grid.iter().map(|g| interp(*g, &at_ref, v)).collect() };
            let times: Vec<f64> = on(&tr.time);
            let ch = gears.channels(&l.driver, sd, &times)?;
            let Channels { gear, brake, height } = ch;
            let speed: Vec<i16> = on(&tr.speed).iter().map(|v| v.round().clamp(0.0, 450.0) as i16).collect();
            let throttle: Vec<i16> = on(&tr.throttle).iter().map(|v| v.round().clamp(0.0, 100.0) as i16).collect();
            let gear: Vec<i16> = gear.into_iter().map(|g| g.unwrap_or(0)).collect();
            let brake: Vec<bool> = brake.into_iter().map(|b| b.unwrap_or(0.0) > 0.5).collect();
            let height: Vec<Option<i16>> = height.into_iter().map(|h| h.map(|h| (h * 10.0).round() as i16)).collect();
            let time: Vec<f32> = times.iter().map(|&t| t as f32).collect();
            let e = entrants.get(l.driver.as_str());
            let (code, team) = names.get(&l.driver).cloned().unwrap_or_default();
            let (driver_id, team_id) = (e.and_then(|e| e.driver_id.clone()), e.and_then(|e| e.team_id.clone()));
            let as_int = |v: Option<f64>| v.filter(|x| x.is_finite()).map(|x| x.round() as i32);
            tx.execute(
                "insert into analysis.race_lap_traces (output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id,
                     lap, position, lap_time_s, compound, tyre_life, stint, pit_in, pit_out, track_status, step_m,
                     speed, throttle, gear, brake, height_dm, time_s)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)",
                &[&output_id, &info.session_id, &l.driver, &code, &driver_id, &team, &team_id, &(lap.round() as i32), &as_int(position[i]),
                  &(lt as f64 / 1e9), &l.compound, &as_int(tyre_life[i]), &as_int(stint[i]), &l.pit_in, &l.pit_out, &l.track_status, &STEP_M,
                  &speed, &throttle, &gear, &brake, &height, &time],
            )?;
            stored += 1;
        }
        let left_out: Vec<String> = missing.into_iter().map(|(d, (none, frozen))| {
            let list = |v: &[i32]| format!("lap{} {}", if v.len() == 1 { "" } else { "s" }, v.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(", "));
            let mut parts = vec![];
            if !none.is_empty() { parts.push(format!("{} without car telemetry", list(&none))) }
            if !frozen.is_empty() { parts.push(format!("{} with a frozen speed feed", list(&frozen))) }
            format!("{}: {}", code_of(&d), parts.join(", "))
        }).collect();
        tx.execute(
            "insert into analysis.race_lap_sessions (output_id, session_id, event_key, season, round, session, length_m, sector1_m, sector2_m,
                 laps, left_out)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &length, &sector1, &sector2,
              &(stored as i32), &left_out],
        )?;
        Ok(())
    }
}
