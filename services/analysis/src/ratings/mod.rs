//! Driver ratings (job `ratings.drivers`): every Grand Prix from 2018, each drive rated in seven categories against what was to
//! be expected of that car from that place: 90 = as expected, more is beyond it, without a ceiling; the race rating is their
//! weighted mean out of 10. The car is judged from the races up to that weekend and the teammate that day, never from the rated
//! drive. Learned figures come from 2018 to [`LEARNED_THROUGH`] only. Method: design/analysis/driver-ratings.md.

mod cars;
mod fights;
mod math;
mod red_flags;

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{DataVersions, Product, Stage, Target};
use crate::table::Table;
use cars::{Car, Field, Pace};
use fights::{FLap, FRace, Fights};
use math::{least_squares, mean, median, sd, spread};

pub const FIRST_SEASON: i64 = 2018;
/// Everything learned from data (how a car is judged, the usual finish, the chance of a pass, the size of one unit) comes from
/// the seasons up to this one; later races are rated with it and never change it.
pub const LEARNED_THROUGH: i64 = 2025;

/// The categories, their weights and their neutral scores (the average drive of 2018 to 2025): what a category counts as when it
/// says nothing about the driver.
pub const CATEGORIES: [(&str, f64, f64); 7] = [
    ("qualifying", 0.10, 80.0),
    ("race_pace", 0.20, 90.0),
    ("racecraft", 0.14, 87.0),
    ("consistency", 0.16, 80.0),
    ("result", 0.18, 90.0),
    ("overtaking", 0.11, 90.0),
    ("defending", 0.11, 90.0),
];

/// Penalty reasons that are the driver's doing (the team's, such as an unsafe release, are not).
const DRIVER_FAULT: [&str; 22] = [
    "COLLISION", "TRACK LIMITS", "LEAVING THE TRACK", "FORCING ANOTHER DRIVER", "FALSE START", "SPEEDING IN THE PIT LANE",
    "BLUE FLAG", "WEAVING", "CHANGE OF DIRECTION", "MOVING UNDER BRAKING", "DRIVING ERRATICALLY", "YELLOW FLAG",
    "SAFETY CAR INFRINGEMENT", "WHILE THE SAFETY CAR", "BEFORE THE SAFETY CAR LINE", "DANGEROUS", "PIT ENTRY",
    "PIT LANE WHEN CLOSED", "UNSAFE REJOIN", "CAR WIDTH", "STARTING", "OUT OF POSITION AT THE START",
];
/// As expected = 90; one unit (one standard deviation of all drives) is worth this many points.
const EXPECTED: f64 = 90.0;
const UNIT: f64 = 12.0;
const FLOOR: f64 = 30.0;
/// Race pace: clear laps a driver needs, and what a race not seen in full adds to the uncertainty (units of the scale).
const PACE_MIN_LAPS: i32 = 10;
const UNSEEN: f64 = 0.35;
/// A race is wet when more than this share of its laps was driven on intermediate or wet tyres.
const WET_SHARE: f64 = 0.2;
const PIT_EXCESS_S: f64 = 2.0;
const PENALTY_POINTS: f64 = 10.0;
/// Consistency: the score at the field's median lap scatter and the points per unit of ln(median / his).
const CONSISTENCY: (f64, f64) = (80.0, 35.0);
/// A grid penalty of this many places (or to the back, or the pit lane) known before qualifying: there was nothing to gain in it.
const HEAVY_PENALTY: i64 = 15;

pub(crate) fn season_of(event: &str) -> i64 {
    event.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0)
}

/// The regulation era a season belongs to (the car's trend never crosses one).
pub fn era(season: i64) -> i64 {
    match season {
        ..=2013 => 2009,
        2014..=2016 => 2014,
        2017..=2021 => 2017,
        2022..=2025 => 2022,
        2026..=2029 => 2026,
        _ => 2030,
    }
}

/// A place against what the car allowed: P1 = 100, the potential = 90, linear between; below the potential down to 30 for
/// last place.
pub fn place_score(actual: f64, potential: f64, n: f64) -> f64 {
    if actual <= 1.0 {
        100.0
    } else if actual <= potential {
        90.0 + 10.0 * (potential - actual) / (potential - 1.0).max(1.0)
    } else {
        (90.0 - 60.0 * (actual - potential) / (n - potential).max(1.0)).max(FLOOR)
    }
}

/// Units above (+) or below what was expected -> points: 90 as expected, no ceiling.
pub fn beyond(units: f64) -> f64 {
    (EXPECTED + UNIT * units).max(FLOOR)
}

/// The race rating out of 10 from the weighted mean of the categories (out of 100): above 9 it nears 10 and never reaches it, so
/// the order stays.
pub fn out_of_ten(mean: f64) -> f64 {
    let x = mean / 10.0;
    if x > 9.0 { 10.0 - (-(x - 9.0)).exp() } else { x }
}

/// One visit to the pit lane: the lap, the time lost (none where it could not be measured) and the condition.
#[derive(Debug, Clone)]
struct Visit {
    driver: String,
    lap: i32,
    loss_s: Option<f64>,
    condition: String,
}

/// What each measured stop cost without the penalty served at it. A penalty (driver, lap given, seconds; none for a drive-through
/// or a stop and go) is served at the driver's first visit from the lap it was given: a time penalty's seconds come off that
/// stop, and a visit for the other two is not a stop.
fn losses(mut visits: Vec<Visit>, penalties: &[(String, i32, Option<f64>)]) -> Vec<(String, f64, String)> {
    visits.sort_by(|a, b| (&a.driver, a.lap).cmp(&(&b.driver, b.lap)));
    let mut served: HashMap<usize, Option<f64>> = HashMap::new();
    for (driver, given, seconds) in penalties {
        if let Some(k) = visits.iter().position(|v| &v.driver == driver && v.lap >= *given) {
            let so_far = served.entry(k).or_insert(Some(0.0));
            *so_far = so_far.zip(*seconds).map(|(a, b)| a + b);
        }
    }
    visits.into_iter().enumerate().filter_map(|(k, v)| {
        let off = served.get(&k).copied().unwrap_or(Some(0.0))?;
        Some((v.driver, v.loss_s? - off, v.condition))
    }).collect()
}

#[derive(Debug, Clone)]
struct Entrant {
    code: String,
    driver: String,
    team: Option<String>,
    grid: Option<i32>,
    pit_lane: bool,
    lap1: Option<i32>,
    finish: Option<i32>,
    status: String,
    cause: Option<String>,
}

impl Entrant {
    /// He took the start: not "did not start", and not withdrawn before it (a car withdrawn during the race, which has a
    /// position after lap 1, started).
    fn started(&self) -> bool {
        self.status != "Did not start" && (self.cause.as_deref() != Some("Withdrew") || self.lap1.is_some())
    }
    fn classified(&self) -> bool {
        self.status == "Finished" || self.status == "Lapped" || self.status.starts_with('+')
    }
}

