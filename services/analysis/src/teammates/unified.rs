//! One teammate-gap table 1996 on: race (times-only 1996-2017, full method 2018 on), sprint and qualifying pairs, one row per
//! team pair per session, read from the EXACT upstream outputs this target was fingerprinted on (teammates.qualifying,
//! teammates.race_modern, teammates.race_history). Gap = driver_b - driver_a (ids in order). Team ids are the results source's
//! (F1DB qualifying ids mapped through the curated event-range aliases; the source id kept). Kept per row: method, source, era,
//! the session's condition (qualifying: every segment) and the fit's (the segment or laps the gap uses), precision inputs, the
//! season-table and skill-training eligibilities (historical: dry only; old wet waits for its test; 2018 on: dry and wet;
//! uncertain never), and availability (2018 on: the session's last lap end, unknown when missing; before 2018 a safe bound,
//! the day after the race date).

use crate::archive::Archive;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use crate::table::Table;
use crate::teammates::qualifying::{history_dir, read_csv, TeammatesQualifying};
use crate::teammates::race_history::TeammatesRaceHistory;
use crate::teammates::race_modern::{utc_iso, TeammatesRaceModern};
use anyhow::{bail, Context, Result};
use postgres::Transaction;
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

const SESSIONS: &str = "reference/sessions.parquet";
const RACES: &str = "external/jolpica/tables/races.parquet";
pub(crate) const ALIASES: &str = "team-aliases-f1db-jolpica.csv";

#[derive(Debug, Clone, Default)]
pub struct Row {
    pub event: String,
    pub season: i32,
    pub round: i32,
    pub session: String,
    pub segment: String,
    pub team: String,
    pub driver_a: String,
    pub driver_b: String,
    pub gap_pct: f64,
    pub gap_s: f64,
    pub method: String,
    pub source: String,
    pub era: String,
    pub session_condition: String,
    pub fit_condition: String,
    pub laps_a: Option<i32>,
    pub laps_b: Option<i32>,
    pub range_a_pct: Option<f64>,
    pub range_b_pct: Option<f64>,
    pub precision: String,
    pub season_table_eligible: Option<bool>,
    pub skill_training_eligible: bool,
    pub eligibility_note: String,
    pub available_utc: Option<String>,
    pub available_source: String,
    pub run: Option<String>,
    pub tyre_corrected: Option<bool>,
    pub historical_wear: Option<bool>,
    pub session_id: Option<String>,
    pub team_source_id: String,
    pub time_a_ms: Option<f64>,
    pub time_b_ms: Option<f64>,
}

const MODERN: &str = "2018+ full lap data";
const HISTORICAL: &str = "historical";

/// The session condition from every segment of a qualifying session.
fn overall(c: &BTreeSet<String>) -> String {
    if c.contains("wet or mixed") {
        "wet or mixed"
    } else if c.len() == 1 && c.contains("dry") {
        "dry"
    } else if c.contains("unknown") {
        "unknown"
    } else {
        "uncertain"
    }
    .into()
}

pub struct Aliases(Vec<(String, String, String, String)>);

impl Aliases {
    pub fn load(archive: &Archive) -> Result<Self> {
        Ok(Self(
            read_csv(&history_dir(archive).join(ALIASES))?
                .into_iter()
                .map(|r| (r["f1db_id"].clone(), r["jolpica_id"].clone(), r["first_event"].clone(), r["last_event"].clone()))
                .collect(),
        ))
    }

    fn map(&self, f1db: &str, event: &str) -> Result<String> {
        let hits: Vec<&String> =
            self.0.iter().filter(|(f, _, a, b)| f == f1db && a.as_str() <= event && event <= b.as_str()).map(|(_, j, _, _)| j).collect();
        match hits.as_slice() {
            [one] => Ok((*one).clone()),
            _ => bail!("no single team alias for {f1db} at {event}"),
        }
    }

    /// As `map`; an event outside every evidence range (e.g. a team that did not qualify, so no race result) takes the
    /// same F1DB id's alias in the same season, when that season maps to one Jolpica id.
    pub fn map_or_season(&self, f1db: &str, event: &str) -> Result<String> {
        if let Ok(t) = self.map(f1db, event) {
            return Ok(t);
        }
        let y = &event[..4];
        let hits: BTreeSet<&String> = self
            .0
            .iter()
            .filter(|(f, _, a, b)| f == f1db && &a[..4] <= y && y <= &b[..4])
            .map(|(_, j, _, _)| j)
            .collect();
        match hits.len() {
            1 => Ok(hits.into_iter().next().unwrap().clone()),
            _ => bail!("no single alias for {f1db} at {event}"),
        }
    }
}

