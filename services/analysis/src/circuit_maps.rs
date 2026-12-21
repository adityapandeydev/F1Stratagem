//! A map of every layout version raced since 2018, drawn from position telemetry.
//!
//! - Outline: the newest weekend on the layout with a dry session that draws one, in
//!   the order qualifying, sprint qualifying, FP3, FP2, FP1 (so a new layout is drawn
//!   from its first practice); the five quickest drivers' fastest clean laps (a lap whose
//!   speed feed froze passed over), averaged on distance, every 10 m with the speed along it.
//! - Rotation and numbered turns: F1's official map of that weekend when it is the
//!   layout's own (`track-layouts/events.csv` own_map_ok), else of another weekend on
//!   the layout, else the owner-signed turn markers (`track-layouts/markers`); the
//!   largest distance from a turn to the outline is stored with the map.
//! - Pit lane: that weekend's race, one pit stop (the median-length of up to eight
//!   stops, wet or dry, with no hole in the position feed): the stretch of the in-lap
//!   and out-lap off the racing line; else the newest other race on the layout.
//!
//! - Zones: DRS where most of the quickest drivers have it open on their fastest laps of
//!   the newest dry 2018-2025 qualifying on the layout (activation to close); straight
//!   mode (2026 on) from f1data's curated `straight-mode-zones-2026.csv`, its start and
//!   end anchored to the numbered turns (rows naming no usable point are left out).
//!
//! A layout with no usable weekend gets no map (the reason is logged); its races keep
//! their facts. A circuit with no layout since 2018 gets a placeholder outline from
//! bacinger/f1-circuits (MIT; `external/bacinger`), matched by location within 5 km:
//! north up, no speed, turns or pit lane.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

use crate::envelope::extract::{clean_all, free_laps, read_laps, read_pos, wet_running, Telemetry, TimedLap};
use crate::envelope::track::{reference_lap, Trace, STEP_M};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};

const EVENTS: &str = "track-layouts/events.csv";
const BACINGER: &str = "external/bacinger/f1-circuits.geojson";
const CIRCUITS: &str = "external/jolpica/tables/circuits.parquet";
const STRAIGHT_MODE: &str = include_str!("../../../packages/f1data/src/f1data/config/track-attributes/straight-mode-zones-2026.csv");
/// Sessions that draw an outline, in order of preference within a weekend.
const OUTLINE_SESSIONS: [&str; 5] = ["Q", "SQ", "FP3", "FP2", "FP1"];
/// Shortest straight-mode zone kept (m): a shorter one names the same turn twice.
const MIN_SM_ZONE_M: f64 = 50.0;
/// Shortest DRS zone kept (m).
const MIN_ZONE_M: f64 = 100.0;
const MAPS: &str = "track-layouts/official_maps";
const MARKERS: &str = "track-layouts/markers";
/// Outline sample spacing (m).
const EVERY_M: f64 = 10.0;
/// Quickest drivers averaged into the outline (at least MIN_TRACES).
const TRACES: usize = 5;
const MIN_TRACES: usize = 3;
/// A position sample this far from the racing line (m) is off it: the pit lane.
const OFF_LINE_M: f64 = 8.0;
const STOPS: usize = 8;
/// Largest gap between two pit-lane positions (m): a longer one is a hole in the feed.
const MAX_STEP_M: f64 = 40.0;

/// A layout version's weekends in the registry: (event key, own official map usable), oldest first.
struct Layout {
    circuit: String,
    events: Vec<(String, bool)>,
}

fn layouts(text: &str) -> Result<BTreeMap<String, Layout>> {
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let head: Vec<&str> = lines.next().context("events.csv: empty")?.split(',').collect();
    let col = |n: &str| head.iter().position(|h| *h == n).with_context(|| format!("events.csv: no column {n}"));
    let (e, c, v, ok) = (col("event")?, col("circuit_id")?, col("version")?, col("own_map_ok")?);
    let mut out: BTreeMap<String, Layout> = BTreeMap::new();
    for l in lines {
        let f: Vec<&str> = l.split(',').collect();
        if is_sealed(f[e]) {
            continue;
        }
        out.entry(f[v].to_string())
            .or_insert_with(|| Layout { circuit: f[c].to_string(), events: vec![] })
            .events
            .push((f[e].to_string(), f[ok] == "True"));
    }
    for l in out.values_mut() {
        l.events.sort();
    }
    Ok(out)
}