/// One qualifying result: the place, whether a time was set.
#[derive(Debug, Clone)]
struct Quali {
    position: i32,
    time: bool,
}

/// A measured race pace: the gap (% of a lap), its 80 % range and the clear laps behind it.
#[derive(Debug, Clone)]
struct RacePace {
    team: String,
    gap: f64,
    range: Option<(f64, f64)>,
    laps: i32,
}

#[derive(Default)]
struct Race {
    event: String,
    season: i64,
    round: i32,
    circuit: Option<String>,
    entrants: Vec<Entrant>,
    laps: Vec<FLap>,
    /// driver code -> (counted laps, lap scatter s): the site's one consistency figure, from laps.traffic
    consistency: HashMap<String, (i32, f64)>,
    neutral_ends: Vec<u32>,
    /// the lap at whose end the race is first run at racing speed (1, or later after a start behind the safety car)
    start_lap: u32,
    penalties: Vec<(String, String)>,
    /// (driver code, time lost s without a penalty served at the stop, condition)
    pits: Vec<(String, f64, String)>,
    race_pace: HashMap<String, RacePace>,
    /// driver id -> (team, gap %) of the main qualifying session
    quali_pace: HashMap<String, (String, f64)>,
    /// (driver id, kind) -> his skill going into the weekend
    skills: HashMap<(String, String), f64>,
    quali: HashMap<String, Quali>,
    /// driver id -> the heavy grid penalty published before qualifying, in words
    known_penalty: HashMap<String, String>,
    /// driver code -> the part of qualifying (1 to 3) that a red flag ended while he was out, when it decided his place
    cut_short: HashMap<String, u8>,
}

pub struct DriverRatings {
    up: OnceCell<Vec<(&'static str, HashMap<String, String>)>>,
}

/// The circuits are one output for every event.
const CIRCUITS: &str = "circuits";
const PENALTIES: &str = "reference/grid_penalties.parquet";
const SESSIONS: &str = "reference/sessions.parquet";

impl DriverRatings {
    pub fn new() -> Self {
        DriverRatings { up: OnceCell::new() }
    }

    /// Upstream fingerprints by kind and scope.
    fn upstream(&self, data: &DataVersions) -> Result<&Vec<(&'static str, HashMap<String, String>)>> {
        if self.up.get().is_none() {
            let products: Vec<Box<dyn Product>> = vec![
                Box::new(crate::timing::session_laps::SessionLaps::new()),
                Box::new(crate::timing::race_events::RaceEvents::new()),
                Box::new(crate::timing::pit_stops::PitStops::new()),
                Box::new(crate::timing::traffic::Traffic::new()),
                Box::new(crate::timing::race_pace::RacePaceRace::new()),
                Box::new(crate::car_quali::CarQualifyingPace::new()),
                Box::new(crate::weekend_skills::WeekendSkills::new()),
                Box::new(crate::history::results::EventTable::qualifying()),
                Box::new(crate::history::circuits::CircuitFacts::new()),
            ];
            let mut out = vec![];
            for p in products {
                let m = p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect();
                out.push((p.kind(), m));
            }
            let _ = self.up.set(out);
        }
        Ok(self.up.get().unwrap())
    }

    /// Each rated event's qualifying session.
    fn qualifying_sessions(data: &DataVersions) -> BTreeMap<String, String> {
        data.sessions.values().filter(|s| s.season >= FIRST_SEASON && s.session_type == "Q" && !crate::pipeline::is_sealed(&s.event_key))
            .map(|s| (s.session_id.clone(), s.event_key.clone())).collect()
    }

