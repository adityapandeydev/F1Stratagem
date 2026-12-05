//! Team qualifying pace (measurement 2, adopted E15), 1996 on, one output per season.
//!
//! Per qualifying session, from the stored valid times and segment conditions of the season's teammate qualifying output (B6):
//! - class: dry / uncertain / unknown / wet (2018+, every segment wet or mixed and uniform) / mixed / no valid laps;
//! - comparison window: every segment, or - in a mixed 2018+ session - the latest uniform segment every measured team ran;
//!   mixed sessions before 2018 (no tyre record) and sessions with unknown conditions are unmeasured, with the reason;
//! - P (headline, achieved pace): each team's quickest valid lap from either driver in the window, as % and seconds behind the
//!   quickest team;
//! - S (diagnostic, segment-adjusted pace): 100 ln(best lap per team per segment) = team + segment, fitted when every
//!   consecutive segment pair shares at least 4 teams; S = P in a single-segment window.
//! Season tables (P with seconds, S percent-only): a snapshot as of every event of the season once a counted (dry, measured)
//! session exists, over all events and over the events every team was measured in.

use crate::archive::Archive;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};
use crate::teammates::lsq;
use crate::teammates::qualifying::{history_dir, TeammatesQualifying};
use crate::teammates::unified::{Aliases, ALIASES};
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use postgres::{GenericClient, Transaction};
use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const MIN_LINK: usize = 4;
pub const MODERN: &str = "2018+ full lap data";
pub const HISTORICAL: &str = "historical";

/// One stored valid-time row with its team mapped to the Jolpica id.
#[derive(Debug, Clone)]
pub struct ValidTime {
    pub event: String,
    pub session: String,
    pub segment: String,
    pub driver: String,
    pub team: String,
    pub time_ms: Option<f64>,
    /// The tyre of the lap (2018 on; none before).
    pub compound: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionInfo {
    pub event: String,
    pub session: String,
    pub segments: Vec<String>,
    pub entered_teams: usize,
    pub class: String,
    pub window: Option<Vec<String>>,
    pub unmeasured: Option<String>,
    /// "Q1-Q2" -> teams with a lap in both, for consecutive window segments.
    pub links: Vec<(String, usize)>,
    pub s_status: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TeamRow {
    pub team: String,
    pub unmeasured: Option<String>,
    pub p_gap_pct: Option<f64>,
    pub p_gap_s: Option<f64>,
    pub p_time_ms: Option<f64>,
    pub p_driver: Option<String>,
    pub p_segment: Option<String>,
    pub s_gap_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SeasonRow {
    pub measure: &'static str,
    pub as_of: String,
    pub view: &'static str,
    pub team: String,
    pub events: usize,
    pub mean_pct: f64,
    pub median_pct: f64,
    pub mean_s: Option<f64>,
    pub median_s: Option<f64>,
    pub rebased_mean_pct: f64,
    pub rebased_median_pct: f64,
    pub rebased_mean_s: Option<f64>,
    pub rebased_median_s: Option<f64>,
    pub events_in_view: usize,
}

pub fn segment_order(s: &str) -> u8 {
    match s {
        "Q2" => 1,
        "Q3" => 2,
        _ => 0,
    }
}

fn class(event: &str, session: &str, segs: &[String], cond: &Conditions) -> String {
    let cs: Vec<(String, Option<bool>)> = segs
        .iter()
        .map(|s| cond.get(&(event.to_string(), session.to_string(), s.clone())).cloned().unwrap_or(("unknown".into(), None)))
        .collect();
    let labels: BTreeSet<&str> = cs.iter().map(|(c, _)| c.as_str()).collect();
    if labels.contains("unknown") {
        "unknown"
    } else if labels.contains("uncertain") {
        "uncertain"
    } else if labels.len() == 1 && labels.contains("dry") {
        "dry"
    } else if labels.len() == 1 && labels.contains("wet or mixed") && event[..4].parse::<i32>().unwrap_or(0) >= 2018
        && cs.iter().all(|(_, u)| *u == Some(true))
    {
        "wet"
    } else {
        "mixed"
    }
    .into()
}

/// The quickest row per key; equal times: the earlier segment first, then driver id.
fn quickest<'a, K: Ord + Clone>(rows: &[&'a ValidTime], key: impl Fn(&ValidTime) -> K) -> BTreeMap<K, &'a ValidTime> {
    let mut out: BTreeMap<K, &ValidTime> = BTreeMap::new();
    for &r in rows {
        let t = r.time_ms.unwrap();
        let k = key(r);
        let better = match out.get(&k) {
            None => true,
            Some(b) => (t, segment_order(&r.segment), &r.driver) < (b.time_ms.unwrap(), segment_order(&b.segment), &b.driver),
        };
        if better {
            out.insert(k, r);
        }
    }
    out
}