/// Each registered weekend's layout version (event key -> version), sealed rounds left out.
pub fn event_layouts(root: &Path) -> Result<BTreeMap<String, String>> {
    let text = std::fs::read_to_string(root.join(EVENTS)).context("track-layouts/events.csv")?;
    Ok(layouts(&text)?.into_iter().flat_map(|(v, l)| l.events.into_iter().map(move |(e, _)| (e, v.clone()))).collect())
}

fn session_dir(root: &Path, id: &str) -> PathBuf {
    root.join("sessions").join(id.split('-').next().unwrap_or("")).join(id)
}

/// The session of an event by type (Q, SQ, R).
fn session<'a>(data: &'a DataVersions, event: &str, kind: &str) -> Option<&'a str> {
    data.sessions.values().find(|s| s.event_key == event && s.session_type == kind).map(|s| s.session_id.as_str())
}

/// The outline from a session: the quickest drivers' fastest clean laps, averaged on distance.
fn outline(dir: &Path) -> Result<std::result::Result<(Trace, Vec<Trace>), String>> {
    let laps = read_laps(&dir.join("normalized/laps.parquet")).context("reading laps")?;
    if laps.is_empty() {
        return Ok(Err("no laps".into()));
    }
    if wet_running(&laps) {
        return Ok(Err("wet running".into()));
    }
    let free = free_laps(&laps);
    let mut best: HashMap<&str, usize> = HashMap::new();
    for i in clean_all(&laps).into_iter().filter(|&i| free[i]) {
        let e = best.entry(laps[i].driver.as_str()).or_insert(i);
        if laps[i].lap_time < laps[*e].lap_time {
            *e = i;
        }
    }
    let mut order: Vec<usize> = best.into_values().collect();
    order.sort_by_key(|&i| laps[i].lap_time);
    let mut telemetry = Telemetry::new(dir);
    let mut traces = vec![];
    for i in order {
        // a lap whose speed feed froze would draw the outline in the wrong place
        if let Some(t) = telemetry.trace(&laps[i])?.filter(|t| !crate::corners::frozen_speed(t)) {
            traces.push(t);
        }
        if traces.len() == TRACES {
            break;
        }
    }
    if traces.len() < MIN_TRACES {
        return Ok(Err(format!("{} usable laps (needs {MIN_TRACES})", traces.len())));
    }
    let line = reference_lap(&traces.iter().collect::<Vec<_>>());
    Ok(Ok((line, traces)))
}

/// Index of the outline point (metres) nearest a timing-frame point (x, y in decimetres) and its distance (m).
fn nearest(trace: &Trace, x: f64, y: f64) -> (usize, f64) {
    let (x, y) = (x / 10.0, y / 10.0);
    let mut best = (0, f64::INFINITY);
    for i in 0..trace.x.len() {
        let d = (trace.x[i] - x).hypot(trace.y[i] - y);
        if d < best.1 {
            best = (i, d);
        }
    }
    best
}

/// Rotation and corners of an official map or a marker file.
fn read_turns(path: &Path) -> Result<(Option<f64>, Vec<Value>)> {
    let v: Value = serde_json::from_slice(&std::fs::read(path)?).with_context(|| path.display().to_string())?;
    let corners = v.get("corners").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok((v.get("rotation").and_then(Value::as_f64), corners))
}

