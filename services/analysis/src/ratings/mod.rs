//! Driver ratings (job `ratings.drivers`): every Grand Prix from 2018, each race rated on its own from that weekend's
//! data against what the car allowed (P1 = 100, the car's potential place = 90), seven categories, the overall the
//! weighted mean / 10. No fitted model. Specification: docs/ratings/definitions.md (v3). Only 2026 is published.

pub mod math;

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{DataVersions, Product, Stage, Target};
use math::{BLap, Battle};

pub const FIRST_SEASON: i64 = 2018;

pub const CATEGORIES: [(&str, f64); 7] = [
    ("qualifying", 0.14),
    ("race_pace", 0.14),
    ("racecraft", 0.15),
    ("consistency", 0.15),
    ("result", 0.14),
    ("overtaking", 0.14),
    ("defending", 0.14),
];

/// Penalty reasons that are the driver's doing (the team's, such as an unsafe release, are not).
const DRIVER_FAULT: [&str; 22] = [
    "COLLISION", "TRACK LIMITS", "LEAVING THE TRACK", "FORCING ANOTHER DRIVER", "FALSE START", "SPEEDING IN THE PIT LANE",
    "BLUE FLAG", "WEAVING", "CHANGE OF DIRECTION", "MOVING UNDER BRAKING", "DRIVING ERRATICALLY", "YELLOW FLAG",
    "SAFETY CAR INFRINGEMENT", "WHILE THE SAFETY CAR", "BEFORE THE SAFETY CAR LINE", "DANGEROUS", "PIT ENTRY",
    "PIT LANE WHEN CLOSED", "UNSAFE REJOIN", "CAR WIDTH", "STARTING", "OUT OF POSITION AT THE START",
];
/// The car's qualifying trend: its last five races; this weekend and the trend weigh half each (from the sixth race), or
/// three quarters and a quarter (a season's first races, the previous season of the same era).
const TREND_RACES: usize = 5;
const TREND_WEIGHT: f64 = 0.5;
const TREND_WEIGHT_PREV: f64 = 0.25;
/// A driver who led at least half the laps is managing his race: race pace at least as at the car's potential.
const LEADER_SHARE: f64 = 0.5;
/// A winning margin of this many % of his race time earns the full race-pace bonus.
const MARGIN_FULL_PCT: f64 = 0.5;
const PIT_EXCESS_S: f64 = 2.0;
const PENALTY_POINTS: f64 = 10.0;
/// Defending: points per lap with a car within a second behind, and their cap.
const PRESSURE_LAP: f64 = 2.0;
const PRESSURE_MAX: f64 = 25.0;
/// Consistency: points per unit of ln(the field's median scatter / his).
const CONSISTENCY_SLOPE: f64 = 35.0;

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
        (90.0 - 60.0 * (actual - potential) / (n - potential).max(1.0)).max(30.0)
    }
}

