//! Driver skills as known before every weekend (F23), one output per season from 1996: for every driver entered in the race,
//! the race skill and the qualifying skill fitted on the teammate comparisons available before the weekend started (the same
//! models and settings the car-only measurements use): the dry skill and its uncertainty, the wet adjustment and its
//! uncertainty, whether the driver had any teammate comparison yet, and how many. Lower = quicker (percent of lap time,
//! relative to the average driver of the model's scale). Nothing after the weekend start is ever read.

use crate::pipeline::fingerprint::{InputHash, Inputs};
use crate::skills::{self, GapRow, Obs};
use anyhow::{Context, Result};
use std::cell::{OnceCell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const RACES_TABLE: &str = "external/jolpica/tables/races.parquet";
const SESSIONS_TABLE: &str = "reference/sessions.parquet";

/// One driver's skill of one kind before one weekend.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub event: String,
    pub driver: String,
    pub kind: &'static str,
    pub seen: bool,
    pub comparisons: i32,
    pub skill: f64,
    pub skill_sd: f64,
    pub wet: Option<f64>,
    pub wet_sd: Option<f64>,
}

/// Both skills of the entered drivers before one weekend.
/// The weekend's stored skills: the race fit over the race entry list, the qualifying fit over the qualifying entry list.
pub fn weekend(event: &str, race_drivers: &[String], quali_drivers: &[String], race_obs: &[Obs], quali_obs: &[Obs], cutoff: i64,
               exp: &skills::Experience) -> Result<Vec<Row>> {
    let season: i64 = event[..4].parse()?;
    let mut out = Vec::new();
    // the weekend's canonical fits (the same function and inputs the car-only measurements use)
    let (race_skill, quali_skill) = (crate::calibration::race_skill(event).value, crate::calibration::quali_skill(event).value);
    for (kind, obs, settings, drivers) in [("race", race_obs, &race_skill, race_drivers), ("qualifying", quali_obs, &quali_skill, quali_drivers)] {
        let fit = skills::weekend_fit(obs, cutoff, season, drivers, &|d| exp.bin(d, event), settings)?;
        let mut n: HashMap<&str, i32> = HashMap::new();
        for o in obs.iter().filter(|o| o.available_ns < cutoff) {
            *n.entry(&o.driver_a).or_default() += 1;
            *n.entry(&o.driver_b).or_default() += 1;
        }
        for d in fit.drivers {
            out.push(Row {
                event: event.to_string(),
                comparisons: n.get(d.driver.as_str()).copied().unwrap_or(0),
                kind,
                seen: d.seen,
                skill: d.skill_mean,
                skill_sd: d.skill_var.sqrt(),
                wet: d.wet_mean,
                wet_sd: d.wet_var.map(f64::sqrt),
                driver: d.driver,
            });
        }
    }
    Ok(out)
}

pub struct WeekendSkills {
    /// teammates.unified (season), results.race (event), teammates.qualifying (season), results.qualifying (event)
    up: OnceCell<[HashMap<String, String>; 4]>,
    rows: RefCell<HashMap<i64, Vec<GapRow>>>,
}

impl WeekendSkills {
    pub fn new() -> Self {
        WeekendSkills { up: Default::default(), rows: Default::default() }
    }

