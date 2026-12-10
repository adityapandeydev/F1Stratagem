//! Job `telemetry.passes`: where on the lap each pass was made, for every race and sprint from 2018.
//!
//! The passes are the ones `races.events` counts (a car ahead at the end of a lap that was behind at the end of the
//! one before, both laps under racing conditions, no pit stop). Each car's progress through the race is read from its
//! positions: every position is laid on the race's own line (the positions of its fastest green lap) for the share of
//! the lap, and the whole laps come from the car's timing at that moment. The pass is the last moment in
//! that lap when the passer's progress overtakes the passed car's; it is placed at the numbered turn it led into, or at
//! the turn just behind when it came within 2 % of a lap after that turn (a pass on the exit).

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::Value;

use crate::circuit_maps::{event_layouts, LayoutMaps};
use crate::envelope::numeric::interp;
use crate::laps::{self, Lap};
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;
use crate::timing::race_events::{passes, start_lap};

const FIRST_SEASON: i64 = 2018;
/// Spacing of the race line the positions are laid on (m).
const LINE_STEP_M: f64 = 5.0;
/// A position this far from the line (m) is looked up along the whole lap, not near the last one.
const OFF_LINE_M: f64 = 60.0;
/// Step of the time grid the two cars' progress is compared on (s).
const TIME_STEP_S: f64 = 0.1;
/// Largest gap between the positions' clock and timing looked for (s): under half of the shortest lap, so a crossing
/// is never paired with the wrong lap end.
const MAX_CLOCK_S: f64 = 30.0;
/// The layout map is drawn on the race's own positions when its points lie this close to the race line (median, m).
const SAME_FRAME_M: f64 = 20.0;
/// A pass this close after a numbered turn (share of a lap) belongs to that turn.
const EXIT_SHARE: f64 = 0.02;

pub struct PassPlaces {
    maps: std::cell::OnceCell<(BTreeMap<String, String>, HashMap<String, String>)>,
}

impl Default for PassPlaces {
    fn default() -> Self {
        Self::new()
    }
}

impl PassPlaces {
    pub fn new() -> Self {
        PassPlaces { maps: std::cell::OnceCell::new() }
    }

    /// Event -> layout version, and each layout map's fingerprint.
    fn maps(&self, data: &DataVersions) -> Result<&(BTreeMap<String, String>, HashMap<String, String>)> {
        if self.maps.get().is_none() {
            let p = LayoutMaps::new();
            let fps = p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect();
            let _ = self.maps.set((event_layouts(data.root())?, fps));
        }
        Ok(self.maps.get().unwrap())
    }
}

/// A car's positions: session time (s) and x, y (m), on track only.
struct Positions {
    t: Vec<f64>,
    x: Vec<f64>,
    y: Vec<f64>,
}

fn read_positions(path: &Path) -> Result<Option<Positions>> {
    if !path.exists() {
        return Ok(None);
    }
    let t = Table::read(path)?;
    let (time, x, y) = (t.i64s("SessionTime")?, t.f64s("X")?, t.f64s("Y")?);
    let status = if t.has("Status") { t.strings("Status")? } else { vec![None; t.len()] };
    let mut out = Positions { t: vec![], x: vec![], y: vec![] };
    for i in 0..t.len() {
        let (Some(s), Some(px), Some(py)) = (time[i], x[i], y[i]) else { continue };
        if status[i].as_deref().is_some_and(|v| v != "OnTrack") {
            continue;
        }
        // the feed gives decimetres
        out.t.push(s as f64 / 1e9);
        out.x.push(px / 10.0);
        out.y.push(py / 10.0);
    }
    Ok(Some(out))
}

/// The race line: points every LINE_STEP_M along the positions of one lap, from the line.
struct Line {
    x: Vec<f64>,
    y: Vec<f64>,
}

