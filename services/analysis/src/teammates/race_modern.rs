//! Race teammate gaps from 2018 (sealed rounds never read). Grand Prix pairs come from the stored team race pace
//! (`pace.race`, the frozen method, historical-wear rule included) - read from the EXACT upstream output this target's
//! fingerprint names, never from "the current" one, so a run that recomputes both products uses the new race pace. Sprint
//! pairs come from the car-only sprint path (dry-tyre and wet-tyre laps measured separately, kept only when tyre-corrected
//! with at least half the teams measured); a sprint without such a run stays unmeasured.
//!
//! Per pair: gap = driver_b - driver_a (ids in order), both drivers' laps and 80 % ranges, a precision label, the
//! session's condition from all its laps and the fit's condition from the laps the method kept, availability = the
//! session's last lap end (unknown when the archive has none - never a scheduled time), and two eligibilities: season tables
//! (the race is counted; sprints none) and skill training (counted and the race's own tyre wear; sprints yes).

use crate::archive::Archive;
use crate::sprint_runs::{self, Condition};
use crate::pace;
use crate::pipeline::fingerprint::Inputs;
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use crate::table::Table;
use crate::timing::race_pace::RacePaceRace;
use anyhow::{bail, Context, Result};
use std::collections::{BTreeMap, HashMap};

const SESSIONS: &str = "reference/sessions.parquet";
const ENTRANTS: &str = "reference/entrants.parquet";

#[derive(Debug, Clone)]
pub struct Pair {
    pub event: String,
    pub season: i32,
    pub round: i32,
    pub session: String,
    pub session_id: String,
    pub available_utc: Option<String>,
    pub available_source: String,
    pub team: String,
    pub driver_a: String,
    pub driver_b: String,
    pub gap_pct: f64,
    pub gap_s: f64,
    pub laps_a: i32,
    pub laps_b: i32,
    pub range_a_pct: Option<f64>,
    pub range_b_pct: Option<f64>,
    pub precision: String,
    pub session_condition: String,
    pub fit_condition: String,
    pub run: String,
    pub tyre_corrected: bool,
    pub historical_wear: bool,
    pub season_table_eligible: bool,
    pub skill_training_eligible: bool,
    pub eligibility_note: String,
}

/// One driver's stored or measured race figures.
#[derive(Debug, Clone)]
pub struct DriverRow {
    pub driver_id: Option<String>,
    pub team_id: Option<String>,
    pub gap_pct: f64,
    pub gap_s: f64,
    pub lo: Option<f64>,
    pub hi: Option<f64>,
    pub laps: i32,
}