/// The output id of `kind` for `scope` made with exactly `fp`.
fn upstream_id(tx: &mut Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                   &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target uses"))?
        .get(0))
}

pub struct TeammatesUnified {
    up: OnceCell<[HashMap<String, String>; 3]>,
}

impl TeammatesUnified {
    pub fn new() -> Self {
        TeammatesUnified { up: OnceCell::new() }
    }

    /// scope -> fingerprint for qualifying, race_modern and race_history in this run.
    fn upstream(&self, data: &DataVersions) -> Result<&[HashMap<String, String>; 3]> {
        if self.up.get().is_none() {
            let map = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect())
            };
            let v = [map(&TeammatesQualifying::new())?, map(&TeammatesRaceModern::new())?, map(&TeammatesRaceHistory::new())?];
            let _ = self.up.set(v);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for TeammatesUnified {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatesUnified {
    fn kind(&self) -> &'static str {
        "teammates.unified"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: 1996-2017 wet, mixed and undecided-weather races eligible for the race skill (test 2)
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let [q, m, h] = self.upstream(data)?;
        let archive = Archive::locate(Some(data.root()))?;
        let aliases = sha256(&std::fs::read(history_dir(&archive).join(ALIASES))?);
        let last = data.sessions.values().map(|s| s.season).max().unwrap_or(2017);
        let mut out = Vec::new();
        for season in 1996..=last {
            let mut inputs = Inputs::new();
            inputs.insert("f1data/history/team-aliases".into(), aliases.clone());
            if let Some(fp) = q.get(&season.to_string()) {
                inputs.insert(format!("teammates.qualifying/{season}"), fp.clone());
            }
            if season <= 2017 {
                inputs.insert(RACES.into(), data.table(RACES)?);
                if let Some(fp) = h.get(&season.to_string()) {
                    inputs.insert(format!("teammates.race_history/{season}"), fp.clone());
                }
            } else {
                inputs.insert(SESSIONS.into(), data.table(SESSIONS)?);
                for (event, fp) in m.iter().filter(|(e, _)| e.starts_with(&format!("{season}-"))) {
                    inputs.insert(format!("teammates.race_modern/{event}"), fp.clone());
                }
            }
            out.push(Target { scope_key: season.to_string(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, output_id: i64) -> Result<()> {
        let season: i32 = target.scope_key.parse()?;
        let rows = self.rows(season, data, tx)?;
        for r in &rows {
            tx.execute(
                "insert into analysis.teammate_gaps (output_id, event_key, season, round, session, segment, team_id, driver_a, driver_b,
                     gap_pct, gap_s, method, source, era, session_condition, fit_condition, laps_a, laps_b, range_a_pct, range_b_pct,
                     precision, season_table_eligible, skill_training_eligible, eligibility_note, available_utc, available_source, run,
                     tyre_corrected, historical_wear, session_id, team_source_id, time_a_ms, time_b_ms)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33)",
                &[&output_id, &r.event, &r.season, &r.round, &r.session, &r.segment, &r.team, &r.driver_a, &r.driver_b, &r.gap_pct, &r.gap_s,
                  &r.method, &r.source, &r.era, &r.session_condition, &r.fit_condition, &r.laps_a, &r.laps_b, &r.range_a_pct, &r.range_b_pct,
                  &r.precision, &r.season_table_eligible, &r.skill_training_eligible, &r.eligibility_note, &r.available_utc,
                  &r.available_source, &r.run, &r.tyre_corrected, &r.historical_wear, &r.session_id, &r.team_source_id, &r.time_a_ms,
                  &r.time_b_ms],
            )?;
        }
        Ok(())
    }
}

impl TeammatesUnified {
    fn rows(&self, season: i32, data: &DataVersions, tx: &mut Transaction) -> Result<Vec<Row>> {
        let [qfp, mfp, hfp] = self.upstream(data)?;
        let archive = Archive::locate(Some(data.root()))?;
        let aliases = Aliases::load(&archive)?;
        let key = season.to_string();
        let mut out = Vec::new();
        let bound_of: HashMap<String, String> = if season <= 2017 {
            let t = Table::read(&archive.root().join(RACES))?;
            let (s, r, d) = (t.i64s("season")?, t.i64s("round")?, t.strings("date")?);
            (0..t.len())
                .filter_map(|i| Some((format!("{}-{:02}", s[i]?, r[i]?), format!("{}T00:00:00.000000Z", next_day(d[i].as_deref()?)?))))
                .collect()
        } else {
            HashMap::new()
        };
        let q_end: HashMap<String, Option<i64>> = if season >= 2018 {
            let t = Table::read(&archive.root().join(SESSIONS))?;
            let (e, ty, end) = (t.strings("event_key")?, t.strings("session_type")?, t.i64s("last_lap_end_utc")?);
            (0..t.len()).filter(|&i| ty[i].as_deref() == Some("Q")).filter_map(|i| Some((e[i].clone()?, end[i]))).collect()
        } else {
            HashMap::new()
        };
        let historical_bound = |event: &str| -> (Option<String>, String) {
            match bound_of.get(event) {
                Some(b) => (Some(b.clone()), "bound: day after the race date".into()),
                None => (None, "unknown: no finish time in the archive".into()),
            }
        };
        // ---- race 1996-2017 ----
        if season <= 2017 {
            if let Some(fp) = hfp.get(&key) {
                let id = upstream_id(tx, "teammates.race_history", &key, fp)?;
                for x in tx.query("select event_key, round, team_id, driver_a, driver_b, gap_s, gap_pct, condition
                                   from analysis.teammate_race_history_gaps where output_id = $1", &[&id])? {
                    let (event, cond): (String, String) = (x.get(0), x.get(7));
                    let (au, asrc) = historical_bound(&event);
                    let team: String = x.get(2);
                    out.push(Row {
                        event,
                        season,
                        round: x.get(1),
                        session: "race".into(),
                        team: team.clone(),
                        team_source_id: team,
                        driver_a: x.get(3),
                        driver_b: x.get(4),
                        gap_s: x.get(5),
                        gap_pct: x.get(6),
                        method: "times-only race".into(),
                        source: "Jolpica lap times + F1DB pit stops".into(),
                        era: HISTORICAL.into(),
                        session_condition: cond.clone(),
                        fit_condition: cond.clone(),
                        precision: "none (fitted in D13)".into(),
                        skill_training_eligible: true,
                        eligibility_note: match cond.as_str() {
                            "dry" => "frozen dry set v2",
                            "wet or mixed" => "wet or mixed: weighted as a times-only wet gap (0.97 % extra SD)",
                            _ => "weather undecided: weighted as a times-only wet gap (0.97 % extra SD)",
                        }
                        .into(),
                        available_utc: au,
                        available_source: asrc,
                        ..Default::default()
                    });
                }
            }
        }
        // ---- race + sprint 2018 on ----
        if season >= 2018 {
            for (event, fp) in mfp.iter().filter(|(e, _)| e.starts_with(&format!("{season}-"))) {
                let id = upstream_id(tx, "teammates.race_modern", event, fp)?;
                for x in tx.query(
                    "select event_key, round, session, session_id, available_utc, available_source, team_id, driver_a, driver_b, gap_pct,
                            gap_s, laps_a, laps_b, range_a_pct, range_b_pct, precision, session_condition, fit_condition, run,
                            tyre_corrected, historical_wear, season_table_eligible, skill_training_eligible, eligibility_note
                     from analysis.teammate_race_gaps where output_id = $1",
                    &[&id],
                )? {
                    let session: String = x.get(2);
                    let team: String = x.get(6);
                    out.push(Row {
                        event: x.get(0),
                        season,
                        round: x.get(1),
                        method: if session == "race" { "full race method" } else { "car-only sprint run" }.into(),
                        source: if session == "race" {
                            "archive laps (FastF1, Jolpica fill) + stored team race pace"
                        } else {
                            "archive laps (FastF1) via the car-only sprint path"
                        }
                        .into(),
                        session,
                        session_id: x.get(3),
                        available_utc: x.get(4),
                        available_source: x.get(5),
                        team: team.clone(),
                        team_source_id: team,
                        driver_a: x.get(7),
                        driver_b: x.get(8),
                        gap_pct: x.get(9),
                        gap_s: x.get(10),
                        laps_a: x.get(11),
                        laps_b: x.get(12),
                        range_a_pct: x.get(13),
                        range_b_pct: x.get(14),
                        precision: x.get(15),
                        session_condition: x.get(16),
                        fit_condition: x.get(17),
                        run: x.get(18),
                        tyre_corrected: x.get(19),
                        historical_wear: x.get(20),
                        season_table_eligible: x.get(21),
                        skill_training_eligible: x.get(22),
                        eligibility_note: x.get(23),
                        era: MODERN.into(),
                        ..Default::default()
                    });
                }
            }
        }
        // ---- qualifying 1996 on ----
        if let Some(fp) = qfp.get(&key) {
            let id = upstream_id(tx, "teammates.qualifying", &key, fp)?;
            let mut seg: BTreeMap<(String, String), (BTreeSet<String>, Option<String>)> = BTreeMap::new();
            for x in tx.query("select event_key, session, condition, session_id from analysis.qualifying_segment_conditions
                               where output_id = $1 order by event_key, session, segment", &[&id])? {
                let e = seg.entry((x.get(0), x.get(1))).or_default();
                e.0.insert(x.get(2));
                if e.1.is_none() {
                    e.1 = x.get(3);
                }
            }
            let modern = season >= 2018;
            for x in tx.query("select event_key, team_source_id, driver_a, driver_b, session, segment, time_a_ms, time_b_ms, gap_pct,
                                      condition, rejected, source from analysis.teammate_qualifying_gaps where output_id = $1", &[&id])? {
                let (event, src_team, session, cond, source): (String, String, String, String, String) = (x.get(0), x.get(1), x.get(4), x.get(9), x.get(11));
                let team = if source == "f1db" { aliases.map(&src_team, &event)? } else { src_team.clone() };
                let (scond, sid) = seg.get(&(event.clone(), session.clone())).map(|(c, s)| (overall(c), s.clone()))
                    .with_context(|| format!("qualifying {event} {session} has no segment conditions"))?;
                let (ta, tb): (f64, f64) = (x.get(6), x.get(7));
                let (au, asrc) = if modern {
                    match q_end.get(&event).copied().flatten() {
                        Some(ns) => (Some(utc_iso(ns)), "last lap end".to_string()),
                        None => (None, "unknown: no finish time in the archive".to_string()),
                    }
                } else {
                    historical_bound(&event)
                };
                let rejected: String = x.get(10);
                out.push(Row {
                    round: event[5..].parse()?,
                    event,
                    season,
                    session,
                    segment: x.get(5),
                    team,
                    team_source_id: src_team,
                    session_id: sid,
                    driver_a: x.get(2),
                    driver_b: x.get(3),
                    gap_pct: x.get(8),
                    gap_s: (tb - ta) / 1000.0,
                    time_a_ms: Some(ta),
                    time_b_ms: Some(tb),
                    method: "best qualifying lap in the deciding segment".into(),
                    source: if source == "f1db" { "F1DB qualifying times" } else { "Jolpica qualifying results" }.into(),
                    era: if modern { MODERN } else { HISTORICAL }.into(),
                    session_condition: scond,
                    fit_condition: cond.clone(),
                    precision: "none (fitted in D13)".into(),
                    skill_training_eligible: cond == "dry" || (modern && cond == "wet or mixed"),
                    eligibility_note: if !modern && cond == "wet or mixed" { "old wet: waits for test C11".into() } else { rejected },
                    available_utc: au,
                    available_source: asrc,
                    ..Default::default()
                });
            }
        }
        let mut keys = BTreeSet::new();
        for r in &out {
            if crate::pipeline::is_sealed(&r.event) {
                bail!("sealed round {} reached the unified teammate table", r.event);
            }
            if !keys.insert((r.event.clone(), r.session.clone(), r.team.clone())) {
                bail!("two rows for {} {} {}", r.event, r.session, r.team);
            }
            if r.driver_a >= r.driver_b {
                bail!("driver ids out of order at {} {}", r.event, r.team);
            }
        }
        out.sort_by(|a, b| (&a.event, &a.session, &a.team).cmp(&(&b.event, &b.session, &b.team)));
        Ok(out)
    }
}

/// "YYYY-MM-DD" -> the next day, "YYYY-MM-DD".
fn next_day(d: &str) -> Option<String> {
    let mut it = d.split('-');
    let (y, m, day): (i64, u32, u32) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(m - 1) as usize];
    let (y, m, day) = if day < dim { (y, m, day + 1) } else if m < 12 { (y, m + 1, 1) } else { (y + 1, 1, 1) };
    Some(format!("{y:04}-{m:02}-{day:02}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_day_rolls_over_months_years_and_leap_days() {
        assert_eq!(next_day("1996-03-10").as_deref(), Some("1996-03-11"));
        assert_eq!(next_day("2000-02-28").as_deref(), Some("2000-02-29"));
        assert_eq!(next_day("1999-02-28").as_deref(), Some("1999-03-01"));
        assert_eq!(next_day("2003-12-31").as_deref(), Some("2004-01-01"));
    }

    #[test]
    fn a_qualifying_session_is_wet_when_any_segment_was() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<BTreeSet<String>>();
        assert_eq!(overall(&s(&["dry", "wet or mixed"])), "wet or mixed");
        assert_eq!(overall(&s(&["dry"])), "dry");
        assert_eq!(overall(&s(&["dry", "uncertain"])), "uncertain");
        assert_eq!(overall(&s(&["dry", "unknown"])), "unknown");
    }
}
