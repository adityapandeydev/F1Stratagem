//! Every counted lap behind the lap scatter (`laps.steady`), races and sprints from 2018: how far the lap lies from the
//! driver's own pace, as [`consistency_laps`](super::traffic::consistency_laps) leaves it. The figure itself is `laps.traffic`'s;
//! this job only keeps the laps it rests on, for the drivers who have one.

use anyhow::{Context, Result};

use super::traffic::{consistency_laps, scatter, RaceSession, FIRST_SEASON};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};

pub struct SteadyLaps;

impl Product for SteadyLaps {
    fn kind(&self) -> &'static str {
        "laps.steady"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let race = RaceSession::read(data, info)?;
        let session = if info.session_type == "S" { "sprint" } else { "race" };
        for (code, offs) in consistency_laps(&race.laps, race.start) {
            if scatter(&offs).is_none() {
                continue;
            }
            let (laps, off): (Vec<i32>, Vec<f64>) = offs.laps.iter().map(|&(n, off)| (n as i32, off)).unzip();
            tx.execute(
                "insert into analysis.steady_laps (output_id, session_id, event_key, season, session, driver_number, driver_code, laps, off_s)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &session,
                  &race.number_of.get(&code).cloned().unwrap_or_default(), &code, &laps, &off],
            )?;
        }
        Ok(())
    }
}
