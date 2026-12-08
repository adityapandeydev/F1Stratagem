//! Per driver per scheduled qualifying (Q) and sprint qualifying (SQ) session: the 11
//! envelope bins, the deployment fade, and each session's circuit demand.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use anyhow::{Context, Result};

use super::numeric::{interp, mean, median, nanmean, pairwise_sum};
use super::track::{self, abs_curvature, braking_zones, corners, lap_trace, reference_lap, CarData, PosData, Trace, Zone};
use crate::archive::Archive;
use crate::table::Table;

pub const SESSION_TYPES: [&str; 2] = ["Q", "SQ"];
const WITHIN: f64 = 1.01;
const PER_DRIVER: usize = 3;
pub const REF_TRACES: usize = 5;
const FREE_S: f64 = 2.0;
const MIN_DROP: f64 = 40.0;
const ZONE_PAD: f64 = 50.0;
pub const ACC_BANDS: [(f64, f64); 5] = [(100.0, 150.0), (150.0, 200.0), (200.0, 250.0), (250.0, 300.0), (300.0, 1000.0)];
pub const BINS: [&str; 11] = [
    "acc_100", "acc_150", "acc_200", "acc_250", "acc_300", "brk_ge250", "brk_150_250", "brk_lt150", "cor_lt120",
    "cor_120_200", "cor_ge200",
];
pub const ACC: std::ops::Range<usize> = 0..5;
pub const BRK: std::ops::Range<usize> = 5..8;
pub const COR: std::ops::Range<usize> = 8..11;
const WET: [&str; 2] = ["INTERMEDIATE", "WET"];

/// One lap row of the timing feed, as needed here (times in ns).
#[derive(Clone, Debug)]
pub struct TimedLap {
    pub driver: String,
    pub lap_time: Option<i64>,
    pub start_date: Option<i64>,
    pub time: Option<i64>,
    pub s1: Option<i64>,
    pub s2: Option<i64>,
    pub pit_in: bool,
    pub pit_out: bool,
    pub accurate: bool,
    pub deleted: bool,
    pub compound: String,
    pub track_status: String,
}

pub fn read_laps(path: &Path) -> Result<Vec<TimedLap>> {
    let t = Table::read(path)?;
    let opt_i64 = |name: &str| -> Result<Vec<Option<i64>>> {
        if t.has(name) {
            t.i64s(name)
        } else {
            Ok(vec![None; t.len()])
        }
    };
    let opt_bool = |name: &str| -> Result<Vec<Option<bool>>> {
        if t.has(name) {
            t.bools(name)
        } else {
            Ok(vec![None; t.len()])
        }
    };
    let opt_str = |name: &str| -> Result<Vec<Option<String>>> {
        if t.has(name) {
            t.strings(name)
        } else {
            Ok(vec![None; t.len()])
        }
    };
    let driver = t.strings("DriverNumber")?;
    let (lap_time, start, time) = (opt_i64("LapTime")?, opt_i64("LapStartDate")?, opt_i64("Time")?);
    let (s1, s2) = (opt_i64("Sector1SessionTime")?, opt_i64("Sector2SessionTime")?);
    let (pit_in, pit_out) = (opt_i64("PitInTime")?, opt_i64("PitOutTime")?);
    let (accurate, deleted) = (opt_bool("IsAccurate")?, opt_bool("Deleted")?);
    let (compound, status) = (opt_str("Compound")?, opt_str("TrackStatus")?);
    Ok((0..t.len())
        .map(|i| TimedLap {
            driver: driver[i].clone().unwrap_or_default(),
            lap_time: lap_time[i],
            start_date: start[i],
            time: time[i],
            s1: s1[i],
            s2: s2[i],
            pit_in: pit_in[i].is_some(),
            pit_out: pit_out[i].is_some(),
            accurate: accurate[i].unwrap_or(false),
            deleted: deleted[i].unwrap_or(false),
            compound: compound[i].clone().unwrap_or_default().to_uppercase(),
            track_status: status[i].clone().unwrap_or_default(),
        })
        .collect())
}