/// UTC time from nanoseconds since 1970 as YYYY-MM-DDTHH:MM:SS.ffffffZ (microseconds, truncated).
pub fn utc_iso(ns: i64) -> String {
    let us = ns.div_euclid(1000);
    let (secs, micro) = (us.div_euclid(1_000_000), us.rem_euclid(1_000_000));
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // civil date from days since 1970-01-01 (H. Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + (m <= 2) as i64;
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{micro:06}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// (session condition from every lap, fit condition from the laps the standard recipe keeps); "unknown" with no laps.
fn conditions(archive: &Archive, session_id: &str) -> Result<(String, String)> {
    let laps = archive.laps(session_id)?;
    let fit = pace::race_laps(&laps, &pace::Recipe::standard().filter);
    let label = |wet: usize, all: usize| if all == 0 { "unknown" } else if wet > 0 { "wet or mixed" } else { "dry" }.to_string();
    Ok((
        label(laps.iter().filter(|l| l.is_wet_tyre()).count(), laps.len()),
        label(fit.iter().filter(|(l, _, _)| l.is_wet_tyre()).count(), fit.len()),
    ))
}

fn width(r: &DriverRow) -> Option<f64> {
    r.hi.zip(r.lo).map(|(h, l)| h - l)
}

/// "ok" when both ranges have width; "teammate of the reference driver" when the zero range belongs to the race's
/// reference driver (gap 0 by construction); else "missing".
fn precision(a: &DriverRow, b: &DriverRow) -> String {
    let (wa, wb) = (width(a), width(b));
    if wa.unwrap_or(0.0) > 0.0 && wb.unwrap_or(0.0) > 0.0 {
        "ok".into()
    } else if (wa == Some(0.0) && a.gap_pct == 0.0) || (wb == Some(0.0) && b.gap_pct == 0.0) {
        "teammate of the reference driver".into()
    } else {
        "missing".into()
    }
}

/// Whether a sprint's laps tell two teammates apart: with few stops car and tyre can hardly be separated. Both need a range, and
/// neither may be wider than a race pace is shown with.
fn sprint_gap_known(a: &DriverRow, b: &DriverRow) -> bool {
    precision(a, b) != "missing" && [a, b].iter().all(|r| width(r).is_some_and(|w| w / 2.0 * RESAMPLED <= crate::held_up::SHOWN))
}

/// Resampled stints overstate the 80 % range of a pace; this share of it holds.
const RESAMPLED: f64 = 0.574;

/// Pairs of one team from its two drivers (ids in order); None unless exactly two drivers with ids.
fn pair_of(rows: &[&DriverRow]) -> Option<(DriverRow, DriverRow)> {
    if rows.len() != 2 || rows.iter().any(|r| r.driver_id.is_none()) {
        return None;
    }
    let (mut a, mut b) = (rows[0].clone(), rows[1].clone());
    if a.driver_id > b.driver_id {
        std::mem::swap(&mut a, &mut b);
    }
    Some((a, b))
}

pub struct RaceMeta {
    pub counted: bool,
    pub tyre_corrected: bool,
    pub historical_wear: bool,
}

/// Every pair of one event: the Grand Prix (from the given stored race pace rows) and the sprint (measured here).
pub fn event_pairs(archive: &Archive, event: &str, gp: Option<(&[DriverRow], &RaceMeta)>) -> Result<Vec<Pair>> {
    if crate::pipeline::is_sealed(event) {
        bail!("sealed round {event}");
    }
    let season: i32 = event[..4].parse()?;
    let round: i32 = event[5..].parse()?;
    let sess = Table::read(&archive.root().join(SESSIONS))?;
    let (ids, ends) = (sess.strings("session_id")?, sess.i64s("last_lap_end_utc")?);
    let end_of: HashMap<String, Option<i64>> = ids.into_iter().zip(ends).filter_map(|(i, e)| i.map(|i| (i, e))).collect();
    let available = |sid: &str| match end_of.get(sid).copied().flatten() {
        Some(ns) => (Some(utc_iso(ns)), "last lap end".to_string()),
        None => (None, "unknown: no finish time in the archive".to_string()),
    };
    let mut out = Vec::new();
    let base = |session: &str, sid: &str, team: &str, a: &DriverRow, b: &DriverRow, cond: &(String, String), fit: String| {
        let (au, asrc) = available(sid);
        Pair {
            event: event.into(),
            season,
            round,
            session: session.into(),
            session_id: sid.into(),
            available_utc: au,
            available_source: asrc,
            team: team.into(),
            driver_a: a.driver_id.clone().unwrap(),
            driver_b: b.driver_id.clone().unwrap(),
            gap_pct: b.gap_pct - a.gap_pct,
            gap_s: b.gap_s - a.gap_s,
            laps_a: a.laps,
            laps_b: b.laps,
            range_a_pct: width(a),
            range_b_pct: width(b),
            precision: precision(a, b),
            session_condition: cond.0.clone(),
            fit_condition: fit,
            run: String::new(),
            tyre_corrected: false,
            historical_wear: false,
            season_table_eligible: false,
            skill_training_eligible: false,
            eligibility_note: String::new(),
        }
    };
    if let (Some((rows, meta)), Some(r)) = (gp, archive.session_of_type(event, "R")?) {
        let cond = conditions(archive, &r.session_id).unwrap_or(("unknown".into(), "unknown".into()));
        let mut by_team: BTreeMap<&str, Vec<&DriverRow>> = BTreeMap::new();
        for row in rows {
            if let Some(t) = row.team_id.as_deref() {
                by_team.entry(t).or_default().push(row);
            }
        }
        for (team, rs) in by_team {
            let Some((a, b)) = pair_of(&rs) else { continue };
            let mut p = base("race", &r.session_id, team, &a, &b, &cond, cond.1.clone());
            p.run = "full".into();
            p.tyre_corrected = meta.tyre_corrected;
            p.historical_wear = meta.historical_wear;
            p.season_table_eligible = meta.counted;
            p.skill_training_eligible = meta.counted && !meta.historical_wear;
            p.eligibility_note = if !meta.counted {
                "race not counted by the team race pace".into()
            } else if meta.historical_wear {
                "tyre wear from an earlier race on the layout".into()
            } else {
                String::new()
            };
            out.push(p);
        }
    }
    if let Some(s) = archive.session_of_type(event, "S")? {
        let runs = sprint_runs::sprint_runs(archive, event)?;
        if !runs.is_empty() {
            let cond = conditions(archive, &s.session_id).unwrap_or(("unknown".into(), "unknown".into()));
            let ent = Table::read(&archive.root().join(ENTRANTS))?;
            let (es, ab, tn, di, ti) =
                (ent.strings("session_id")?, ent.strings("abbreviation")?, ent.strings("team_name")?, ent.strings("driver_id")?, ent.strings("team_id")?);
            let ids: HashMap<(String, String), (Option<String>, Option<String>)> = (0..ent.len())
                .filter(|&i| es[i].as_deref() == Some(s.session_id.as_str()))
                .map(|i| ((ab[i].clone().unwrap_or_default(), tn[i].clone().unwrap_or_default()), (di[i].clone(), ti[i].clone())))
                .collect();
            for run in &runs {
                let mut rows = Vec::new();
                for d in &run.pace.drivers {
                    let Some((Some(driver_id), team_id)) = ids.get(&(d.driver.clone(), d.team.clone())).cloned() else {
                        bail!("unmapped sprint driver {} ({}) at {event}", d.driver, d.team);
                    };
                    rows.push(DriverRow {
                        driver_id: Some(driver_id),
                        team_id,
                        gap_pct: d.gap_pct,
                        gap_s: d.gap_s,
                        lo: d.interval_pct.map(|v| v[0]),
                        hi: d.interval_pct.map(|v| v[1]),
                        laps: d.laps as i32,
                    });
                }
                let mut by_team: BTreeMap<String, Vec<&DriverRow>> = BTreeMap::new();
                for row in &rows {
                    if let Some(t) = &row.team_id {
                        by_team.entry(t.clone()).or_default().push(row);
                    }
                }
                let (fit, tag) = match run.condition {
                    Condition::Dry => ("dry", "dry"),
                    Condition::Wet => ("wet or mixed", "wet"),
                };
                for (team, rs) in by_team {
                    let Some((a, b)) = pair_of(&rs) else { continue };
                    if !sprint_gap_known(&a, &b) {
                        continue;
                    }
                    let mut p = base("sprint", &s.session_id, &team, &a, &b, &cond, fit.into());
                    p.run = format!("car-only sprint, {tag}-tyre laps");
                    p.tyre_corrected = run.pace.tyre_corrected;
                    p.skill_training_eligible = true;
                    p.eligibility_note = "sprint: not in season tables; weight decided in D13".into();
                    out.push(p);
                }
            }
        }
    }
    Ok(out)
}

// ---------- pipeline output: `teammates.race_modern`, one target per event ----------
pub struct TeammatesRaceModern {
    upstream: crate::threads::Once<HashMap<String, String>>,
}

impl TeammatesRaceModern {
    pub fn new() -> Self {
        TeammatesRaceModern { upstream: crate::threads::Once::new() }
    }

    /// Race session id -> the fingerprint `pace.race` gives it in this run (its exact upstream version).
    fn upstream(&self, data: &DataVersions) -> Result<&HashMap<String, String>> {
        self.upstream.get_or_make(|| {
            let p = RacePaceRace::new();
            let map = p
                .targets(data)?
                .into_iter()
                .map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs)))
                .collect();
            Ok(map)
        })?;
        Ok(self.upstream.get().unwrap())
    }
}