    /// The race sessions rated: Grands Prix from 2018 (sealed rounds are not in the data).
    fn sessions(data: &DataVersions) -> Vec<(String, String, i64)> {
        let mut out: Vec<(String, String, i64)> = data.sessions.values()
            .filter(|s| s.season >= FIRST_SEASON && s.session_type == "R" && !crate::pipeline::is_sealed(&s.event_key))
            .map(|s| (s.session_id.clone(), s.event_key.clone(), s.season)).collect();
        out.sort_by(|a, b| a.1.cmp(&b.1));
        out
    }
}

impl Default for DriverRatings {
    fn default() -> Self {
        Self::new()
    }
}

/// The heavy grid penalties for a Grand Prix that were published before its qualifying started: (event, car number) -> in words.
fn known_before_qualifying(data: &DataVersions) -> Result<BTreeMap<(String, String), String>> {
    let s = Table::read(&data.root().join(SESSIONS))?;
    let (ev, kind, start) = (s.strings("event_key")?, s.strings("session_type")?, s.i64s("scheduled_start_utc")?);
    let starts: HashMap<String, i64> = (0..s.len()).filter(|&i| kind[i].as_deref() == Some("Q")).filter_map(|i| Some((ev[i].clone()?, start[i]?))).collect();
    let t = Table::read(&data.root().join(PENALTIES))?;
    let (ev, served, num, places, back, pit, at, sup) = (t.strings("event_key")?, t.strings("served")?, t.strings("driver_number")?, t.i64s("places")?,
        t.bools("back_of_grid")?, t.bools("pit_lane")?, t.i64s("published_utc")?, t.i64s("superseded_utc")?);
    let mut by: BTreeMap<(String, String), (i64, bool, bool)> = BTreeMap::new();
    for i in (0..t.len()).filter(|&i| served[i].as_deref() == Some("R") && sup[i].is_none()) {
        let (Some(e), Some(n), Some(p)) = (&ev[i], &num[i], at[i]) else { continue };
        if crate::pipeline::is_sealed(e) || !starts.get(e).is_some_and(|s| p < *s) {
            continue;
        }
        let x = by.entry((e.clone(), n.clone())).or_default();
        x.0 += places[i].unwrap_or(0);
        x.1 |= back[i].unwrap_or(false);
        x.2 |= pit[i].unwrap_or(false);
    }
    Ok(by.into_iter().filter_map(|(k, (places, back, pit))| heavy(places, back, pit).map(|w| (k, w))).collect())
}

/// A penalty that put him at the back whatever he did in qualifying, in words.
fn heavy(places: i64, back: bool, pit: bool) -> Option<String> {
    if pit {
        Some("a start from the pit lane".into())
    } else if back {
        Some("a start from the back of the grid".into())
    } else {
        (places >= HEAVY_PENALTY).then(|| format!("a {places}-place grid penalty"))
    }
}

fn exact(tx: &mut postgres::Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx.query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
        &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

impl Product for DriverRatings {
    fn kind(&self) -> &'static str {
        "ratings.drivers"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 13: one scale for doing what the car allowed and going beyond it (owner 2026-12-14): the car judged without the rated
        //     drive, from races up to that weekend; result, race pace, overtaking and defending against what was to be expected,
        //     without a ceiling; the race story's consistency; neutral scores; new weights
        // 15: qualifying notes name the official place
        15
    }

    fn keeps_versions(&self) -> bool {
        false
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let sessions = Self::sessions(data);
        let Some(latest) = sessions.last().map(|s| s.1.clone()) else { return Ok(vec![]) };
        let seasons: HashSet<String> = sessions.iter().map(|s| s.2.to_string()).collect();
        let qualifying = Self::qualifying_sessions(data);
        let ids: HashSet<&String> = sessions.iter().flat_map(|s| [&s.0, &s.1]).chain(qualifying.keys()).collect();
        let mut inputs = Inputs::new();
        for (kind, fps) in self.upstream(data)? {
            for (scope, fp) in fps {
                if ids.contains(scope) || seasons.contains(scope) || scope == CIRCUITS {
                    inputs.insert(format!("{kind}/{scope}"), fp.clone());
                }
            }
        }
        inputs.insert("penalties/before_qualifying".into(), sha256(format!("{:?}", known_before_qualifying(data)?).as_bytes()));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, out_id: i64) -> Result<()> {
        // the exact upstream outputs this target names
        let mut ids: HashMap<&str, Vec<i64>> = HashMap::new();
        for (key, fp) in &target.inputs {
            let Some((kind, scope)) = key.split_once('/') else { continue };
            let Some(kind) = self.upstream(data)?.iter().find(|(k, _)| *k == kind).map(|(k, _)| *k) else { continue };
            ids.entry(kind).or_default().push(exact(tx, kind, scope, fp)?);
        }
        let mut races = load(tx, &Self::sessions(data), &ids, &known_before_qualifying(data)?)?;
        let mut cut = cut_short(tx, data, &ids)?;
        for r in &mut races {
            r.cut_short = cut.remove(&r.event).unwrap_or_default();
        }
        store(tx, out_id, &rate(&races)?)
    }
}

/// Per event: who lost his run to a red flag that ended the part of qualifying in which his place was decided.
fn cut_short(tx: &mut postgres::Transaction, data: &DataVersions, ids: &HashMap<&str, Vec<i64>>) -> Result<HashMap<String, HashMap<String, u8>>> {
    let none = vec![];
    let sessions = DriverRatings::qualifying_sessions(data);
    let mut parts: HashMap<String, HashMap<(String, i32), u8>> = HashMap::new();
    for r in tx.query("select session_id, driver_code, lap_number, segment from analysis.laps where output_id = any($1) and session = 'qualifying'
        and segment in ('Q1', 'Q2', 'Q3')", &[ids.get("laps.session").unwrap_or(&none)])? {
        let part = r.get::<_, String>(3).as_bytes()[1] - b'0';
        parts.entry(r.get(0)).or_default().insert((r.get(1), r.get(2)), part);
    }
    let mut out = HashMap::new();
    for (session, parts) in parts {
        let Some(event) = sessions.get(&session) else { continue };
        let dir = data.root().join("sessions").join(season_of(event).to_string()).join(&session).join("normalized");
        out.insert(event.clone(), red_flags::read(&dir, &parts)?);
    }
    Ok(out)
}

// ---- loading ---------------------------------------------------------------------------------------------------------

fn load(tx: &mut postgres::Transaction, sessions: &[(String, String, i64)], ids: &HashMap<&str, Vec<i64>>,
    known: &BTreeMap<(String, String), String>) -> Result<Vec<Race>> {
    let none = vec![];
    let id = |k: &str| ids.get(k).unwrap_or(&none);
    let mut races: BTreeMap<String, Race> = BTreeMap::new();
    let mut by_event: HashMap<String, String> = HashMap::new();
    for (sid, ev, season) in sessions {
        let round: i32 = ev.split_once('-').context("event key")?.1.parse()?;
        races.insert(sid.clone(), Race { event: ev.clone(), season: *season, round, start_lap: 1, ..Default::default() });
        by_event.insert(ev.clone(), sid.clone());
    }
    for r in tx.query("select event_key, circuit_id from analysis.event_circuits where output_id = any($1)", &[id("circuits.facts")])? {
        if let Some(race) = by_event.get(&r.get::<_, String>(0)).and_then(|s| races.get_mut(s)) {
            race.circuit = r.get(1);
        }
    }
    for r in tx.query("select session_id, driver_code, driver_id, team_id, grid, pit_lane_start, lap1, finish, status, cause, driver_number
        from analysis.race_event_drivers where output_id = any($1)", &[id("races.events")])? {
        let Some(race) = races.get_mut(&r.get::<_, String>(0)) else { continue };
        let Some(driver) = r.get::<_, Option<String>>(2) else { continue };
        if let Some(w) = known.get(&(race.event.clone(), r.get(10))) {
            race.known_penalty.insert(driver.clone(), w.clone());
        }
        race.entrants.push(Entrant { code: r.get(1), driver, team: r.get(3), grid: r.get(4), pit_lane: r.get(5), lap1: r.get(6),
            finish: r.get(7), status: r.get(8), cause: r.get(9) });
    }
    for r in tx.query("select session_id, to_lap from analysis.race_neutral where output_id = any($1) and to_lap is not null", &[id("races.events")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.neutral_ends.push(r.get::<_, i32>(1) as u32);
        }
    }
    // only decisions that cost the driver (not warnings, reprimands, damage flags or grid places)
    for r in tx.query("select session_id, driver_code, reason from analysis.race_penalties where output_id = any($1)
        and kind in ('time', 'drive_through', 'stop_go', 'black_flag')", &[id("races.events")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.penalties.push((r.get(1), r.get(2)));
        }
    }
    for r in tx.query("select session_id, driver_code, lap_number, lap_end_s, position, pit_in, pit_out, tyre_age, track_status, compound
        from analysis.laps where output_id = any($1) and session = 'race' and driver_id is not null", &[id("laps.session")])? {
        let Some(race) = races.get_mut(&r.get::<_, String>(0)) else { continue };
        race.laps.push(FLap { driver: r.get(1), lap: r.get::<_, i32>(2) as u32, end_s: r.get(3), position: r.get::<_, Option<i32>>(4).map(|p| p as u32),
            pit_in: r.get(5), pit_out: r.get(6), compound: r.get(9), tyre_age: r.get(7), status: r.get(8) });
    }
    let mut visits: HashMap<String, Vec<Visit>> = HashMap::new();
    for r in tx.query("select session_id, driver_code, lap, loss_s, condition from analysis.pit_stops where output_id = any($1) and session = 'race'",
        &[id("pits.stops")])? {
        visits.entry(r.get(0)).or_default().push(Visit { driver: r.get(1), lap: r.get(2), loss_s: r.get(3), condition: r.get(4) });
    }
    let mut served: HashMap<String, Vec<(String, i32, Option<f64>)>> = HashMap::new();
    for r in tx.query("select session_id, driver_code, lap, case when kind = 'time' then seconds end from analysis.race_penalties
        where output_id = any($1) and kind in ('time', 'drive_through', 'stop_go') and lap is not null", &[id("races.events")])? {
        served.entry(r.get(0)).or_default().push((r.get(1), r.get(2), r.get::<_, Option<i32>>(3).map(f64::from)));
    }
    for (sid, v) in visits {
        if let Some(race) = races.get_mut(&sid) {
            race.pits = losses(v, served.get(&sid).map(Vec::as_slice).unwrap_or(&[]));
        }
    }
    for r in tx.query("select session_id, start_lap from analysis.race_event_sessions where output_id = any($1)", &[id("races.events")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.start_lap = r.get::<_, i32>(1) as u32;
        }
    }
    for r in tx.query("select session_id, driver_code, consistency_laps, consistency_sd_s from analysis.traffic_drivers
        where output_id = any($1) and session = 'race' and consistency_sd_s > 0", &[id("laps.traffic")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.consistency.insert(r.get(1), (r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select session_id, driver_id, team_id, gap_pct, interval_pct_lo, interval_pct_hi, laps
        from analysis.race_pace_drivers where output_id = any($1) and driver_id is not null and team_id is not null", &[id("pace.race")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            let range = r.get::<_, Option<f64>>(4).zip(r.get::<_, Option<f64>>(5));
            race.race_pace.insert(r.get(1), RacePace { team: r.get(2), gap: r.get(3), range, laps: r.get(6) });
        }
    }
    for r in tx.query("select distinct on (event_key, driver_id) event_key, driver_id, team_id, gap_pct from analysis.car_quali_drivers
        where output_id = any($1) and session in ('qualifying', 'qualifying_1') and in_main order by event_key, driver_id, session",
        &[id("pace.car_qualifying")])? {
        if let Some(race) = by_event.get(&r.get::<_, String>(0)).and_then(|s| races.get_mut(s)) {
            race.quali_pace.insert(r.get(1), (r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select event_key, driver_id, kind, skill_pct from analysis.driver_skills where output_id = any($1)", &[id("skills.weekend")])? {
        if let Some(race) = by_event.get(&r.get::<_, String>(0)).and_then(|s| races.get_mut(s)) {
            race.skills.insert((r.get(1), r.get(2)), r.get(3));
        }
    }
    // two drivers at one place in the source: the one who got further first, then the quicker
    for r in tx.query("select event_key, driver_id, (row_number() over (partition by event_key order by position, nullif(q3, '') is null,
            nullif(q2, '') is null, coalesce(nullif(q3, ''), nullif(q2, ''), nullif(q1, '')), driver_id))::int,
            coalesce(nullif(q1, ''), nullif(q2, ''), nullif(q3, '')) is not null
        from analysis.qualifying_results where output_id = any($1) and position is not null", &[id("results.qualifying")])? {
        if let Some(race) = by_event.get(&r.get::<_, String>(0)).and_then(|s| races.get_mut(s)) {
            race.quali.insert(r.get(1), Quali { position: r.get(2), time: r.get(3) });
        }
    }
    // every list in a fixed order, whatever order the database returned it in
    for race in races.values_mut() {
        race.neutral_ends.sort_unstable();
        race.neutral_ends.dedup();
        race.entrants.sort_by(|a, b| a.code.cmp(&b.code));
        race.penalties.sort();
        race.laps.sort_by(|a, b| (a.lap, &a.driver).cmp(&(b.lap, &b.driver)));
        race.pits.sort_by(|a, b| (&a.0, &a.2).cmp(&(&b.0, &b.2)).then(a.1.total_cmp(&b.1)));
    }
    let mut out: Vec<Race> = races.into_values().filter(|r| !r.entrants.is_empty()).collect();
    out.sort_by(|a, b| (a.season, a.round).cmp(&(b.season, b.round)));
    Ok(out)
}