impl Line {
    fn from_lap(p: &Positions, start: f64, end: f64) -> Option<Line> {
        let idx: Vec<usize> = (0..p.t.len()).filter(|&i| p.t[i] >= start && p.t[i] <= end).collect();
        if idx.len() < 50 {
            return None;
        }
        let mut d = vec![0.0];
        for w in idx.windows(2) {
            d.push(d.last().unwrap() + (p.x[w[1]] - p.x[w[0]]).hypot(p.y[w[1]] - p.y[w[0]]));
        }
        let length = *d.last().unwrap();
        if length < 1000.0 {
            return None;
        }
        let xs: Vec<f64> = idx.iter().map(|&i| p.x[i]).collect();
        let ys: Vec<f64> = idx.iter().map(|&i| p.y[i]).collect();
        let n = (length / LINE_STEP_M) as usize;
        let grid: Vec<f64> = (0..n).map(|k| k as f64 * LINE_STEP_M).collect();
        Some(Line { x: grid.iter().map(|g| interp(*g, &d, &xs)).collect(), y: grid.iter().map(|g| interp(*g, &d, &ys)).collect() })
    }

    fn len(&self) -> usize {
        self.x.len()
    }

    /// Start the line at its point nearest (x, y).
    fn start_at(&mut self, x: f64, y: f64) {
        let (j, _) = self.nearest(x, y, None);
        self.x.rotate_left(j);
        self.y.rotate_left(j);
    }

    fn nearest(&self, x: f64, y: f64, near: Option<usize>) -> (usize, f64) {
        let n = self.len() as i64;
        let d2 = |j: usize| (self.x[j] - x).powi(2) + (self.y[j] - y).powi(2);
        let best = |it: &mut dyn Iterator<Item = usize>| it.map(|j| (j, d2(j))).min_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
        if let Some(i) = near {
            // cars move forward: look a little behind and further ahead
            let (j, e) = best(&mut (-20..80).map(|k| (i as i64 + k).rem_euclid(n) as usize));
            if e <= OFF_LINE_M * OFF_LINE_M {
                return (j, e);
            }
        }
        best(&mut (0..self.len()))
    }

    /// The car's race progress in laps at each of its positions: the share of the lap from its position on the line, the
    /// whole laps from its timing at that moment (lap n ends at progress n), so a lap count never drifts. The positions
    /// can run seconds out of step with timing, by a different and drifting amount for each car (2018-20 races, some
    /// 2026 cars by 20 s): their clock is set by the car's own line crossings, each pinned to the nearest timed lap end.
    fn progress(&self, p: &Positions, timed: &[(u32, f64, f64)]) -> (Vec<f64>, Vec<f64>) {
        let mut marks: Vec<(f64, f64)> = timed.iter().flat_map(|&(lap, s, e)| [(s, lap as f64 - 1.0), (e, lap as f64)]).collect();
        marks.sort_by(|a, b| a.0.total_cmp(&b.0));
        marks.dedup_by(|a, b| a.0 == b.0);
        if marks.len() < 2 {
            return (vec![], vec![]);
        }
        let (mt, mu): (Vec<f64>, Vec<f64>) = marks.into_iter().unzip();
        let n = self.len() as f64;
        let mut near = None;
        let share: Vec<f64> = (0..p.t.len()).map(|i| {
            let (j, _) = self.nearest(p.x[i], p.y[i], near);
            near = Some(j);
            j as f64 / n
        }).collect();
        let (clock_at, clock_off) = clock_offsets(&p.t, &share, &mt);
        let (mut t, mut u) = (vec![], vec![]);
        for i in 0..p.t.len() {
            let at = if clock_at.is_empty() { p.t[i] } else { p.t[i] - interp(p.t[i], &clock_at, &clock_off) };
            if at < mt[0] || at > *mt.last().unwrap() {
                continue;
            }
            let timing = interp(at, &mt, &mu);
            t.push(at);
            u.push(share[i] + (timing - share[i]).round());
        }
        (t, u)
    }
}

