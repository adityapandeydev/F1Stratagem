//! Qualifying teammate gaps 1996-2026 (sealed rounds never read), with every segment's condition and every driver's time
//! and its validity. Per event and team with two timed drivers: the gap in the furthest comparable session or segment both
//! drivers set a valid time in, preferring a dry one (1996-2005: the comparable session; 2006-2009: Q2, else Q1, never Q3,
//! which ran on race fuel; 2010 on: Q3, Q2 or Q1). Gap % = (driver_b - driver_a) / driver_a x 100, drivers in id order.
//!
//! Times: 1996-2017 from the F1DB table (comparable rows); 2018 on from the results source's qualifying table, each time
//! matched to an undeleted lap of its own segment (segment boundaries from the archived session status); events the
//! results source has no times for take the F1DB table's. A time more than 5 % slower than the standard median of its
//! segment is not a competitive lap. Conditions: 1996-2017 the reviewed labels (f1data config/history); 2018 on wet or
//! mixed when any lap of the segment ran on intermediate or wet tyres.

use crate::archive::Archive;
use crate::table::Table;
use anyhow::{bail, Context, Result};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

const MAX_OVER_MEDIAN: f64 = 1.05;
/// Seconds after a segment's chequered flag in which a lap already under way still belongs to it.
const GRACE_NS: i64 = 180_000_000_000;
const WET: [&str; 2] = ["INTERMEDIATE", "WET"];

#[derive(Debug, Clone)]
pub struct Gap {
    pub event: String,
    pub season: i64,
    pub team: String,
    pub driver_a: String,
    pub driver_b: String,
    pub session: String,
    pub segment: String,
    pub time_a_ms: f64,
    pub time_b_ms: f64,
    pub gap_pct: f64,
    pub condition: String,
    pub rejected: String,
    pub source: String,
}