// ---- the rating ------------------------------------------------------------------------------------------------------

pub struct RatedRace {
    pub event: String,
    pub season: i64,
    pub round: i32,
    drivers: Vec<Rated>,
}

/// A category's score (none: nothing to measure, its weight goes to the others) and what it rests on. Neutral: it counts as the
/// average drive because it says nothing about the driver.
#[derive(Debug, Clone)]
struct Score {
    score: Option<f64>,
    neutral: bool,
    detail: String,
}

fn scored(v: f64, detail: String) -> Score {
    Score { score: Some(v), neutral: false, detail }
}

fn nothing(detail: &str) -> Score {
    Score { score: None, neutral: false, detail: detail.into() }
}

/// What the pages show of a drive beside its scores.
#[derive(Debug, Clone, Default)]
struct Facts {
    wet: bool,
    grid: Option<i32>,
    finish: i32,
    finishers: i32,
    expected_finish: f64,
    pace_pct: Option<f64>,
    clear_laps: Option<i32>,
    fights: Fights,
    scatter: Option<(f64, f64)>,
}

/// One starter: status = why he is not rated (did not finish), none when rated.
struct Rated {
    driver: String,
    code: String,
    team: Option<String>,
    status: Option<String>,
    cats: BTreeMap<&'static str, Score>,
    facts: Facts,
}

type Key = (String, String);

/// A driver's race pace beyond his car's: in units (one = the spread of all drives), in % of a lap, and the clear laps behind it.
#[derive(Debug, Clone, Copy)]
struct Beyond {
    units: f64,
    pct: f64,
    laps: i32,
}

fn pace_beyond(races: &[Race], field: &Field, cars: &HashMap<Key, Car>) -> HashMap<Key, Beyond> {
    struct P {
        key: Key,
        unit: f64,
        beyond: f64,
        laps: f64,
        race_laps: f64,
        se: f64,
        car_sd: f64,
        learned: bool,
    }
    let by: HashMap<&str, &Race> = races.iter().map(|r| (r.event.as_str(), r)).collect();
    let mut groups: BTreeMap<&str, Vec<P>> = BTreeMap::new();
    for d in &field.drivers {
        let Some(race) = by.get(d.p.event.as_str()) else { continue };
        let (key, rp) = ((d.p.event.clone(), d.p.driver.clone()), &race.race_pace[&d.p.driver]);
        let car = cars[&key];
        groups.entry(&race.event).or_default().push(P { beyond: d.gap - car.level, unit: d.unit, laps: f64::from(rp.laps), car_sd: car.sd,
            race_laps: f64::from(race.laps.iter().map(|l| l.lap).max().unwrap_or(1)), se: rp.range.map_or(0.0, |(lo, hi)| (hi - lo) / 2.5632 / d.unit),
            learned: race.season <= LEARNED_THROUGH, key });
    }
    let mut all: Vec<P> = vec![];
    for (_, mut g) in groups {
        let mid = median(&g.iter().map(|p| p.beyond).collect::<Vec<_>>()).unwrap_or(0.0);
        g.iter_mut().for_each(|p| p.beyond = mid - p.beyond);
        all.extend(g);
    }
    let old: Vec<&P> = all.iter().filter(|p| p.learned).collect();
    // the quickest driver of a race is the zero of its gaps and has no range of his own: at least the usual range of that many laps
    let per_lap = median(&old.iter().filter(|p| p.se > 0.0).map(|p| p.se * p.laps.sqrt()).collect::<Vec<_>>()).unwrap_or(0.0);
    let v = spread(&old.iter().map(|p| p.beyond).collect::<Vec<_>>()).unwrap_or(1.0).powi(2);
    // the less sure the pace and the car, the closer to as expected
    let sure = |p: &P| {
        let seen = (p.laps / p.race_laps).min(1.0);
        let e = p.se.max(per_lap / p.laps.sqrt()).powi(2) + (UNSEEN * (1.0 - seen)).powi(2) + 0.5 * p.car_sd.powi(2);
        p.beyond * v / (v + e)
    };
    let one = sd(&old.iter().map(|p| sure(p)).collect::<Vec<_>>());
    all.iter().map(|p| (p.key.clone(), Beyond { units: sure(p) / one, pct: p.beyond * p.unit, laps: p.laps as i32 })).collect()
}

