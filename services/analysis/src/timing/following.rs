//! How closely a car can follow another (`laps.following`): every race from 2018.
//!
//! Laps: the racing laps of the clear-air and traffic measure ([`super::traffic`]: green, after lap 1, no pit lap, not
//! deleted, accurate, not in the two laps after a safety car, VSC or red flag, a known tyre age), on slick tyres, each
//! against what the adopted race fit gives for that driver on that lap and those tyres in clear air. Time lost: the lap's
//! time less that, in s and as % of the race's median racing lap. Gap: the smallest gap to the car physically ahead at the
//! three timing lines.
//!
//! A lap counts only when (1) the car ahead was not holding him up: the last other car to cross the finish line before him
//! (in-laps aside) did its lap at least as quickly as his clear-air time, and not over [`PULLING_AWAY_PCT`] of a lap
//! quicker (it was pulling away); and (2) no place changed: his place was the same on the laps before and after. A lap with
//! a pass makes the loss look two to three times larger, a lap behind a slower car measures that car.
//!
//! Per race, per band of the gap ([`BANDS`]): the laps counted and the sum of their time lost. The season figures, their
//! ranges and the gap from which no loss is measured are made by the API from these sums.
//!
//! Where it goes: the laps within 1 s ([`CLOSE`]) are laid on the car traces. The reference lap is the median of the race's
//! counted clear laps (over [`CLEAR_S`] behind) on lap fractions; its corners are its lowest speeds at least
//! [`MIN_DROP_KMH`] below the highest speed in the [`RUN_UP_M`] before them and the lowest within [`APEX_SPAN_M`] either
//! side. Kind by that lowest speed: slow under 120 km/h, medium 120-200, fast 200 and over (as in the corner checks).
//! Per lap and corner: the lowest speed within [`WINDOW_M`] of the corner as % of the reference's lowest there, averaged
//! over the corners of each kind; and the lap's highest speed (km/h). Each driver's own clear laps of the race (at least
//! [`MIN_CLEAR`] with a trace) give his level, with his tyres' age and the lap number taken out (least squares); a close
//! lap's figure is its value less that level (clipped to [`CLIP_PCT`] % and [`CLIP_KMH`] km/h). A lap whose speed feed is
//! frozen (one value for over [`FROZEN_S`] s) is not read.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};