impl Default for TeammatesRaceModern {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatesRaceModern {
    fn kind(&self) -> &'static str {
        "teammates.race_modern"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let up = self.upstream(data)?;
        let mut by_event: BTreeMap<String, Vec<&crate::pipeline::versions::SessionInfo>> = BTreeMap::new();
        for s in data.sessions.values().filter(|s| s.season >= 2018 && (s.session_type == "R" || s.session_type == "S")) {
            by_event.entry(s.event_key.clone()).or_default().push(s);
        }
        let mut out = Vec::new();
        for (event, ss) in by_event {
            let mut inputs = Inputs::new();
            inputs.insert(SESSIONS.into(), data.table(SESSIONS)?);
            for s in &ss {
                let v = data.session_versions.get(&s.session_id).cloned().unwrap_or_else(|| "none".into());
                inputs.insert(format!("session/{}", s.session_id), v);
                if s.session_type == "R" {
                    inputs.insert(format!("pace.race/{}", s.session_id), up.get(&s.session_id).cloned().unwrap_or_else(|| "none".into()));
                } else {
                    inputs.insert(ENTRANTS.into(), data.table(ENTRANTS)?);
                }
            }
            out.push(Target { scope_key: event, as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let archive = Archive::locate(Some(data.root()))?;
        let event = &target.scope_key;
        // the exact upstream race pace this target was fingerprinted on (made earlier in this run, or current and unchanged)
        let mut gp: Option<(Vec<DriverRow>, RaceMeta)> = None;
        if let Some(r) = archive.session_of_type(event, "R")? {
            if let Some(fp) = self.upstream(data)?.get(&r.session_id) {
                let row = tx
                    .query_opt(
                        "select id from analysis.outputs where kind = 'pace.race' and scope_key = $1 and fingerprint = $2
                         order by id desc limit 1",
                        &[&r.session_id, fp],
                    )?
                    .with_context(|| format!("no pace.race output for {} with the fingerprint this target uses", r.session_id))?;
                let up_id: i64 = row.get(0);
                let meta = tx.query_opt(
                    "select counted, tyre_corrected, historical_wear is not null from analysis.race_pace where output_id = $1",
                    &[&up_id],
                )?;
                if let Some(m) = meta {
                    let rows = tx
                        .query(
                            "select driver_id, team_id, gap_pct, gap_s, interval_pct_lo, interval_pct_hi, laps
                             from analysis.race_pace_drivers where output_id = $1",
                            &[&up_id],
                        )?
                        .iter()
                        .map(|x| DriverRow {
                            driver_id: x.get(0),
                            team_id: x.get(1),
                            gap_pct: x.get(2),
                            gap_s: x.get(3),
                            lo: x.get(4),
                            hi: x.get(5),
                            laps: x.get(6),
                        })
                        .collect();
                    let meta = RaceMeta {
                        counted: m.get(0),
                        tyre_corrected: m.get::<_, Option<bool>>(1).unwrap_or(false),
                        historical_wear: m.get(2),
                    };
                    gp = Some((rows, meta));
                }
            }
        }
        let pairs = event_pairs(&archive, event, gp.as_ref().map(|(r, m)| (r.as_slice(), m)))?;
        let mut teammate_race_gaps_rows = crate::rows::Rows::of(
            tx,
            "analysis.teammate_race_gaps",
            "output_id, event_key, season, round, session, session_id, available_utc, available_source, team_id,
             driver_a, driver_b, gap_pct, gap_s, laps_a, laps_b, range_a_pct, range_b_pct, precision,
             session_condition, fit_condition, run, tyre_corrected, historical_wear, season_table_eligible,
             skill_training_eligible, eligibility_note",
        )?;
        for p in &pairs {
            teammate_race_gaps_rows.add(&[&output_id, &p.event, &p.season, &p.round, &p.session, &p.session_id, &p.available_utc, &p.available_source, &p.team,
                  &p.driver_a, &p.driver_b, &p.gap_pct, &p.gap_s, &p.laps_a, &p.laps_b, &p.range_a_pct, &p.range_b_pct, &p.precision,
                  &p.session_condition, &p.fit_condition, &p.run, &p.tyre_corrected, &p.historical_wear, &p.season_table_eligible,
                  &p.skill_training_eligible, &p.eligibility_note])?;
        }
        teammate_race_gaps_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utc_times_format_like_iso() {
        assert_eq!(utc_iso(0), "1970-01-01T00:00:00.000000Z");
        // 2018-03-25 06:44:10.918 UTC
        assert_eq!(utc_iso(1_521_960_250_918_000_000), "2018-03-25T06:44:10.918000Z");
        assert_eq!(utc_iso(951_782_400_000_000_000), "2000-02-29T00:00:00.000000Z");
    }

    #[test]
    fn the_reference_drivers_zero_range_is_not_missing_precision() {
        let r = |g: f64, lo: Option<f64>, hi: Option<f64>| DriverRow { driver_id: Some("x".into()), team_id: None, gap_pct: g, gap_s: g, lo, hi, laps: 10 };
        assert_eq!(precision(&r(0.0, Some(0.0), Some(0.0)), &r(0.3, Some(0.1), Some(0.5))), "teammate of the reference driver");
        assert_eq!(precision(&r(0.2, Some(0.1), Some(0.3)), &r(0.3, Some(0.1), Some(0.5))), "ok");
        assert_eq!(precision(&r(0.2, None, None), &r(0.3, Some(0.1), Some(0.5))), "missing");
    }
}