/// Places his team's slow stops cost him: the green-flag stops more than 2 s over the race's median loss add up to an excess;
/// the finishers on his lap count who beat him by less than it, at most one for every 2 s.
fn lost_to_slow_stops(r: &Race, fin: &[&Entrant], j: usize, last_end: &HashMap<&str, (u32, f64)>) -> f64 {
    let green: Vec<f64> = r.pits.iter().filter(|(_, _, c)| c == "green").map(|(_, l, _)| *l).collect();
    let Some(usual) = median(&green) else { return 0.0 };
    let me = &fin[j].code;
    let excess: f64 = r.pits.iter().filter(|(c, l, cond)| c == me && cond == "green" && l - usual > PIT_EXCESS_S).map(|(_, l, _)| l - usual).sum();
    let Some(&(lap, t)) = last_end.get(me.as_str()).filter(|_| excess > 0.0) else { return 0.0 };
    let beat = fin[..j].iter().filter(|f| last_end.get(f.code.as_str()).is_some_and(|&(l2, t2)| l2 == lap && t - t2 < excess)).count() as f64;
    beat.min((excess / 2.0).floor())
}

/// Racecraft: the start and every restart against where he began them, less 10 for each penalty that was his doing.
fn racecraft(r: &Race, e: &Entrant, n: f64) -> Score {
    let at = |lap: u32| r.laps.iter().find(|l| l.lap == lap && l.driver == e.code);
    let mut obs: Vec<(f64, String)> = vec![];
    if let (Some(g), Some(l1), false) = (e.grid, e.lap1, e.pit_lane) {
        if g > 0 {
            obs.push((place_score(l1 as f64, g as f64, n), format!("start P{g} to P{l1}")));
        }
    }
    // every start counts once: a neutralisation that ended before the real start (a start behind the safety car) is the start
    // itself, already scored above; the starts are averaged, so more of them never add weight
    for &end in r.neutral_ends.iter().filter(|&&end| end >= r.start_lap) {
        if let (Some(a), Some(b1), Some(b)) = (at(end), at(end + 1), at(end + 2)) {
            if let (Some(p0), Some(p2)) = (a.position, b.position) {
                if ![a, b1, b].iter().any(|l| l.pit_in || l.pit_out) {
                    obs.push((place_score(p2 as f64, p0 as f64, n), format!("restart P{p0} to P{p2}")));
                }
            }
        }
    }
    let pens: Vec<&String> = r.penalties.iter().filter(|(c, reason)| c == &e.code && DRIVER_FAULT.iter().any(|k| reason.to_uppercase().contains(k)))
        .map(|(_, reason)| reason).collect();
    if obs.is_empty() && pens.is_empty() {
        return nothing("no start or restart to judge");
    }
    let base = if obs.is_empty() { 90.0 } else { obs.iter().map(|o| o.0).sum::<f64>() / obs.len() as f64 };
    let mut how: Vec<String> = obs.into_iter().map(|o| o.1).collect();
    how.extend(pens.iter().map(|p| format!("penalty: {}", p.to_lowercase())));
    scored((base - PENALTY_POINTS * pens.len() as f64).clamp(0.0, 100.0), how.join("; "))
}

/// The detail of a qualifying without a time and without a known reason (the review looks for it).
pub const NO_TIME: &str = "no time set";

/// The qualifying scores of a race: the place by the time set against the place the car was good for, the car judged without
/// his own lap. Never below neutral with a penalty known beforehand that put him at the back anyway, or when a red flag ended
/// the part that decided his place while he was out on a run. No time set: neutral, until the review says it was his own doing.
fn qualifying(r: &Race, started: &[&Entrant], car: &dyn Fn(&Entrant) -> f64) -> HashMap<String, Score> {
    let neutral = CATEGORIES[0].2;
    let mut set: Vec<(&Entrant, i32)> = started.iter().filter_map(|e| r.quali.get(&e.driver).filter(|q| q.time).map(|q| (*e, q.position))).collect();
    set.sort_by_key(|x| x.1);
    let n = set.len() as f64;
    let cars: Vec<f64> = set.iter().map(|(e, _)| car(e)).collect();
    let mut out = HashMap::new();
    for (i, (e, _)) in set.iter().enumerate() {
        let place = i as f64 + 1.0;
        // scored among the cars that started; one that qualified ahead and did not start still took its official place
        let official = set[i].1;
        let named = if official == i as i32 + 1 { format!("P{official} of {n:.0}") } else { format!("P{official} (place {place:.0} of the {n:.0} who started)") };
        let good_for = 1.0 + set.iter().zip(&cars).filter(|((o, _), c)| o.team != e.team && **c < cars[i]).count() as f64;
        let v = place_score(place, good_for, n);
        let why = r.known_penalty.get(&e.driver).map(|w| format!("{w} was known before qualifying, so there was nothing to gain"))
            .or_else(|| r.cut_short.get(&e.code).map(|q| format!("a red flag ended Q{q} while he was out on his run")));
        out.insert(e.driver.clone(), match why {
            Some(w) if v < neutral => Score { score: Some(neutral), neutral: true, detail: format!("P{official}; {w}") },
            _ => scored(v, format!("{named} in a car good for P{good_for:.0}")),
        });
    }
    for e in started {
        out.entry(e.driver.clone()).or_insert_with(|| Score { score: Some(neutral), neutral: true, detail: match r.known_penalty.get(&e.driver) {
            Some(w) => format!("{NO_TIME}; {w} was known before qualifying, so there was nothing to gain"),
            None => NO_TIME.into(),
        } });
    }
    out
}