/// One session (all its stored valid-time rows).
pub fn measure(v: &[ValidTime], cond: &Conditions) -> (SessionInfo, Vec<TeamRow>) {
    let (event, session) = (v[0].event.clone(), v[0].session.clone());
    let ok: Vec<&ValidTime> = v.iter().filter(|r| r.time_ms.is_some()).collect();
    let mut segs: Vec<String> = ok.iter().map(|r| r.segment.clone()).collect::<BTreeSet<_>>().into_iter().collect();
    segs.sort_by_key(|s| segment_order(s));
    let teams_all: BTreeSet<String> = v.iter().map(|r| r.team.clone()).collect();
    let mut info = SessionInfo {
        event: event.clone(),
        session: session.clone(),
        segments: segs.clone(),
        entered_teams: teams_all.len(),
        class: String::new(),
        window: None,
        unmeasured: None,
        links: Vec::new(),
        s_status: None,
    };
    // an unmeasured session keeps one row per entered team, carrying the session's reason
    let unmeasured = |mut info: SessionInfo, why: &str| {
        info.unmeasured = Some(why.into());
        let rows = teams_all.iter().map(|t| TeamRow { team: t.clone(), unmeasured: Some(why.into()), ..Default::default() }).collect();
        (info, rows)
    };
    if ok.is_empty() {
        info.class = "no valid laps".into();
        return unmeasured(info, "no valid laps");
    }
    info.class = class(&event, &session, &segs, cond);
    let mut window = segs.clone();
    if info.class == "mixed" {
        if event[..4].parse::<i32>().unwrap_or(0) < 2018 {
            return unmeasured(info, "mixed session before 2018: no tyre record to establish a comparable window");
        }
        let measured: BTreeSet<&str> = ok.iter().map(|r| r.team.as_str()).collect();
        let cand: Vec<&String> = segs
            .iter()
            .filter(|s| {
                cond.get(&(event.clone(), session.clone(), (*s).clone())).is_some_and(|c| c.1 == Some(true))
                    && ok.iter().filter(|r| &r.segment == *s).map(|r| r.team.as_str()).collect::<BTreeSet<_>>().is_superset(&measured)
            })
            .collect();
        let Some(last) = cand.last() else {
            return unmeasured(info, "mixed session: no uniform segment every measured team ran");
        };
        window = vec![(*last).clone()];
    }
    if info.class == "unknown" {
        return unmeasured(info, "segment conditions unknown");
    }
    info.window = Some(window.clone());
    let w: Vec<&ValidTime> = ok.iter().copied().filter(|r| window.contains(&r.segment)).collect();
    let best = quickest(&w, |r| r.team.clone());
    let tmin = best.values().map(|r| r.time_ms.unwrap()).fold(f64::INFINITY, f64::min);
    let mut rows: Vec<TeamRow> = best
        .iter()
        .map(|(t, r)| {
            let tm = r.time_ms.unwrap();
            TeamRow {
                team: t.clone(),
                p_gap_pct: Some((tm / tmin - 1.0) * 100.0),
                p_gap_s: Some((tm - tmin) / 1000.0),
                p_time_ms: Some(tm),
                p_driver: Some(r.driver.clone()),
                p_segment: Some(r.segment.clone()),
                ..Default::default()
            }
        })
        .collect();
    for t in &teams_all {
        if !best.contains_key(t) {
            let inw = if window != segs { format!(" in [{}]", window.iter().map(|s| format!("'{s}'")).collect::<Vec<_>>().join(", ")) } else { String::new() };
            rows.push(TeamRow { team: t.clone(), unmeasured: Some(format!("no valid lap from either driver{inw}")), ..Default::default() });
        }
    }
    // S: segment-adjusted pace
    let per = quickest(&w, |r| (r.team.clone(), segment_order(&r.segment), r.segment.clone()));
    let mut wsegs: Vec<String> = per.keys().map(|k| k.2.clone()).collect::<BTreeSet<_>>().into_iter().collect();
    wsegs.sort_by_key(|s| segment_order(s));
    let teams_in = |s: &str| -> BTreeSet<&str> { per.keys().filter(|k| k.2 == s).map(|k| k.0.as_str()).collect() };
    info.links = wsegs.windows(2).map(|p| (format!("{}-{}", p[0], p[1]), teams_in(&p[0]).intersection(&teams_in(&p[1])).count())).collect();
    let s_gaps: HashMap<String, f64> = if wsegs.len() == 1 {
        info.s_status = Some("single segment (S = P)".into());
        rows.iter().filter_map(|r| r.p_gap_pct.map(|g| (r.team.clone(), g))).collect()
    } else if info.links.iter().any(|(_, n)| *n < MIN_LINK) {
        info.s_status = Some(format!("unavailable: a segment link has fewer than {MIN_LINK} teams"));
        HashMap::new()
    } else {
        info.s_status = Some("fitted".into());
        let tl: Vec<&str> = per.keys().map(|k| k.0.as_str()).collect::<BTreeSet<_>>().into_iter().collect();
        let ti: HashMap<&str, usize> = tl.iter().enumerate().map(|(i, t)| (*t, i)).collect();
        let si: HashMap<&str, usize> = wsegs.iter().enumerate().map(|(i, s)| (s.as_str(), i)).collect();
        let (n, p) = (per.len(), tl.len() + wsegs.len() - 1);
        let mut x = DMatrix::<f64>::zeros(n, p);
        let mut y = DVector::<f64>::zeros(n);
        for (k, (key, r)) in per.iter().enumerate() {
            x[(k, ti[key.0.as_str()])] = 1.0;
            let s = si[key.2.as_str()];
            if s > 0 {
                x[(k, tl.len() + s - 1)] = 1.0;
            }
            y[k] = 100.0 * r.time_ms.unwrap().ln();
        }
        let beta = lsq::solve(&x, &y).beta;
        let min = (0..tl.len()).map(|i| beta[i]).fold(f64::INFINITY, f64::min);
        tl.iter().enumerate().map(|(i, t)| (t.to_string(), beta[i] - min)).collect()
    };
    for r in rows.iter_mut().filter(|r| r.p_gap_pct.is_some()) {
        r.s_gap_pct = s_gaps.get(&r.team).copied();
    }
    (info, rows)
}

fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len() as f64
}

/// Season tables of one measure ("P" with seconds, "S" percent-only) as of every event of the season.
pub fn season_tables(sessions: &[(SessionInfo, Vec<TeamRow>)], measure: &'static str) -> Vec<SeasonRow> {
    // counted rows: (event, team, gap %, gap s)
    let mut counted: Vec<(&str, &str, f64, Option<f64>)> = Vec::new();
    for (info, rows) in sessions {
        if info.class != "dry" {
            continue;
        }
        for r in rows.iter().filter(|r| r.p_gap_pct.is_some()) {
            let g = if measure == "P" { r.p_gap_pct } else { r.s_gap_pct };
            if let Some(g) = g {
                counted.push((&info.event, &r.team, g, if measure == "P" { r.p_gap_s } else { None }));
            }
        }
    }
    let events: BTreeSet<&str> = sessions.iter().map(|(i, _)| i.event.as_str()).collect();
    let mut out = Vec::new();
    for as_of in events {
        let d: Vec<&(&str, &str, f64, Option<f64>)> = counted.iter().filter(|c| c.0 <= as_of).collect();
        if d.is_empty() {
            continue;
        }
        let teams: BTreeSet<&str> = d.iter().map(|c| c.1).collect();
        let evs: BTreeSet<&str> = d.iter().map(|c| c.0).collect();
        let common: BTreeSet<&str> =
            evs.iter().copied().filter(|e| d.iter().filter(|c| c.0 == *e).map(|c| c.1).collect::<BTreeSet<_>>().is_superset(&teams)).collect();
        for (view, dd) in [("all events", d.clone()), ("common events", d.iter().copied().filter(|c| common.contains(c.0)).collect::<Vec<_>>())] {
            if dd.is_empty() {
                continue;
            }
            let mut by: BTreeMap<&str, (Vec<f64>, Vec<f64>)> = BTreeMap::new();
            for c in &dd {
                let e = by.entry(c.1).or_default();
                e.0.push(c.2);
                if let Some(s) = c.3 {
                    e.1.push(s);
                }
            }
            let n_ev = dd.iter().map(|c| c.0).collect::<BTreeSet<_>>().len();
            let mut rows: Vec<SeasonRow> = by
                .into_iter()
                .map(|(team, (mut p, mut s))| SeasonRow {
                    measure,
                    as_of: as_of.to_string(),
                    view,
                    team: team.to_string(),
                    events: p.len(),
                    mean_pct: mean(&p),
                    median_pct: crate::pace::median(&mut p),
                    mean_s: (measure == "P").then(|| mean(&s)),
                    median_s: (measure == "P").then(|| crate::pace::median(&mut s)),
                    rebased_mean_pct: 0.0,
                    rebased_median_pct: 0.0,
                    rebased_mean_s: None,
                    rebased_median_s: None,
                    events_in_view: n_ev,
                })
                .collect();
            let lo = |f: &dyn Fn(&SeasonRow) -> f64| rows.iter().map(f).fold(f64::INFINITY, f64::min);
            let (a, b) = (lo(&|r| r.mean_pct), lo(&|r| r.median_pct));
            let (c, e) = (lo(&|r| r.mean_s.unwrap_or(f64::NAN)), lo(&|r| r.median_s.unwrap_or(f64::NAN)));
            for r in rows.iter_mut() {
                r.rebased_mean_pct = r.mean_pct - a;
                r.rebased_median_pct = r.median_pct - b;
                if measure == "P" {
                    r.rebased_mean_s = r.mean_s.map(|v| v - c);
                    r.rebased_median_s = r.median_s.map(|v| v - e);
                }
            }
            out.extend(rows);
        }
    }
    out
}