/// The positions' clock against timing: at each line crossing in the positions (the lap share falling from over 0.8 to
/// under 0.2), how far it is from the nearest timed lap end (within MAX_CLOCK_S), smoothed by a running median of five.
fn clock_offsets(t: &[f64], share: &[f64], ends: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let (mut at, mut off) = (vec![], vec![]);
    for k in 0..share.len().saturating_sub(1) {
        let (a, b) = (share[k], share[k + 1]);
        if a > 0.8 && b < 0.2 {
            let c = t[k] + (1.0 - a) / (1.0 + b - a) * (t[k + 1] - t[k]);
            let i = ends.partition_point(|e| *e < c);
            let e = [i.checked_sub(1), Some(i)].into_iter().flatten().filter_map(|i| ends.get(i)).min_by(|x, y| (*x - c).abs().total_cmp(&(*y - c).abs()));
            if let Some(e) = e.filter(|e| (*e - c).abs() <= MAX_CLOCK_S) {
                at.push(c);
                off.push(c - e);
            }
        }
    }
    let smooth = (0..off.len()).map(|i| {
        let mut w: Vec<f64> = off[i.saturating_sub(2)..(i + 3).min(off.len())].to_vec();
        w.sort_by(|a, b| a.total_cmp(b));
        w[w.len() / 2]
    }).collect();
    (at, smooth)
}

/// The numbered turn a pass at lap share `f` belongs to: the turn just behind when within EXIT_SHARE of it, else the
/// next turn ahead. `turns` = (lap share, name) in lap order.
fn turn_for(f: f64, turns: &[(f64, String)]) -> Option<String> {
    let behind = turns.iter().rev().find(|t| t.0 <= f).or(turns.last())?;
    if (f - behind.0).rem_euclid(1.0) < EXIT_SHARE {
        return Some(behind.1.clone());
    }
    Some(turns.iter().find(|t| t.0 >= f).or(turns.first())?.1.clone())
}

/// The last moment in `[from, to]` the passer's progress `a` goes from behind to ahead of `b`, with the passer still
/// ahead at `to`: the passer's progress then.
fn crossing(a: &(Vec<f64>, Vec<f64>), b: &(Vec<f64>, Vec<f64>), from: f64, to: f64) -> Option<f64> {
    if a.0.is_empty() || b.0.is_empty() {
        return None;
    }
    let steps = ((to - from) / TIME_STEP_S).ceil() as usize;
    let at = |k: usize| from + k as f64 * TIME_STEP_S;
    let diff = |k: usize| interp(at(k), &a.0, &a.1) - interp(at(k), &b.0, &b.1);
    if diff(steps) <= 0.0 {
        return None;
    }
    (0..steps).rev().find(|&k| diff(k) < 0.0).map(|k| interp(at(k + 1), &a.0, &a.1))
}