/// One classified finisher for the result: the place counts by ln(finishers / place), so halving it always counts the same.
struct Finish<'a> {
    race: usize,
    e: &'a Entrant,
    n: f64,
    place: f64,
    slow: f64,
    value: f64,
    x: Vec<f64>,
}

fn rate(races: &[Race]) -> Result<Vec<RatedRace>> {
    let paces = |kind: &str, of: &dyn Fn(&Race) -> Vec<(String, String, f64)>| -> Vec<Pace> {
        races.iter().flat_map(|r| {
            let mut v = of(r);
            v.sort_by(|a, b| a.0.cmp(&b.0));
            v.into_iter().map(|(driver, team, gap)| Pace { skill: r.skills.get(&(driver.clone(), kind.to_string())).copied().unwrap_or(0.0),
                event: r.event.clone(), driver, team, gap }).collect::<Vec<_>>()
        }).collect()
    };
    let quali = Field::new(paces("qualifying", &|r| r.quali_pace.iter().map(|(d, (t, g))| (d.clone(), t.clone(), *g)).collect()));
    let quali_car = quali.cars(None);
    let field = Field::new(paces("race", &|r| r.race_pace.iter().map(|(d, p)| (d.clone(), p.team.clone(), p.gap)).collect()));
    let race_car = field.cars(Some(&quali.teammates()));
    let pace = pace_beyond(races, &field, &race_car);

    // the trend of a team going into a weekend: for a driver without a measured pace, and for the fights
    let trend = |f: &Field, r: &Race, team: &Option<String>| team.as_ref().map_or(0.0, |t| f.trend(&r.event, t).0);
    let started: Vec<Vec<&Entrant>> = races.iter().map(|r| r.entrants.iter().filter(|e| e.started()).collect()).collect();
    let fraces: Vec<FRace> = races.iter().zip(&started).map(|(r, s)| FRace { event: &r.event, laps: &r.laps, start_lap: r.start_lap,
        excluded: r.neutral_ends.iter().flat_map(|e| [e + 1, e + 2]).collect(), circuit: r.circuit.as_deref(),
        car: s.iter().map(|e| (e.code.as_str(), trend(&field, r, &e.team))).collect() }).collect();
    let fought = fights::fights(&fraces).context("the fights could not be fitted")?;

    let mut finishes: Vec<Finish> = vec![];
    let mut wet = vec![];
    for (k, r) in races.iter().enumerate() {
        wet.push(r.laps.iter().filter(|l| l.wet_tyre()).count() as f64 / r.laps.len().max(1) as f64 > WET_SHARE);
        let mut fin: Vec<&Entrant> = started[k].iter().copied().filter(|e| e.classified() && e.finish.is_some()).collect();
        fin.sort_by_key(|e| e.finish);
        let n = fin.len() as f64;
        let back = started[k].len() as i32 + 1;
        let slot = |e: &Entrant| match e.grid { Some(g) if g > 0 && !e.pit_lane => g, _ => back };
        let last_end: HashMap<&str, (u32, f64)> = r.laps.iter().filter_map(|l| l.end_s.map(|t| (l.driver.as_str(), (l.lap, t)))).collect();
        for (j, e) in fin.iter().enumerate() {
            // his starting place among the cars that finished
            let grid = 1.0 + fin.iter().filter(|f| (slot(f), &f.code) < (slot(e), &e.code)).count() as f64;
            let car = race_car.get(&(r.event.clone(), e.driver.clone())).map_or_else(|| trend(&field, r, &e.team), |c| c.level);
            let (place, slow, g) = (j as f64 + 1.0, lost_to_slow_stops(r, &fin, j, &last_end), (n / grid).ln());
            finishes.push(Finish { race: k, e, n, place, slow, value: (n / (place - slow).max(1.0)).ln(), x: vec![1.0, g, g * g, -car, -car * g] });
        }
    }
    let old: Vec<&Finish> = finishes.iter().filter(|f| races[f.race].season <= LEARNED_THROUGH).collect();
    let usual = least_squares(&old.iter().map(|f| f.x.clone()).collect::<Vec<_>>(), &old.iter().map(|f| f.value).collect::<Vec<_>>(), 0.0).context("the usual finish")?;
    let expected = |f: &Finish| f.x.iter().zip(&usual).map(|(x, b)| x * b).sum::<f64>();
    // in the wet results vary more: each is measured against what is usual in its conditions
    let unit = |w: bool| sd(&old.iter().filter(|f| wet[f.race] == w).map(|f| f.value - expected(f)).collect::<Vec<_>>());
    let units = [unit(false), unit(true)];
    let fight = |f: &Finish| fought.get(&(races[f.race].event.clone(), f.e.code.clone())).copied().unwrap_or_default();
    let won = |f: &Fights| f64::from(f.made) - f.made_likely;
    let held = |f: &Fights| f.lost_likely - f64::from(f.lost);
    let one = |of: &dyn Fn(&Fights) -> f64| sd(&old.iter().map(|f| of(&fight(f))).collect::<Vec<_>>());
    let (won_unit, held_unit) = (one(&won), one(&held));

    let mut out: Vec<RatedRace> = races.iter().map(|r| RatedRace { event: r.event.clone(), season: r.season, round: r.round, drivers: vec![] }).collect();
    for (k, r) in races.iter().enumerate() {
        let n = started[k].len() as f64;
        let quali_scores = qualifying(r, &started[k],
            &|e| quali_car.get(&(r.event.clone(), e.driver.clone())).map_or_else(|| trend(&quali, r, &e.team), |c| c.level));
        let usual_scatter = median(&r.consistency.values().map(|s| s.1.ln()).collect::<Vec<_>>());
        for e in &started[k] {
            let mut d = Rated { driver: e.driver.clone(), code: e.code.clone(), team: e.team.clone(), status: None, cats: BTreeMap::new(), facts: Facts::default() };
            let Some(f) = finishes.iter().find(|f| f.race == k && f.e.code == e.code) else {
                d.status = Some(e.cause.clone().unwrap_or_else(|| e.status.clone()));
                out[k].drivers.push(d);
                continue;
            };
            let p = pace.get(&(r.event.clone(), e.driver.clone())).copied();
            let shown = p.filter(|p| p.laps >= PACE_MIN_LAPS);
            let x = fight(f);
            let usual_place = (f.n * (-expected(f)).exp()).clamp(1.0, f.n);
            d.facts = Facts { wet: wet[k], grid: e.grid.filter(|g| *g > 0 && !e.pit_lane), finish: f.place as i32, finishers: f.n as i32,
                expected_finish: usual_place, pace_pct: shown.map(|p| p.pct), clear_laps: p.map(|p| p.laps), fights: x, scatter: None };
            d.cats.insert("qualifying", quali_scores[&e.driver].clone());
            d.cats.insert("race_pace", match shown {
                Some(Beyond { units, pct, laps }) => scored(beyond(units), if pct.abs() < 0.05 { format!("as quick as the car over {laps} clear laps") } else {
                    format!("{:.1} % a lap {} than the car over {laps} clear laps", pct.abs(), if pct > 0.0 { "quicker" } else { "slower" }) }),
                None => nothing("too few clear laps to measure"),
            });
            d.cats.insert("racecraft", racecraft(r, e, n));
            d.cats.insert("consistency", match (r.consistency.get(&e.code), usual_scatter) {
                (Some(&(laps, sd)), Some(m)) => {
                    d.facts.scatter = Some((sd, m.exp()));
                    scored((CONSISTENCY.0 + CONSISTENCY.1 * (m - sd.ln())).max(FLOOR), format!("lap scatter {sd:.2} s over {laps} laps, the field's {:.2} s", m.exp()))
                }
                _ => nothing("too few laps at racing speed"),
            });
            let from = d.facts.grid.map_or("the pit lane".to_string(), |g| format!("P{g}"));
            let many = |n: u32, one: &str, more: &str| format!("{n} {}", if n == 1 { one } else { more });
            let slow = if f.slow > 0.0 { format!("; slow stops cost {}", many(f.slow as u32, "place", "places")) } else { String::new() };
            d.cats.insert("result", scored(beyond((f.value - expected(f)) / units[usize::from(wet[k])]),
                format!("{from} to P{:.0}; from there this car usually finishes about P{usual_place:.0}{slow}", f.place)));
            d.cats.insert("overtaking", if x.made == 0 && x.close_behind == 0 { nothing("no pass and nobody to fight ahead") } else {
                scored(beyond(won(&x) / won_unit), format!("{} where {:.1} were likely", many(x.made, "pass", "passes"), x.made_likely)) });
            d.cats.insert("defending", if x.lost == 0 && x.pressed == 0 { nothing("never under pressure") } else {
                scored(beyond(held(&x) / held_unit), format!("{} lost where {:.1} were likely; {} with a car within a second behind",
                    many(x.lost, "place", "places"), x.lost_likely, many(x.pressed, "lap", "laps"))) });
            out[k].drivers.push(d);
        }
    }
    Ok(out)
}

