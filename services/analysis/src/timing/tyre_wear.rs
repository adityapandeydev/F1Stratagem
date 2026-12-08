//! Tyre wear of every race and sprint from 2018 (`tyres.wear`): under the adopted race pace fit (a time per lap number
//! shared by every car for fuel burn and track conditions, one wear rate per compound), each stint's own rate is the
//! slope of its clean laps against tyre age once the lap-by-lap effect is taken off. A race whose cars all stopped at
//! about the same time cannot separate wear from fuel and gets its reason instead.

use std::cell::OnceCell;
use std::collections::BTreeMap;

use anyhow::{Context, Result};

use super::entrants::Entrants;
use crate::laps::{self, Lap};
use crate::pace::{self, Recipe};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;

pub struct TyreWear {
    entrants: OnceCell<Entrants>,
}

impl TyreWear {
    pub fn new() -> Self {
        TyreWear { entrants: OnceCell::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let e = Entrants::load(data.root())?;
        Ok(self.entrants.get_or_init(|| e))
    }
}

impl Default for TyreWear {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TyreWear {
    fn kind(&self) -> &'static str {
        "tyres.wear"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: a race where no compound's wear is told apart gets its reason
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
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
        let path = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized/laps.parquet");
        let t = Table::read(&path).with_context(|| path.display().to_string())?;
        let rows = laps::from_table(&t)?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let number = t.strings("DriverNumber")?;
        let num_of: BTreeMap<&str, String> =
            rows.iter().map(|(i, l)| (l.driver.as_str(), number[*i].clone().unwrap_or_default())).collect();
        let fresh_of: BTreeMap<(&str, u32), Option<bool>> =
            session.iter().filter_map(|l| Some(((l.driver.as_str(), l.stint?), l.fresh_tyre))).collect();
        let entrants = self.entrants(data)?.of(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let session_name = if info.session_type == "S" { "sprint" } else { "race" };
        let base: [&(dyn postgres::types::ToSql + Sync); 6] =
            [&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &session_name];
        let wear = match pace::stint_wear(&session, &Recipe::standard()) {
            Ok(w) => w,
            Err(why) => {
                tx.execute(
                    "insert into analysis.tyre_wear_races (output_id, session_id, event_key, season, round, session, reason)
                     values ($1, $2, $3, $4, $5, $6, $7)",
                    &[base[0], base[1], base[2], base[3], base[4], base[5], &why],
                )?;
                return Ok(());
            }
        };
        for (compound, rate) in &wear.compounds {
            let n = wear.stints.iter().filter(|s| s.compound == *compound).count() as i32;
            tx.execute(
                "insert into analysis.tyre_wear_races (output_id, session_id, event_key, season, round, session, compound, rate_s, stints)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                &[base[0], base[1], base[2], base[3], base[4], base[5], compound, rate, &n],
            )?;
        }
        for s in &wear.stints {
            let num = num_of.get(s.driver.as_str()).cloned().unwrap_or_default();
            let e = entrants.get(num.as_str());
            let fresh = fresh_of.get(&(s.driver.as_str(), s.stint)).copied().flatten();
            tx.execute(
                "insert into analysis.tyre_wear_stints (output_id, session_id, event_key, season, round, session, driver_number,
                     driver_code, driver_id, team_name, team_id, stint, compound, fresh_tyre, laps, first_lap, last_lap, age_from,
                     age_to, rate_s, se_s, sxx)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)",
                &[base[0], base[1], base[2], base[3], base[4], base[5], &num, &s.driver, &e.and_then(|e| e.driver_id.clone()),
                  &s.team, &e.and_then(|e| e.team_id.clone()), &(s.stint as i32), &s.compound, &fresh, &(s.laps as i32),
                  &(s.first_lap as i32), &(s.last_lap as i32), &s.age_from, &s.age_to, &s.rate, &s.se, &s.sxx],
            )?;
        }
        Ok(())
    }
}
