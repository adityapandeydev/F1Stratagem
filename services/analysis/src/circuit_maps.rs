//! A map of every layout version raced since 2018, drawn from position telemetry.
//!
//! - Outline: the latest dry qualifying (else sprint qualifying) on the layout; the
//!   five quickest drivers' fastest clean laps, averaged on distance, every 10 m with
//!   the speed along it.
//! - Rotation and numbered turns: F1's official map of that weekend when it is the
//!   layout's own (`track-layouts/events.csv` own_map_ok), else of another weekend on
//!   the layout, else the owner-signed turn markers (`track-layouts/markers`); the
//!   largest distance from a turn to the outline is stored with the map.
//! - Pit lane: that weekend's race, one pit stop (the median-length of up to eight
//!   stops, wet or dry, with no hole in the position feed): the stretch of the in-lap
//!   and out-lap off the racing line; else the newest other race on the layout.
//!
//! A layout with no usable weekend gets no map (the reason is logged); its races keep
//! their facts.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

use crate::envelope::extract::{clean_all, free_laps, read_laps, read_pos, wet_running, Telemetry, TimedLap};
use crate::envelope::track::{reference_lap, Trace, STEP_M};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};

const EVENTS: &str = "track-layouts/events.csv";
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

fn session_dir(root: &Path, id: &str) -> PathBuf {
    root.join("sessions").join(id.split('-').next().unwrap_or("")).join(id)
}

/// The session of an event by type (Q, SQ, R).
fn session<'a>(data: &'a DataVersions, event: &str, kind: &str) -> Option<&'a str> {
    data.sessions.values().find(|s| s.event_key == event && s.session_type == kind).map(|s| s.session_id.as_str())
}

/// The outline from a session: the quickest drivers' fastest clean laps, averaged on distance.
fn outline(dir: &Path) -> Result<std::result::Result<Trace, String>> {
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
        if let Some(t) = telemetry.trace(&laps[i])? {
            traces.push(t);
        }
        if traces.len() == TRACES {
            break;
        }
    }
    if traces.len() < MIN_TRACES {
        return Ok(Err(format!("{} usable laps (needs {MIN_TRACES})", traces.len())));
    }
    Ok(Ok(reference_lap(&traces.iter().collect::<Vec<_>>())))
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

impl Product for LayoutMaps {
    fn kind(&self) -> &'static str {
        "circuits.maps"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let text = std::fs::read_to_string(data.root().join(EVENTS)).context("track-layouts/events.csv")?;
        let mut out = vec![];
        for (version, layout) in layouts(&text)? {
            let mut inputs = Inputs::from([(EVENTS.to_string(), sha256(text.as_bytes()))]);
            let marker = format!("{MARKERS}/{}.json", version.replace('/', "__"));
            inputs.insert(marker.clone(), file_version(data.root(), &marker)?);
            for (event, _) in &layout.events {
                inputs.insert(format!("{MAPS}/{event}"), file_version(data.root(), &format!("{MAPS}/{event}.json"))?);
                for kind in ["Q", "SQ", "R"] {
                    if let Some(id) = session(data, event, kind) {
                        inputs.insert(id.to_string(), data.session_versions.get(id).cloned().unwrap_or_default());
                    }
                }
            }
            out.push(Target { scope_key: version, as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let root = data.root();
        let text = std::fs::read_to_string(root.join(EVENTS))?;
        let all = layouts(&text)?;
        let version = &target.scope_key;
        let layout = &all[version];
        // the newest dry weekend that draws an outline
        let mut drawn = None;
        let mut why = vec![];
        'events: for (event, _) in layout.events.iter().rev() {
            for kind in ["Q", "SQ"] {
                let Some(id) = session(data, event, kind) else { continue };
                match outline(&session_dir(root, id))? {
                    Ok(t) => {
                        drawn = Some((event.clone(), id.to_string(), t));
                        break 'events;
                    }
                    Err(e) => why.push(format!("{id}: {e}")),
                }
            }
        }
        let Some((event, session_id, line)) = drawn else {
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
        let (pit, pit_source) = match pit {
            Some((p, src)) => (Some(p), src),
            None => (None, format!("no pit lane: {}", if pit_why.is_empty() { "no race session".into() } else { pit_why.join("; ") })),
        };
        tx.execute(
            "insert into analysis.layout_maps (output_id, layout_id, circuit_id, source_event, source_session, rotation,
                 length_m, points, corners, corners_source, corner_fit_m, pit, pit_source)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
            &[&output_id, version, &layout.circuit, &event, &session_id, &rotation, &line.length(), &json!(points),
              &json!(corners), &corners_source, &fit, &pit, &pit_source],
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
    fn nearest_finds_the_closest_outline_point_in_metres() {
        let t = Trace { distance: vec![0.0, 5.0], x: vec![0.0, 5.0], y: vec![0.0, 0.0], speed: vec![0.0; 2],
                        throttle: vec![0.0; 2], time: vec![0.0; 2], drs_closed: vec![false; 2] };
        assert_eq!(nearest(&t, 50.0, 30.0), (1, 3.0));
    }
}