/// The season: how much one race says about a driver. A season's category score is (n x his mean + k x the average) / (n + k) over
/// the n races it was measured in: everyone starts as the average driver and every race moves him towards what he does. k = how
/// much a drive varies from race to race against how much drivers differ; it and the average are learned like everything else.
#[derive(Debug, Clone, Copy, PartialEq)]
struct SeasonRule {
    races: f64,
    average: f64,
}

/// `seasons`: one driver's scores of one category in one season each.
fn season_rule(seasons: &[Vec<f64>]) -> SeasonRule {
    let all: Vec<f64> = seasons.iter().flatten().copied().collect();
    let square = |v: &[f64]| { let m = mean(v); v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() };
    let within = {
        let v: Vec<&Vec<f64>> = seasons.iter().filter(|s| s.len() >= 2).collect();
        v.iter().map(|s| square(s)).sum::<f64>() / v.iter().map(|s| s.len() - 1).sum::<usize>().max(1) as f64
    };
    // drivers with five races or more: the spread of their means, less what race-to-race noise alone puts into it
    let long: Vec<&Vec<f64>> = seasons.iter().filter(|s| s.len() >= 5).collect();
    let means: Vec<f64> = long.iter().map(|s| mean(s)).collect();
    let noise = long.iter().map(|s| within / s.len() as f64).sum::<f64>() / long.len().max(1) as f64;
    let between = (square(&means) / (means.len().max(2) - 1) as f64 - noise).max(1e-6);
    SeasonRule { races: within / between, average: mean(&all) }
}

fn season_rules(races: &[RatedRace]) -> Vec<(&'static str, SeasonRule)> {
    CATEGORIES.iter().map(|(cat, _, _)| {
        let mut by: BTreeMap<(i64, &str), Vec<f64>> = BTreeMap::new();
        for r in races.iter().filter(|r| r.season <= LEARNED_THROUGH) {
            for d in r.drivers.iter() {
                if let Some(v) = d.cats.get(cat).and_then(|s| s.score) {
                    by.entry((r.season, &d.driver)).or_default().push(v);
                }
            }
        }
        (*cat, season_rule(&by.into_values().collect::<Vec<_>>()))
    }).collect()
}

/// The race rating: the categories that have a score, their weights scaled to sum to one.
fn overall(cats: &BTreeMap<&'static str, Score>) -> Option<f64> {
    let (mut s, mut w) = (0.0, 0.0);
    for (c, wt, _) in CATEGORIES {
        if let Some(x) = cats.get(c).and_then(|r| r.score) {
            s += wt * x;
            w += wt;
        }
    }
    (w > 0.0).then(|| out_of_ten(s / w))
}

