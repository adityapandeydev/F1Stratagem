//! Every race and sprint since 1950 as a contest: who took part, in which car, in what order, and whose doing a stop was.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use anyhow::Result;
use postgres::Transaction;

use crate::champion_pace::EARLY;
use crate::pipeline::is_sealed;
use crate::table::Table;

/// Qualifying times since 1996.
pub const TIMES: &str = "external/f1db/tables/qualifying_times.parquet";
/// A lap slower than this many times the median of its part of qualifying is not a proper one.
const PROPER: f64 = 1.07;
/// Position of a car without one.
const LAST: i32 = 99;

/// How a driver's race ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    Ran,
    /// The driver's own mistake.
    Own,
    /// A collision or its damage: the blame is not recorded.
    Collision,
    /// The car, fuel, tyres, illness, a disqualification, or no cause given.
    NotOwn,
}

impl End {
    fn of(outcome: &str, cause: &str) -> End {
        match outcome {
            "ran" => End::Ran,
            "crash" if ["Spun off", "Accident", "Fatal accident"].contains(&cause) => End::Own,
            "crash" => End::Collision,
            _ => End::NotOwn,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Entry {
    pub driver: String,
    pub team: String,
    /// Before 1996 private teams ran a make's cars too, often older ones: each team's car is its own.
    pub entrant: String,
    pub position: i32,
    pub end: End,
    /// 0: from the pit lane, or not recorded.
    pub grid: i32,
    pub laps: Option<i32>,
    pub ms: Option<i64>,
    /// None: no qualifying result, or qualifying had nothing to gain with a heavy grid penalty known before it.
    pub qualifying: Option<i32>,
    /// The part of qualifying the driver reached, and whether a proper lap was set in it.
    pub part: u8,
    pub proper: bool,
    /// Less than 1 for a car shared by several drivers.
    pub share: f64,
}

#[derive(Debug, Clone)]
pub struct Contest {
    pub event: String,
    pub season: i64,
    pub sprint: bool,
    pub field: Vec<Entry>,
    /// How wet the race and qualifying were (0 to 1).
    pub wet: [f64; 2],
}

fn season(event: &str) -> i64 {
    event.split('-').next().and_then(|s| s.parse().ok()).unwrap_or(0)
}

pub fn median(mut v: Vec<f64>) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(f64::total_cmp);
    let m = v.len() / 2;
    if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2.0 }
}

/// (part reached, proper lap) of every driver with a record in qualifying, and the events that have records.
#[derive(Default)]
struct Laps {
    of: HashMap<(String, String), (u8, bool)>,
    /// Events where a driver without a record set no lap.
    complete: HashSet<String>,
}

/// From 2006 qualifying has three parts: a driver reached a part by running in it, or by being quicker in the one before than
/// someone who did. 1996 to 2005 is one session. Before that only a missing time is known.
fn proper_laps(root: &Path) -> Result<Laps> {
    let t = Table::read(&root.join(TIMES))?;
    let (ev, session, who, seg, ms) = (t.strings("event_key")?, t.strings("session")?, t.strings("driver_id")?, t.strings("segment")?, t.f64s("time_ms")?);
    // event -> part (0 to 2) -> driver -> time; a driver without a time is only in the list
    type Parts = ([BTreeMap<String, f64>; 3], Vec<String>);
    let mut parts: BTreeMap<String, Parts> = BTreeMap::new();
    let mut whole: BTreeMap<String, BTreeMap<String, Option<f64>>> = BTreeMap::new();
    for i in (0..t.len()).filter(|&i| session[i].as_deref() == Some("qualifying")) {
        let (Some(e), Some(d), Some(s)) = (&ev[i], &who[i], &seg[i]) else { continue };
        if is_sealed(e) {
            continue;
        }
        if season(e) >= 2006 {
            let x = parts.entry(e.clone()).or_default();
            x.1.push(d.clone());
            if let (Some(k), Some(ms)) = (["Q1", "Q2", "Q3"].iter().position(|q| q == s), ms[i]) {
                x.0[k].insert(d.clone(), ms);
            }
        } else if s == "Q" {
            whole.entry(e.clone()).or_default().insert(d.clone(), ms[i]);
        }
    }
    let t = Table::read(&root.join(EARLY))?;
    let (ev, who, ms) = (t.strings("event_key")?, t.strings("driver_id")?, t.f64s("time_ms")?);
    for i in 0..t.len() {
        let (Some(e), Some(d)) = (&ev[i], &who[i]) else { continue };
        if season(e) < 1996 {
            whole.entry(e.clone()).or_default().insert(d.clone(), ms[i]);
        }
    }
    let mut out = Laps::default();
    for (e, (times, seen)) in parts {
        let mid: Vec<f64> = times.iter().map(|t| median(t.values().copied().collect())).collect();
        for d in seen {
            let mut part = 0;
            for k in 1..3 {
                let (now, before) = (&times[k], &times[k - 1]);
                let quicker = || before.get(&d).is_some_and(|mine| now.keys().filter_map(|x| before.get(x)).any(|x| mine < x));
                if now.contains_key(&d) || (part == k - 1 && quicker()) {
                    part = k;
                }
            }
            let proper = times[part].get(&d).is_some_and(|t| *t <= PROPER * mid[part]);
            out.of.insert((e.clone(), d), (part as u8 + 1, proper));
        }
    }
    for (e, times) in whole {
        let set: Vec<f64> = times.values().flatten().copied().filter(|t| *t > 0.0).collect();
        if set.len() < 6 {
            continue;
        }
        let limit = if season(&e) < 1996 { f64::INFINITY } else { PROPER * median(set) };
        for (d, t) in times {
            out.of.insert((e.clone(), d), (1, t.is_some_and(|t| t > 0.0 && t <= limit)));
        }
        out.complete.insert(e);
    }
    Ok(out)
}

/// Exact outputs this reads, by kind.
pub struct Upstream {
    pub results: Vec<i64>,
    pub qualifying: Vec<i64>,
    pub reliability: Vec<i64>,
}

/// What the archive's own tables add to the results: the laps of qualifying, and the entrant every driver drove for before 1996.
pub struct Sheets {
    laps: Laps,
    entrants: HashMap<(String, String), String>,
}

impl Sheets {
    pub fn read(root: &Path) -> Result<Sheets> {
        let mut entrants = HashMap::new();
        let t = Table::read(&root.join(EARLY))?;
        for ((e, d), x) in t.strings("event_key")?.into_iter().zip(t.strings("driver_id")?).zip(t.strings("entrant_id")?) {
            if let (Some(e), Some(d), Some(x)) = (e, d, x) {
                entrants.insert((e, d), x);
            }
        }
        Ok(Sheets { laps: proper_laps(root)?, entrants })
    }
}

/// Every contest in the order they were held. `heavy`: (event, car number) of the heavy grid penalties known before qualifying.
pub fn load(tx: &mut Transaction, sheets: &Sheets, up: &Upstream, heavy: &HashSet<(String, String)>) -> Result<Vec<Contest>> {
    let Sheets { laps, entrants } = sheets;
    // how each car's race ended: by driver and number, and by number for the other drivers of a shared car
    let (mut ends, mut car_ends) = (HashMap::new(), HashMap::new());
    for r in tx.query("select event_key, driver_id, coalesce(car_number, ''), outcome, coalesce(cause, '') from analysis.reliability
                       where output_id = any($1) and started order by event_key, driver_id, car_number", &[&up.reliability])? {
        let (e, d, n): (String, String, String) = (r.get(0), r.get(1), r.get(2));
        let end = End::of(r.get(3), r.get(4));
        ends.insert((e.clone(), d, n.clone()), end);
        car_ends.insert((e, n), end);
    }
    let mut qualifying: HashMap<(String, String), i32> = HashMap::new();
    let mut qualified: HashSet<String> = HashSet::new();
    for r in tx.query("select event_key, driver_id, position from analysis.qualifying_results where output_id = any($1) and position is not null", &[&up.qualifying])? {
        let e: String = r.get(0);
        qualified.insert(e.clone());
        qualifying.insert((e, r.get(1)), r.get(2));
    }
    // (event, race after sprint) -> its entries with the car's number
    let mut held: BTreeMap<(String, bool), Vec<(String, Entry)>> = BTreeMap::new();
    for r in tx.query("select event_key, session, driver_id, constructor_id, coalesce(car_number, ''), position, coalesce(position_text, ''), grid, circuit_id, laps, time_ms::bigint
                       from analysis.event_results where output_id = any($1) order by event_key, session, position nulls last, driver_id", &[&up.results])? {
        let (event, driver, number): (String, String, String) = (r.get(0), r.get(2), r.get(4));
        let (text, circuit): (String, Option<String>) = (r.get(6), r.get(8));
        let (race, year) = (r.get::<_, String>(1) == "race", season(&event));
        // the Indianapolis 500 had its own field; withdrawn and not qualified are not starts
        if is_sealed(&event) || (circuit.as_deref() == Some("indianapolis") && year <= 1960) || text == "W" || text == "F" {
            continue;
        }
        let classified = !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
        let end = if text == "D" {
            End::NotOwn
        } else if race {
            let car = (event.clone(), number.clone());
            ends.get(&(event.clone(), driver.clone(), number.clone())).or_else(|| car_ends.get(&car)).copied().unwrap_or(End::NotOwn)
        } else if classified {
            End::Ran
        } else {
            End::NotOwn
        };
        let grid = r.get::<_, Option<i32>>(7).unwrap_or(0);
        let at = (event.clone(), driver.clone());
        let place = if heavy.contains(&(event.clone(), number.clone())) {
            None
        } else if qualified.contains(&event) {
            qualifying.get(&at).copied()
        } else {
            (grid > 0).then_some(grid)
        };
        let (part, proper) = laps.of.get(&at).copied().unwrap_or((1, !laps.complete.contains(&event)));
        held.entry((event, race)).or_default().push((number, Entry {
            entrant: if year < 1996 { entrants.get(&at).cloned().unwrap_or_default() } else { String::new() },
            driver,
            team: r.get(3),
            position: r.get::<_, Option<i32>>(5).filter(|p| *p > 0).unwrap_or(LAST),
            end,
            grid,
            laps: r.get::<_, Option<i32>>(9).filter(|_| classified),
            ms: r.get::<_, Option<i64>>(10).filter(|_| classified),
            qualifying: place.filter(|p| *p > 0),
            part,
            proper,
            share: 1.0,
        }));
    }
    Ok(held.into_iter().map(|((event, race), entries)| {
        let year = season(&event);
        let mut drivers: HashMap<String, f64> = HashMap::new();
        for (n, _) in &entries {
            *drivers.entry(n.clone()).or_default() += 1.0;
        }
        // a driver who drove several cars counts with the best
        let mut field: Vec<Entry> = Vec::new();
        for (n, mut x) in entries {
            if year < 1965 && !n.is_empty() {
                x.share = 1.0 / drivers[&n];
            }
            let rank = |x: &Entry| (x.end != End::Ran, x.position);
            match field.iter_mut().find(|y| y.driver == x.driver) {
                Some(y) if rank(&x) < rank(y) => *y = x,
                Some(_) => {}
                None => field.push(x),
            }
        }
        Contest { event, season: year, sprint: !race, field, wet: [0.0; 2] }
    }).collect())
}