#[derive(Debug, Clone)]
pub struct SegmentCondition {
    pub event: String,
    pub session: String,
    pub segment: String,
    pub session_id: Option<String>,
    pub condition: String,
    /// Every lap of the segment on one tyre class (2018 on); None when it cannot be established.
    pub uniform: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct ValidTime {
    pub event: String,
    pub session: String,
    pub segment: String,
    pub driver_id: String,
    pub team_source_id: String,
    pub team_id_kind: String,
    pub time_ms: Option<f64>,
    pub reason: String,
    pub source: String,
    pub compound: Option<String>,
}

#[derive(Debug, Default)]
pub struct Output {
    pub gaps: Vec<Gap>,
    pub conditions: Vec<SegmentCondition>,
    pub valid: Vec<ValidTime>,
}

/// The f1data package's curated history folder (repository layout; F1DATA_HISTORY overrides).
pub fn history_dir(archive: &Archive) -> PathBuf {
    if let Ok(p) = std::env::var("F1DATA_HISTORY") {
        return PathBuf::from(p);
    }
    archive.root().parent().unwrap_or(Path::new(".")).join("packages/f1data/src/f1data/config/history")
}

/// Minimal CSV reader for the curated config files (quoted fields allowed).
pub fn read_csv(path: &Path) -> Result<Vec<BTreeMap<String, String>>> {
    let text = std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    let mut rows = parse_csv(&text).into_iter();
    let Some(header) = rows.next() else { return Ok(Vec::new()) };
    Ok(rows.filter(|r| !(r.len() == 1 && r[0].is_empty()))
        .map(|r| header.iter().cloned().zip(r.into_iter().chain(std::iter::repeat(String::new()))).collect())
        .collect())
}

fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut field, mut quoted) = (Vec::new(), Vec::new(), String::new(), false);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match (c, quoted) {
            ('"', true) if chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            ('"', _) => quoted = !quoted,
            (',', false) => row.push(std::mem::take(&mut field)),
            ('\r', false) => {}
            ('\n', false) => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            _ => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// "m:ss.sss" (or "ss.sss") to milliseconds, as the research parsed it.
fn ms(t: &Option<String>) -> Option<f64> {
    let t = t.as_deref().filter(|s| !s.is_empty())?;
    let mut total = 0.0f64;
    for part in t.split(':') {
        total = total * 60.0 + part.parse::<f64>().ok()?;
    }
    Some((total * 1000.0).round())
}

/// driver -> (time or None, reason) for one segment: no time, not competitive (more than 5 % over the standard median of
/// the segment's times), else valid.
fn valid_times(times: &[(String, Option<f64>)]) -> BTreeMap<String, (Option<f64>, String)> {
    let mut by_driver: Vec<(String, Option<f64>)> = Vec::new();
    for (d, t) in times {
        match by_driver.iter_mut().find(|(x, _)| x == d) {
            Some(e) => e.1 = *t,
            None => by_driver.push((d.clone(), *t)),
        }
    }
    let mut vals: Vec<f64> = by_driver.iter().filter_map(|(_, t)| t.filter(|v| *v != 0.0)).collect();
    vals.sort_by(|a, b| a.total_cmp(b));
    let n = vals.len();
    let med = (n > 0).then(|| if n % 2 == 1 { vals[n / 2] } else { (vals[n / 2 - 1] + vals[n / 2]) / 2.0 });
    by_driver
        .into_iter()
        .map(|(d, t)| {
            let v = match (t.filter(|v| *v != 0.0), med) {
                (None, _) => (None, "no time".to_string()),
                (Some(t), Some(m)) if m != 0.0 && t > MAX_OVER_MEDIAN * m => {
                    (None, format!("not a competitive lap: {:.1} % over the segment median", t / m * 100.0 - 100.0))
                }
                (Some(t), _) => (Some(t), String::new()),
            };
            (d, v)
        })
        .collect()
}

/// The latest segment where both drivers have valid times and the segment is dry; otherwise the latest valid shared
/// segment whatever its condition. Returns (segment, a, b, condition, rejected notes).
fn pick(
    drivers: &[String; 2],
    segs: &[(String, BTreeMap<String, (Option<f64>, String)>)],
    condition_of: &dyn Fn(&str) -> String,
) -> Option<(String, f64, f64, String, String)> {
    let (mut notes, mut fallback): (Vec<String>, Option<(String, f64, f64, String)>) = (Vec::new(), None);
    let none = (None, "no time".to_string());
    for (seg, valid) in segs {
        let (a, ra) = valid.get(&drivers[0]).unwrap_or(&none).clone();
        let (b, rb) = valid.get(&drivers[1]).unwrap_or(&none).clone();
        for (d, why) in [(&drivers[0], &ra), (&drivers[1], &rb)] {
            if !why.is_empty() && why != "no time" {
                notes.push(format!("{seg} {d}: {why}"));
            }
        }
        let (Some(a), Some(b)) = (a, b) else { continue };
        let c = condition_of(seg);
        if c == "dry" {
            return Some((seg.clone(), a, b, c, notes.join("; ")));
        }
        if fallback.is_none() {
            fallback = Some((seg.clone(), a, b, c.clone()));
        }
        notes.push(format!("{seg}: {c}, not used for the dry fit"));
    }
    fallback.map(|(s, a, b, c)| (s, a, b, c, notes.join("; ")))
}

struct QualLap {
    time: Option<i64>,
    number: String,
    ms: Option<f64>,
    compound: Option<String>,
    deleted: bool,
    segment: Option<String>,
}

/// Segments from the archived session status, as recorded; only when that does not give three segments the participants
/// decide (a group split where the field shrinks to the next round's qualifiers - a segment ended by a red flag and not
/// resumed; adjacent groups with the same participants merged - an extra Finished). Returns false when three segments
/// cannot be established (every lap then has no segment).
fn assign_hybrid(laps: &mut [QualLap], status: &[(Option<i64>, String)], q2: &BTreeSet<String>, q3: &BTreeSet<String>) -> bool {
    let (mut per, mut groups, mut cur, mut start): (Vec<(i64, i64)>, Vec<Vec<usize>>, Vec<usize>, Option<i64>) =
        (Vec::new(), Vec::new(), Vec::new(), None);
    for (t, s) in status {
        let Some(t) = *t else { continue };
        if s == "Started" && start.is_none() {
            start = Some(t);
        } else if (s == "Aborted" || s == "Finished") && start.is_some() {
            per.push((start.take().unwrap(), t));
            cur.push(per.len() - 1);
            if s == "Finished" {
                groups.push(std::mem::take(&mut cur));
            }
        }
    }
    if !cur.is_empty() {
        groups.push(cur);
    }
    let level = |idx: usize, laps: &[QualLap]| -> Option<u8> {
        let (a, b) = per[idx];
        let ran: BTreeSet<&str> =
            laps.iter().filter(|l| l.time.is_some_and(|t| t >= a && t <= b + GRACE_NS)).map(|l| l.number.as_str()).collect();
        if ran.is_empty() {
            return None;
        }
        Some(if ran.iter().all(|n| q3.contains(*n)) { 3 } else if ran.iter().all(|n| q2.contains(*n)) { 2 } else { 1 })
    };
    if groups.len() < 3 {
        let mut new = Vec::new();
        for g in &groups {
            let (mut part, mut last): (Vec<usize>, Option<u8>) = (Vec::new(), None);
            for &i in g {
                let lv = level(i, laps);
                if !part.is_empty() && lv.is_some() && last.is_some() && lv > last {
                    new.push(std::mem::take(&mut part));
                }
                part.push(i);
                if lv.is_some() {
                    last = lv;
                }
            }
            new.push(part);
        }
        groups = new;
    }
    if groups.len() > 3 {
        let mut merged = vec![groups[0].clone()];
        for g in &groups[1..] {
            let lv_prev = merged.last().unwrap().iter().map(|&i| level(i, laps).unwrap_or(0)).max().unwrap_or(0);
            let lv = g.iter().map(|&i| level(i, laps).unwrap_or(0)).max().unwrap_or(0);
            if lv == lv_prev {
                merged.last_mut().unwrap().extend(g.iter().copied());
            } else {
                merged.push(g.clone());
            }
        }
        groups = merged;
    }
    if groups.len() != 3 {
        return false;
    }
    let windows: Vec<Vec<(i64, i64)>> = groups.iter().map(|g| g.iter().map(|&i| per[i]).collect()).collect();
    for l in laps.iter_mut() {
        l.segment = l.time.and_then(|t| {
            windows.iter().position(|w| w.iter().any(|&(a, b)| a <= t && t <= b + GRACE_NS)).map(|k| format!("Q{}", k + 1))
        });
    }
    true
}

/// Each lap's part of qualifying (Q1, Q2, Q3), in the order of the session's laps table: segments from the archived
/// session status, who reached Q2 and Q3 from the session's own classification. None when three parts cannot be
/// established. `normalized` is the session's normalized folder.
pub fn lap_segments(normalized: &Path) -> Result<Option<Vec<Option<String>>>> {
    let (laps, status, results) = (normalized.join("laps.parquet"), normalized.join("session_status.parquet"), normalized.join("results.parquet"));
    if !(laps.is_file() && status.is_file() && results.is_file()) {
        return Ok(None);
    }
    let lt = Table::read(&laps)?;
    let (t, num, lap, comp, del) = (lt.i64s("Time")?, lt.strings("DriverNumber")?, lt.i64s("LapTime")?, lt.strings("Compound")?, lt.bools("Deleted")?);
    let mut l: Vec<QualLap> = (0..lt.len())
        .map(|i| QualLap {
            time: t[i],
            number: num[i].clone().unwrap_or_default(),
            ms: lap[i].map(|ns| (ns as f64 / 1e9 * 1000.0).round()),
            compound: comp[i].clone(),
            deleted: del[i].unwrap_or(false),
            segment: None,
        })
        .collect();
    let st = Table::read(&status)?;
    let status: Vec<(Option<i64>, String)> =
        st.i64s("Time")?.into_iter().zip(st.strings("Status")?.into_iter().map(|s| s.unwrap_or_default())).collect();
    let rt = Table::read(&results)?;
    let (rn, pos, q2t, q3t) = (rt.strings("DriverNumber")?, rt.f64s("Position")?, rt.i64s("Q2")?, rt.i64s("Q3")?);
    let n = rt.len() as f64;
    let cut = if n >= 22.0 { 16.0 } else { n - 5.0 };
    let (mut q2, mut q3) = (BTreeSet::new(), BTreeSet::new());
    for i in 0..rt.len() {
        let Some(d) = rn[i].clone() else { continue };
        if q2t[i].is_some_and(|v| v > 0) || pos[i].is_some_and(|p| p <= cut) {
            q2.insert(d.clone());
        }
        if q3t[i].is_some_and(|v| v > 0) || pos[i].is_some_and(|p| p <= 10.0) {
            q3.insert(d);
        }
    }
    if !assign_hybrid(&mut l, &status, &q2, &q3) {
        return Ok(None);
    }
    Ok(Some(l.into_iter().map(|x| x.segment).collect()))
}

struct Entry {
    driver: String,
    number: String,
    team: String,
    q: [Option<String>; 3],
    q_ms: [Option<f64>; 3],
    position: Option<f64>,
}

fn sealed(event: &str) -> bool {
    crate::pipeline::is_sealed(event)
}

pub fn compute(archive: &Archive) -> Result<Output> {
    let root = archive.root();
    let mut out = Output::default();

    // ---------- 1996-2017: the F1DB table, conditions from the curated config ----------
    let cfg = read_csv(&history_dir(archive).join("qualifying-conditions-1996-2017.csv"))?;
    let mut cond_by_seg: HashMap<(String, String), String> = HashMap::new();
    for r in &cfg {
        let key = (r["event"].clone(), r["segment"].clone());
        if cond_by_seg.insert(key.clone(), r["condition"].clone()).is_some() {
            bail!("qualifying conditions: (event, segment) {key:?} is not unique");
        }
        out.conditions.push(SegmentCondition {
            event: r["event"].clone(),
            session: r["session"].clone(),
            segment: r["segment"].clone(),
            session_id: None,
            condition: r["condition"].clone(),
            uniform: None,
        });
    }
    let f1 = Table::read(&root.join("external/f1db/tables/qualifying_times.parquet"))?;
    let (season, event, session, segment, driver, constructor, time_ms, comparable, car_number) = (
        f1.i64s("season")?,
        f1.strings("event_key")?,
        f1.strings("session")?,
        f1.strings("segment")?,
        f1.strings("driver_id")?,
        f1.strings("constructor_id")?,
        f1.f64s("time_ms")?,
        f1.bools("comparable")?,
        f1.strings("car_number")?,
    );
    let old: Vec<usize> = (0..f1.len())
        .filter(|&i| season[i].is_some_and(|s| s <= 2017) && comparable[i] == Some(true) && driver[i].is_some())
        .filter(|&i| event[i].as_deref().is_some_and(|e| !sealed(e)))
        .collect();
    // valid times per (event, segment), in first-seen order
    let mut seg_rows: BTreeMap<(String, String), Vec<usize>> = BTreeMap::new();
    for &i in &old {
        seg_rows.entry((event[i].clone().unwrap(), segment[i].clone().unwrap_or_default())).or_default().push(i);
    }
    let mut seg_valid: HashMap<(String, String), BTreeMap<String, (Option<f64>, String)>> = HashMap::new();
    for ((ev, sg), idx) in &seg_rows {
        let times: Vec<(String, Option<f64>)> = idx.iter().map(|&i| (driver[i].clone().unwrap(), time_ms[i])).collect();
        let valid = valid_times(&times);
        let first_session = session[idx[0]].clone().unwrap_or_default();
        let team_of: HashMap<String, String> =
            idx.iter().map(|&i| (driver[i].clone().unwrap(), constructor[i].clone().unwrap_or_default())).collect();
        for (d, (t, why)) in &valid {
            out.valid.push(ValidTime {
                event: ev.clone(),
                session: first_session.clone(),
                segment: sg.clone(),
                driver_id: d.clone(),
                team_source_id: team_of[d].clone(),
                team_id_kind: "f1db".into(),
                time_ms: *t,
                reason: why.clone(),
                source: "f1db".into(),
                compound: None,
            });
        }
        seg_valid.insert((ev.clone(), sg.clone()), valid);
    }
    let mut team_rows: BTreeMap<(String, String), Vec<usize>> = BTreeMap::new();
    for &i in &old {
        team_rows.entry((event[i].clone().unwrap(), constructor[i].clone().unwrap_or_default())).or_default().push(i);
    }
    for ((ev, team), idx) in &team_rows {
        let drivers: BTreeSet<String> = idx.iter().map(|&i| driver[i].clone().unwrap()).collect();
        if drivers.len() != 2 {
            continue;
        }
        let drivers: [String; 2] = {
            let v: Vec<String> = drivers.into_iter().collect();
            [v[0].clone(), v[1].clone()]
        };
        let s: i64 = ev[..4].parse()?;
        let order: &[&str] = if s >= 2010 { &["Q3", "Q2", "Q1", "Q"] } else { &["Q2", "Q1", "Q"] };
        let segs: Vec<(String, BTreeMap<String, (Option<f64>, String)>)> = order
            .iter()
            .filter_map(|sg| seg_valid.get(&(ev.clone(), sg.to_string())).map(|v| (sg.to_string(), v.clone())))
            .collect();
        let cond = |sg: &str| cond_by_seg.get(&(ev.clone(), sg.to_string())).cloned().unwrap_or_else(|| "uncertain".into());
        if let Some((sg, a, b, c, notes)) = pick(&drivers, &segs, &cond) {
            let sess = idx.iter().find(|&&i| segment[i].as_deref() == Some(sg.as_str())).and_then(|&i| session[i].clone()).unwrap_or_default();
            out.gaps.push(Gap {
                event: ev.clone(),
                season: s,
                team: team.clone(),
                driver_a: drivers[0].clone(),
                driver_b: drivers[1].clone(),
                session: sess,
                segment: sg,
                time_a_ms: a,
                time_b_ms: b,
                gap_pct: (b - a) / a * 100.0,
                condition: c,
                rejected: notes,
                source: "f1db".into(),
            });
        }
    }

    // ---------- 2018 on: results source + archived laps ----------
    let jq = Table::read(&root.join("external/jolpica/tables/qualifying.parquet"))?;
    let (js, jr, jd, jn, jc, jpos) = (
        jq.i64s("season")?,
        jq.i64s("round")?,
        jq.strings("Driver_driverId")?,
        jq.strings("number")?,
        jq.strings("Constructor_constructorId")?,
        jq.strings("position")?,
    );
    let (j1, j2, j3) = (jq.strings("Q1")?, jq.strings("Q2")?, jq.strings("Q3")?);
    let mut events: BTreeMap<String, Vec<Entry>> = BTreeMap::new();
    for i in 0..jq.len() {
        let (Some(s), Some(r)) = (js[i], jr[i]) else { continue };
        if s < 2018 {
            continue;
        }
        let ev = format!("{s}-{r:02}");
        if sealed(&ev) {
            continue;
        }
        let q = [j1[i].clone(), j2[i].clone(), j3[i].clone()];
        events.entry(ev).or_default().push(Entry {
            driver: jd[i].clone().unwrap_or_default(),
            number: jn[i].clone().unwrap_or_default(),
            team: jc[i].clone().unwrap_or_default(),
            q_ms: [ms(&q[0]), ms(&q[1]), ms(&q[2])],
            q,
            position: jpos[i].as_deref().and_then(|p| p.parse::<f64>().ok()),
        });
    }
    // events the results source lists without a single Q1 time take the F1DB table's times
    events.retain(|_, e| e.iter().any(|x| x.q[0].as_deref().is_some_and(|s| !s.is_empty())));
    let mut f1db_events: BTreeSet<String> = BTreeSet::new();
    let mut extra: BTreeMap<String, BTreeMap<(String, String, String), [Option<f64>; 3]>> = BTreeMap::new();
    for i in 0..f1.len() {
        let (Some(s), Some(ev), Some(d)) = (season[i], event[i].as_ref(), driver[i].as_ref()) else { continue };
        if s < 2018 || session[i].as_deref() != Some("qualifying") || events.contains_key(ev) || sealed(ev) {
            continue;
        }
        let k = match segment[i].as_deref() {
            Some("Q1") => 0,
            Some("Q2") => 1,
            Some("Q3") => 2,
            _ => continue,
        };
        let slot = extra.entry(ev.clone()).or_default()
            .entry((d.clone(), car_number[i].clone().unwrap_or_default(), constructor[i].clone().unwrap_or_default()))
            .or_insert([None, None, None]);
        if slot[k].is_none() {
            slot[k] = time_ms[i];
        }
    }
    for (ev, drivers) in extra {
        let mut rows: Vec<Entry> = drivers
            .into_iter()
            .filter(|(_, t)| t.iter().any(|x| x.is_some()))
            .map(|((d, num, team), t)| {
                let fmt = |v: Option<f64>| v.map(|v| { let v = v as i64; format!("{}:{:06.3}", v / 60000, (v % 60000) as f64 / 1000.0) });
                let q = [fmt(t[0]), fmt(t[1]), fmt(t[2])];
                Entry { driver: d, number: num, team, q_ms: [ms(&q[0]), ms(&q[1]), ms(&q[2])], q, position: None }
            })
            .collect();
        // position from the furthest segment reached, then the time in it
        let mut order: Vec<usize> = (0..rows.len()).collect();
        let key = |e: &Entry| {
            let k = 2 * e.q_ms[2].is_some() as i32 + e.q_ms[1].is_some() as i32;
            (-k, e.q_ms[2].or(e.q_ms[1]).or(e.q_ms[0]).unwrap_or(f64::INFINITY))
        };
        order.sort_by(|&a, &b| {
            let (ka, kb) = (key(&rows[a]), key(&rows[b]));
            ka.0.cmp(&kb.0).then(ka.1.total_cmp(&kb.1))
        });
        for (p, &i) in order.iter().enumerate() {
            rows[i].position = Some((p + 1) as f64);
        }
        f1db_events.insert(ev.clone());
        events.insert(ev, rows);
    }

    for (ev, ge) in &events {
        event_gaps(archive, ev, ge, f1db_events.contains(ev), &QUALIFYING, &mut out)?;
    }
    for e in out.gaps.iter().map(|g| &g.event).chain(out.conditions.iter().map(|c| &c.event)).chain(out.valid.iter().map(|v| &v.event)) {
        if sealed(e) {
            bail!("sealed round {e} reached the qualifying teammate gaps");
        }
    }
    Ok(out)
}

/// Which qualifying a set of segment times belongs to: the grand prix qualifying or the sprint's (2023 on).
struct Kind {
    session_type: &'static str,
    session: &'static str,
    /// prefix of the segment names: Q1-Q3 or SQ1-SQ3
    prefix: &'static str,
    source: &'static str,
}
const QUALIFYING: Kind = Kind { session_type: "Q", session: "qualifying", prefix: "", source: "results source" };
const SPRINT_QUALIFYING: Kind =
    Kind { session_type: "SQ", session: "sprint_qualifying", prefix: "S", source: "session classification" };

/// One event's segment times (2018 on): each time matched to an undeleted lap of its own segment, the segments' conditions,
/// and every two-driver team's gap in the furthest comparable segment.
fn event_gaps(archive: &Archive, ev: &str, ge: &[Entry], from_f1db: bool, kind: &Kind, out: &mut Output) -> Result<()> {
    let ev = &ev.to_string();
    let label = |seg: &str| format!("{}{seg}", kind.prefix);
    let source = if from_f1db { "f1db" } else { kind.source };
    let qsession = archive.session_of_type(ev, kind.session_type)?;
    let mut laps: Option<Vec<QualLap>> = None;
    let mut ok = false;
    if let Some(s) = &qsession {
        let base = archive.session_dir(&s.session_id).ok().map(|d| d.join("normalized"));
        if let Some(base) = base.filter(|b| b.join("laps.parquet").is_file() && b.join("session_status.parquet").is_file()) {
            let lt = Table::read(&base.join("laps.parquet"))?;
            let (t, num, lap, comp, del) =
                (lt.i64s("Time")?, lt.strings("DriverNumber")?, lt.i64s("LapTime")?, lt.strings("Compound")?, lt.bools("Deleted")?);
            let mut l: Vec<QualLap> = (0..lt.len())
                .map(|i| QualLap {
                    time: t[i],
                    number: num[i].clone().unwrap_or_default(),
                    ms: lap[i].map(|ns| (ns as f64 / 1e9 * 1000.0).round()),
                    compound: comp[i].clone(),
                    deleted: del[i].unwrap_or(false),
                    segment: None,
                })
                .collect();
            let st = Table::read(&base.join("session_status.parquet"))?;
            let status: Vec<(Option<i64>, String)> =
                st.i64s("Time")?.into_iter().zip(st.strings("Status")?.into_iter().map(|s| s.unwrap_or_default())).collect();
            // who reached Q2 / Q3: a time in it, or a qualifying position inside the cut
            let cut = if ge.len() >= 22 { 16.0 } else { ge.len() as f64 - 5.0 };
            let has = |s: &Option<String>| s.as_deref().is_some_and(|x| !x.is_empty());
            let q2: BTreeSet<String> =
                ge.iter().filter(|e| has(&e.q[1]) || e.position.is_some_and(|p| p <= cut)).map(|e| e.number.clone()).collect();
            let q3: BTreeSet<String> =
                ge.iter().filter(|e| has(&e.q[2]) || e.position.is_some_and(|p| p <= 10.0)).map(|e| e.number.clone()).collect();
            ok = assign_hybrid(&mut l, &status, &q2, &q3);
            laps = Some(l);
        }
    }
    let laps_ok = laps.as_ref().filter(|_| ok);
    let nums: HashMap<&str, &str> = ge.iter().map(|e| (e.driver.as_str(), e.number.as_str())).collect();
    let team_of: HashMap<&str, &str> = ge.iter().map(|e| (e.driver.as_str(), e.team.as_str())).collect();
    let mut segs = Vec::new();
    for (k, seg) in [(2usize, "Q3"), (1, "Q2"), (0, "Q1")] {
        let times: Vec<(String, Option<f64>)> = ge.iter().map(|e| (e.driver.clone(), e.q_ms[k])).collect();
        let mut valid = valid_times(&times);
        let mut compound_of: HashMap<String, Option<String>> = HashMap::new();
        for (d, v) in valid.iter_mut() {
            let Some(t) = v.0 else { continue };
            let Some(l) = laps_ok else {
                *v = (None, "segment boundaries unavailable in the archive".into());
                continue;
            };
            let num = nums.get(d.as_str()).copied().unwrap_or("");
            let hits: Vec<&QualLap> = l
                .iter()
                .filter(|x| x.number == num && x.segment.as_deref() == Some(seg) && x.ms.is_some_and(|m| (m - t).abs() <= 1.0))
                .collect();
            if hits.is_empty() {
                *v = (None, "no matching lap in this segment".into());
            } else if let Some(lap) = hits.iter().find(|lap| !lap.deleted) {
                compound_of.insert(d.clone(), lap.compound.clone());
            } else {
                *v = (None, "lap deleted".into());
            }
        }
        for (d, (t, why)) in &valid {
            out.valid.push(ValidTime {
                event: ev.clone(),
                session: kind.session.into(),
                segment: label(seg),
                driver_id: d.clone(),
                team_source_id: team_of.get(d.as_str()).copied().unwrap_or("").to_string(),
                team_id_kind: if from_f1db { "f1db" } else { "jolpica" }.into(),
                time_ms: *t,
                reason: why.clone(),
                source: source.into(),
                compound: compound_of.get(d).cloned().flatten(),
            });
        }
        segs.push((label(seg), valid));
    }
    let condition_of = |seg: &str| -> String {
        match laps_ok {
            None => "unknown".into(),
            Some(l) => {
                let wet = l.iter().any(|x| x.segment.as_deref() == Some(seg) && x.compound.as_deref().is_some_and(|c| WET.contains(&c)));
                if wet { "wet or mixed".into() } else { "dry".into() }
            }
        }
    };
    let condition_of_label = |l: &str| condition_of(l.strip_prefix(kind.prefix).unwrap_or(l));
    let uniform = |seg: &str| -> Option<bool> {
        let l = laps_ok?;
        let comps: Vec<&Option<String>> = l.iter().filter(|x| x.segment.as_deref() == Some(seg)).map(|x| &x.compound).collect();
        let known = |c: &Option<String>| {
            c.as_deref().is_some_and(|s| !["", "UNKNOWN", "TEST_UNKNOWN", "NAN", "NONE"].contains(&s.to_uppercase().as_str()))
        };
        if comps.is_empty() || !comps.iter().all(|c| known(c)) {
            return None;
        }
        let set: BTreeSet<&str> = comps.iter().map(|c| c.as_deref().unwrap()).collect();
        Some(set.iter().all(|c| WET.contains(c)) || !set.iter().any(|c| WET.contains(c)))
    };
    for seg in ["Q1", "Q2", "Q3"] {
        out.conditions.push(SegmentCondition {
            event: ev.clone(),
            session: kind.session.into(),
            segment: label(seg),
            session_id: qsession.as_ref().map(|s| s.session_id.clone()),
            condition: condition_of(seg),
            uniform: uniform(seg),
        });
    }
    let mut by_team: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for e in ge {
        by_team.entry(e.team.as_str()).or_default().insert(e.driver.as_str());
    }
    for (team, ds) in by_team {
        if ds.len() != 2 {
            continue;
        }
        let v: Vec<&str> = ds.into_iter().collect();
        let drivers = [v[0].to_string(), v[1].to_string()];
        if let Some((sg, a, b, c, notes)) = pick(&drivers, &segs, &condition_of_label) {
            out.gaps.push(Gap {
                event: ev.clone(),
                season: ev[..4].parse()?,
                team: team.to_string(),
                driver_a: drivers[0].clone(),
                driver_b: drivers[1].clone(),
                session: kind.session.into(),
                segment: sg,
                time_a_ms: a,
                time_b_ms: b,
                gap_pct: (b - a) / a * 100.0,
                condition: c,
                rejected: notes,
                source: source.into(),
            });
        }
    }
    Ok(())
}

// ---------- canonical export (parity format: sorted keys, 6 decimals, empty nulls, true/false) ----------
// ---------- pipeline output: `teammates.qualifying`, one target per season ----------
use crate::pipeline::fingerprint::{sha256, Inputs};
use crate::pipeline::versions::DataVersions;
use crate::pipeline::{Product, Stage, Target};

const F1DB_QUALIFYING: &str = "external/f1db/tables/qualifying_times.parquet";
const JOLPICA_QUALIFYING: &str = "external/jolpica/tables/qualifying.parquet";
const SESSIONS: &str = "reference/sessions.parquet";
const JOLPICA_RESULTS: &str = "external/jolpica/tables/results.parquet";

pub struct TeammatesQualifying {
    out: crate::threads::Once<Output>,
}

impl TeammatesQualifying {
    pub fn new() -> Self {
        TeammatesQualifying { out: crate::threads::Once::new() }
    }

    fn output(&self, data: &DataVersions) -> Result<&Output> {
        self.out.get_or_make(|| {
            let archive = Archive::locate(Some(data.root()))?;
            Ok(compute(&archive)?)
        })?;
        Ok(self.out.get().unwrap())
    }
}

impl Default for TeammatesQualifying {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatesQualifying {
    fn kind(&self) -> &'static str {
        "teammates.qualifying"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let archive = Archive::locate(Some(data.root()))?;
        let config = history_dir(&archive).join("qualifying-conditions-1996-2017.csv");
        let config_version = sha256(&std::fs::read(&config).with_context(|| config.display().to_string())?);
        let last = data.sessions.values().map(|s| s.season).max().unwrap_or(2017);
        let mut out = Vec::new();
        for season in 1996..=last {
            let mut inputs = Inputs::new();
            inputs.insert(F1DB_QUALIFYING.into(), data.table(F1DB_QUALIFYING)?);
            if season <= 2017 {
                inputs.insert("f1data/history/qualifying-conditions-1996-2017".into(), config_version.clone());
            } else {
                inputs.insert(JOLPICA_QUALIFYING.into(), data.table(JOLPICA_QUALIFYING)?);
                inputs.insert(SESSIONS.into(), data.table(SESSIONS)?);
                for s in data.sessions.values().filter(|s| s.season == season && s.session_type == "Q") {
                    let v = data.session_versions.get(&s.session_id).cloned().unwrap_or_else(|| "none".into());
                    inputs.insert(format!("session/{}", s.session_id), v);
                }
            }
            out.push(Target { scope_key: season.to_string(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let o = self.output(data)?;
        let in_season = |e: &str| e[..4].parse::<i64>().ok() == Some(season);
        let s32 = season as i32;
        let mut teammate_qualifying_gaps_rows = crate::rows::Rows::of(
            tx,
            "analysis.teammate_qualifying_gaps",
            "output_id, event_key, season, team_source_id, driver_a, driver_b, session, segment, time_a_ms,
             time_b_ms, gap_pct, condition, rejected, source",
        )?;
        for g in o.gaps.iter().filter(|g| in_season(&g.event)) {
            teammate_qualifying_gaps_rows.add(&[&output_id, &g.event, &s32, &g.team, &g.driver_a, &g.driver_b, &g.session, &g.segment, &g.time_a_ms, &g.time_b_ms,
                  &g.gap_pct, &g.condition, &g.rejected, &g.source])?;
        }
        teammate_qualifying_gaps_rows.save(tx)?;
        let mut qualifying_segment_conditions_rows = crate::rows::Rows::of(
            tx,
            "analysis.qualifying_segment_conditions",
            "output_id, event_key, season, session, segment, session_id, condition, uniform",
        )?;
        for c in o.conditions.iter().filter(|c| in_season(&c.event)) {
            qualifying_segment_conditions_rows.add(&[&output_id, &c.event, &s32, &c.session, &c.segment, &c.session_id, &c.condition, &c.uniform])?;
        }
        qualifying_segment_conditions_rows.save(tx)?;
        let mut qualifying_valid_times_rows = crate::rows::Rows::of(
            tx,
            "analysis.qualifying_valid_times",
            "output_id, event_key, season, session, segment, driver_id, team_source_id, team_id_kind, time_ms,
             reason, source, compound",
        )?;
        for v in o.valid.iter().filter(|v| in_season(&v.event)) {
            qualifying_valid_times_rows.add(&[&output_id, &v.event, &s32, &v.session, &v.segment, &v.driver_id, &v.team_source_id, &v.team_id_kind, &v.time_ms,
                  &v.reason, &v.source, &v.compound])?;
        }
        qualifying_valid_times_rows.save(tx)?;
        Ok(())
    }
}

/// Sprint qualifying teammate gaps (2023 on: the sprint shootout, then sprint qualifying): SQ1-SQ3 times from the session's
/// own classification, drivers and teams by car number from the race's results, then the qualifying rules (each time
/// matched to an undeleted lap of its segment, 5 % over the median not competitive, a dry segment preferred).
pub fn compute_sprint(archive: &Archive) -> Result<Output> {
    let root = archive.root();
    let mut out = Output::default();
    let jr = Table::read(&root.join(JOLPICA_RESULTS))?;
    let (js, jround, jnum, jd, jc) =
        (jr.i64s("season")?, jr.i64s("round")?, jr.strings("number")?, jr.strings("Driver_driverId")?, jr.strings("Constructor_constructorId")?);
    let mut who: HashMap<(String, String), (String, String)> = HashMap::new();
    for i in 0..jr.len() {
        let (Some(s), Some(r), Some(n), Some(d)) = (js[i], jround[i], jnum[i].clone(), jd[i].clone()) else { continue };
        who.insert((format!("{s}-{r:02}"), n), (d, jc[i].clone().unwrap_or_default()));
    }
    let st = Table::read(&root.join(SESSIONS))?;
    let (sid, ek, sty) = (st.strings("session_id")?, st.strings("event_key")?, st.strings("session_type")?);
    for i in 0..st.len() {
        let (Some(id), Some(ev)) = (sid[i].clone(), ek[i].clone()) else { continue };
        if sty[i].as_deref() != Some(SPRINT_QUALIFYING.session_type) || sealed(&ev) {
            continue;
        }
        let path = archive.session_dir(&id)?.join("normalized/results.parquet");
        if !path.is_file() {
            continue;
        }
        let rt = Table::read(&path)?;
        let (num, pos) = (rt.strings("DriverNumber")?, rt.f64s("Position")?);
        let q = [rt.i64s("Q1")?, rt.i64s("Q2")?, rt.i64s("Q3")?];
        let fmt = |v: Option<f64>| v.map(|v| { let v = v as i64; format!("{}:{:06.3}", v / 60000, (v % 60000) as f64 / 1000.0) });
        let ge: Vec<Entry> = (0..rt.len())
            .filter_map(|k| {
                let n = num[k].clone()?;
                let (driver, team) = who.get(&(ev.clone(), n.clone()))?.clone();
                let t = [0, 1, 2].map(|j| q[j][k].filter(|ns| *ns > 0).map(|ns| (ns as f64 / 1e6).round()));
                let q = [fmt(t[0]), fmt(t[1]), fmt(t[2])];
                Some(Entry { driver, number: n, team, q_ms: [ms(&q[0]), ms(&q[1]), ms(&q[2])], q, position: pos[k] })
            })
            .collect();
        if ge.iter().any(|e| e.q_ms[0].is_some()) {
            event_gaps(archive, &ev, &ge, false, &SPRINT_QUALIFYING, &mut out)?;
        }
    }
    Ok(out)
}

/// `teammates.sprint_qualifying`: one target per season with sprint qualifying.
pub struct TeammatesSprintQualifying {
    out: crate::threads::Once<Output>,
}

impl TeammatesSprintQualifying {
    pub fn new() -> Self {
        TeammatesSprintQualifying { out: crate::threads::Once::new() }
    }
}

impl Default for TeammatesSprintQualifying {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for TeammatesSprintQualifying {
    fn kind(&self) -> &'static str {
        "teammates.sprint_qualifying"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut seasons: BTreeMap<i64, Inputs> = BTreeMap::new();
        for s in data.sessions.values().filter(|s| s.session_type == SPRINT_QUALIFYING.session_type && !sealed(&s.event_key)) {
            let inputs = seasons.entry(s.season).or_insert_with(Inputs::new);
            let v = data.session_versions.get(&s.session_id).cloned().unwrap_or_else(|| "none".into());
            inputs.insert(format!("session/{}", s.session_id), v);
        }
        let mut out = Vec::new();
        for (season, mut inputs) in seasons {
            inputs.insert(JOLPICA_RESULTS.into(), data.table(JOLPICA_RESULTS)?);
            inputs.insert(SESSIONS.into(), data.table(SESSIONS)?);
            out.push(Target { scope_key: season.to_string(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        self.out.get_or_make(|| {
            let archive = Archive::locate(Some(data.root()))?;
            Ok(compute_sprint(&archive)?)
        })?;
        let s32 = season as i32;
        let mut teammate_sprint_qualifying_gaps_rows = crate::rows::Rows::of(
            tx,
            "analysis.teammate_sprint_qualifying_gaps",
            "output_id, event_key, season, team_id, driver_a, driver_b, segment, time_a_ms, time_b_ms, gap_pct,
             condition, rejected",
        )?;
        for g in self.out.get().unwrap().gaps.iter().filter(|g| g.season == season) {
            teammate_sprint_qualifying_gaps_rows.add(&[&output_id, &g.event, &s32, &g.team, &g.driver_a, &g.driver_b, &g.segment, &g.time_a_ms, &g.time_b_ms, &g.gap_pct,
                  &g.condition, &g.rejected])?;
        }
        teammate_sprint_qualifying_gaps_rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(pairs: &[(&str, Option<f64>)]) -> Vec<(String, Option<f64>)> {
        pairs.iter().map(|(d, t)| (d.to_string(), *t)).collect()
    }

    #[test]
    fn times_parse_like_the_results_source() {
        assert_eq!(ms(&Some("1:23.456".into())), Some(83456.0));
        assert_eq!(ms(&Some("59.001".into())), Some(59001.0));
        assert_eq!(ms(&Some(String::new())), None);
        assert_eq!(ms(&None), None);
    }

    #[test]
    fn a_lap_over_105_percent_of_the_median_is_not_competitive() {
        let r = valid_times(&v(&[("a", Some(80000.0)), ("b", Some(80500.0)), ("c", Some(90000.0)), ("d", None)]));
        assert_eq!(r["a"].0, Some(80000.0));
        assert_eq!(r["d"], (None, "no time".to_string()));
        assert_eq!(r["c"].0, None);
        assert!(r["c"].1.starts_with("not a competitive lap: 11.") && r["c"].1.ends_with("% over the segment median"));
    }

    #[test]
    fn a_dry_segment_is_preferred_and_rejections_are_noted() {
        let seg = |pairs: &[(&str, Option<f64>)]| valid_times(&v(pairs));
        let segs = vec![
            ("Q3".to_string(), seg(&[("a", Some(80000.0)), ("b", None)])),
            ("Q2".to_string(), seg(&[("a", Some(81000.0)), ("b", Some(81500.0))])),
            ("Q1".to_string(), seg(&[("a", Some(82000.0)), ("b", Some(82100.0))])),
        ];
        let drivers = ["a".to_string(), "b".to_string()];
        let wet_q2 = |s: &str| if s == "Q2" { "wet or mixed".to_string() } else { "dry".to_string() };
        let (s, a, b, c, notes) = pick(&drivers, &segs, &wet_q2).unwrap();
        assert_eq!((s.as_str(), a, b, c.as_str()), ("Q1", 82000.0, 82100.0, "dry"));
        assert_eq!(notes, "Q2: wet or mixed, not used for the dry fit");
        let all_wet = |_: &str| "wet or mixed".to_string();
        assert_eq!(pick(&drivers, &segs, &all_wet).unwrap().0, "Q2");
    }

    #[test]
    fn csv_fields_may_be_quoted() {
        let rows = parse_csv("a,b\n\"x, y\",\"he said \"\"hi\"\"\"\n");
        assert_eq!(rows, vec![vec!["a".to_string(), "b".to_string()], vec!["x, y".to_string(), "he said \"hi\"".to_string()]]);
    }
}


#[cfg(test)]
mod lap_segment_tests {
    use super::*;

    /// Needs the archive: every driver's fastest undeleted lap in each part equals the classification's time for it.
    #[test]
    #[ignore]
    fn segments_reproduce_the_classification() {
        let archive = Archive::locate(None).unwrap();
        for id in ["2025-21-4", "2025-21-2", "2024-05-2", "2019-21-4", "2026-03-4"] {
            let dir = archive.session_dir(id).unwrap().join("normalized");
            let Some(seg) = lap_segments(&dir).unwrap() else { panic!("{id}: no segments") };
            let lt = Table::read(&dir.join("laps.parquet")).unwrap();
            let (num, lap, del) = (lt.strings("DriverNumber").unwrap(), lt.i64s("LapTime").unwrap(), lt.bools("Deleted").unwrap());
            let mut best: HashMap<(String, String), i64> = HashMap::new();
            for i in 0..lt.len() {
                let (Some(s), Some(t), Some(n)) = (seg[i].clone(), lap[i], num[i].clone()) else { continue };
                if del[i] == Some(true) {
                    continue;
                }
                let e = best.entry((n, s)).or_insert(i64::MAX);
                *e = (*e).min(t);
            }
            let rt = Table::read(&dir.join("results.parquet")).unwrap();
            let rn = rt.strings("DriverNumber").unwrap();
            let (mut checked, mut off) = (0, Vec::new());
            for (k, q) in ["Q1", "Q2", "Q3"].iter().enumerate() {
                let col = rt.i64s(q).unwrap();
                for i in 0..rt.len() {
                    let (Some(n), Some(t)) = (rn[i].clone(), col[i].filter(|v| *v > 0)) else { continue };
                    checked += 1;
                    match best.get(&(n.clone(), q.to_string())) {
                        Some(b) if (b - t).abs() <= 1_000_000 => {}
                        other => off.push(format!("{n} {q}: official {} lap {:?}", t / 1_000_000, other.map(|b| b / 1_000_000))),
                    }
                }
                let _ = k;
            }
            println!("{id}: {checked} official times, {} not reproduced {:?}", off.len(), off);
            assert!(off.len() * 20 <= checked, "{id}: too many times not reproduced");
        }
    }
}