/// The result potential moved back by places lost to the team (a slow stop): never forward (the potential is on the
/// finishers' field, so it is at most `n`).
pub fn with_allowance(potential: f64, lost: f64, n: f64) -> f64 {
    (potential + lost.max(0.0)).min(n).max(potential)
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

/// Each driver's potential place among `field` (driver, car figure; lower = quicker): 1 + the drivers in quicker cars.
pub fn potentials(field: &[(String, f64)]) -> HashMap<String, f64> {
    field.iter().map(|(d, f)| (d.clone(), 1.0 + field.iter().filter(|(_, g)| g < f).count() as f64)).collect()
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

#[derive(Default)]
struct Race {
    event: String,
    season: i64,
    round: i32,
    entrants: Vec<Entrant>,
    laps: Vec<BLap>,
    lap_time: HashMap<(String, u32), f64>,
    passes: HashSet<(u32, String, String)>,
    neutral_ends: Vec<u32>,
    /// the lap at whose end the race is first run at racing speed (1, or later after a start behind the safety car)
    start_lap: u32,
    /// driver code -> (counted laps, lap scatter s), from laps.traffic
    consistency: HashMap<String, (i32, f64)>,
    penalties: Vec<(String, String)>,
    /// (driver code, time lost s without a penalty served at the stop, condition)
    pits: Vec<(String, f64, String)>,
    /// driver id -> (gap %, stated range variance)
    race_pace: HashMap<String, (f64, f64)>,
    /// driver id -> (gap %, wet segment)
    quali: HashMap<String, (f64, bool)>,
    /// (driver id, kind) -> (pre-weekend skill, its SD)
    skills: HashMap<(String, String), (f64, f64)>,
    /// driver id -> qualifying classification position (the times set, before grid penalties), drivers with a time
    quali_pos: HashMap<String, i32>,
    /// team -> the car-only qualifying and race figures that weekend (% of lap, driver removed)
    car_q: HashMap<String, f64>,
    car_r: HashMap<String, f64>,
}


pub struct DriverRatings {
    up: OnceCell<Vec<(&'static str, HashMap<String, String>)>>,
}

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
                Box::new(crate::teammates::qualifying::TeammatesQualifying::new()),
                Box::new(crate::weekend_skills::WeekendSkills::new()),
                Box::new(crate::car_race::CarRacePace::new()),
                Box::new(crate::history::results::EventTable::qualifying()),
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
        // 4: definitions v3 (owner 2026-12-09): no fitted model; every category scored against what the car allowed that
        //    weekend (P1 = 100, the car's potential = 90), defending from pressure held, overtaking from passes made
        // 5: long close pressure counts more (2 a lap, at most 25); consistency slope 35 (no longer capped at 100 so often)
        // 9: owner 2026-12-10 merge - consistency read from laps.traffic v3 (field effect per lap and each run's drift taken
        //    out; no yellow-flag, neutralised, restart or field-slow laps), the same figure the race story shows
        // 8: consistency also leaves out his first timed lap after each neutralisation (a red-flag restart is logged green) and laps
        //    the whole field ran more than 10 % slow (laps behind the safety car before a restart, logged green)
        // 7: owner 2026-12-10 - consistency from the laps driven (each run's drift taken out; only the start, in- and out-laps
        //    and neutralised laps left out), no longer from the race-pace fit; a start behind the safety car counts from the
        //    real start (passes, pressure and the start itself); ties ranked by racecraft, race pace, result, overtaking,
        //    defending, qualifying (in the API)
        // 6: review fixes - the grid ranked among the finishers (a slow-stop allowance never lowers a result), qualifying from
        //    the classification (times set), only penalties that cost the driver
        // 2: a missing upstream output fails the run; battle chances held within 2-98 %; spreads over driver-seasons
        // 3: definitions v2 (owner 2026-12-09): every race from zero; facts direct; qualifying with the car's trend;
        //    no time set or a missing measurement = not rated, weights rescaled; a DNF is not rated; leaders not penalised
        // 10: a start behind the safety car counts once (the neutralisation that ended before the real start is not a restart)
        // 11: a penalty served at a stop is not the team's slow stop: its seconds come off what the stop cost
        // 12: a car withdrawn during the race counts as a starter; a last lap without a position holds no close finish
        12
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let sessions = Self::sessions(data);
        let Some(latest) = sessions.last().map(|s| s.1.clone()) else { return Ok(vec![]) };
        let seasons: HashSet<String> = sessions.iter().map(|s| s.2.to_string()).collect();
        let ids: HashSet<&String> = sessions.iter().flat_map(|s| [&s.0, &s.1]).collect();
        let mut inputs = Inputs::new();
        for (kind, fps) in self.upstream(data)? {
            for (scope, fp) in fps {
                if ids.contains(scope) || seasons.contains(scope) {
                    inputs.insert(format!("{kind}/{scope}"), fp.clone());
                }
            }
        }
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, out_id: i64) -> Result<()> {
        // the exact upstream outputs this target names
        let mut ids: HashMap<&str, Vec<i64>> = HashMap::new();
        for (key, fp) in &target.inputs {
            let Some((kind, scope)) = key.split_once('/') else { continue };
            let kind: &str = self.upstream(data)?.iter().find(|(k, _)| *k == kind).map(|(k, _)| *k).context("unknown upstream")?;
            ids.entry(kind).or_default().push(exact(tx, kind, scope, fp)?);
        }
        let races = load(tx, &Self::sessions(data), &ids)?;
        let run = rate(&races);
        store(tx, out_id, &races, &run)
    }
}

// ---- loading ---------------------------------------------------------------------------------------------------------

fn load(tx: &mut postgres::Transaction, sessions: &[(String, String, i64)], ids: &HashMap<&str, Vec<i64>>) -> Result<Vec<Race>> {
    let none = vec![];
    let id = |k: &str| ids.get(k).unwrap_or(&none);
    let mut races: BTreeMap<String, Race> = BTreeMap::new();
    let mut by_event: HashMap<String, String> = HashMap::new();
    for (sid, ev, season) in sessions {
        let round: i32 = ev.split_once('-').context("event key")?.1.parse()?;
        races.insert(sid.clone(), Race { event: ev.clone(), season: *season, round, ..Default::default() });
        by_event.insert(ev.clone(), sid.clone());
    }
    for r in tx.query("select session_id, driver_code, driver_id, team_id, grid, pit_lane_start, lap1, finish, status, cause
        from analysis.race_event_drivers where output_id = any($1)", &[id("races.events")])? {
        let Some(race) = races.get_mut(&r.get::<_, String>(0)) else { continue };
        let Some(driver) = r.get::<_, Option<String>>(2) else { continue };
        race.entrants.push(Entrant { code: r.get(1), driver, team: r.get(3), grid: r.get(4), pit_lane: r.get(5), lap1: r.get(6),
            finish: r.get(7), status: r.get(8), cause: r.get(9) });
    }
    for r in tx.query("select session_id, lap, passer, passed from analysis.race_passes where output_id = any($1)", &[id("races.events")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.passes.insert((r.get::<_, i32>(1) as u32, r.get(2), r.get(3)));
        }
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
    for r in tx.query("select session_id, driver_code, lap_number, lap_end_s, position, pit_in, pit_out, tyre_age, track_status, lap_time_s
        from analysis.laps where output_id = any($1) and session = 'race'", &[id("laps.session")])? {
        let Some(race) = races.get_mut(&r.get::<_, String>(0)) else { continue };
        let status: Option<String> = r.get(8);
        let driver: String = r.get(1);
        let lap = r.get::<_, i32>(2) as u32;
        if let Some(t) = r.get::<_, Option<f64>>(9) {
            race.lap_time.insert((driver.clone(), lap), t);
        }
        race.laps.push(BLap { driver, lap, end_s: r.get(3), position: r.get::<_, Option<i32>>(4).map(|p| p as u32), pit_in: r.get(5),
            pit_out: r.get(6), tyre_age: r.get(7),
            green: status.as_deref().is_some_and(|t| !t.is_empty() && !t.contains(['4', '5', '6', '7'])) });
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
        where output_id = any($1) and session = 'race' and consistency_sd_s is not null", &[id("laps.traffic")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.consistency.insert(r.get(1), (r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select session_id, driver_id, gap_pct, coalesce(((interval_pct_hi - interval_pct_lo) / (2 * 1.2816))^2, 0)
        from analysis.race_pace_drivers where output_id = any($1) and driver_id is not null", &[id("pace.race")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.race_pace.insert(r.get(1), (r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select distinct on (c.event_key, c.driver_id) c.event_key, c.driver_id, c.gap_pct,
            exists (select 1 from analysis.car_quali_pace p where p.output_id = c.output_id and p.event_key = c.event_key
                and p.session = c.session and p.team_id = c.team_id and p.class in ('wet', 'mixed'))
            and exists (select 1 from analysis.qualifying_segment_conditions q where q.output_id = any($2) and q.event_key = c.event_key
                and q.session = c.session and q.segment = c.segment and q.condition = 'wet or mixed')
        from analysis.car_quali_drivers c where c.output_id = any($1) and c.session in ('qualifying', 'qualifying_1') and c.in_main
        order by c.event_key, c.driver_id, c.session", &[id("pace.car_qualifying"), id("teammates.qualifying")])? {
        let Some(sid) = by_event.get(&r.get::<_, String>(0)) else { continue };
        if let Some(race) = races.get_mut(sid) {
            race.quali.insert(r.get(1), (r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select event_key, driver_id, kind, skill_pct, skill_sd_pct from analysis.driver_skills where output_id = any($1)",
        &[id("skills.weekend")])? {
        let Some(sid) = by_event.get(&r.get::<_, String>(0)) else { continue };
        if let Some(race) = races.get_mut(sid) {
            race.skills.insert((r.get(1), r.get(2)), (r.get(3), r.get(4)));
        }
    }
    for r in tx.query("select event_key, driver_id, position from analysis.qualifying_results where output_id = any($1) and position is not null
        and coalesce(nullif(q1, ''), nullif(q2, ''), nullif(q3, '')) is not null", &[id("results.qualifying")])? {
        let Some(sid) = by_event.get(&r.get::<_, String>(0)) else { continue };
        if let Some(race) = races.get_mut(sid) {
            race.quali_pos.insert(r.get(1), r.get(2));
        }
    }
    for r in tx.query("select distinct on (event_key, team_id) event_key, team_id, car_gap_pct from analysis.car_quali_pace
        where output_id = any($1) and session in ('qualifying', 'qualifying_1') and car_gap_pct is not null order by event_key, team_id, session",
        &[id("pace.car_qualifying")])? {
        let Some(sid) = by_event.get(&r.get::<_, String>(0)) else { continue };
        if let Some(race) = races.get_mut(sid) {
            race.car_q.insert(r.get(1), r.get(2));
        }
    }
    for r in tx.query("select event_key, team_id, car_gap_pct from analysis.car_race_pace where output_id = any($1) and car_gap_pct is not null",
        &[id("pace.car_race")])? {
        let Some(sid) = by_event.get(&r.get::<_, String>(0)) else { continue };
        if let Some(race) = races.get_mut(sid) {
            race.car_r.insert(r.get(1), r.get(2));
        }
    }
    // every list in a fixed order, whatever order the database returned it in
    for race in races.values_mut() {
        race.neutral_ends.sort_unstable();
        race.neutral_ends.dedup();
        race.entrants.sort_by(|a, b| a.code.cmp(&b.code));
        race.penalties.sort();
        race.pits.sort_by(|a, b| (&a.0, &a.2).cmp(&(&b.0, &b.2)).then(a.1.total_cmp(&b.1)));
    }
    let mut out: Vec<Race> = races.into_values().filter(|r| !r.entrants.is_empty()).collect();
    out.sort_by(|a, b| (a.season, a.round).cmp(&(b.season, b.round)));
    Ok(out)
}


// ---- the rating run: every race on its own, against what the car allowed ------------------------------------------

pub struct RatedRace {
    pub event: String,
    pub season: i64,
    pub round: i32,
    drivers: Vec<Rated>,
    battles: Vec<Battle>,
}

/// One starter: status = why he is not rated (did not finish), none when rated; per category the score (none: not rated
/// this race) and what it rests on.
struct Rated {
    driver: String,
    code: String,
    team: Option<String>,
    status: Option<String>,
    cats: BTreeMap<&'static str, (Option<f64>, String)>,
}

pub struct Run {
    races: Vec<RatedRace>,
}

fn median(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { 0.5 * (v[n / 2 - 1] + v[n / 2]) })
}

/// The car's qualifying figure used for its potential: this weekend's, blended with its last five races (from the sixth
/// race of the season), or in the first races with the previous season's last five when the era is the same.
fn blended_quali(r: &Race, team: &str, hist: &HashMap<String, Vec<(i64, f64)>>) -> Option<(f64, String)> {
    let now = *r.car_q.get(team)?;
    let h = hist.get(team).map(Vec::as_slice).unwrap_or(&[]);
    let this: Vec<f64> = h.iter().filter(|(y, _)| *y == r.season).map(|(_, f)| *f).collect();
    if this.len() >= TREND_RACES {
        let mut last = this[this.len() - TREND_RACES..].to_vec();
        let t = median(&mut last)?;
        return Some(((1.0 - TREND_WEIGHT) * now + TREND_WEIGHT * t, format!("car {now:.3} %, last 5 races {t:.3} %")));
    }
    let prev: Vec<f64> = h.iter().filter(|(y, _)| *y == r.season - 1).map(|(_, f)| *f).collect();
    if era(r.season - 1) == era(r.season) && prev.len() >= TREND_RACES {
        let mut last = prev[prev.len() - TREND_RACES..].to_vec();
        let t = median(&mut last)?;
        return Some(((1.0 - TREND_WEIGHT_PREV) * now + TREND_WEIGHT_PREV * t, format!("car {now:.3} %, last season's last 5 {t:.3} %")));
    }
    Some((now, format!("car {now:.3} %")))
}

fn rank_of(values: &[(String, f64)], who: &str) -> Option<f64> {
    let me = values.iter().find(|(d, _)| d == who)?.1;
    Some(1.0 + values.iter().filter(|(_, v)| *v < me).count() as f64)
}

fn rate(races: &[Race]) -> Run {
    let mut qhist: HashMap<String, Vec<(i64, f64)>> = HashMap::new();
    let mut out = vec![];
    for r in races {
        let started: Vec<&Entrant> = r.entrants.iter().filter(|e| e.started()).collect();
        let n = started.len() as f64;
        let team_of: HashMap<&str, &str> = started.iter().filter_map(|e| e.team.as_deref().map(|t| (e.code.as_str(), t))).collect();
        // laps that are not racing: the two after each neutralisation (restarts) and, after a start behind the safety
        // car, the laps after lap 1 up to the real start (lap 1 never counts for passes or pressure)
        let excluded: HashSet<u32> = r.neutral_ends.iter().flat_map(|e| [e + 1, e + 2]).chain(2..=r.start_lap).collect();
        let battles = math::battles(&r.laps, &excluded, &r.passes);
        // the car's figures that weekend
        let qcar: HashMap<String, (f64, String)> = r.car_q.keys().filter_map(|t| blended_quali(r, t, &qhist).map(|x| (t.clone(), x))).collect();
        let rcar = |team: &str| r.car_r.get(team).copied().or_else(|| qcar.get(team).map(|x| x.0));
        // classified finishers in order
        let mut fin: Vec<&Entrant> = started.iter().copied().filter(|e| e.classified() && e.finish.is_some()).collect();
        fin.sort_by_key(|e| e.finish);
        let grid_of = |e: &Entrant| -> f64 { match e.grid { Some(g) if g > 0 && !e.pit_lane => g as f64, _ => n } };
        // qualifying: the time set, ranked over everyone with a time; potential from the car figures
        let qtimes: Vec<(String, f64)> = started.iter().filter_map(|e| r.quali_pos.get(&e.driver).map(|q| (e.code.clone(), *q as f64))).collect();
        let qfield: Vec<(String, f64)> = qtimes.iter().filter_map(|(c, _)| team_of.get(c.as_str()).and_then(|t| qcar.get(*t)).map(|f| (c.clone(), f.0))).collect();
        let qpot = potentials(&qfield);
        // the result: potential = halfway between the starting grid and the car's place among the finishers
        let rfield: Vec<(String, f64)> = fin.iter().filter_map(|e| e.team.as_deref().and_then(rcar).map(|f| (e.code.clone(), f))).collect();
        let rpot = potentials(&rfield);
        let mut green_loss: Vec<f64> = r.pits.iter().filter(|(_, _, c)| c == "green").map(|(_, l, _)| *l).collect();
        let med_loss = median(&mut green_loss);
        let last_end: HashMap<&str, (u32, f64)> = r.laps.iter().filter_map(|l| l.end_s.map(|t| (l.driver.as_str(), (l.lap, t))))
            .fold(HashMap::new(), |mut acc, (d, v)| { let e = acc.entry(d).or_insert(v); if v.0 > e.0 { *e = v } acc });
        // race pace: rank of the measured race gaps, potential from the car's race figure
        let pgaps: Vec<(String, f64)> = fin.iter().filter_map(|e| r.race_pace.get(&e.driver).map(|g| (e.code.clone(), g.0))).collect();
        let pfield: Vec<(String, f64)> = pgaps.iter().filter_map(|(c, _)| team_of.get(c.as_str()).and_then(|t| rcar(t)).map(|f| (c.clone(), f))).collect();
        let ppot = potentials(&pfield);
        // laps led, and the winner's margin per lap
        let total_laps = r.laps.iter().map(|l| l.lap).max().unwrap_or(0).max(1);
        let mut led: HashMap<&str, u32> = HashMap::new();
        for l in r.laps.iter().filter(|l| l.position == Some(1)) {
            *led.entry(l.driver.as_str()).or_default() += 1;
        }
        let margin: Option<f64> = (|| {
            let w = fin.first()?;
            let second = fin.get(1)?;
            let (lap, t) = *last_end.get(w.code.as_str())?;
            let (l2, t2) = *last_end.get(second.code.as_str())?;
            let start = r.laps.iter().find(|l| l.driver == w.code && l.lap == 1)?.end_s? - r.lap_time.get(&(w.code.clone(), 1)).copied().unwrap_or(0.0);
            (l2 == lap && t > start && t2 > t).then(|| (t2 - t) / (t - start) * 100.0)
        })();
        // consistency
        // consistency: each driver's lap scatter (laps.traffic, the one method shared with the race story)
        let mut logs: Vec<f64> = r.consistency.values().filter(|(k, sd)| *k >= 10 && *sd > 0.0).map(|(_, sd)| sd.ln()).collect();
        let med_log = median(&mut logs);
        // positions and gaps lap by lap, for restarts and defending
        let mut at: BTreeMap<u32, Vec<&BLap>> = BTreeMap::new();
        for l in &r.laps {
            at.entry(l.lap).or_default().push(l);
        }
        let pos = |code: &str, lap: u32| at.get(&lap).and_then(|v| v.iter().find(|l| l.driver == code).copied());

        let mut drivers = vec![];
        for e in &started {
            let finished = fin.iter().any(|f| f.code == e.code);
            let status = (!finished).then(|| e.cause.clone().unwrap_or_else(|| e.status.clone()));
            let mut cats: BTreeMap<&'static str, (Option<f64>, String)> = BTreeMap::new();
            if finished {
                // qualifying
                let q = match (rank_of(&qtimes, &e.code), qpot.get(&e.code)) {
                    (Some(a), Some(p)) => {
                        let how = team_of.get(e.code.as_str()).and_then(|t| qcar.get(*t)).map(|x| x.1.clone()).unwrap_or_default();
                        (Some(place_score(a, *p, qtimes.len() as f64)), format!("P{a:.0} in qualifying (times set), the car's potential P{p:.0} ({how})"))
                    }
                    (Some(a), None) => (None, format!("P{a:.0} on time set; no car figure that weekend")),
                    _ => (None, "no qualifying time".to_string()),
                };
                cats.insert("qualifying", q);
                // result
                let j = fin.iter().position(|f| f.code == e.code).unwrap();
                let actual = j as f64 + 1.0;
                let car = rpot.get(&e.code).copied();
                // the grid on the finishers' field (his starting slot among the cars that finished), like the car's place
                let grid = 1.0 + fin.iter().filter(|f| grid_of(f) < grid_of(e)).count() as f64;
                let mut potential = car.map_or(grid, |c| 0.5 * (grid + c));
                let mut note = String::new();
                let excess: f64 = med_loss.map_or(0.0, |med| r.pits.iter().filter(|(c, l, cond)| c == &e.code && cond == "green" && l - med > PIT_EXCESS_S)
                    .map(|(_, l, _)| l - med).sum());
                if excess > 0.0 {
                    if let Some(&(lap, t)) = last_end.get(e.code.as_str()) {
                        let lost = fin[..j].iter().filter(|f| last_end.get(f.code.as_str()).is_some_and(|&(l2, t2)| l2 == lap && t - t2 < excess)).count() as f64;
                        let lost = lost.min((excess / 2.0).floor());
                        if lost > 0.0 {
                            potential = with_allowance(potential, lost, fin.len() as f64);
                            note = format!("; slow stop {excess:.1} s over the race's median, {lost:.0} place(s)");
                        }
                    }
                }
                cats.insert("result", (Some(place_score(actual, potential, fin.len() as f64)),
                    format!("P{actual:.0} of the classified from grid P{:.0} ({grid:.0} among the finishers), potential P{potential:.1}{}{note}", grid_of(e),
                        car.map(|c| format!(" (car P{c:.0})")).unwrap_or_default())));
                // race pace
                let share = *led.get(e.code.as_str()).unwrap_or(&0) as f64 / total_laps as f64;
                let won = j == 0;
                let bonus = margin.filter(|_| won).map(|m| 90.0 + 10.0 * (m / MARGIN_FULL_PCT).min(1.0));
                let base = match (rank_of(&pgaps, &e.code), ppot.get(&e.code)) {
                    (Some(a), Some(p)) => Some((place_score(a, *p, pgaps.len() as f64), format!("race pace P{a:.0}, the car's potential P{p:.0}"))),
                    _ => None,
                };
                let mut rp = base.as_ref().map(|b| b.0);
                let mut how = base.map(|b| b.1).unwrap_or_else(|| "no measured race pace".to_string());
                if share >= LEADER_SHARE && rp.is_some() {
                    rp = rp.map(|x| x.max(90.0));
                    how += &format!("; led {:.0} % of the laps: managing, at least the car's potential", share * 100.0);
                }
                if let (Some(b), Some(m)) = (bonus, margin) {
                    rp = Some(rp.map_or(b, |x| x.max(b)));
                    how += &format!("; won by {m:.2} % of his race time");
                }
                cats.insert("race_pace", (rp, how));
                // consistency
                cats.insert("consistency", match (r.consistency.get(&e.code).filter(|(k, sd)| *k >= 10 && *sd > 0.0), med_log) {
                    (Some((k, sd)), Some(med)) => (Some((80.0 + CONSISTENCY_SLOPE * (med - sd.ln())).clamp(0.0, 100.0)),
                        format!("lap scatter {sd:.3} s over {k} laps, the field's median {:.3} s", med.exp())),
                    _ => (None, "fewer than 10 counted laps".to_string()),
                });
                // racecraft: the start and restarts against where he began them; his penalties
                let mut obs: Vec<(f64, String)> = vec![];
                if let (Some(g), Some(l1), false) = (e.grid, e.lap1, e.pit_lane) {
                    if g > 0 {
                        obs.push((place_score(l1 as f64, g as f64, n), format!("start P{g} to P{l1}")));
                    }
                }
                // every start counts once: a neutralisation that ended before the real start (a start behind the safety car)
                // is the start itself, already scored above; the starts are averaged, so more of them never add weight
                for &end in r.neutral_ends.iter().filter(|&&end| end >= r.start_lap) {
                    let a = pos(&e.code, end);
                    let b1 = pos(&e.code, end + 1);
                    let b = pos(&e.code, end + 2);
                    if let (Some(a), Some(b1), Some(b)) = (a, b1, b) {
                        if let (Some(p0), Some(p2)) = (a.position, b.position) {
                            if !(a.pit_in || a.pit_out || b1.pit_in || b1.pit_out || b.pit_in || b.pit_out) {
                                obs.push((place_score(p2 as f64, p0 as f64, n), format!("restart P{p0} to P{p2}")));
                            }
                        }
                    }
                }
                let pens: Vec<&String> = r.penalties.iter().filter(|(c, reason)| c == &e.code && DRIVER_FAULT.iter().any(|k| reason.to_uppercase().contains(k)))
                    .map(|(_, reason)| reason).collect();
                let rc = if obs.is_empty() && pens.is_empty() { None } else {
                    let base = if obs.is_empty() { 90.0 } else { obs.iter().map(|o| o.0).sum::<f64>() / obs.len() as f64 };
                    Some((base - PENALTY_POINTS * pens.len() as f64).clamp(0.0, 100.0))
                };
                let mut how: Vec<String> = obs.iter().map(|o| o.1.clone()).collect();
                how.extend(pens.iter().map(|p| format!("penalty: {}", p.to_lowercase())));
                cats.insert("racecraft", (rc, if how.is_empty() { "no start or restart".into() } else { how.join("; ") }));
                // overtaking: passes on track (not lap 1, not restarts), more for a quicker car passed; failed battles
                let mine = e.team.as_deref().and_then(rcar);
                // in a fixed order (lap, car passed): the weighted sum is then the same in every run, to the last bit
                let mut made: Vec<(u32, &String)> = r.passes.iter().filter(|(l, a, _)| a == &e.code && *l >= 2 && !excluded.contains(l)).map(|(l, _, b)| (*l, b)).collect();
                made.sort();
                let weight = |b: &str| match (mine, team_of.get(b).and_then(|t| rcar(t))) {
                    (Some(m), Some(o)) if o < m - 0.1 => 1.5,
                    (Some(m), Some(o)) if o > m + 0.1 => 0.6,
                    _ => 1.0,
                };
                let w: f64 = made.iter().map(|(_, b)| weight(b)).sum();
                let failed = battles.iter().filter(|b| b.attacker == e.code && !b.passed).count() as f64;
                cats.insert("overtaking", if made.is_empty() && failed == 0.0 { (None, "no pass and no battle as the attacker".into()) } else {
                    (Some((75.0 + 6.0 * w - 1.5 * failed).clamp(0.0, 100.0)), format!("{} passes on track (weighted {w:.1}), {failed:.0} battles without a pass", made.len()))
                });
                // defending: laps with a car within 1 s behind, a close finish held, passes lost
                let mut pressure = 0u32;
                for (&lap, cars) in &at {
                    if lap < 2 || excluded.contains(&lap) {
                        continue;
                    }
                    let Some(me) = cars.iter().find(|l| l.driver == e.code) else { continue };
                    let (Some(p), Some(t)) = (me.position, me.end_s) else { continue };
                    if !me.green || me.pit_in || me.pit_out {
                        continue;
                    }
                    if let Some(f) = cars.iter().find(|l| l.position == Some(p + 1)) {
                        if let Some(tf) = f.end_s {
                            if !f.pit_in && !f.pit_out && tf - t > 0.0 && tf - t <= math::WINDOW_S {
                                pressure += 1;
                            }
                        }
                    }
                }
                let lost = r.passes.iter().filter(|(l, _, b)| b == &e.code && *l >= 2 && !excluded.contains(l)).count() as f64;
                let close = last_end.get(e.code.as_str()).and_then(|&(lap, t)| {
                    let me = pos(&e.code, lap)?;
                    let behind = me.position? + 1;
                    let f = at.get(&lap)?.iter().find(|l| l.position == Some(behind))?;
                    Some(f.end_s? - t <= math::WINDOW_S)
                }).unwrap_or(false);
                cats.insert("defending", if pressure == 0 && lost == 0.0 { (None, "never under pressure".into()) } else {
                    (Some((75.0 + (PRESSURE_LAP * pressure as f64).min(PRESSURE_MAX) + if close { 5.0 } else { 0.0 } - 8.0 * lost).clamp(0.0, 100.0)),
                        format!("{pressure} laps with a car within 1 s behind, {lost:.0} passes lost{}", if close { ", held a close finish" } else { "" }))
                });
            }
            drivers.push(Rated { driver: e.driver.clone(), code: e.code.clone(), team: e.team.clone(), status, cats });
        }
        for (t, f) in &r.car_q {
            qhist.entry(t.clone()).or_default().push((r.season, *f));
        }
        out.push(RatedRace { event: r.event.clone(), season: r.season, round: r.round, drivers, battles });
    }
    Run { races: out }
}

/// The overall out of 10: the rated categories' scores, their weights scaled to sum to one.
fn overall(cats: &BTreeMap<&'static str, (Option<f64>, String)>) -> Option<f64> {
    let (mut s, mut w) = (0.0, 0.0);
    for (c, wt) in CATEGORIES {
        if let Some(x) = cats.get(c).and_then(|r| r.0) {
            s += wt * x;
            w += wt;
        }
    }
    (w > 0.0).then(|| s / w / 10.0)
}

fn store(tx: &mut postgres::Transaction, out_id: i64, _races: &[Race], run: &Run) -> Result<()> {
    let ins = tx.prepare("insert into analysis.driver_ratings (output_id, event_key, season, round, driver_id, driver_code, team_id, rated, status,
        overall, qualifying, race_pace, racecraft, consistency, result, overtaking, defending)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)")?;
    let evi = tx.prepare("insert into analysis.driver_rating_evidence (output_id, event_key, driver_id, category, m, v, prior_mean, prior_var,
        post_mean, score, basis, detail) values ($1, $2, $3, $4, null, null, 0, 0, 0, $5, $6, $7)")?;
    let bat = tx.prepare("insert into analysis.driver_rating_battles (output_id, event_key, attacker, defender, first_lap, laps, pace_diff,
        tyre_diff, p, passed) values ($1, $2, $3, $4, $5, $6, 0, $7, 0, $8)")?;
    let mut seasons: BTreeMap<(i64, String), (String, BTreeMap<String, i32>, Vec<[Option<f64>; 8]>)> = BTreeMap::new();
    for r in &run.races {
        for d in &r.drivers {
            let s = |c: &str| d.cats.get(c).and_then(|x| x.0);
            let o = overall(&d.cats);
            tx.execute(&ins, &[&out_id, &r.event, &(r.season as i32), &r.round, &d.driver, &d.code, &d.team, &d.status.is_none(),
                &d.status.clone().unwrap_or_default(), &o, &s("qualifying"), &s("race_pace"), &s("racecraft"), &s("consistency"), &s("result"),
                &s("overtaking"), &s("defending")])?;
            if d.status.is_some() {
                continue;
            }
            for (cat, _) in CATEGORIES {
                let (score, detail) = &d.cats[cat];
                tx.execute(&evi, &[&out_id, &r.event, &d.driver, &cat, score, &(if score.is_some() { "measured" } else { "none" }), detail])?;
            }
            let entry = seasons.entry((r.season, d.driver.clone())).or_insert_with(|| (d.code.clone(), BTreeMap::new(), vec![]));
            if let Some(t) = &d.team {
                *entry.1.entry(t.clone()).or_default() += 1;
            }
            entry.2.push([o, s("qualifying"), s("race_pace"), s("racecraft"), s("consistency"), s("result"), s("overtaking"), s("defending")]);
        }
        for b in &r.battles {
            tx.execute(&bat, &[&out_id, &r.event, &b.attacker, &b.defender, &(b.first_lap as i32), &(b.laps as i32), &b.tyre_diff, &b.passed])?;
        }
    }
    for ((season, d), (code, teams, rows)) in &seasons {
        let team = teams.iter().max_by_key(|(t, n)| (**n, std::cmp::Reverse((*t).clone()))).map(|(t, _)| t.clone());
        let mean = |k: usize| -> Option<f64> {
            let v: Vec<f64> = rows.iter().filter_map(|r| r[k]).collect();
            (!v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64)
        };
        tx.execute("insert into analysis.driver_rating_seasons (output_id, season, driver_id, driver_code, team_id, races, overall, qualifying,
            race_pace, racecraft, consistency, result, overtaking, defending) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
            &[&out_id, &(*season as i32), d, code, &team, &(rows.len() as i32), &mean(0).unwrap_or(0.0), &mean(1), &mean(2), &mean(3), &mean(4), &mean(5), &mean(6), &mean(7)])?;
    }
    for (cat, w) in CATEGORIES {
        tx.execute("insert into analysis.driver_rating_constants (output_id, name, season, value) values ($1, $2, null, $3)",
            &[&out_id, &format!("weight/{cat}"), &w.to_string()])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_against_the_car() {
        // the win is the most a car allows; the potential scores 90; last 30
        assert_eq!(place_score(1.0, 1.0, 20.0), 100.0);
        assert_eq!(place_score(1.0, 7.0, 20.0), 100.0);
        assert_eq!(place_score(7.0, 7.0, 20.0), 90.0);
        assert!((place_score(4.0, 7.0, 20.0) - 95.0).abs() < 1e-9);
        assert_eq!(place_score(20.0, 7.0, 20.0), 30.0);
        assert!(place_score(2.0, 1.0, 20.0) < 90.0);
        // potentials: 1 + drivers in quicker cars
        let p = potentials(&[("a".into(), 0.1), ("b".into(), 0.1), ("c".into(), 0.5)]);
        assert_eq!((p["a"], p["b"], p["c"]), (1.0, 1.0, 3.0));
    }

    #[test]
    fn a_slow_stop_allowance_never_lowers_a_result() {
        for (p, lost, n) in [(8.0, 2.0, 12.0), (12.0, 3.0, 12.0), (11.5, 1.0, 12.0), (3.0, 0.0, 20.0)] {
            let q = with_allowance(p, lost, n);
            assert!(q >= p && q <= n.max(p));
            assert!(place_score(9.0, q, n) >= place_score(9.0, p, n));
        }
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