    fn upstream(&self, data: &crate::pipeline::versions::DataVersions) -> Result<&[HashMap<String, String>; 4]> {
        use crate::pipeline::fingerprint::fingerprint;
        use crate::pipeline::Product;
        if self.up.get().is_none() {
            let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect())
            };
            let _ = self.up.set([fp(&crate::teammates::unified::TeammatesUnified::new())?, fp(&crate::history::results::EventTable::race())?,
                                 fp(&crate::teammates::qualifying::TeammatesQualifying::new())?,
                                 fp(&crate::history::results::EventTable::qualifying())?]);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for WeekendSkills {
    fn default() -> Self {
        Self::new()
    }
}

fn exact(tx: &mut postgres::Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                   &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

impl crate::pipeline::Product for WeekendSkills {
    fn kind(&self) -> &'static str {
        "skills.weekend"
    }

    fn stage(&self) -> crate::pipeline::Stage {
        crate::pipeline::Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 4: the weekend's canonical fit over its entry list (race entrants and every driver with a qualifying time)
        // 5: include weekend starts beyond 2026 and surface missing cutoffs
        // 6: the qualifying fit over the qualifying entry list (classification and qualifying times, no race result)
        // 7: METHOD REVISION (tests C1 and B3, 2026-12-08): experience effects in both fits (a driver's skill at the weekend
        //    includes the effect of their experience); qualifying noise recalibrated at every season end (pinned, forward only)
        // 8: experience counts only starts (a withdrawal that never raced is not a start)
        // 9: race-skill/v2 (test 2)
        9
    }

    fn targets(&self, data: &crate::pipeline::versions::DataVersions) -> Result<Vec<crate::pipeline::Target>> {
        let [uni, results, b6, classification] = self.upstream(data)?;
        let mut out = Vec::new();
        for season in uni.keys() {
            let y: i64 = season.parse()?;
            let mut inputs = Inputs::new();
            for (z, fp) in uni.iter().filter(|(z, _)| z.parse::<i64>().is_ok_and(|z| z <= y)) {
                inputs.insert(format!("teammates.unified/{z}"), fp.clone());
            }
            let mut any = false;
            for (ev, fp) in results.iter().filter(|(e, _)| e.starts_with(&format!("{season}-")) && !crate::pipeline::is_sealed(e)) {
                inputs.insert(format!("results.race/{ev}"), fp.clone());
                any = true;
            }
            if !any {
                continue;
            }
            for (ev, fp) in classification.iter().filter(|(e, _)| e.starts_with(&format!("{season}-")) && !crate::pipeline::is_sealed(e)) {
                inputs.insert(format!("results.qualifying/{ev}"), fp.clone());
            }
            inputs.insert("calibration/race-history-m2".into(), crate::calibration::identity(crate::calibration::RACE_HISTORY_M2));
            inputs.insert("calibration/skills".into(), crate::calibration::skills_identity());
            if let Some(fp) = b6.get(season) {
                inputs.insert(format!("teammates.qualifying/{season}"), fp.clone());
            }
            inputs.insert("experience/results.race".into(), skills::experience_input(results, y));
            inputs.insert(SESSIONS_TABLE.into(), data.table(SESSIONS_TABLE)?);
            inputs.insert(RACES_TABLE.into(), data.table(RACES_TABLE)?);
            out.push(crate::pipeline::Target { scope_key: season.clone(), as_of_event: String::new(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &crate::pipeline::Target, data: &crate::pipeline::versions::DataVersions, tx: &mut postgres::Transaction,
               out_id: i64) -> Result<()> {
        let archive = crate::archive::Archive::locate(Some(data.root()))?;
        let mut rows: Vec<GapRow> = Vec::new();
        let (mut results, mut quali, mut classification) = (Vec::new(), Vec::new(), Vec::new());
        for (key, fp) in &target.inputs {
            let Some((kind, scope)) = key.split_once('/') else { continue };
            match kind {
                "teammates.unified" => {
                    let id = exact(tx, kind, scope, fp)?;
                    if !self.rows.borrow().contains_key(&id) {
                        let r = tx.query(&format!("select {} from analysis.teammate_gaps where output_id = $1 and {} order by {}", skills::GAP_COLUMNS,
                                                  skills::GAP_FILTER, skills::GAP_ORDER), &[&id])?;
                        self.rows.borrow_mut().insert(id, r.iter().map(GapRow::from_row).collect());
                    }
                    rows.extend(self.rows.borrow()[&id].iter().cloned());
                }
                "results.race" => results.push(exact(tx, kind, scope, fp)?),
                "results.qualifying" => classification.push(exact(tx, kind, scope, fp)?),
                "teammates.qualifying" => quali.push(exact(tx, kind, scope, fp)?),
                _ => {}
            }
        }
        let mut entrants: BTreeMap<String, (Vec<String>, Vec<String>)> = BTreeMap::new();
        let events: BTreeSet<String> = tx.query("select distinct event_key from analysis.event_results where output_id = any($1) and session = 'race'",
                                                &[&results])?.iter().map(|r| r.get(0)).collect();
        for ev in events {
            let race = skills::entry_list(tx, &results, &classification, &quali, &ev)?;
            let qualifying = skills::qualifying_entries(tx, &classification, &quali, &ev)?;
            entrants.insert(ev, (race, qualifying));
        }
        let starts = skills::weekend_starts(&archive)?;
        let label = format!("{}/v{}", self.kind(), self.algorithm_version());
        let season_y: i64 = target.scope_key.parse()?;
        let exp = skills::experience_through(tx, &self.upstream(data)?[1], season_y)?;
        exp.apply(&mut rows);
        let mut race_by_cal: HashMap<(&str, &str), Vec<Obs>> = HashMap::new();
        let mut quali_by_cal: HashMap<&str, Vec<Obs>> = HashMap::new();
        for (ev, drivers) in &entrants {
            let &cutoff = starts.get(ev).with_context(|| format!("no weekend start for {ev}"))?;
            let cal = crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, ev);
            let rs = crate::calibration::race_skill(ev);
            let race_obs = race_by_cal.entry((cal.id, rs.id)).or_insert_with(|| skills::race_observations_with(&rows, cal.value, &rs.value)).clone();
            let qs = crate::calibration::quali_skill(ev);
            let quali_obs = quali_by_cal.entry(qs.id).or_insert_with(|| skills::quali_observations(&rows, &qs.value)).clone();
            let (race_drivers, quali_drivers) = drivers.clone();
            // what this weekend used: its entry lists, the teammate comparisons available before it, the calibration in force
            let mut h = InputHash::new(&label);
            h.text(ev).text(&cutoff.to_string()).text(&race_drivers.join(",")).text(&quali_drivers.join(",")).text(crate::calibration::in_force(crate::calibration::RACE_HISTORY_M2, ev).id)
                .text(&crate::calibration::skill_card_id(ev));
            for o in race_obs.iter().chain(quali_obs.iter()).filter(|o| o.available_ns < cutoff) {
                h.text(&o.driver_a).text(&o.driver_b).text(&o.season.to_string()).num(o.gap_pct).text(if o.wet { "w" } else { "d" }).num(o.var)
                    .text(&format!("{}{}", o.exp_a, o.exp_b));
            }
            h.text(&race_drivers.iter().chain(quali_drivers.iter()).map(|d| exp.bin(d, ev).to_string()).collect::<String>());
            crate::pipeline::fingerprint::record_input(tx, out_id, "skills.weekend", ev, "", &h.finish())?;
            let season: i32 = ev[..4].parse()?;
            for r in weekend(ev, &race_drivers, &quali_drivers, &race_obs, &quali_obs, cutoff, &exp)? {
                tx.execute(
                    "insert into analysis.driver_skills (output_id, event_key, season, driver_id, kind, seen, comparisons, skill_pct, skill_sd_pct,
                         wet_adjustment_pct, wet_adjustment_sd_pct) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                    &[&out_id, &r.event, &season, &r.driver, &r.kind, &r.seen, &r.comparisons, &r.skill, &r.skill_sd, &r.wet, &r.wet_sd],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_comparisons_before_the_weekend_count() {
        let o = |a: &str, b: &str, g: f64, t: i64| Obs { season: 2020, driver_a: a.into(), driver_b: b.into(), gap_pct: g, wet: false, available_ns: t, var: 0.1, exp_a: 3, exp_b: 3 };
        let race = vec![o("a", "b", 0.3, 1), o("a", "b", 0.5, 20)];
        let list = ["a".to_string(), "b".to_string(), "c".to_string()];
        let rows = weekend("2020-05", &list, &list, &race, &[], 10, &crate::skills::Experience::default()).unwrap();
        let get = |d: &str, k: &str| rows.iter().find(|r| r.driver == d && r.kind == k).unwrap().clone();
        assert_eq!((get("a", "race").comparisons, get("b", "race").comparisons), (1, 1));
        assert!(!get("c", "race").seen && get("c", "race").comparisons == 0);
        assert!(get("b", "race").skill > get("a", "race").skill); // b slower than a
        assert!(!get("a", "qualifying").seen);
    }

    #[test]
    fn each_fit_covers_its_own_entry_list() {
        // a race-only name (a gap in old qualifying records) gets a race skill but no qualifying skill
        let race = ["a".to_string(), "b".to_string(), "r".to_string()];
        let quali = ["a".to_string(), "b".to_string()];
        let rows = weekend("2020-05", &race, &quali, &[], &[], 10, &crate::skills::Experience::default()).unwrap();
        assert!(rows.iter().any(|r| r.driver == "r" && r.kind == "race"));
        assert!(!rows.iter().any(|r| r.driver == "r" && r.kind == "qualifying"));
        assert_eq!(rows.iter().filter(|r| r.kind == "qualifying").count(), 2);
    }
}