/// The pit lane from a race: per dry stop, the longest run of the in- and out-lap's positions off the racing line;
/// the stop of median length.
fn pit_lane(dir: &Path, line: &Trace) -> Result<std::result::Result<Vec<[f64; 2]>, String>> {
    // rain does not move the pit lane: wet races count too
    let laps = read_laps(&dir.join("normalized/laps.parquet")).context("reading race laps")?;
    let mut by_driver: BTreeMap<&str, Vec<&TimedLap>> = BTreeMap::new();
    for l in &laps {
        by_driver.entry(l.driver.as_str()).or_default().push(l);
    }
    let mut runs: Vec<(f64, Vec<[f64; 2]>)> = vec![];
    'drivers: for (driver, ls) in by_driver {
        let Some(pos) = read_pos(&dir.join(format!("source/pos_data/driver-{driver}.parquet")))? else { continue };
        for w in ls.windows(3) {
            let (inlap, outlap, after) = (w[0], w[1], w[2]);
            if !(inlap.pit_in && outlap.pit_out) || inlap.track_status.contains(['4', '5', '6', '7']) {
                continue;
            }
            let (Some(start), Some(end)) = (inlap.start_date, after.start_date) else { continue };
            let idx: Vec<usize> = (0..pos.date.len()).filter(|&i| pos.date[i] >= start && pos.date[i] <= end).collect();
            let off: Vec<bool> =
                idx.iter().map(|&i| pos.x[i].is_finite() && nearest(line, pos.x[i], pos.y[i]).1 > OFF_LINE_M).collect();
            // the longest run off the line
            let (mut best, mut from) = ((0, 0), None);
            for (k, &o) in off.iter().chain([false].iter()).enumerate() {
                match (o, from) {
                    (true, None) => from = Some(k),
                    (false, Some(f)) => {
                        if k - f > best.1 - best.0 {
                            best = (f, k);
                        }
                        from = None;
                    }
                    _ => {}
                }
            }
            let (a, b) = (best.0.saturating_sub(1), (best.1 + 1).min(idx.len()));
            let mut path: Vec<[f64; 2]> = vec![];
            for &i in &idx[a..b] {
                let p = [pos.x[i], pos.y[i]];
                if path.last().is_none_or(|q| (q[0] - p[0]).hypot(q[1] - p[1]) >= 20.0) {
                    path.push(p);
                }
            }
            let steps: Vec<f64> = path.windows(2).map(|w| (w[0][0] - w[1][0]).hypot(w[0][1] - w[1][1]) / 10.0).collect();
            let length: f64 = steps.iter().sum();
            // a whole pit lane, with no hole in the position feed
            if length > 150.0 && steps.iter().all(|&d| d <= MAX_STEP_M) {
                runs.push((length, path));
            }
            if runs.len() == STOPS {
                break 'drivers;
            }
        }
    }
    if runs.is_empty() {
        return Ok(Err("no complete pit stop off the racing line".into()));
    }
    runs.sort_by(|a, b| a.0.total_cmp(&b.0));
    Ok(Ok(runs.swap_remove(runs.len() / 2).1))
}

/// DRS zones of a session's quickest laps: where most of them have DRS open, as fractions of the lap scaled to `length`.
fn drs_zones(traces: &[Trace], length: f64, source: &str) -> Vec<Value> {
    let n = (length / STEP_M).round() as usize;
    if n == 0 || traces.is_empty() {
        return vec![];
    }
    let open: Vec<bool> = (0..n)
        .map(|k| {
            let f = k as f64 / n as f64;
            let count = traces
                .iter()
                .filter(|t| !t.drs_closed.is_empty() && !t.drs_closed[(f * (t.drs_closed.len() - 1) as f64).round() as usize])
                .count();
            count * 2 > traces.len()
        })
        .collect();
    // runs of open samples; a run across the line joins the last to the first
    let mut runs: Vec<(usize, usize)> = vec![];
    let mut from = None;
    for (k, &o) in open.iter().chain([false].iter()).enumerate() {
        match (o, from) {
            (true, None) => from = Some(k),
            (false, Some(f)) => {
                runs.push((f, k));
                from = None;
            }
            _ => {}
        }
    }
    if runs.len() > 1 && runs[0].0 == 0 && runs[runs.len() - 1].1 == n {
        let last = runs.pop().unwrap();
        runs[0].0 = last.0;
    }
    let m = |k: usize| (k as f64 * length / n as f64).round();
    let span = |(a, b): (usize, usize)| if b > a { b - a } else { n - a + b };
    runs.retain(|&r| span(r) as f64 * length / n as f64 >= MIN_ZONE_M);
    runs.sort_by_key(|r| r.0);
    runs.iter()
        .enumerate()
        .map(|(i, &(a, b))| json!({"kind": "drs", "zone": (i + 1).to_string(), "start_m": m(a), "end_m": m(b), "source": source}))
        .collect()
}