/// Segment conditions: (event, session, segment) -> (condition, uniform).
pub type Conditions = HashMap<(String, String, String), (String, Option<bool>)>;

/// One season's stored teammate qualifying inputs.
pub struct SeasonInputs {
    pub valid: Vec<ValidTime>,
    pub cond: Conditions,
    /// (event, session) -> archive session id (2018 on).
    pub session_ids: HashMap<(String, String), String>,
}

/// The season's stored valid times (teams mapped), segment conditions and archive session ids, from one teammates.qualifying
/// output.
pub fn season_inputs<C: GenericClient>(c: &mut C, aliases: &Aliases, b6_output: i64) -> Result<SeasonInputs> {
    let mut v = Vec::new();
    for r in c.query(
        "select event_key, session, segment, driver_id, team_source_id, team_id_kind, time_ms, compound from analysis.qualifying_valid_times
         where output_id = $1 order by event_key, session, segment, driver_id",
        &[&b6_output],
    )? {
        let (event, src, kind): (String, String, String) = (r.get(0), r.get(4), r.get(5));
        let team = if kind == "f1db" { aliases.map_or_season(&src, &event)? } else { src };
        v.push(ValidTime { event, session: r.get(1), segment: r.get(2), driver: r.get(3), team, time_ms: r.get(6), compound: r.get(7) });
    }
    let (mut cond, mut session_ids) = (HashMap::new(), HashMap::new());
    for r in c.query("select event_key, session, segment, condition, uniform, session_id from analysis.qualifying_segment_conditions
                      where output_id = $1", &[&b6_output])? {
        let (e, s): (String, String) = (r.get(0), r.get(1));
        if let Some(id) = r.get::<_, Option<String>>(5) {
            session_ids.insert((e.clone(), s.clone()), id);
        }
        cond.insert((e, s, r.get(2)), (r.get(3), r.get(4)));
    }
    Ok(SeasonInputs { valid: v, cond, session_ids })
}