/// Whether anyone ran intermediate or wet tyres in the session.
pub fn wet_running(laps: &[TimedLap]) -> bool {
    laps.iter().any(|l| WET.contains(&l.compound.as_str()))
}

/// Every clean lap (timed, accurate, not deleted, not an in or out lap, dry tyres,
/// green throughout), fastest first; laps with equal times in the order they were run
/// (the earlier lap counts first).
pub fn clean_all(laps: &[TimedLap]) -> Vec<usize> {
    let mut keep: Vec<usize> = (0..laps.len())
        .filter(|&i| {
            let l = &laps[i];
            l.lap_time.is_some()
                && l.start_date.is_some()
                && !l.pit_in
                && !l.pit_out
                && l.accurate
                && !l.deleted
                && !l.compound.is_empty()
                && !WET.contains(&l.compound.as_str())
                && l.compound != "UNKNOWN"
                && l.track_status == "1"
        })
        .collect();
    keep.sort_by_key(|&i| laps[i].lap_time);
    keep
}

/// Whether each lap had no other car cross the start line, the first or the second
/// sector line within 2.0 s before it (a missing time is not free).
pub fn free_laps(laps: &[TimedLap]) -> Vec<bool> {
    let secs = |v: Option<i64>| v.map(|ns| ns as f64 / 1e9).unwrap_or(f64::NAN);
    let start_of = |l: &TimedLap| match (l.time, l.lap_time) {
        (Some(t), Some(lt)) => (t - lt) as f64 / 1e9,
        _ => f64::NAN,
    };
    let points: [Vec<f64>; 3] = [
        laps.iter().map(start_of).collect(),
        laps.iter().map(|l| secs(l.s1)).collect(),
        laps.iter().map(|l| secs(l.s2)).collect(),
    ];
    let mut free = vec![true; laps.len()];
    for (k, mine) in points.iter().enumerate() {
        // every crossing of the line by any car (the start line is crossed at each lap's end too)
        let mut crossings: Vec<(f64, &str)> = Vec::new();
        if k == 0 {
            crossings.extend(laps.iter().map(|l| (secs(l.time), l.driver.as_str())));
        }
        crossings.extend(mine.iter().zip(laps).map(|(t, l)| (*t, l.driver.as_str())));
        crossings.retain(|(t, _)| !t.is_nan());
        crossings.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (i, lap) in laps.iter().enumerate() {
            let when = mine[i];
            if !when.is_finite() {
                free[i] = false;
                continue;
            }
            let lo = crossings.partition_point(|(t, _)| *t < when - FREE_S);
            let hi = crossings.partition_point(|(t, _)| *t < when);
            if crossings[lo..hi].iter().any(|(_, who)| *who != lap.driver) {
                free[i] = false;
            }
        }
    }
    free
}

/// Per-driver telemetry, read once.
pub(crate) struct Telemetry<'a> {
    dir: &'a Path,
    car: HashMap<String, Option<CarData>>,
    pos: HashMap<String, Option<PosData>>,
}

fn read_car(path: &Path) -> Result<Option<CarData>> {
    if !path.exists() {
        return Ok(None);
    }
    let t = Table::read(path)?;
    let date = t.i64s("Date")?;
    let speed = t.f64s("Speed")?;
    let throttle = t.f64s("Throttle")?;
    let drs = t.f64s("DRS")?;
    let mut out = CarData::default();
    for i in 0..t.len() {
        let Some(d) = date[i] else { continue };
        out.date.push(d);
        out.speed.push(speed[i].unwrap_or(f64::NAN));
        out.throttle.push(throttle[i].unwrap_or(f64::NAN));
        out.drs.push(drs[i].unwrap_or(f64::NAN));
    }
    Ok(Some(out))
}