/// Fields of a CSV line with double-quoted fields.
fn csv_fields(line: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted) = (vec![], String::new(), false);
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut cur)),
            _ => cur.push(c),
        }
    }
    out.push(cur);
    out
}

/// The first number after `word` in `text`.
fn number_after(text: &str, word: &str) -> Option<i64> {
    let i = text.find(word)? + word.len();
    let digits: String = text[i..].trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// A point of a straight-mode zone on the lap (m): "Turn 10", "70m after Turn 14", "Apex of Turn 19", the start/finish
/// straight (a start: the last turn; an end: turn 1).
fn zone_point(text: &str, corners: &[Value], start: bool) -> Option<f64> {
    let t = text.to_lowercase();
    let at = |n: i64| {
        corners
            .iter()
            .filter(|c| c["number"].as_i64() == Some(n))
            .min_by_key(|c| c["letter"].as_str().map(|l| !l.is_empty()))
            .and_then(|c| c["distance_m"].as_f64())
    };
    if t.contains("start/finish straight") {
        return if start {
            corners.iter().filter_map(|c| c["distance_m"].as_f64()).max_by(f64::total_cmp)
        } else {
            at(1)
        };
    }
    let turn = number_after(&t, "turn")?;
    let base = at(turn)?;
    let metres = t.find("m after").or(t.find("m before")).and_then(|i| {
        let digits: String = t[..i].chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
        digits.parse::<f64>().ok()
    });
    Some(match metres {
        Some(m) if t.contains("m after") => base + m,
        Some(m) => base - m,
        None => base,
    })
}

/// Straight-mode zones of the newest 2026-on weekend of a layout listed in the curated CSV.
fn straight_mode_zones(events: &[(String, bool)], corners: &[Value], length: f64) -> Vec<Value> {
    let mut lines = STRAIGHT_MODE.lines().filter(|l| !l.trim().is_empty());
    let head = csv_fields(lines.next().unwrap_or(""));
    let col = |n: &str| head.iter().position(|h| h == n);
    let (Some(e), Some(kind), Some(zone), Some(a), Some(b), Some(conf)) =
        (col("event_key"), col("zone_type"), col("zone"), col("start_point"), col("end_point"), col("confidence"))
    else {
        return vec![];
    };
    let rows: Vec<Vec<String>> = lines.map(csv_fields).filter(|r| r.len() == head.len() && r[kind] == "straight_mode").collect();
    let Some(event) = events.iter().rev().map(|(x, _)| x).find(|x| rows.iter().any(|r| &r[e] == *x)) else { return vec![] };
    let wrap = |d: f64| d.rem_euclid(length).round();
    rows.iter()
        .filter(|r| &r[e] == event)
        .filter_map(|r| {
            let s = zone_point(&r[a], corners, true)?;
            // a start/finish straight zone with no end stated runs to turn 1
            let t = zone_point(&r[b], corners, false).or_else(|| {
                r[a].to_lowercase().contains("start/finish").then(|| zone_point("start/finish straight", corners, false)).flatten()
            })?;
            if (t - s).rem_euclid(length) < MIN_SM_ZONE_M {
                return None;
            }
            let label: String = r[zone].split_whitespace().next().unwrap_or("").trim_start_matches("SM").to_string();
            Some(json!({"kind": "straight_mode", "zone": label, "start_m": wrap(s), "end_m": wrap(t),
                        "source": format!("{event} curated ({}): {} to {}", r[conf], r[a], r[b])}))
        })
        .collect()
}

/// A placeholder outline from bacinger/f1-circuits: lon/lat projected to a local frame in decimetres, every 10 m.
fn bacinger_outline(coords: &[[f64; 2]]) -> (Vec<Value>, f64) {
    let (lon0, lat0) = (coords[0][0], coords[0][1]);
    let k = lat0.to_radians().cos();
    let xy: Vec<[f64; 2]> =
        coords.iter().map(|c| [(c[0] - lon0) * k * 111_320.0 * 10.0, (c[1] - lat0) * 110_574.0 * 10.0]).collect();
    let mut points = vec![];
    let (mut walked, mut next) = (0.0, 0.0);
    for w in xy.windows(2) {
        let d = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]) / 10.0;
        while next <= walked + d && d > 0.0 {
            let f = (next - walked) / d;
            points.push(json!([(w[0][0] + f * (w[1][0] - w[0][0])).round(), (w[0][1] + f * (w[1][1] - w[0][1])).round(), 0.0]));
            next += EVERY_M;
        }
        walked += d;
    }
    (points, walked)
}