/// What one session's figures used: its valid times (teams mapped), its segment conditions and the algorithm version.
pub fn session_hash(valid: &[ValidTime], cond: &Conditions, event: &str, session: &str, version: i32) -> String {
    let mut h = crate::pipeline::fingerprint::InputHash::new(&format!("pace.team_qualifying/v{version}"));
    h.text(event).text(session);
    let mut rows: Vec<&ValidTime> = valid.iter().filter(|r| r.event == event && r.session == session).collect();
    rows.sort_by(|a, b| (&a.segment, &a.driver).cmp(&(&b.segment, &b.driver)));
    for r in rows {
        h.text(&r.segment).text(&r.driver).text(&r.team).opt(r.time_ms).text(r.compound.as_deref().unwrap_or("-"));
    }
    let mut cs: Vec<(&String, &(String, Option<bool>))> = cond.iter().filter(|(k, _)| k.0 == event && k.1 == session).map(|(k, v)| (&k.2, v)).collect();
    cs.sort();
    for (seg, (c, u)) in cs {
        h.text(seg).text(c).text(&format!("{u:?}"));
    }
    h.finish()
}

/// Every session of a season, in (event, session) order.
pub fn season(v: &[ValidTime], cond: &Conditions) -> Vec<(SessionInfo, Vec<TeamRow>)> {
    let mut by: BTreeMap<(&str, &str), Vec<ValidTime>> = BTreeMap::new();
    for r in v {
        if crate::pipeline::is_sealed(&r.event) {
            continue;
        }
        by.entry((&r.event, &r.session)).or_default().push(r.clone());
    }
    by.values().map(|rows| measure(rows, cond)).collect()
}

// ---------- pipeline output: `pace.team_qualifying`, one target per season ----------
pub struct TeamQualifyingPace {
    up: OnceCell<HashMap<String, String>>,
}

impl TeamQualifyingPace {
    pub fn new() -> Self {
        TeamQualifyingPace { up: OnceCell::new() }
    }