use super::session_laps::{judge, Excluded};
use crate::envelope::extract::{read_laps, Telemetry, TimedLap};
use crate::envelope::numeric::{interp_all, median};
use crate::envelope::track::{reference_lap, Trace, STEP_M};
use crate::laps::{self, Gap, Lap};
use crate::pace::{self, Recipe};
use crate::pipeline::{versions::SessionInfo, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

pub const FIRST_SEASON: i64 = 2018;
/// Bands of the smallest gap to the car ahead (s): from (exclusive) to (inclusive). The last is the far reference.
pub const BANDS: [(f64, f64); 7] = [(0.0, 0.5), (0.5, 1.0), (1.0, 1.5), (1.5, 2.0), (2.0, 2.5), (2.5, 3.0), (3.0, 6.0)];
/// Close behind (s): the headline figure and the laps laid on the car traces; within 1 s, as for the tow and traffic.
pub const CLOSE: (f64, f64) = (0.0, 1.0);
/// A lap this many % of a lap quicker for the car ahead than the driver's clear-air time: it is pulling away.
pub const PULLING_AWAY_PCT: f64 = 1.5;
/// Clear laps for the traces: over this many s behind at all three timing lines.
pub const CLEAR_S: f64 = 2.5;
pub const MIN_CLEAR: usize = 8;
/// Clear laps with a trace a race needs for its reference lap.
pub const MIN_REFERENCE: usize = 30;
pub const MIN_DROP_KMH: f64 = 15.0;
pub const RUN_UP_M: f64 = 150.0;
pub const APEX_SPAN_M: f64 = 60.0;
pub const WINDOW_M: f64 = 40.0;
pub const FROZEN_S: f64 = 4.0;
pub const CLIP_PCT: f64 = 10.0;
pub const CLIP_KMH: f64 = 40.0;
pub const PARTS: [&str; 4] = ["slow", "medium", "fast", "top"];

/// One counted lap: its index in the session, the smallest gap ahead, time lost (s, % of the median lap).
#[derive(Clone, Debug, PartialEq)]
pub struct Counted {
    pub index: usize,
    pub gap: f64,
    pub lost_s: f64,
    pub lost_pct: f64,
}

/// Per band: laps, sum of % lost, sum of s lost.
pub type BandSums = [(i32, f64, f64); BANDS.len()];

fn smallest_gap(g: &[Gap; 3]) -> Option<f64> {
    let mut out = f64::INFINITY;
    for x in g {
        match x {
            Gap::Unknown => return None,
            Gap::NoCarAhead => {}
            Gap::Behind(s) => out = out.min(*s),
        }
    }
    Some(out)
}

/// The laps that count (see the module), with the clear laps over [`CLEAR_S`] behind marked for the traces.
/// `predicted`: the clear-air time of each lap of the session, when the fit places it.
pub fn counted(session: &[Lap], gaps: &[[Gap; 3]], judged: &[Option<Excluded>], predicted: &[Option<f64>]) -> (Vec<Counted>, Vec<usize>) {
    let racing = |i: usize| session[i].is_slick() && matches!(judged[i], None | Some(Excluded::Traffic)) && session[i].tyre_life.is_some();
    let times: Vec<f64> = (0..session.len()).filter(|&i| racing(i)).filter_map(|i| session[i].lap_time).collect();
    let med = median(&times);
    if !med.is_finite() {
        return (vec![], vec![]);
    }
    // finish-line crossings in time order, in-laps aside (they cross in the pit lane)
    let mut crossings: Vec<(f64, usize)> = session.iter().enumerate().filter(|(_, l)| !l.pit_in).filter_map(|(i, l)| Some((l.time?, i))).collect();
    crossings.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let rank: HashMap<usize, usize> = crossings.iter().enumerate().map(|(k, &(_, i))| (i, k)).collect();
    let place: HashMap<(&str, u32), u32> = session.iter().filter_map(|l| Some(((l.driver.as_str(), l.lap_number), l.position?))).collect();
    let mut out = vec![];
    let mut clear = vec![];
    for i in 0..session.len() {
        let (Some(pred), Some(t)) = (predicted[i], session[i].lap_time) else { continue };
        if !racing(i) {
            continue;
        }
        let Some(gap) = smallest_gap(&gaps[i]) else { continue };
        let l = &session[i];
        // no place changed either side of the lap
        let p = |n: u32| place.get(&(l.driver.as_str(), n)).copied();
        let Some(here) = p(l.lap_number) else { continue };
        if p(l.lap_number - 1) != Some(here) || p(l.lap_number + 1) != Some(here) {
            continue;
        }
        if gap > CLEAR_S {
            clear.push(i);
        }
        if gap.is_finite() {
            // the car ahead at the line: not slower than he could go alone, not pulling away
            let Some(&k) = rank.get(&i) else { continue };
            let Some(&(_, j)) = crossings[..k].iter().rev().find(|(_, j)| session[*j].driver != l.driver) else { continue };
            let Some(ahead) = session[j].lap_time else { continue };
            let held = 100.0 * (ahead - pred) / med;
            if held > 0.0 || held <= -PULLING_AWAY_PCT {
                continue;
            }
        }
        if BANDS.iter().any(|&(a, b)| gap > a && gap <= b) {
            out.push(Counted { index: i, gap, lost_s: t - pred, lost_pct: 100.0 * (t - pred) / med });
        }
    }
    (out, clear)
}

pub fn band_sums(laps: &[Counted]) -> BandSums {
    let mut out: BandSums = [(0, 0.0, 0.0); BANDS.len()];
    for c in laps {
        if let Some(k) = BANDS.iter().position(|&(a, b)| c.gap > a && c.gap <= b) {
            out[k].0 += 1;
            out[k].1 += c.lost_pct;
            out[k].2 += c.lost_s;
        }
    }
    out
}

/// Corners of a reference speed trace (5 m steps): (grid index of the lowest speed, its kind 0 slow, 1 medium, 2 fast).
pub fn corners(speed: &[f64]) -> Vec<(usize, usize)> {
    let n = speed.len();
    let step = STEP_M;
    let (span, run) = ((APEX_SPAN_M / step) as usize, (RUN_UP_M / step) as usize);
    let s: Vec<f64> = (0..n).map(|i| {
        let w = &speed[i.saturating_sub(1)..(i + 2).min(n)];
        w.iter().sum::<f64>() / w.len() as f64
    }).collect();
    let mut out = vec![];
    for i in run..n.saturating_sub(span) {
        let lo = i.saturating_sub(span);
        let around = &s[lo..=i + span];
        // the first of equal lowest speeds
        if around.iter().any(|&v| v < s[i]) || s[lo..i].iter().any(|&v| v == s[i]) {
            continue;
        }
        let before = s[i - run..i].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        if before - s[i] < MIN_DROP_KMH {
            continue;
        }
        let kind = if s[i] < 120.0 { 0 } else if s[i] < 200.0 { 1 } else { 2 };
        out.push((i, kind));
    }
    out
}

/// A lap's speed on the reference grid by lap fraction.
fn on_grid(t: &Trace, reference: &Trace) -> Vec<f64> {
    let (len, rlen) = (t.length(), reference.length());
    let at: Vec<f64> = reference.distance.iter().map(|d| d / rlen * len).collect();
    interp_all(&at, &t.distance, &t.speed)
}

fn frozen(t: &Trace) -> bool {
    let mut since = 0.0;
    for k in 1..t.speed.len() {
        if t.speed[k] == t.speed[k - 1] {
            since += t.time[k] - t.time[k - 1];
            if since > FROZEN_S {
                return true;
            }
        } else {
            since = 0.0;
        }
    }
    false
}

/// A lap's four figures: % at the slowest point of slow, medium, fast corners (NaN: none of that kind), highest speed.
fn lap_parts(speed: &[f64], reference: &[f64], apexes: &[(usize, usize)]) -> [f64; 4] {
    let w = (WINDOW_M / STEP_M) as usize;
    let mut sums = [(0.0, 0usize); 3];
    for &(i, kind) in apexes {
        let (a, b) = (i.saturating_sub(w), (i + w + 1).min(speed.len()));
        let lap = speed[a..b].iter().cloned().fold(f64::INFINITY, f64::min);
        let r = reference[a..b].iter().cloned().fold(f64::INFINITY, f64::min);
        if lap.is_finite() && r > 0.0 {
            sums[kind].0 += 100.0 * (lap / r - 1.0);
            sums[kind].1 += 1;
        }
    }
    let part = |k: usize| if sums[k].1 > 0 { sums[k].0 / sums[k].1 as f64 } else { f64::NAN };
    [part(0), part(1), part(2), speed.iter().cloned().fold(f64::NEG_INFINITY, f64::max)]
}

/// Least squares of y on [1, tyre age, lap number] over the clear laps, with a light ridge on the two slopes.
fn level(rows: &[(f64, f64, f64)]) -> Option<[f64; 3]> {
    let n = rows.len();
    let x = DMatrix::from_fn(n, 3, |r, c| match c { 0 => 1.0, 1 => rows[r].0, _ => rows[r].1 });
    let y = DVector::from_iterator(n, rows.iter().map(|r| r.2));
    let mut a = x.transpose() * &x;
    a[(1, 1)] += 1e-3;
    a[(2, 2)] += 1e-3;
    let b = a.lu().solve(&(x.transpose() * y))?;
    Some([b[0], b[1], b[2]])
}

/// Per part: corners of that kind at the circuit, laps, sum of the close laps' figures less the driver's level.
pub type PartSums = [(i32, i32, f64); 4];

pub enum Traced {
    Yes(PartSums),
    No(&'static str),
}

fn traces(dir: &Path, session: &[Lap], timed: &[&TimedLap], close: &[&Counted], clear: &[usize]) -> Result<Traced> {
    if !dir.join("source/car_data").exists() || !dir.join("source/pos_data").exists() {
        return Ok(Traced::No("No car traces were recorded for this race."));
    }
    let mut tel = Telemetry::new(dir);
    let mut trace = |i: usize| -> Result<Option<Trace>> {
        let t = timed[i];
        if t.start_date.is_none() || t.lap_time.is_none() {
            return Ok(None);
        }
        Ok(tel.trace(t)?.filter(|t| !frozen(t)))
    };
    let mut clear_traces: Vec<(usize, Trace)> = vec![];
    for &i in clear {
        if let Some(t) = trace(i)? {
            clear_traces.push((i, t));
        }
    }
    let mut close_traces: Vec<(usize, Trace)> = vec![];
    for c in close {
        if let Some(t) = trace(c.index)? {
            close_traces.push((c.index, t));
        }
    }
    if clear_traces.len() < MIN_REFERENCE {
        return Ok(Traced::No("Too few clear laps with a readable car trace."));
    }
    let reference = reference_lap(&clear_traces.iter().map(|(_, t)| t).collect::<Vec<_>>());
    let apexes = corners(&reference.speed);
    let mut out: PartSums = [(0, 0, 0.0); 4];
    for &(_, kind) in &apexes {
        out[kind].0 += 1;
    }
    let figures = |list: &[(usize, Trace)]| -> Vec<(usize, [f64; 4])> {
        list.iter().map(|(i, t)| (*i, lap_parts(&on_grid(t, &reference), &reference.speed, &apexes))).collect()
    };
    let (clear_f, close_f) = (figures(&clear_traces), figures(&close_traces));
    let mut by_driver: BTreeMap<&str, Vec<&(usize, [f64; 4])>> = BTreeMap::new();
    for f in &clear_f {
        by_driver.entry(session[f.0].driver.as_str()).or_default().push(f);
    }
    for (i, f) in &close_f {
        let l = &session[*i];
        let Some(own) = by_driver.get(l.driver.as_str()) else { continue };
        if own.len() < MIN_CLEAR {
            continue;
        }
        for p in 0..4 {
            if !f[p].is_finite() {
                continue;
            }
            let rows: Vec<(f64, f64, f64)> = own.iter().filter(|(_, g)| g[p].is_finite())
                .map(|(j, g)| (session[*j].tyre_life.unwrap_or(0.0), session[*j].lap_number as f64, g[p])).collect();
            if rows.len() < MIN_CLEAR {
                continue;
            }
            let Some(b) = level(&rows) else { continue };
            let expected = b[0] + b[1] * l.tyre_life.unwrap_or(0.0) + b[2] * l.lap_number as f64;
            let clip = if p == 3 { CLIP_KMH } else { CLIP_PCT };
            out[p].1 += 1;
            out[p].2 += (f[p] - expected).clamp(-clip, clip);
        }
    }
    Ok(Traced::Yes(out))
}

pub struct RaceFollowing {
    pub reason: Option<&'static str>,
    pub bands: BandSums,
    pub traced: Traced,
}

pub fn measure(dir: &Path) -> Result<RaceFollowing> {
    let path = dir.join("normalized/laps.parquet");
    let t = Table::read(&path).with_context(|| path.display().to_string())?;
    let rows = laps::from_table(&t)?;
    let all_timed = read_laps(&path)?;
    let timed: Vec<&TimedLap> = rows.iter().map(|(i, _)| &all_timed[*i]).collect();
    let session: Vec<Lap> = rows.into_iter().map(|(_, l)| l).collect();
    let gaps = laps::gaps_at_timing_lines(&session);
    let judged = judge(&session, &gaps);
    let placed: Vec<usize> = (0..session.len())
        .filter(|&i| session[i].is_slick() && matches!(judged[i], None | Some(Excluded::Traffic)) && session[i].tyre_life.is_some())
        .collect();
    let refs: Vec<&Lap> = placed.iter().map(|&i| &session[i]).collect();
    let mut predicted = vec![None; session.len()];
    for (&i, p) in placed.iter().zip(pace::clear_air_times(&session, &Recipe::standard(), &refs)) {
        predicted[i] = p;
    }
    let (laps, clear) = counted(&session, &gaps, &judged, &predicted);
    let bands = band_sums(&laps);
    if bands.iter().all(|b| b.0 == 0) {
        return Ok(RaceFollowing { reason: Some("No dry racing laps the race fit could place."), bands, traced: Traced::No("Not measured.") });
    }
    let close: Vec<&Counted> = laps.iter().filter(|c| c.gap > CLOSE.0 && c.gap <= CLOSE.1).collect();
    let traced = traces(dir, &session, &timed, &close, &clear)?;
    Ok(RaceFollowing { reason: None, bands, traced })
}

pub struct Following;

impl Product for Following {
    fn kind(&self) -> &'static str {
        "laps.following"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: the traces read every lap within 1 s
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && s.session_type == "R") {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info: &SessionInfo = data.sessions.get(&target.scope_key).context("unknown session")?;
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id);
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let season = info.season as i32;
        let m = measure(&dir)?;
        let (traced, trace_reason) = match &m.traced {
            Traced::Yes(_) => (true, ""),
            Traced::No(r) => (false, *r),
        };
        tx.execute(
            "insert into analysis.following_races (output_id, session_id, event_key, season, round, measured, reason, traced, trace_reason)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            &[&output_id, &info.session_id, &info.event_key, &season, &round, &m.reason.is_none(), &m.reason.unwrap_or(""), &traced, &trace_reason],
        )?;
        if m.reason.is_some() {
            return Ok(());
        }
        for (k, &(a, b)) in BANDS.iter().enumerate() {
            let (n, pct, s) = m.bands[k];
            tx.execute(
                "insert into analysis.following_gaps (output_id, session_id, event_key, season, round, gap_from, gap_to, laps, sum_pct, sum_s)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
                &[&output_id, &info.session_id, &info.event_key, &season, &round, &a, &b, &n, &pct, &s],
            )?;
        }
        if let Traced::Yes(parts) = &m.traced {
            for (k, part) in PARTS.iter().enumerate() {
                let (corners, n, sum) = parts[k];
                tx.execute(
                    "insert into analysis.following_speeds (output_id, session_id, event_key, season, round, part, corners, laps, sum_value)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                    &[&output_id, &info.session_id, &info.event_key, &season, &round, part, &corners, &n, &sum],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(driver: &str, n: u32, t: f64, end: f64, pos: u32) -> Lap {
        Lap { driver: driver.into(), team: String::new(), lap_number: n, lap_time: Some(t), time: Some(end),
            sector1_time: Some(end - t * 2.0 / 3.0), sector2_time: Some(end - t / 3.0), stint: Some(1), pit_in: false,
            pit_out: false, compound: Some("MEDIUM".into()), tyre_life: Some(n as f64), fresh_tyre: Some(true),
            track_status: Some("1".into()), position: Some(pos), deleted: false, accurate: true }
    }

    /// A leads, B follows 0.8 s behind at A's pace (counted, nothing lost), C follows B 0.7 s behind but B is slower than C
    /// could go (held up: not counted), D is far behind (the far band).
    #[test]
    fn laps_behind_a_slower_car_or_with_a_pass_do_not_count() {
        let mut laps = vec![];
        let (mut a, mut b, mut c, mut d) = (0.0, 0.8, 1.5, 5.0);
        for n in 1..=10u32 {
            a += 90.0;
            b += 90.0;
            c += 90.0;
            d += 90.0;
            laps.push(lap("A", n, 90.0, a, 1));
            laps.push(lap("B", n, 90.0, b, 2));
            laps.push(lap("C", n, 90.0, c, 3));
            laps.push(lap("D", n, 90.0, d, 4));
        }
        let gaps = laps::gaps_at_timing_lines(&laps);
        let judged = judge(&laps, &gaps);
        // clear-air times: A, B, D 90 s; C could do 89.5 s, so B (90 s) holds him up
        let predicted: Vec<Option<f64>> = laps.iter().map(|l| Some(if l.driver == "C" { 89.5 } else { 90.0 })).collect();
        let (got, clear) = counted(&laps, &gaps, &judged, &predicted);
        let by = |d: &str| got.iter().filter(|c| laps[c.index].driver == d).count();
        // laps 2-9 (lap 1 is the start, lap 10 has no next lap to show the place held)
        assert_eq!((by("B"), by("C"), by("D")), (8, 0, 8));
        assert!(got.iter().all(|c| c.lost_s.abs() < 1e-9));
        let sums = band_sums(&got);
        assert_eq!((sums[1].0, sums[6].0), (8, 8));
        // A (no car ahead) and D (3.5 s behind) are clear laps for the traces
        assert_eq!(clear.iter().filter(|&&i| laps[i].driver == "A").count(), 8);
        // a pass: B and C swap places on lap 5, so B's laps 4-6 no longer count
        let mut swapped = laps.clone();
        for l in swapped.iter_mut().filter(|l| l.lap_number == 5 && (l.driver == "B" || l.driver == "C")) {
            l.position = Some(if l.driver == "B" { 3 } else { 2 });
        }
        let (got, _) = counted(&swapped, &gaps, &judged, &predicted);
        assert_eq!(got.iter().filter(|c| swapped[c.index].driver == "B").count(), 5);
    }

    #[test]
    fn corners_of_a_speed_trace() {
        // 300 km/h, down to 90 (slow) at 1000 m, back up; down to 160 (medium) at 2500 m; a 10 km/h dip (not a corner) at 3500 m
        let speed: Vec<f64> = (0..900).map(|k| {
            let d = k as f64 * STEP_M;
            let dip = |at: f64, low: f64, w: f64| if (d - at).abs() < w { low + (300.0 - low) * (d - at).abs() / w } else { 300.0 };
            dip(1000.0, 90.0, 200.0).min(dip(2500.0, 160.0, 150.0)).min(dip(3500.0, 290.0, 100.0))
        }).collect();
        let c = corners(&speed);
        assert_eq!(c.len(), 2, "{c:?}");
        assert_eq!((c[0].0, c[0].1), (200, 0));
        assert_eq!((c[1].0, c[1].1), (500, 1));
    }
}