/// bacinger features (id, lon/lat line) and our circuits (id, lat, lon) -> circuit id -> (bacinger id, line): a feature
/// within 5 km that is the circuit's nearest and has no nearer circuit (Caesars Palace is not the Las Vegas Strip).
fn bacinger_matches(root: &Path) -> Result<HashMap<String, (String, Vec<[f64; 2]>)>> {
    let g: Value = serde_json::from_slice(&std::fs::read(root.join(BACINGER)).context("bacinger geojson")?)?;
    let features: Vec<(String, Vec<[f64; 2]>)> = g["features"]
        .as_array()
        .context("geojson features")?
        .iter()
        .filter_map(|f| {
            let line: Vec<[f64; 2]> = f["geometry"]["coordinates"]
                .as_array()?
                .iter()
                .filter_map(|c| Some([c[0].as_f64()?, c[1].as_f64()?]))
                .collect();
            Some((f["properties"]["id"].as_str()?.to_string(), line))
        })
        .filter(|(_, l)| l.len() > 10)
        .collect();
    let t = crate::table::Table::read(&root.join(CIRCUITS))?;
    let (ids, lats, lons) = (t.strings("circuitId")?, t.f64s("Location_lat")?, t.f64s("Location_long")?);
    let mut circuits: BTreeMap<String, (f64, f64)> = BTreeMap::new();
    for i in 0..t.len() {
        if let (Some(id), Some(lat), Some(lon)) = (ids[i].clone(), lats[i], lons[i]) {
            circuits.insert(id, (lat, lon));
        }
    }
    let km = |l: &[[f64; 2]], (lat, lon): (f64, f64)| {
        let n = l.len() as f64;
        let (x, y) = (l.iter().map(|c| c[0]).sum::<f64>() / n, l.iter().map(|c| c[1]).sum::<f64>() / n);
        ((x - lon) * lat.to_radians().cos()).hypot(y - lat) * 111.2
    };
    let mut out = HashMap::new();
    for (id, &at) in &circuits {
        let Some(best) = features.iter().min_by(|a, b| km(&a.1, at).total_cmp(&km(&b.1, at))) else { continue };
        let nearest_circuit = circuits.iter().min_by(|a, b| km(&best.1, *a.1).total_cmp(&km(&best.1, *b.1))).map(|c| c.0);
        if km(&best.1, at) <= 5.0 && nearest_circuit == Some(id) {
            out.insert(id.clone(), best.clone());
        }
    }
    Ok(out)
}

pub struct LayoutMaps;

impl LayoutMaps {
    pub fn new() -> Self {
        LayoutMaps
    }
}

impl Default for LayoutMaps {
    fn default() -> Self {
        Self::new()
    }
}

