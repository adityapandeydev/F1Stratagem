//! Job `telemetry.envelope`: the car performance envelope of every dry qualifying and sprint qualifying session from
//! 2018 (see `extract::measure_session`), stored per driver with the session's circuit demand.

use anyhow::{Context, Result};
use std::collections::HashMap;

use super::extract::measure_session;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::timing::entrants::Entrants;

const FIRST_SEASON: i64 = 2018;

pub struct Envelope {
    entrants: std::cell::OnceCell<Entrants>,
}

impl Envelope {
    pub fn new() -> Self {
        Envelope { entrants: std::cell::OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Default for Envelope {
    fn default() -> Self {
        Self::new()
    }
}

/// NaN (not measured) as null.
fn opt(v: &[f64]) -> Vec<Option<f64>> {
    v.iter().map(|x| x.is_finite().then_some(*x)).collect()
}

impl Product for Envelope {
    fn kind(&self) -> &'static str {
        "telemetry.envelope"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "Q" | "SQ")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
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
        let session_name = if info.session_type == "SQ" { "sprint_qualifying" } else { "qualifying" };
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let m = measure_session(&dir, info.season)?;
        let measured = m.reason.is_none();
        let hz = m.sample_hz.is_finite().then_some(m.sample_hz);
        let (zones, corners) = (measured.then_some(m.zones as i32), measured.then_some(m.corners as i32));
        let demand = measured.then(|| opt(&m.demand));
        tx.execute(
            "insert into analysis.envelope_sessions (output_id, session_id, event_key, season, round, session, measured, reason, sample_hz,
                 zones, corners, reference_drivers, demand)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name, &measured, &m.reason, &hz,
              &zones, &corners, &(measured.then_some(&m.reference_drivers)), &demand],
        )?;
        if !measured {
            return Ok(());
        }
        // car number -> (code, team name), from the timing feed
        let names: HashMap<String, (String, String)> = {
            let t = crate::table::Table::read(&dir.join("normalized/laps.parquet"))?;
            let (num, code, team) = (t.strings("DriverNumber")?, t.strings("Driver")?, t.strings("Team")?);
            (0..t.len()).filter_map(|i| Some((num[i].clone()?, (code[i].clone().unwrap_or_default(), team[i].clone().unwrap_or_default())))).collect()
        };
        let entrants = self.entrants(data)?.of(&info.session_id);
        for d in &m.drivers {
            let e = entrants.get(d.number.as_str());
            let (code, team) = names.get(&d.number).cloned().unwrap_or_default();
            let (driver_id, team_id) = (e.and_then(|e| e.driver_id.clone()), e.and_then(|e| e.team_id.clone()));
            let fade = (info.season >= 2026 && d.fade.is_finite()).then_some(d.fade);
            tx.execute(
                "insert into analysis.envelope_drivers (output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id,
                     laps_used, accel, braking, cornering, fade)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
                &[&output_id, &info.session_id, &d.number, &code, &driver_id, &team, &team_id, &(d.laps_used as i32),
                  &opt(&d.values[0..5]), &opt(&d.values[5..8]), &opt(&d.values[8..11]), &fade],
            )?;
        }
        Ok(())
    }
}