impl Product for PassPlaces {
    fn kind(&self) -> &'static str {
        "telemetry.passes"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 4: whole laps from each car's timing; positions' clock pinned to its line crossings (gaps up to 30 s); line
        //    start and turns from the layout map when it shares the race's frame
        4
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let (layouts, fps) = self.maps(data)?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let (Some(v), Some(layout)) = (data.session_versions.get(&s.session_id), layouts.get(&s.event_key)) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("circuits.maps/{layout}"), fps.get(layout).cloned().unwrap_or_else(|| "none".into()));
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let layout = self.maps(data)?.0.get(&info.event_key).context("no layout")?.clone();
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let name = if info.session_type == "S" { "sprint" } else { "race" };
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let session_row = |tx: &mut postgres::Transaction, reason: &str, counted: usize, placed: usize| -> Result<()> {
            tx.execute(
                "insert into analysis.pass_place_sessions (output_id, session_id, event_key, season, round, session, layout_id, measured,
                     reason, passes, placed)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
                &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &name, &layout, &reason.is_empty(),
                  &reason, &(counted as i32), &(placed as i32)],
            )?;
            Ok(())
        };
        let lap_table = Table::read(&dir.join("normalized/laps.parquet"))?;
        let rows = laps::from_table(&lap_table)?;
        let numbers = lap_table.strings("DriverNumber")?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let number_of: HashMap<String, String> = rows.iter().filter_map(|(i, l)| Some((l.driver.clone(), numbers[*i].clone()?))).collect();
        // the real start, as races.events reads it
        let rc = Table::read(&dir.join("normalized/race_control.parquet"))?;
        let (msg, lap) = (rc.strings("Message")?, rc.f64s("Lap")?);
        let mut order: Vec<usize> = (0..rc.len()).collect();
        if rc.has("Time") {
            let t = rc.i64s("Time")?;
            order.sort_by_key(|&i| (t[i].unwrap_or(i64::MAX), i));
        }
        let start = start_lap(&order.iter().filter_map(|&i| Some((lap[i], msg[i].as_deref()?))).collect::<Vec<_>>());
        let pass = passes(&session, start);
        if pass.is_empty() {
            return session_row(tx, "", 0, 0);
        }
        // each driver's timed laps: (lap, start, end) in session time
        let mut timed: HashMap<&str, Vec<(u32, f64, f64)>> = HashMap::new();
        let mut ends: HashMap<(&str, u32), f64> = HashMap::new();
        for l in &session {
            if let Some(t) = l.time {
                ends.insert((l.driver.as_str(), l.lap_number), t);
            }
        }
        for l in &session {
            let Some(end) = l.time else { continue };
            let Some(begin) = ends.get(&(l.driver.as_str(), l.lap_number.wrapping_sub(1))).copied().or(l.lap_time.map(|lt| end - lt)) else { continue };
            timed.entry(l.driver.as_str()).or_default().push((l.lap_number, begin, end));
        }
        // the race line: the race's fastest green lap without a stop that has positions
        let mut fastest: Vec<&Lap> = session.iter().filter(|l| l.is_green() && !l.is_pit_lap() && l.lap_time.is_some() && l.time.is_some()).collect();
        fastest.sort_by(|a, b| a.lap_time.unwrap().total_cmp(&b.lap_time.unwrap()));
        let pos_path = |code: &str| number_of.get(code).map(|n| dir.join(format!("source/pos_data/driver-{n}.parquet")));
        let mut line = None;
        for l in fastest.iter().take(30) {
            let Some(path) = pos_path(&l.driver) else { continue };
            let Some(p) = read_positions(&path)? else { continue };
            let end = l.time.unwrap();
            if let Some(found) = Line::from_lap(&p, end - l.lap_time.unwrap(), end) {
                line = Some(found);
                break;
            }
        }
        let Some(mut line) = line else { return session_row(tx, "no car positions for this session", pass.len(), 0) };
        // the layout's numbered turns as lap shares. When the map's points lie on the race line (the same frame), the line
        // starts at the map's start (the timing line) and each turn is placed at its own point; otherwise by its lap share
        let map = tx.query_opt("select points, corners, length_m from analysis.layout_maps_current where layout_id = $1 and kind = 'telemetry'", &[&layout])?;
        let mut turns: Vec<(f64, String)> = vec![];
        if let Some(row) = map {
            let (points, corners, length): (Value, Value, f64) = (row.get(0), row.get(1), row.get(2));
            // map points and corners are in decimetres, as the feed gives them
            let xy = |v: &Value, x: &str, y: &str| -> Option<(f64, f64)> { Some((v.get(x)?.as_f64()? / 10.0, v.get(y)?.as_f64()? / 10.0)) };
            let pts: Vec<(f64, f64)> = points.as_array().cloned().unwrap_or_default().iter().filter_map(|p| xy(p, "0", "1").or_else(|| {
                let a = p.as_array()?;
                Some((a.first()?.as_f64()? / 10.0, a.get(1)?.as_f64()? / 10.0))
            })).collect();
            let mut off: Vec<f64> = pts.iter().step_by(5).map(|&(x, y)| line.nearest(x, y, None).1.sqrt()).collect();
            off.sort_by(|a, b| a.total_cmp(b));
            let same = !off.is_empty() && off[off.len() / 2] <= SAME_FRAME_M;
            if same {
                line.start_at(pts[0].0, pts[0].1);
            }
            let n = line.len() as f64;
            turns = corners.as_array().cloned().unwrap_or_default().iter().filter_map(|t| {
                let name = format!("{}{}", t.get("number")?.as_i64()?, t.get("letter").and_then(Value::as_str).unwrap_or(""));
                let share = match (same, xy(t, "x", "y")) {
                    (true, Some((x, y))) => line.nearest(x, y, None).0 as f64 / n,
                    _ => t.get("distance_m")?.as_f64()? / length,
                };
                Some((share, name))
            }).collect();
        }
        turns.sort_by(|a, b| a.0.total_cmp(&b.0));
        // progress of every car in a pass
        let mut progress: HashMap<&str, (Vec<f64>, Vec<f64>)> = HashMap::new();
        for code in pass.iter().flat_map(|p| [p.1.as_str(), p.2.as_str()]) {
            if progress.contains_key(code) {
                continue;
            }
            let p = match pos_path(code) {
                Some(path) => read_positions(&path)?,
                None => None,
            };
            let lapped = timed.get(code).map(Vec::as_slice).unwrap_or(&[]);
            progress.insert(code, p.map(|p| line.progress(&p, lapped)).unwrap_or_default());
        }
        let mut placed = 0;
        for (lap, a, b, position) in &pass {
            let window = |c: &str| timed.get(c).and_then(|v| v.iter().find(|t| t.0 == *lap)).map(|t| (t.1, t.2));
            let at = match (window(a), window(b)) {
                (Some(wa), Some(wb)) => crossing(&progress[a.as_str()], &progress[b.as_str()], wa.0.min(wb.0) - 2.0, wa.1.max(wb.1) + 2.0),
                _ => None,
            };
            let share = at.map(|u| u.rem_euclid(1.0));
            let turn = share.and_then(|f| turn_for(f, &turns));
            placed += share.is_some() as usize;
            tx.execute(
                "insert into analysis.pass_places (output_id, session_id, lap, passer, passed, position, lap_share, turn)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[&output_id, &info.session_id, &(*lap as i32), a, b, &(*position as i32), &share, &turn],
            )?;
        }
        session_row(tx, "", pass.len(), placed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turns() -> Vec<(f64, String)> {
        vec![(0.1, "1".into()), (0.4, "4".into()), (0.9, "10".into())]
    }

    #[test]
    fn a_pass_belongs_to_the_turn_it_leads_into() {
        assert_eq!(turn_for(0.05, &turns()).as_deref(), Some("1"));
        assert_eq!(turn_for(0.3, &turns()).as_deref(), Some("4"));
        assert_eq!(turn_for(0.95, &turns()).as_deref(), Some("1"));
    }

    #[test]
    fn a_pass_just_after_a_turn_belongs_to_that_turn() {
        assert_eq!(turn_for(0.41, &turns()).as_deref(), Some("4"));
        assert_eq!(turn_for(0.91, &turns()).as_deref(), Some("10"));
        // across the line
        let late = vec![(0.1, "1".to_string()), (0.99, "16".to_string())];
        assert_eq!(turn_for(0.005, &late).as_deref(), Some("16"));
    }

    #[test]
    fn no_turns_no_place() {
        assert_eq!(turn_for(0.3, &[]), None);
    }

    #[test]
    fn the_last_crossing_with_the_passer_ahead_at_the_end() {
        let t: Vec<f64> = (0..100).map(|k| k as f64).collect();
        let b = (t.clone(), t.iter().map(|s| s * 0.01 + 0.005).collect());
        // ahead at 30 s, behind again, ahead for good from 60 s
        let a = (t.clone(), t.iter().map(|s| s * 0.01 + if (30.0..40.0).contains(s) || *s >= 60.0 { 0.01 } else { 0.0 }).collect());
        let u = crossing(&a, &b, 0.0, 99.0).unwrap();
        assert!((u - 0.60).abs() < 0.005, "{u}");
        // still behind at the end: no pass
        assert_eq!(crossing(&b, &a, 0.0, 99.0), None);
        assert_eq!(crossing(&(vec![], vec![]), &b, 0.0, 99.0), None);
    }

    #[test]
    fn the_positions_clock_is_pinned_to_each_timed_lap_end() {
        // an 80 s lap whose positions run 3 s late; lap ends at 80, 160, 240 s in timing
        let t: Vec<f64> = (0..2600).map(|k| k as f64 * 0.1).collect();
        let share: Vec<f64> = t.iter().map(|s| ((s - 3.0) / 80.0).rem_euclid(1.0)).collect();
        let (at, off) = clock_offsets(&t, &share, &[80.0, 160.0, 240.0]);
        assert_eq!(at.len(), 3);
        assert!(off.iter().all(|o| (o - 3.0).abs() < 0.05), "{off:?}");
        // a crossing far from any lap end is not used
        assert!(clock_offsets(&t, &share, &[120.0]).0.is_empty());
    }
}