fn file_version(root: &Path, relative: &str) -> Result<String> {
    let p = root.join(relative);
    Ok(if p.exists() { sha256(&std::fs::read(&p)?) } else { "absent".into() })
}

/// The layout map a target names in its inputs, the output with exactly that fingerprint; none when the layout has no map.
pub fn map_output(c: &mut impl postgres::GenericClient, target: &Target, layout: &str) -> Result<Option<i64>> {
    let fp = target.inputs.get(&format!("circuits.maps/{layout}")).with_context(|| format!("no map of {layout} in the inputs"))?;
    if fp == NO_MAP {
        return Ok(None);
    }
    Ok(c.query_opt("select id from analysis.outputs where kind = 'circuits.maps' and scope_key = $1 and fingerprint = $2 order by id desc limit 1",
                   &[&layout, fp])?.map(|r| Some(r.get(0))).with_context(|| format!("no circuits.maps output for {layout} with the fingerprint this target declares"))?)
}

/// What a target names in place of a map's fingerprint when the layout has none.
pub const NO_MAP: &str = "none";

impl Product for LayoutMaps {
    fn kind(&self) -> &'static str {
        "circuits.maps"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let text = std::fs::read_to_string(data.root().join(EVENTS)).context("track-layouts/events.csv")?;
        let mut out = vec![];
        for (version, layout) in layouts(&text)? {
            let mut inputs = Inputs::from([
                (EVENTS.to_string(), sha256(text.as_bytes())),
                ("f1data/straight-mode-zones-2026".to_string(), sha256(STRAIGHT_MODE.as_bytes())),
            ]);
            let marker = format!("{MARKERS}/{}.json", version.replace('/', "__"));
            inputs.insert(marker.clone(), file_version(data.root(), &marker)?);
            for (event, _) in &layout.events {
                inputs.insert(format!("{MAPS}/{event}"), file_version(data.root(), &format!("{MAPS}/{event}.json"))?);
                for kind in OUTLINE_SESSIONS.iter().chain(&["R"]) {
                    if let Some(id) = session(data, event, kind) {
                        inputs.insert(id.to_string(), data.session_versions.get(id).cloned().unwrap_or_default());
                    }
                }
            }
            out.push(Target { scope_key: version, as_of_event: String::new(), inputs });
        }
        // placeholder outlines: circuits with no layout since 2018
        let drawn: std::collections::HashSet<String> = layouts(&text)?.into_values().map(|l| l.circuit).collect();
        let (geo, circuits) = (file_version(data.root(), BACINGER)?, data.table(CIRCUITS)?);
        let mut ids: Vec<String> = bacinger_matches(data.root())?.into_keys().filter(|c| !drawn.contains(c)).collect();
        ids.sort();
        for id in ids {
            out.push(Target {
                scope_key: format!("{id}/outline"),
                as_of_event: String::new(),
                inputs: Inputs::from([(BACINGER.to_string(), geo.clone()), (CIRCUITS.to_string(), circuits.clone())]),
            });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let root = data.root();
        if let Some(circuit) = target.scope_key.strip_suffix("/outline") {
            let (bid, line) = bacinger_matches(root)?.remove(circuit).context("no bacinger outline")?;
            let (points, length) = bacinger_outline(&line);
            tx.execute(
                "insert into analysis.layout_maps (output_id, layout_id, circuit_id, source_event, source_session, rotation,
                     length_m, points, corners, corners_source, corner_fit_m, pit, pit_source, kind, zones)
                 values ($1, $2, $3, '', $4, 0, $5, $6, '[]', 'no turns: placeholder outline', 0, null,
                         'no pit lane: placeholder outline', 'outline', '[]')",
                &[&output_id, &target.scope_key, &circuit, &format!("bacinger/f1-circuits {bid}"), &length, &json!(points)],
            )?;
            return Ok(());
        }
        let text = std::fs::read_to_string(root.join(EVENTS))?;
        let all = layouts(&text)?;
        let version = &target.scope_key;
        let layout = &all[version];
        // the newest dry weekend that draws an outline
        let mut drawn = None;
        let mut why = vec![];
        'events: for (event, _) in layout.events.iter().rev() {
            for kind in OUTLINE_SESSIONS {
                let Some(id) = session(data, event, kind) else { continue };
                match outline(&session_dir(root, id))? {
                    Ok((t, _)) => {
                        drawn = Some((event.clone(), id.to_string(), kind, t));
                        break 'events;
                    }
                    Err(e) => why.push(format!("{id}: {e}")),
                }
            }
        }
        let Some((event, session_id, source_kind, line)) = drawn else {
            eprintln!("  {version}: no map ({})", why.join("; "));
            return Ok(());
        };
        // turns: this weekend's own official map, another of the layout's, else the signed-off markers
        let own: Vec<&String> = std::iter::once(&event)
            .chain(layout.events.iter().rev().map(|(e, _)| e))
            .filter(|e| layout.events.iter().any(|(x, ok)| x == *e && *ok))
            .filter(|e| root.join(format!("{MAPS}/{e}.json")).exists())
            .collect();
        let marker = root.join(format!("{MARKERS}/{}.json", version.replace('/', "__")));
        let (rotation, corners, corners_source) = if let Some(e) = own.first() {
            let (r, c) = read_turns(&root.join(format!("{MAPS}/{e}.json")))?;
            (r, c, format!("official map {e}"))
        } else if marker.exists() {
            let (_, c) = read_turns(&marker)?;
            (None, c, "signed-off markers".to_string())
        } else {
            bail!("{version}: no official map and no turn markers");
        };
        // a marker file has no rotation: any official map of the circuit's own layouts
        let rotation = match rotation {
            Some(r) => r,
            None => all
                .values()
                .filter(|l| l.circuit == layout.circuit)
                .flat_map(|l| l.events.iter().filter(|(_, ok)| *ok))
                .find_map(|(e, _)| read_turns(&root.join(format!("{MAPS}/{e}.json"))).ok().and_then(|(r, _)| r))
                .unwrap_or(0.0),
        };
        let mut fit: f64 = 0.0;
        let corners: Vec<Value> = corners
            .iter()
            .map(|c| {
                let (x, y) = (c["x"].as_f64().unwrap_or(f64::NAN), c["y"].as_f64().unwrap_or(f64::NAN));
                let (i, d) = nearest(&line, x, y);
                fit = fit.max(d);
                json!({"number": c["number"], "letter": c.get("letter").cloned().unwrap_or(json!("")),
                       "x": x.round(), "y": y.round(), "distance_m": line.distance[i]})
            })
            .collect();
        let step = (EVERY_M / STEP_M).round() as usize;
        let points: Vec<Value> = (0..line.x.len())
            .step_by(step)
            .map(|i| json!([(line.x[i] * 10.0).round(), (line.y[i] * 10.0).round(), line.speed[i].round()]))
            .collect();
        // the pit lane: the outline's weekend, else the newest other race on the layout with a dry stop
        let mut pit = None;
        let mut pit_why = vec![];
        let races = std::iter::once(&event).chain(layout.events.iter().rev().map(|(e, _)| e).filter(|e| **e != event));
        for e in races {
            let Some(id) = session(data, e, "R") else { continue };
            match pit_lane(&session_dir(root, id), &line)? {
                Ok(p) => {
                    pit = Some((json!(p.iter().map(|q| [q[0].round(), q[1].round()]).collect::<Vec<_>>()), format!("pit stop, {id}")));
                    break;
                }
                Err(why) => pit_why.push(format!("{id}: {why}")),
            }
        }
        // zones: DRS measured on the newest dry 2018-2025 qualifying, straight mode from the curated list
        let mut zones = vec![];
        'drs: for (e, _) in layout.events.iter().rev().filter(|(e, _)| e.as_str() < "2026") {
            for kind in ["Q", "SQ"] {
                let Some(id) = session(data, e, kind) else { continue };
                if let Ok((_, traces)) = outline(&session_dir(root, id))? {
                    zones = drs_zones(&traces, line.length(), &format!("measured, {id}"));
                    if !zones.is_empty() {
                        break 'drs;
                    }
                }
            }
        }
        zones.extend(straight_mode_zones(&layout.events, &corners, line.length()));
        let (pit, pit_source) = match pit {
            Some((p, src)) => (Some(p), src),
            None => (None, format!("no pit lane: {}", if pit_why.is_empty() { "no race session".into() } else { pit_why.join("; ") })),
        };
        tx.execute(
            "insert into analysis.layout_maps (output_id, layout_id, circuit_id, source_event, source_session, rotation,
                 length_m, points, corners, corners_source, corner_fit_m, pit, pit_source, zones, source_kind)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
            &[&output_id, version, &layout.circuit, &event, &session_id, &rotation, &line.length(), &json!(points),
              &json!(corners), &corners_source, &fit, &pit, &pit_source, &json!(zones), &source_kind],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layouts_group_weekends_by_version_without_sealed_rounds() {
        let text = "event,season,circuit_id,version,own_map_ok\n2025-24,2025,yas_marina,yas_marina/2021,True\n\
                    2026-23,2026,yas_marina,yas_marina/2021,False\n2019-21,2019,yas_marina,yas_marina/pre-2021,False\n";
        let l = layouts(text).unwrap();
        assert_eq!(l["yas_marina/2021"].events, vec![("2025-24".to_string(), true)]);
        assert_eq!(l["yas_marina/pre-2021"].circuit, "yas_marina");
    }

    #[test]
    fn straight_mode_points_anchor_to_turns() {
        let corners = vec![json!({"number": 1, "letter": "", "distance_m": 300.0}), json!({"number": 14, "letter": "", "distance_m": 4000.0}),
                           json!({"number": 15, "letter": "", "distance_m": 4500.0})];
        assert_eq!(zone_point("Turn 14", &corners, true), Some(4000.0));
        assert_eq!(zone_point("70m after Turn 14", &corners, true), Some(4070.0));
        assert_eq!(zone_point("110m before T14 nothing", &corners, true), None, "T14 is not 'turn 14'");
        assert_eq!(zone_point("Apex of Turn 15 (activation 3)", &corners, false), Some(4500.0));
        assert_eq!(zone_point("start/finish straight (no turn given)", &corners, true), Some(4500.0));
        assert_eq!(zone_point("not stated", &corners, false), None);
        assert_eq!(csv_fields(r#"a,"b, c",d"#), vec!["a", "b, c", "d"]);
    }

    #[test]
    fn drs_zones_join_across_the_line_and_drop_short_ones() {
        let t = |closed: Vec<bool>| Trace { distance: vec![0.0; closed.len()], x: vec![], y: vec![], speed: vec![], throttle: vec![],
                                            time: vec![], drs_closed: closed };
        // 100 samples over 1000 m: open 0-14 and 90-99 (one zone across the line), 40-45 too short (60 m)
        let closed: Vec<bool> = (0..100).map(|k| !(k < 15 || k >= 90 || (40..46).contains(&k))).collect();
        let z = drs_zones(&[t(closed.clone()), t(closed)], 1000.0, "test");
        assert_eq!(z.len(), 1);
        // within the 5 m grid's rounding
        let (a, b) = (z[0]["start_m"].as_f64().unwrap(), z[0]["end_m"].as_f64().unwrap());
        assert!((a - 900.0).abs() <= 10.0 && (b - 150.0).abs() <= 10.0, "{a} {b}");
    }

    #[test]
    fn nearest_finds_the_closest_outline_point_in_metres() {
        let t = Trace { distance: vec![0.0, 5.0], x: vec![0.0, 5.0], y: vec![0.0, 0.0], speed: vec![0.0; 2],
                        throttle: vec![0.0; 2], time: vec![0.0; 2], drs_closed: vec![false; 2] };
        assert_eq!(nearest(&t, 50.0, 30.0), (1, 3.0));
    }
}