    fn upstream(&self, data: &DataVersions) -> Result<&HashMap<String, String>> {
        if self.up.get().is_none() {
            let p = TeammatesQualifying::new();
            let m = p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect();
            let _ = self.up.set(m);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for TeamQualifyingPace {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeamQualifyingPace {
    fn kind(&self) -> &'static str {
        "pace.team_qualifying"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: records each session's input hash (figures unchanged)
        // 3: an unmeasured session keeps a row per entered team with the session's reason (figures unchanged)
        3
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let archive = Archive::locate(Some(data.root()))?;
        let aliases = sha256(&std::fs::read(history_dir(&archive).join(ALIASES))?);
        let mut out = Vec::new();
        for (season, fp) in self.upstream(data)? {
            let mut inputs = Inputs::new();
            inputs.insert(format!("teammates.qualifying/{season}"), fp.clone());
            inputs.insert("f1data/history/team-aliases".into(), aliases.clone());
            out.push(Target { scope_key: season.clone(), as_of_event: String::new(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, output_id: i64) -> Result<()> {
        let archive = Archive::locate(Some(data.root()))?;
        let season = &target.scope_key;
        let fp = target.inputs.get(&format!("teammates.qualifying/{season}")).context("target without its teammates.qualifying input")?;
        let b6: i64 = tx
            .query_opt("select id from analysis.outputs where kind = 'teammates.qualifying' and scope_key = $1 and fingerprint = $2
                        order by id desc limit 1", &[season, fp])?
            .with_context(|| format!("no teammates.qualifying output for {season} with the fingerprint this target declares"))?
            .get(0);
        let aliases = Aliases::load(&archive)?;
        let inp = season_inputs(tx, &aliases, b6)?;
        let sessions = self::season(&inp.valid, &inp.cond);
        for (i, _) in &sessions {
            let h = session_hash(&inp.valid, &inp.cond, &i.event, &i.session, self.algorithm_version());
            crate::pipeline::fingerprint::record_input(tx, output_id, self.kind(), &i.event, &i.session, &h)?;
        }
        write(tx, output_id, &sessions)
    }
}

fn write(tx: &mut Transaction, output_id: i64, sessions: &[(SessionInfo, Vec<TeamRow>)]) -> Result<()> {
    for (i, rows) in sessions {
        let season: i32 = i.event[..4].parse()?;
        let round: i32 = i.event[5..].parse()?;
        let links = i.links.iter().map(|(k, n)| format!("{k}:{n}")).collect::<Vec<_>>().join(",");
        let window = i.window.as_ref().map(|w| w.join(","));
        tx.execute(
            "insert into analysis.team_quali_sessions (output_id, event_key, season, round, session, segments, entered_teams, class, comparison_window,
                 unmeasured, segment_links, s_status) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            &[&output_id, &i.event, &season, &round, &i.session, &i.segments.join(","), &(i.entered_teams as i32), &i.class, &window,
              &i.unmeasured, &(!links.is_empty()).then_some(links), &i.s_status],
        )?;
        let era = if season >= 2018 { MODERN } else { HISTORICAL };
        for r in rows {
            let counted = i.class == "dry" && r.p_gap_pct.is_some();
            tx.execute(
                "insert into analysis.team_quali_pace (output_id, event_key, season, round, session, team_id, class, comparison_window, era, counted,
                     unmeasured, p_gap_pct, p_gap_s, p_time_ms, p_driver_id, p_segment, s_gap_pct)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",
                &[&output_id, &i.event, &season, &round, &i.session, &r.team, &i.class, &window, &era, &counted, &r.unmeasured, &r.p_gap_pct,
                  &r.p_gap_s, &r.p_time_ms, &r.p_driver, &r.p_segment, &r.s_gap_pct],
            )?;
        }
    }
    let Some(season) = sessions.first().map(|(i, _)| i.event[..4].parse::<i32>()).transpose()? else { return Ok(()) };
    for m in ["P", "S"] {
        for r in season_tables(sessions, m) {
            tx.execute(
                "insert into analysis.team_quali_season (output_id, season, measure, as_of_event, view, team_id, events, mean_pct, median_pct, mean_s,
                     median_s, rebased_mean_pct, rebased_median_pct, rebased_mean_s, rebased_median_s, events_in_view)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
                &[&output_id, &season, &r.measure, &r.as_of, &r.view, &r.team, &(r.events as i32), &r.mean_pct, &r.median_pct, &r.mean_s,
                  &r.median_s, &r.rebased_mean_pct, &r.rebased_median_pct, &r.rebased_mean_s, &r.rebased_median_s, &(r.events_in_view as i32)],
            )?;
        }
    }
    Ok(())
}

// ---------- parity check against the research reference ----------
/// Every season of the current teammates.qualifying outputs, written as e15-style CSVs (sessions, team rows, season tables).
pub fn check(archive: &Archive, client: &mut postgres::Client, out: &std::path::Path) -> Result<usize> {
    use std::fmt::Write as _;
    std::fs::create_dir_all(out)?;
    let aliases = Aliases::load(archive)?;
    let f = |v: Option<f64>| v.map(|x| format!("{x:.17e}")).unwrap_or_default();
    let o = |v: &Option<String>| v.clone().unwrap_or_default();
    let mut info_csv = String::from("event,session,segments,entered_teams,cls,window,unmeasured,links,S\n");
    let mut ev_csv = String::from("event,session,team,cls,window,counted,unmeasured,P_gap_pct,P_gap_s,P_time_ms,P_driver,P_segment,S_gap_pct\n");
    let mut se_csv = String::from("measure,season,as_of,view,team,events,mean_pct,median_pct,mean_s,median_s,rebased_mean_pct,rebased_median_pct,rebased_mean_s,rebased_median_s,events_in_view\n");
    let outputs = client.query("select id, scope_key from analysis.outputs where kind = 'teammates.qualifying' and current order by scope_key", &[])?;
    for r in &outputs {
        let (id, season): (i64, String) = (r.get(0), r.get(1));
        let inp = season_inputs(client, &aliases, id)?;
        let sessions = self::season(&inp.valid, &inp.cond);
        for (i, rows) in &sessions {
            let window = i.window.as_ref().map(|w| w.join(",")).unwrap_or_default();
            let links = i.links.iter().map(|(k, n)| format!("{k}:{n}")).collect::<Vec<_>>().join(";");
            let _ = writeln!(info_csv, "{},{},{},{},{},{},\"{}\",{},{}", i.event, i.session, i.segments.join(";"), i.entered_teams, i.class,
                             window.replace(',', ";"), o(&i.unmeasured), links, o(&i.s_status));
            for t in rows {
                let _ = writeln!(ev_csv, "{},{},{},{},{},{},\"{}\",{},{},{},{},{},{}", i.event, i.session, t.team, i.class, window.replace(',', ";"),
                                 i.class == "dry" && t.p_gap_pct.is_some(), o(&t.unmeasured), f(t.p_gap_pct), f(t.p_gap_s), f(t.p_time_ms),
                                 o(&t.p_driver), o(&t.p_segment), f(t.s_gap_pct));
            }
        }
        for m in ["P", "S"] {
            for t in season_tables(&sessions, m) {
                let _ = writeln!(se_csv, "{m},{season},{},{},{},{},{},{},{},{},{},{},{},{},{}", t.as_of, t.view, t.team, t.events, f(Some(t.mean_pct)),
                                 f(Some(t.median_pct)), f(t.mean_s), f(t.median_s), f(Some(t.rebased_mean_pct)), f(Some(t.rebased_median_pct)),
                                 f(t.rebased_mean_s), f(t.rebased_median_s), t.events_in_view);
            }
        }
    }
    std::fs::write(out.join("sessions.csv"), info_csv)?;
    std::fs::write(out.join("events.csv"), ev_csv)?;
    std::fs::write(out.join("season.csv"), se_csv)?;
    Ok(outputs.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vt(seg: &str, d: &str, team: &str, t: Option<f64>) -> ValidTime {
        ValidTime { event: "2020-01".into(), session: "qualifying".into(), segment: seg.into(), driver: d.into(), team: team.into(), time_ms: t, compound: None }
    }

    #[test]
    fn mixed_session_uses_the_latest_uniform_segment_every_team_ran() {
        let v = vec![vt("Q1", "a", "x", Some(80000.0)), vt("Q1", "b", "y", Some(80400.0)), vt("Q2", "a", "x", Some(79000.0)),
                     vt("Q2", "b", "y", Some(79500.0)), vt("Q3", "a", "x", Some(85000.0))];
        let mut cond = HashMap::new();
        for (s, c, u) in [("Q1", "dry", true), ("Q2", "wet or mixed", true), ("Q3", "wet or mixed", true)] {
            cond.insert(("2020-01".to_string(), "qualifying".to_string(), s.to_string()), (c.to_string(), Some(u)));
        }
        let (i, rows) = measure(&v, &cond);
        assert_eq!(i.class, "mixed");
        assert_eq!(i.window, Some(vec!["Q2".to_string()]));
        assert_eq!(i.s_status.as_deref(), Some("single segment (S = P)"));
        let y = rows.iter().find(|r| r.team == "y").unwrap();
        assert!((y.p_gap_pct.unwrap() - (79500.0 / 79000.0 - 1.0) * 100.0).abs() < 1e-12);
        assert_eq!(y.s_gap_pct, y.p_gap_pct);
    }

    #[test]
    fn unknown_conditions_leave_the_session_unmeasured() {
        let v = vec![vt("Q", "a", "x", Some(80000.0))];
        let (i, rows) = measure(&v, &HashMap::new());
        assert_eq!((i.class.as_str(), i.unmeasured.as_deref()), ("unknown", Some("segment conditions unknown")));
        // the entered team keeps a row that carries the session's reason, and no figure
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].unmeasured.as_deref(), rows[0].p_gap_pct), (Some("segment conditions unknown"), None));
    }
}