fn store(tx: &mut postgres::Transaction, out_id: i64, races: &[RatedRace]) -> Result<()> {
    let ins = tx.prepare("insert into analysis.driver_ratings (output_id, event_key, season, round, driver_id, driver_code, team_id, rated, status,
        overall, qualifying, race_pace, racecraft, consistency, result, overtaking, defending)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)")?;
    let evi = tx.prepare("insert into analysis.driver_rating_evidence (output_id, event_key, driver_id, category, score, basis, detail)
        values ($1, $2, $3, $4, $5, $6, $7)")?;
    let fac = tx.prepare("insert into analysis.driver_rating_facts (output_id, event_key, driver_id, wet, grid, finish, finishers, expected_finish, pace_pct,
        clear_laps, passes, passes_likely, lost, lost_likely, pressed_laps, scatter_s, field_scatter_s)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)")?;
    for r in races {
        for d in &r.drivers {
            let s = |c: &str| d.cats.get(c).and_then(|x| x.score);
            tx.execute(&ins, &[&out_id, &r.event, &(r.season as i32), &r.round, &d.driver, &d.code, &d.team, &d.status.is_none(),
                &d.status.clone().unwrap_or_default(), &overall(&d.cats), &s("qualifying"), &s("race_pace"), &s("racecraft"), &s("consistency"), &s("result"),
                &s("overtaking"), &s("defending")])?;
            if d.status.is_some() {
                continue;
            }
            for (cat, _, _) in CATEGORIES {
                let x = &d.cats[cat];
                let basis = if x.neutral { "neutral" } else if x.score.is_some() { "measured" } else { "none" };
                tx.execute(&evi, &[&out_id, &r.event, &d.driver, &cat, &x.score, &basis, &x.detail])?;
            }
            let (f, g) = (&d.facts, &d.facts.fights);
            tx.execute(&fac, &[&out_id, &r.event, &d.driver, &f.wet, &f.grid, &f.finish, &f.finishers, &f.expected_finish, &f.pace_pct, &f.clear_laps,
                &(g.made as i32), &g.made_likely, &(g.lost as i32), &g.lost_likely, &(g.pressed as i32), &f.scatter.map(|s| s.0), &f.scatter.map(|s| s.1)])?;
        }
    }
    let rules = season_rules(races);
    for ((cat, w, neutral), (_, rule)) in CATEGORIES.into_iter().zip(rules) {
        for (name, v) in [("weight", w), ("neutral", neutral), ("season_races", rule.races), ("average", rule.average)] {
            tx.execute("insert into analysis.driver_rating_constants (output_id, name, season, value) values ($1, $2, null, $3)",
                &[&out_id, &format!("{name}/{cat}"), &v.to_string()])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_weights_sum_to_one() {
        assert!((CATEGORIES.iter().map(|c| c.1).sum::<f64>() - 1.0).abs() < 1e-12);
    }

    #[test]
    fn the_steadier_the_category_the_fewer_races_it_needs() {
        // drivers 80 and 100 on average: their races 1 apart from it, or 20
        let of = |noise: f64| -> Vec<Vec<f64>> { (0..20).map(|d| (0..10).map(|r| if d % 2 == 0 { 80.0 } else { 100.0 } + if r % 2 == 0 { noise } else { -noise }).collect()).collect() };
        let (a, b) = (season_rule(&of(1.0)), season_rule(&of(20.0)));
        assert!((a.average - 90.0).abs() < 1e-9 && a.races < 0.1 && b.races > 2.0, "{a:?} {b:?}");
    }

    #[test]
    fn places_against_the_car() {
        assert_eq!(place_score(1.0, 1.0, 20.0), 100.0);
        assert_eq!(place_score(1.0, 7.0, 20.0), 100.0);
        assert_eq!(place_score(7.0, 7.0, 20.0), 90.0);
        assert!((place_score(4.0, 7.0, 20.0) - 95.0).abs() < 1e-9);
        assert_eq!(place_score(20.0, 7.0, 20.0), 30.0);
    }

    #[test]
    fn beyond_expectation_has_no_ceiling_and_the_rating_never_reaches_ten() {
        assert_eq!((beyond(0.0), beyond(5.0), beyond(-9.0)), (90.0, 150.0, 30.0));
        assert_eq!(out_of_ten(85.0), 8.5);
        assert!((out_of_ten(90.0) - 9.0).abs() < 1e-12);
        let v: Vec<f64> = [89.9, 90.1, 95.0, 110.0, 160.0].iter().map(|x| out_of_ten(*x)).collect();
        assert!(v.windows(2).all(|w| w[0] < w[1]) && v[4] < 10.0, "{v:?}");
    }

    #[test]
    fn a_penalty_that_puts_him_at_the_back_anyway() {
        assert_eq!(heavy(10, false, false), None);
        assert_eq!(heavy(30, false, false).unwrap(), "a 30-place grid penalty");
        assert_eq!(heavy(5, true, false).unwrap(), "a start from the back of the grid");
        assert_eq!(heavy(0, false, true).unwrap(), "a start from the pit lane");
    }

    fn entrant(code: &str) -> Entrant {
        Entrant { code: code.into(), driver: code.to_lowercase(), team: Some(code.into()), grid: Some(1), pit_lane: false, lap1: Some(1), finish: Some(1),
            status: "Finished".into(), cause: None }
    }

    #[test]
    fn qualifying_is_neutral_without_a_time_and_with_nothing_to_gain() {
        let e: Vec<Entrant> = ["A", "B", "C", "D", "E"].iter().map(|c| entrant(c)).collect();
        let mut r = Race::default();
        for (i, c) in ["a", "b", "c", "d"].iter().enumerate() {
            r.quali.insert(c.to_string(), Quali { position: i as i32 + 1, time: true });
        }
        r.quali.insert("e".into(), Quali { position: 5, time: false });
        // a and d had the quickest cars and a penalty known before: the pole still counts, the bad place does not
        for d in ["a", "d"] {
            r.known_penalty.insert(d.into(), "a 30-place grid penalty".into());
        }
        let quick = |e: &Entrant| if matches!(e.code.as_str(), "A" | "D") { -1.0 } else { 0.5 };
        let s = qualifying(&r, &e.iter().collect::<Vec<_>>(), &quick);
        assert_eq!((s["a"].score, s["a"].neutral), (Some(100.0), false));
        assert_eq!((s["d"].score, s["d"].neutral), (Some(80.0), true));
        assert_eq!((s["e"].score, s["e"].neutral, s["e"].detail.as_str()), (Some(80.0), true, NO_TIME));
        assert!(!s["b"].neutral);
        // the same for a run lost to a red flag
        r.known_penalty.clear();
        r.cut_short.insert("D".into(), 2);
        let s = qualifying(&r, &e.iter().collect::<Vec<_>>(), &quick);
        assert_eq!((s["d"].score, s["d"].neutral, s["d"].detail.as_str()), (Some(80.0), true, "P4; a red flag ended Q2 while he was out on his run"));
    }

    #[test]
    fn a_car_withdrawn_during_the_race_started() {
        let e = |status: &str, cause: &str, lap1| Entrant { code: "A".into(), driver: "a".into(), team: None, grid: Some(8), pit_lane: false, lap1,
            finish: None, status: status.into(), cause: Some(cause.into()) };
        assert!(e("Retired", "Withdrew", Some(6)).started());
        assert!(!e("Illness", "Withdrew", None).started());
        assert!(!e("Did not start", "Engine", None).started());
    }

    #[test]
    fn the_trend_never_crosses_an_era() {
        assert_eq!(era(2025), 2022);
        assert_eq!(era(2026), 2026);
        assert_eq!(era(2027), 2026);
        assert_ne!(era(2025), era(2026));
    }

    #[test]
    fn a_penalty_served_is_not_a_slow_stop() {
        let v = |d: &str, lap, loss: Option<f64>| Visit { driver: d.into(), lap, loss_s: loss, condition: "green".into() };
        let visits = vec![v("A", 30, Some(27.0)), v("A", 10, Some(22.0)), v("B", 12, Some(38.0)), v("C", 20, Some(15.0)), v("C", 25, Some(22.0)), v("D", 9, None), v("D", 15, Some(22.0))];
        let pens = vec![("A".to_string(), 11, Some(5.0)), ("B".into(), 5, Some(5.0)), ("B".into(), 8, Some(5.0)), ("C".into(), 19, None), ("D".into(), 9, Some(10.0)), ("A".into(), 40, Some(5.0))];
        let got: Vec<(String, f64)> = losses(visits, &pens).into_iter().map(|x| (x.0, x.1)).collect();
        // A: only the stop after the penalty; B: two penalties at one stop, and the crew was slow as well; C: a drive-through is no
        // stop; D: served at a stop that was not measured, so the next one stays as it is
        assert_eq!(got, vec![("A".into(), 22.0), ("A".into(), 22.0), ("B".into(), 28.0), ("C".into(), 22.0), ("D".into(), 22.0)]);
    }
}