pub(crate) fn read_pos(path: &Path) -> Result<Option<PosData>> {
    if !path.exists() {
        return Ok(None);
    }
    let t = Table::read(path)?;
    let date = t.i64s("Date")?;
    let x = t.f64s("X")?;
    let y = t.f64s("Y")?;
    let mut out = PosData::default();
    for i in 0..t.len() {
        let Some(d) = date[i] else { continue };
        out.date.push(d);
        out.x.push(x[i].unwrap_or(f64::NAN));
        out.y.push(y[i].unwrap_or(f64::NAN));
    }
    Ok(Some(out))
}

impl<'a> Telemetry<'a> {
    pub(crate) fn new(dir: &'a Path) -> Self {
        Self { dir, car: HashMap::new(), pos: HashMap::new() }
    }

    fn car(&mut self, driver: &str) -> Result<Option<&CarData>> {
        if !self.car.contains_key(driver) {
            let data = read_car(&self.dir.join(format!("source/car_data/driver-{driver}.parquet")))?;
            self.car.insert(driver.to_string(), data);
        }
        Ok(self.car[driver].as_ref())
    }

    pub(crate) fn trace(&mut self, lap: &TimedLap) -> Result<Option<Trace>> {
        if !self.pos.contains_key(&lap.driver) {
            let data = read_pos(&self.dir.join(format!("source/pos_data/driver-{}.parquet", lap.driver)))?;
            self.pos.insert(lap.driver.clone(), data);
        }
        self.car(&lap.driver)?;
        let (Some(car), Some(pos)) = (self.car[&lap.driver].as_ref(), self.pos[&lap.driver].as_ref()) else {
            return Ok(None);
        };
        Ok(lap_trace(car, pos, lap.start_date.unwrap(), lap.lap_time.unwrap()))
    }
}

/// One driver-session row: the 11 bins (NaN = not measured) and the fade.
#[derive(Clone, Debug)]
pub struct DriverRow {
    pub season: i64,
    pub event_key: String,
    pub session_id: String,
    pub session_type: String,
    pub driver_number: String,
    pub driver_id: Option<String>,
    pub lineage_id: Option<String>,
    pub laps_used: i64,
    pub bins: [f64; 11],
    pub fade: f64,
}

/// One session row: status for the coverage audit and, when measured, the circuit
/// demand of its reference lap.
#[derive(Clone, Debug)]
pub struct SessionRow {
    pub season: i64,
    pub event_key: String,
    pub session_id: String,
    pub session_type: String,
    pub entrants: i64,
    pub dry: bool,
    pub measured: bool,
    pub reason: String,
    pub sample_hz: f64,
    pub zones: Option<i64>,
    pub corners: Option<i64>,
    pub drivers_measured: Option<i64>,
    pub reference_drivers: Option<String>,
    pub demand: [f64; 11],
}

/// The envelope measurements of one lap trace against the session's reference.
fn lap_bins(trace: &Trace, reference: &Trace, zones: &[Zone], apexes: &[f64], kappa: &[f64], season: i64) -> ([f64; 11], f64) {
    let mut out = [f64::NAN; 11];
    let n = trace.speed.len();
    let v: Vec<f64> = trace.speed.iter().map(|s| s / 3.6).collect();
    let t = &trace.time;
    let full: Vec<bool> = trace.throttle.iter().map(|x| *x >= track::FULL_THROTTLE).collect();
    let closed: Vec<bool> = if season < 2026 { trace.drs_closed.clone() } else { vec![true; n] };
    // acceleration: time-weighted mean dv/dt over full-throttle, DRS-closed grid steps
    for (b, (lo, hi)) in super::extract::ACC_BANDS.iter().enumerate() {
        let (mut dv, mut dt) = (Vec::new(), Vec::new());
        for k in 0..n.saturating_sub(1) {
            let step = t[k + 1] - t[k];
            let mid = (trace.speed[k + 1] + trace.speed[k]) / 2.0;
            if full[k + 1] && full[k] && closed[k + 1] && closed[k] && step > 0.0 && mid >= *lo && mid < *hi {
                dv.push(v[k + 1] - v[k]);
                dt.push(step);
            }
        }
        let total = pairwise_sum(&dt);
        if total >= 0.5 {
            out[ACC.start + b] = pairwise_sum(&dv) / total;
        }
    }
    let d: Vec<f64> = trace.distance.iter().map(|x| x / trace.length() * reference.length()).collect();
    let rd = &reference.distance;
    let spd = &trace.speed;
    // braking: from the first point after the zone maximum at or below 95% of it, to the minimum
    let mut brk: [Vec<f64>; 3] = Default::default();
    for z in zones {
        let w: Vec<usize> = (0..n).filter(|&i| d[i] >= rd[z.peak] - ZONE_PAD && d[i] <= rd[z.low] + ZONE_PAD).collect();
        if w.len() < 3 {
            continue;
        }
        let top = first_extreme(&w, spd, |a, b| a > b);
        let after: Vec<usize> = w.iter().copied().filter(|&i| i > top).collect();
        let Some(&i0) = after.iter().find(|&&i| spd[i] <= 0.95 * spd[top]) else { continue };
        let rest: Vec<usize> = w.iter().copied().filter(|&i| i >= i0).collect();
        let i1 = first_extreme(&rest, spd, |a, b| a < b);
        if t[i1] - t[i0] <= 0.0 {
            continue;
        }
        let band = if z.entry >= 250.0 {
            0
        } else if z.entry >= 150.0 {
            1
        } else {
            2
        };
        brk[band].push((spd[i0] - spd[i1]) / 3.6 / (t[i1] - t[i0]));
    }
    for (b, values) in brk.iter().enumerate() {
        if !values.is_empty() {
            out[BRK.start + b] = mean(values);
        }
    }
    // cornering: lateral acceleration at each reference apex, the driver's speed at that location
    let mut cor: [Vec<f64>; 3] = Default::default();
    for (apex_d, kap) in apexes.iter().zip(kappa) {
        let ref_v = reference.speed[rd.partition_point(|x| x < apex_d).min(rd.len() - 1)];
        let vd = interp(*apex_d, &d, spd);
        let band = if ref_v < 120.0 {
            0
        } else if ref_v < 200.0 {
            1
        } else {
            2
        };
        cor[band].push((vd / 3.6).powi(2) * kap);
    }
    for (b, values) in cor.iter().enumerate() {
        if !values.is_empty() {
            out[COR.start + b] = mean(values);
        }
    }
    // descriptive: deployment fade on full-throttle stretches of at least 600 m
    let mut fades = Vec::new();
    let mut i = 0;
    while i < n {
        if full[i] {
            let mut j = i;
            while j + 1 < n && full[j + 1] {
                j += 1;
            }
            if d[j] - d[i] >= 600.0 && j - i >= 10 {
                let m = (j - i) as f64;
                let a = |s: usize, e: usize| if t[e] > t[s] { (v[e] - v[s]) / (t[e] - t[s]) } else { f64::NAN };
                fades.push(a(i + (0.7 * m) as usize, j) - a(i, i + (0.3 * m) as usize));
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    let fade = if fades.is_empty() { f64::NAN } else { nanmean(&fades) };
    (out, fade)
}

/// The first index of `idx` whose value beats all others under `better`.
fn first_extreme(idx: &[usize], values: &[f64], better: impl Fn(f64, f64) -> bool) -> usize {
    let mut best = idx[0];
    for &i in &idx[1..] {
        if better(values[i], values[best]) {
            best = i;
        }
    }
    best
}

/// Circuit demand from the reference lap: full-throttle time share per speed band;
/// braking zones per km per entry band; corners per km per apex band.
fn session_demand(reference: &Trace, zones: &[Zone], apex_i: &[usize]) -> [f64; 11] {
    let t = &reference.time;
    let n = t.len();
    let dt: Vec<f64> = (0..n).map(|k| if k + 1 < n { t[k + 1] - t[k] } else { 0.0 }).collect();
    let lap = pairwise_sum(&dt);
    let v = &reference.speed;
    let km = reference.length() / 1000.0;
    let mut out = [0.0; 11];
    for (b, (lo, hi)) in ACC_BANDS.iter().enumerate() {
        let sel: Vec<f64> = (0..n)
            .filter(|&k| reference.throttle[k] >= track::FULL_THROTTLE && v[k] >= *lo && v[k] < *hi)
            .map(|k| dt[k])
            .collect();
        out[b] = pairwise_sum(&sel) / lap;
    }
    let count = |f: &dyn Fn(f64) -> bool, xs: &mut dyn Iterator<Item = f64>| xs.filter(|x| f(*x)).count() as f64;
    out[5] = count(&|e| e >= 250.0, &mut zones.iter().map(|z| z.entry)) / km;
    out[6] = count(&|e| (150.0..250.0).contains(&e), &mut zones.iter().map(|z| z.entry)) / km;
    out[7] = count(&|e| e < 150.0, &mut zones.iter().map(|z| z.entry)) / km;
    out[8] = count(&|a| a < 120.0, &mut apex_i.iter().map(|&i| v[i])) / km;
    out[9] = count(&|a| (120.0..200.0).contains(&a), &mut apex_i.iter().map(|&i| v[i])) / km;
    out[10] = count(&|a| a >= 200.0, &mut apex_i.iter().map(|&i| v[i])) / km;
    out
}

/// A scheduled Q/SQ session from the archive's session list.
#[derive(Clone, Debug)]
pub struct ScheduledSession {
    pub session_id: String,
    pub event_key: String,
    pub season: i64,
    pub round: f64,
    pub session_type: String,
    /// Estimated availability (ns since epoch): last lap end, else scheduled start plus
    /// a nominal duration, plus a publication delay.
    pub available_at: i64,
}

/// Scheduled Q and SQ sessions of a season, in order of availability, excluding sealed rounds.
pub fn scheduled_sessions(archive: &Archive, season: i64) -> Result<Vec<ScheduledSession>> {
    let t = Table::read(&archive.root().join("reference/sessions.parquet"))?;
    let ids = t.strings("session_id")?;
    let events = t.strings("event_key")?;
    let seasons = t.i64s("season")?;
    let rounds = t.f64s("round")?;
    let types = t.strings("session_type")?;
    let last_end = t.i64s("last_lap_end_utc")?;
    let scheduled = t.i64s("scheduled_start_utc")?;
    let minute = 60 * 1_000_000_000i64;
    let mut out: Vec<ScheduledSession> = (0..t.len())
        .filter(|&i| seasons[i] == Some(season))
        .filter(|&i| types[i].as_deref().is_some_and(|s| SESSION_TYPES.contains(&s)))
        .filter(|&i| events[i].as_deref().is_some_and(|ev| !crate::pipeline::is_sealed(ev)))
        .map(|i| {
            let kind = types[i].clone().unwrap_or_default();
            let nominal = if kind == "Q" { 75 * minute } else { 60 * minute };
            let end = last_end[i].unwrap_or_else(|| scheduled[i].unwrap_or(0) + nominal);
            ScheduledSession {
                session_id: ids[i].clone().unwrap_or_default(),
                event_key: events[i].clone().unwrap_or_default(),
                season,
                round: rounds[i].unwrap_or(f64::NAN),
                session_type: kind,
                available_at: end + 30 * minute,
            }
        })
        .collect();
    out.sort_by_key(|s| s.available_at);
    Ok(out)
}

/// One entrant of a session: (driver number, driver id, lineage id).
pub type Entrant = (String, Option<String>, Option<String>);

/// Entrants per session from the archive's entrant list, in file order.
pub fn entrants(archive: &Archive) -> Result<HashMap<String, Vec<Entrant>>> {
    let t = Table::read(&archive.root().join("reference/entrants.parquet"))?;
    let ids = t.strings("session_id")?;
    let numbers = t.strings("driver_number")?;
    let drivers = t.strings("driver_id")?;
    let lineages = t.strings("lineage_id")?;
    let mut out: HashMap<String, Vec<Entrant>> = HashMap::new();
    for i in 0..t.len() {
        let Some(id) = ids[i].clone() else { continue };
        out.entry(id).or_default().push((numbers[i].clone().unwrap_or_default(), drivers[i].clone(), lineages[i].clone()));
    }
    Ok(out)
}

/// The driver rows and the session row of one session.
pub fn session_rows(archive: &Archive, session: &ScheduledSession, entrants: &[Entrant]) -> Result<(Vec<DriverRow>, SessionRow)> {
    let mut srow = SessionRow {
        season: session.season,
        event_key: session.event_key.clone(),
        session_id: session.session_id.clone(),
        session_type: session.session_type.clone(),
        entrants: entrants.len() as i64,
        dry: true,
        measured: false,
        reason: String::new(),
        sample_hz: f64::NAN,
        zones: None,
        corners: None,
        drivers_measured: None,
        reference_drivers: None,
        demand: [f64::NAN; 11],
    };
    let dir = archive.session_dir(&session.session_id)?;
    let laps = read_laps(&dir.join("normalized/laps.parquet")).context("reading laps")?;
    if laps.is_empty() {
        srow.reason = "no laps".into();
        return Ok((Vec::new(), srow));
    }
    if wet_running(&laps) {
        srow.dry = false;
        srow.reason = "wet running".into();
        return Ok((Vec::new(), srow));
    }
    let free = free_laps(&laps);
    let clean: Vec<usize> = clean_all(&laps).into_iter().filter(|&i| free[i]).collect();
    let mut by_driver: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for &i in &clean {
        by_driver.entry(laps[i].driver.as_str()).or_default().push(i);
    }
    let mut telemetry = Telemetry::new(&dir);
    // per driver: the selected laps with usable telemetry, fastest first
    let mut usable: Vec<(String, Vec<(i64, Trace)>)> = Vec::new();
    for (driver, rows) in &by_driver {
        let best = rows.iter().filter_map(|&i| laps[i].lap_time).min().unwrap();
        let limit = (best as f64 * WITHIN) as i64;
        let mut pick: Vec<usize> = rows.iter().copied().filter(|&i| laps[i].lap_time.unwrap() <= limit).collect();
        pick.sort_by_key(|&i| laps[i].lap_time);
        // the fastest PER_DRIVER laps whose telemetry is usable: a lap whose speed feed froze is passed over
        let mut pairs = Vec::new();
        for i in pick {
            if let Some(tr) = telemetry.trace(&laps[i])? {
                if !crate::corners::frozen_speed(&tr) {
                    pairs.push((laps[i].lap_time.unwrap(), tr));
                }
            }
            if pairs.len() == PER_DRIVER {
                break;
            }
        }
        if !pairs.is_empty() {
            usable.push((driver.to_string(), pairs));
        }
    }
    // the reference: the 5 drivers whose fastest usable lap is quickest, each with that lap's trace
    let mut order: Vec<usize> = (0..usable.len()).collect();
    order.sort_by_key(|&k| usable[k].1[0].0);
    order.truncate(REF_TRACES);
    if order.len() < REF_TRACES {
        srow.reason = format!("fewer than {REF_TRACES} reference traces");
        return Ok((Vec::new(), srow));
    }
    let reference = reference_lap(&order.iter().map(|&k| &usable[k].1[0].1).collect::<Vec<_>>());
    let table = corners(&reference);
    let kappa_all = abs_curvature(&reference);
    let rd = &reference.distance;
    let mut apex_i = Vec::new();
    for (start, end) in &table {
        let inside: Vec<usize> = (0..rd.len()).filter(|&i| rd[i] >= *start && rd[i] <= *end).collect();
        if !inside.is_empty() {
            apex_i.push(first_extreme(&inside, &reference.speed, |a, b| a < b));
        }
    }
    let apexes: Vec<f64> = apex_i.iter().map(|&i| rd[i]).collect();
    let kappa: Vec<f64> = apex_i.iter().map(|&i| kappa_all[i]).collect();
    let zones = braking_zones(&reference, MIN_DROP);
    let demand = session_demand(&reference, &zones, &apex_i);
    let fastest = usable[order[0]].0.clone();
    let hz = match telemetry.car(&fastest)? {
        Some(car) => {
            let mut dates: Vec<i64> = car.date.iter().copied().collect::<HashSet<_>>().into_iter().collect();
            dates.sort_unstable();
            let diffs: Vec<f64> = dates.windows(2).map(|w| (w[1] - w[0]) as f64 / 1e9).collect();
            1.0 / median(&diffs)
        }
        None => f64::NAN,
    };
    let team: HashMap<&str, &Entrant> = entrants.iter().map(|e| (e.0.as_str(), e)).collect();
    let mut rows = Vec::new();
    for (driver, pairs) in &usable {
        let per_lap: Vec<([f64; 11], f64)> =
            pairs.iter().map(|(_, tr)| lap_bins(tr, &reference, &zones, &apexes, &kappa, session.season)).collect();
        let mut bins = [f64::NAN; 11];
        for (b, slot) in bins.iter_mut().enumerate() {
            *slot = column_mean(per_lap.iter().map(|(v, _)| v[b]));
        }
        let fade = column_mean(per_lap.iter().map(|(_, f)| *f));
        let entrant = team.get(driver.as_str());
        rows.push(DriverRow {
            season: session.season,
            event_key: session.event_key.clone(),
            session_id: session.session_id.clone(),
            session_type: session.session_type.clone(),
            driver_number: driver.clone(),
            driver_id: entrant.and_then(|e| e.1.clone()),
            lineage_id: entrant.and_then(|e| e.2.clone()),
            laps_used: pairs.len() as i64,
            bins,
            fade,
        });
    }
    srow.measured = true;
    srow.sample_hz = hz;
    srow.zones = Some(zones.len() as i64);
    srow.corners = Some(apexes.len() as i64);
    srow.drivers_measured = Some(rows.len() as i64);
    srow.reference_drivers = Some(order.iter().map(|&k| usable[k].0.as_str()).collect::<Vec<_>>().join(";"));
    srow.demand = demand;
    Ok((rows, srow))
}

/// Mean over a driver's laps, skipping laps without the value; NaN if none has it.
fn column_mean(values: impl Iterator<Item = f64>) -> f64 {
    let v: Vec<f64> = values.collect();
    nanmean(&v)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(driver: &str, lap_time_ms: i64) -> TimedLap {
        TimedLap {
            driver: driver.into(),
            lap_time: Some(lap_time_ms * 1_000_000),
            start_date: Some(0),
            time: None,
            s1: None,
            s2: None,
            pit_in: false,
            pit_out: false,
            accurate: true,
            deleted: false,
            compound: "SOFT".into(),
            track_status: "1".into(),
        }
    }

    #[test]
    fn equal_lap_times_keep_the_earlier_lap_first() {
        let laps = vec![lap("20", 82_519), lap("20", 82_099), lap("20", 82_519), lap("20", 82_221)];
        assert_eq!(clean_all(&laps), vec![1, 3, 0, 2]);
    }

    #[test]
    fn unclean_laps_are_left_out() {
        let mut wet = lap("1", 90_000);
        wet.compound = "INTERMEDIATE".into();
        let mut yellow = lap("1", 90_000);
        yellow.track_status = "12".into();
        let mut out = lap("1", 90_000);
        out.pit_out = true;
        let laps = vec![wet, yellow, out, lap("1", 91_000)];
        assert_eq!(clean_all(&laps), vec![3]);
        assert!(wet_running(&laps));
    }
}
