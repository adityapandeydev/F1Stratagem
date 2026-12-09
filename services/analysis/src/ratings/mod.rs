//! Driver ratings (job `ratings.drivers`): every Grand Prix from 2018 rated in race order. Per driver and race, seven
//! categories each get evidence (m, v) against what was expected of a typical driver in that car; the driver's prior
//! (his earlier races) is updated by it, and the posterior is scored 0-100 (as expected = 75). The overall is the
//! weighted sum / 10. Specification: docs/ratings/definitions.md. Only 2026 is published (the API).

pub mod math;

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, Result};

use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{DataVersions, Product, Stage, Target};
use math::{BLap, Battle};

pub const FIRST_SEASON: i64 = 2018;
/// The seasons whose evidence fixes each category's centre and spread (2026 never enters).
pub const CONSTANT_SEASONS: (i64, i64) = (2018, 2025);

pub const CATEGORIES: [(&str, f64); 7] = [
    ("qualifying", 0.14),
    ("race_pace", 0.14),
    ("racecraft", 0.18),
    ("consistency", 0.18),
    ("result", 0.14),
    ("overtaking", 0.11),
    ("defending", 0.11),
];

/// Penalty reasons that are the driver's doing (the team's, such as an unsafe release, are not).
const DRIVER_FAULT: [&str; 22] = [
    "COLLISION", "TRACK LIMITS", "LEAVING THE TRACK", "FORCING ANOTHER DRIVER", "FALSE START", "SPEEDING IN THE PIT LANE",
    "BLUE FLAG", "WEAVING", "CHANGE OF DIRECTION", "MOVING UNDER BRAKING", "DRIVING ERRATICALLY", "YELLOW FLAG",
    "SAFETY CAR INFRINGEMENT", "WHILE THE SAFETY CAR", "BEFORE THE SAFETY CAR LINE", "DANGEROUS", "PIT ENTRY",
    "PIT LANE WHEN CLOSED", "UNSAFE REJOIN", "CAR WIDTH", "STARTING", "OUT OF POSITION AT THE START",
];
const DRIVER_RETIREMENT: [&str; 3] = ["Accident", "Spun off", "Accident damage"];
const COLLISION_RETIREMENT: [&str; 2] = ["Collision", "Collision damage"];
const PENALTY_PLACES: f64 = -2.0;
const PIT_EXCESS_S: f64 = 2.0;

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
    fn started(&self) -> bool {
        self.status != "Did not start" && self.cause.as_deref() != Some("Withdrew")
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
    penalties: Vec<(String, String)>,
    pits: Vec<(String, f64, String)>,
    consistency: HashMap<String, (i32, f64)>,
    /// driver id -> (gap %, stated range variance)
    race_pace: HashMap<String, (f64, f64)>,
    /// driver id -> (gap %, wet segment)
    quali: HashMap<String, (f64, bool)>,
    /// (driver id, kind) -> (pre-weekend skill, its SD)
    skills: HashMap<(String, String), (f64, f64)>,
}

/// One driver's evidence in one race, per category: (m, v) or none, with a short account of it.
type Evidence = BTreeMap<&'static str, (Option<(f64, f64)>, String)>;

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
        // 2: a missing upstream output fails the run; battle chances held within 2-98 %; spreads over driver-seasons
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let sessions = Self::sessions(data);
        let Some(latest) = sessions.last().map(|s| s.1.clone()) else { return Ok(vec![]) };
        let seasons: HashSet<String> = sessions.iter().map(|s| s.2.to_string()).collect();
        let ids: HashSet<&String> = sessions.iter().map(|s| &s.0).collect();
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
    for r in tx.query("select session_id, driver_code, reason from analysis.race_penalties where output_id = any($1)", &[id("races.events")])? {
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
    for r in tx.query("select session_id, driver_code, loss_s, condition from analysis.pit_stops where output_id = any($1) and session = 'race' and loss_s is not null",
        &[id("pits.stops")])? {
        if let Some(race) = races.get_mut(&r.get::<_, String>(0)) {
            race.pits.push((r.get(1), r.get(2), r.get(3)));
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
    let mut out: Vec<Race> = races.into_values().filter(|r| !r.entrants.is_empty()).collect();
    out.sort_by(|a, b| (a.season, a.round).cmp(&(b.season, b.round)));
    Ok(out)
}

// ---- the rating run ----------------------------------------------------------------------------------------------------

/// Observations a model is fitted on, per race (kept by season).
#[derive(Default, Clone)]
struct ModelObs {
    battles: Vec<(Vec<f64>, bool)>,
    starts: Vec<(Vec<f64>, f64)>,
    restarts: Vec<(Vec<f64>, f64)>,
    /// per race: (grid, car place, actual place among the classified)
    results: Vec<Vec<(f64, f64, f64)>>,
}

#[derive(Clone, Debug)]
pub struct Models {
    pub battle: Vec<f64>,
    pub start: Vec<f64>,
    pub start_var: f64,
    pub restart: Vec<f64>,
    pub restart_var: f64,
    pub result_w: f64,
    pub result_var: f64,
}

pub struct RatedRace {
    pub event: String,
    pub season: i64,
    pub round: i32,
    /// driver id -> (code, team, evidence)
    drivers: Vec<(String, String, Option<String>, Evidence)>,
    battles: Vec<(Battle, f64, f64)>,
}

pub struct Run {
    pub races: Vec<RatedRace>,
    pub models: BTreeMap<i64, Models>,
    pub constants: BTreeMap<&'static str, (f64, f64)>,
    /// (event, driver) -> per category (prior mean, prior var, post mean, score)
    pub scored: HashMap<(String, String), BTreeMap<&'static str, (f64, f64, f64, f64)>>,
}

fn median(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { 0.5 * (v[n / 2 - 1] + v[n / 2]) })
}

/// Average ranks (1 = smallest), ties sharing their mean rank.
fn ranks(v: &[f64]) -> Vec<f64> {
    let mut idx: Vec<usize> = (0..v.len()).collect();
    idx.sort_by(|&a, &b| v[a].total_cmp(&v[b]));
    let mut out = vec![0.0; v.len()];
    let mut i = 0;
    while i < idx.len() {
        let mut j = i;
        while j + 1 < idx.len() && v[idx[j + 1]] == v[idx[i]] {
            j += 1;
        }
        for k in i..=j {
            out[idx[k]] = (i + j) as f64 / 2.0 + 1.0;
        }
        i = j + 1;
    }
    out
}

/// Per race, before any model: each starter's car place (the car's qualifying figure ranked over the starters), lap pace,
/// battles and the start, restart and result observations.
struct Prepared {
    starters: Vec<usize>,
    car_place: HashMap<String, f64>,
    battles: Vec<(Battle, f64)>,
    starts: HashMap<String, (Vec<f64>, f64)>,
    restarts: Vec<(String, Vec<f64>, f64)>,
    results: Vec<(String, f64, f64, f64)>,
}

fn prepare(r: &Race) -> Prepared {
    let starters: Vec<usize> = (0..r.entrants.len()).filter(|&i| r.entrants[i].started()).collect();
    let n = starters.len() as f64;
    // the car's qualifying figure: its drivers' qualifying gaps minus their pre-weekend skills, averaged
    let mut car_q: HashMap<String, Vec<f64>> = HashMap::new();
    for &i in &starters {
        let e = &r.entrants[i];
        if let (Some(t), Some((g, _)), Some((s, _))) = (&e.team, r.quali.get(&e.driver), r.skills.get(&(e.driver.clone(), "qualifying".to_string()))) {
            car_q.entry(t.clone()).or_default().push(g - s);
        }
    }
    let grid_of = |e: &Entrant| -> f64 { match e.grid { Some(g) if g > 0 && !e.pit_lane => g as f64, _ => n } };
    let fig: Vec<f64> = starters.iter().map(|&i| {
        let e = &r.entrants[i];
        e.team.as_ref().and_then(|t| car_q.get(t)).map(|v| v.iter().sum::<f64>() / v.len() as f64).unwrap_or(f64::NAN)
    }).collect();
    let known: Vec<usize> = (0..fig.len()).filter(|&k| fig[k].is_finite()).collect();
    let rk = ranks(&known.iter().map(|&k| fig[k]).collect::<Vec<_>>());
    let mut car_place: HashMap<String, f64> = HashMap::new();
    for (j, &k) in known.iter().enumerate() {
        car_place.insert(r.entrants[starters[k]].code.clone(), rk[j]);
    }
    for &i in &starters {
        car_place.entry(r.entrants[i].code.clone()).or_insert_with(|| grid_of(&r.entrants[i]));
    }
    // lap pace: each driver's median green racing lap (lap 2 on, no in- or out-lap) in % of the race's median
    let mut own: HashMap<String, Vec<f64>> = HashMap::new();
    for l in &r.laps {
        if l.lap >= 2 && l.green && !l.pit_in && !l.pit_out {
            if let Some(t) = r.lap_time.get(&(l.driver.clone(), l.lap)) {
                own.entry(l.driver.clone()).or_default().push(*t);
            }
        }
    }
    let mut all: Vec<f64> = own.values().flatten().copied().collect();
    let race_med = median(&mut all).unwrap_or(f64::NAN);
    let pace: HashMap<String, f64> = own.into_iter().filter_map(|(d, mut v)| median(&mut v).map(|m| (d, (m / race_med - 1.0) * 100.0))).collect();
    // battles: not on the two laps after a neutralisation ends
    let excluded: HashSet<u32> = r.neutral_ends.iter().flat_map(|e| [e + 1, e + 2]).collect();
    let battles: Vec<(Battle, f64)> = math::battles(&r.laps, &excluded, &r.passes).into_iter().map(|b| {
        let d = match (pace.get(&b.defender), pace.get(&b.attacker)) { (Some(a), Some(c)) => a - c, _ => 0.0 };
        (b, d)
    }).collect();
    // starts
    let mut starts = HashMap::new();
    for &i in &starters {
        let e = &r.entrants[i];
        if let (Some(g), Some(l1), false) = (e.grid, e.lap1, e.pit_lane) {
            if g > 0 {
                let g = g as f64;
                let x = vec![1.0, f64::from(u8::from(g <= n / 3.0)), f64::from(u8::from(g > 2.0 * n / 3.0)), g - car_place[&e.code]];
                starts.insert(e.code.clone(), (x, g - l1 as f64));
            }
        }
    }
    // restarts: places gained from the end of the neutralisation to two laps later, by drivers not stopping meanwhile
    let mut pos: HashMap<(String, u32), (u32, bool)> = HashMap::new();
    for l in &r.laps {
        if let Some(p) = l.position {
            pos.insert((l.driver.clone(), l.lap), (p, l.pit_in || l.pit_out));
        }
    }
    let mut restarts = vec![];
    for &end in &r.neutral_ends {
        for &i in &starters {
            let c = &r.entrants[i].code;
            let at = |k: u32| pos.get(&(c.clone(), end + k)).copied();
            if let (Some((p0, s0)), Some((_, s1)), Some((p2, s2))) = (at(0), at(1), at(2)) {
                if !s0 && !s1 && !s2 {
                    restarts.push((c.clone(), vec![1.0, p0 as f64 - car_place[c]], p0 as f64 - p2 as f64));
                }
            }
        }
    }
    // results: the classified finishers' grid, car place and actual place
    let mut fin: Vec<&Entrant> = starters.iter().map(|&i| &r.entrants[i]).filter(|e| e.classified() && e.finish.is_some()).collect();
    fin.sort_by_key(|e| e.finish);
    let results = fin.iter().enumerate().map(|(k, e)| (e.code.clone(), grid_of(e), car_place[&e.code], k as f64 + 1.0)).collect();
    Prepared { starters, car_place, battles, starts, restarts, results }
}

fn battle_x(b: &Battle, pace: f64) -> Vec<f64> {
    vec![1.0, pace, b.tyre_diff / 10.0]
}

/// Expected places of the classified finishers for a grid weight w: the rank of w grid + (1 - w) car place.
fn expected_places(rows: &[(f64, f64)], w: f64) -> Vec<f64> {
    ranks(&rows.iter().map(|(g, c)| w * g + (1.0 - w) * c + 1e-6 * g).collect::<Vec<_>>())
}

fn fit_models(obs: &ModelObs) -> Models {
    let (bx, by): (Vec<Vec<f64>>, Vec<bool>) = obs.battles.iter().cloned().unzip();
    let (sx, sy): (Vec<Vec<f64>>, Vec<f64>) = obs.starts.iter().cloned().unzip();
    let (rx, ry): (Vec<Vec<f64>>, Vec<f64>) = obs.restarts.iter().cloned().unzip();
    let (start, start_var) = math::ols(&sx, &sy);
    let (restart, restart_var) = math::ols(&rx, &ry);
    let mut best = (f64::INFINITY, 0.5);
    for k in 0..=20 {
        let w = k as f64 / 20.0;
        let mut sse = 0.0;
        for race in &obs.results {
            let e = expected_places(&race.iter().map(|(g, c, _)| (*g, *c)).collect::<Vec<_>>(), w);
            sse += race.iter().zip(&e).map(|((_, _, a), x)| (a - x).powi(2)).sum::<f64>();
        }
        if sse < best.0 {
            best = (sse, w);
        }
    }
    let n: usize = obs.results.iter().map(Vec::len).sum();
    Models { battle: math::fit_logistic(&bx, &by), start, start_var: start_var.max(0.25), restart, restart_var: restart_var.max(0.25),
        result_w: best.1, result_var: (best.0 / n.max(1) as f64).max(0.25) }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// A car's figure from one driver: his gap minus his pre-weekend skill, with its variance (skill SD^2 + noise).
fn car_baseline(own: &str, mates: &[(String, f64)], race: &Race, kind: &str, noise: &dyn Fn(&str) -> f64, prior: Option<(f64, f64)>) -> Option<(f64, f64, String)> {
    let mut num = 0.0;
    let mut den = 0.0;
    let mut used = vec![];
    for (d, g) in mates {
        if d == own {
            continue;
        }
        let Some((s, sd)) = race.skills.get(&(d.clone(), kind.to_string())) else { continue };
        let var = sd * sd + noise(d);
        num += (g - s) / var;
        den += 1.0 / var;
        used.push(format!("{d} {:.3}", g - s));
    }
    if let Some((p, pv)) = prior {
        num += p / pv;
        den += 1.0 / pv;
        used.push(format!("prior {p:.3}"));
    }
    (den > 0.0).then(|| (num / den, 1.0 / den, used.join(", ")))
}

fn rate(races: &[Race]) -> Run {
    let prepared: Vec<Prepared> = races.iter().map(prepare).collect();
    let mut models: BTreeMap<i64, Models> = BTreeMap::new();
    let mut by_season: BTreeMap<i64, ModelObs> = BTreeMap::new();
    for (r, p) in races.iter().zip(&prepared) {
        let o = by_season.entry(r.season).or_default();
        o.battles.extend(p.battles.iter().map(|(b, d)| (battle_x(b, *d), b.passed)));
        o.starts.extend(p.starts.values().cloned());
        o.restarts.extend(p.restarts.iter().map(|(_, x, y)| (x.clone(), *y)));
        o.results.push(p.results.iter().map(|(_, g, c, a)| (*g, *c, *a)).collect());
    }
    let first = by_season.keys().next().copied().unwrap_or(FIRST_SEASON);
    for &y in by_season.keys() {
        // the seasons before (the first season: itself, a warm-up season)
        let mut o = ModelObs::default();
        for (&s, so) in &by_season {
            if s < y || (y == first && s == y) {
                o.battles.extend(so.battles.iter().cloned());
                o.starts.extend(so.starts.iter().cloned());
                o.restarts.extend(so.restarts.iter().cloned());
                o.results.extend(so.results.iter().cloned());
            }
        }
        models.insert(y, fit_models(&o));
    }

    // per race and driver: the evidence of every category
    let mut rated = vec![];
    for (r, p) in races.iter().zip(&prepared) {
        let m = &models[&r.season];
        let rs = &crate::calibration::race_skill(&r.event).value;
        let qs = &crate::calibration::quali_skill(&r.event).value;
        // battles with their expected conversion, the intercept re-centred on the race's own conversions
        let etas: Vec<f64> = p.battles.iter().map(|(b, d)| dot(&m.battle, &battle_x(b, *d))).collect();
        let target = p.battles.iter().filter(|(b, _)| b.passed).count() as f64;
        let shift = if p.battles.is_empty() { 0.0 } else { math::recentre(&etas, target) };
        let battles: Vec<(Battle, f64, f64)> = p.battles.iter().zip(&etas)
            .map(|((b, d), e)| (b.clone(), *d, math::logistic(e + shift).clamp(math::P_MIN, 1.0 - math::P_MIN))).collect();
        // team-mates' qualifying and race figures
        let mates = |team: &Option<String>, src: &dyn Fn(&str) -> Option<f64>| -> Vec<(String, f64)> {
            r.entrants.iter().filter(|e| e.started() && &e.team == team && team.is_some()).filter_map(|e| src(&e.driver).map(|g| (e.driver.clone(), g))).collect()
        };
        // the result expectation
        let fin: Vec<(String, f64, f64, f64)> = p.results.clone();
        let fin_e = expected_places(&fin.iter().map(|(_, g, c, _)| (*g, *c)).collect::<Vec<_>>(), m.result_w);
        let mut green_loss: Vec<f64> = r.pits.iter().filter(|(_, _, c)| c == "green").map(|(_, l, _)| *l).collect();
        let med_loss = median(&mut green_loss);
        let last_end: HashMap<&str, (u32, f64)> = r.laps.iter().filter_map(|l| l.end_s.map(|t| (l.driver.as_str(), (l.lap, t))))
            .fold(HashMap::new(), |mut acc, (d, v)| { let e = acc.entry(d).or_insert(v); if v.0 > e.0 { *e = v } acc });
        // consistency: the field's median log SD
        let mut logs: Vec<f64> = r.consistency.values().filter(|(n, sd)| *n >= 10 && *sd > 0.0).map(|(_, sd)| sd.ln()).collect();
        let k = logs.len() as f64;
        let med_log = median(&mut logs);
        let mean_inv: f64 = r.consistency.values().filter(|(n, sd)| *n >= 10 && *sd > 0.0).map(|(n, _)| 1.0 / (2.0 * (*n as f64 - 1.0))).sum::<f64>() / k.max(1.0);

        let mut drivers = vec![];
        for &i in &p.starters {
            let e = &r.entrants[i];
            let mut ev: Evidence = BTreeMap::new();
            // qualifying
            let qnoise = |d: &str| { let tq = if r.quali.get(d).is_some_and(|q| q.1) { qs.tau_q_wet } else { qs.tau_q_dry }; tq * tq / 2.0 };
            let q = r.quali.get(&e.driver).and_then(|(g, _)| {
                let ms = mates(&e.team, &|d| r.quali.get(d).map(|q| q.0));
                car_baseline(&e.driver, &ms, r, "qualifying", &qnoise, None).map(|(b, bv, how)| ((b - g, bv + qnoise(&e.driver)), format!("gap {g:.3} %, car {b:.3} % ({how})")))
            });
            ev.insert("qualifying", q.map_or((None, "no qualifying gap or no independent car figure".into()), |(x, s)| (Some(x), s)));
            // race pace
            let rnoise = |d: &str| r.race_pace.get(d).map_or(rs.tau * rs.tau / 2.0, |(_, m2)| rs.c * m2 + rs.tau * rs.tau / 2.0);
            let rp = r.race_pace.get(&e.driver).and_then(|(g, _)| {
                let ms = mates(&e.team, &|d| r.race_pace.get(d).map(|x| x.0));
                car_baseline(&e.driver, &ms, r, "race", &rnoise, None).map(|(b, bv, how)| ((b - g, bv + rnoise(&e.driver)), format!("gap {g:.3} %, car {b:.3} % ({how})")))
            });
            ev.insert("race_pace", rp.map_or((None, "no measured race pace (wet or too few clean laps) or no independent car figure".into()), |(x, s)| (Some(x), s)));
            // racecraft: start, restarts, driver-fault penalties
            let mut obs: Vec<(f64, f64, String)> = vec![];
            if let Some((x, y)) = p.starts.get(&e.code) {
                let exp = dot(&m.start, x);
                obs.push((y - exp, m.start_var, format!("start {y:+.0} places (expected {exp:+.1})")));
            }
            for (c, x, y) in &p.restarts {
                if c == &e.code {
                    let exp = dot(&m.restart, x);
                    obs.push((y - exp, m.restart_var, format!("restart {y:+.0} (expected {exp:+.1})")));
                }
            }
            for (c, reason) in &r.penalties {
                if c == &e.code && DRIVER_FAULT.iter().any(|k| reason.to_uppercase().contains(k)) {
                    obs.push((PENALTY_PLACES, m.start_var, format!("penalty: {}", reason.to_lowercase())));
                }
            }
            let rc = if obs.is_empty() { None } else {
                let w: f64 = obs.iter().map(|(_, v, _)| 1.0 / v).sum();
                Some((obs.iter().map(|(x, v, _)| x / v).sum::<f64>() / w, 1.0 / w))
            };
            ev.insert("racecraft", (rc, obs.iter().map(|o| o.2.clone()).collect::<Vec<_>>().join("; ")));
            // consistency
            let cs = r.consistency.get(&e.code).filter(|(n, sd)| *n >= 10 && *sd > 0.0).zip(med_log).map(|((n, sd), med)| {
                ((med - sd.ln(), 1.0 / (2.0 * (*n as f64 - 1.0)) + 1.571 * mean_inv / k.max(1.0)), format!("lap scatter {sd:.3} s over {n} laps"))
            });
            ev.insert("consistency", cs.map_or((None, "fewer than 10 placed laps".into()), |(x, s)| (Some(x), s)));
            // result
            let res = if let Some(j) = fin.iter().position(|f| f.0 == e.code) {
                let mut expected = fin_e[j];
                let actual = fin[j].3;
                let mut note = String::new();
                let excess: f64 = med_loss.map_or(0.0, |med| r.pits.iter().filter(|(c, l, cond)| c == &e.code && cond == "green" && l - med > PIT_EXCESS_S)
                    .map(|(_, l, _)| l - med).sum());
                if excess > 0.0 {
                    if let Some(&(lap, t)) = last_end.get(e.code.as_str()) {
                        let lost = fin[..j].iter().filter(|f| last_end.get(f.0.as_str()).is_some_and(|&(l2, t2)| l2 == lap && t - t2 < excess)).count() as f64;
                        let lost = lost.min((excess / 2.0).floor());
                        expected = (expected + lost).min(fin.len() as f64);
                        note = format!("; slow stop {excess:.1} s over the race's median, about {lost:.0} places");
                    }
                }
                Some(((expected - actual, m.result_var), format!("P{actual:.0} of the classified, expected P{expected:.1}{note}")))
            } else if let Some(cause) = e.cause.as_deref().filter(|c| DRIVER_RETIREMENT.contains(c) || COLLISION_RETIREMENT.contains(c)) {
                let mut rows: Vec<(f64, f64)> = fin.iter().map(|(_, g, c, _)| (*g, *c)).collect();
                let g = match e.grid { Some(g) if g > 0 && !e.pit_lane => g as f64, _ => p.starters.len() as f64 };
                rows.push((g, p.car_place[&e.code]));
                let expected = *expected_places(&rows, m.result_w).last().unwrap();
                let actual = fin.len() as f64 + 1.0;
                let var = if COLLISION_RETIREMENT.contains(&cause) { 2.0 * m.result_var } else { m.result_var };
                Some(((expected - actual, var), format!("retired ({}), expected P{expected:.1}", cause.to_lowercase())))
            } else {
                None
            };
            ev.insert("result", res.map_or((None, format!("no result evidence ({})", e.cause.as_deref().unwrap_or(&e.status).to_lowercase())), |(x, s)| (Some(x), s)));
            // overtaking and defending
            let att: Vec<(f64, bool)> = battles.iter().filter(|(b, _, _)| b.attacker == e.code).map(|(b, _, p)| (*p, b.passed)).collect();
            let def: Vec<(f64, bool)> = battles.iter().filter(|(b, _, _)| b.defender == e.code).map(|(b, _, p)| (*p, b.passed)).collect();
            let say = |v: &[(f64, bool)], what: &str| format!("{} battles, {} {what}, expected {:.1}", v.len(), v.iter().filter(|x| x.1 == (what == "passes")).count(),
                v.iter().map(|x| if what == "passes" { x.0 } else { 1.0 - x.0 }).sum::<f64>());
            ev.insert("overtaking", (math::battle_evidence(&att, false), if att.is_empty() { "no battle as the attacker".into() } else { say(&att, "passes") }));
            ev.insert("defending", (math::battle_evidence(&def, true), if def.is_empty() { "no battle as the defender".into() } else { say(&def, "holds") }));
            drivers.push((e.driver.clone(), e.code.clone(), e.team.clone(), ev));
        }
        rated.push(RatedRace { event: r.event.clone(), season: r.season, round: r.round, drivers, battles });
    }

    // the categories' centres and spreads from the fixed window
    let mut constants = BTreeMap::new();
    for (cat, _) in CATEGORIES {
        // each driver-season's evidence pooled (precision-weighted), then the spread of true abilities across them
        let mut pooled: BTreeMap<(i64, &str), (f64, f64)> = BTreeMap::new();
        for r in rated.iter().filter(|r| r.season >= CONSTANT_SEASONS.0 && r.season <= CONSTANT_SEASONS.1) {
            for d in &r.drivers {
                if let Some((m, v)) = d.3[cat].0 {
                    let e = pooled.entry((r.season, d.0.as_str())).or_default();
                    e.0 += m / v;
                    e.1 += 1.0 / v;
                }
            }
        }
        let ev: Vec<(f64, f64)> = pooled.values().map(|(s, w)| (s / w, 1.0 / w)).collect();
        let (c0, t2) = math::centre_spread(&ev);
        constants.insert(cat, (c0, t2.sqrt()));
    }
    // race order: prior, posterior, score; the ability carries forward with drift
    let mut state: HashMap<(String, &'static str), (f64, f64)> = HashMap::new();
    let mut scored = HashMap::new();
    for r in &rated {
        for (d, _, _, ev) in &r.drivers {
            let mut row = BTreeMap::new();
            for (cat, _) in CATEGORIES {
                let (c0, tau) = constants[cat];
                let (mu, s2) = *state.get(&(d.clone(), cat)).unwrap_or(&(c0, tau * tau));
                let (post, s2p) = math::posterior(mu, s2, ev[cat].0);
                row.insert(cat, (mu, s2, post, math::score(post, c0, tau)));
                state.insert((d.clone(), cat), (post, s2p + tau * tau / 40.0));
            }
            scored.insert((r.event.clone(), d.clone()), row);
        }
    }
    Run { races: rated, models, constants, scored }
}

fn overall(row: &BTreeMap<&'static str, (f64, f64, f64, f64)>) -> f64 {
    CATEGORIES.iter().map(|(c, w)| w * row[*c].3).sum::<f64>() / 10.0
}

fn store(tx: &mut postgres::Transaction, out_id: i64, _races: &[Race], run: &Run) -> Result<()> {
    let ins = tx.prepare("insert into analysis.driver_ratings (output_id, event_key, season, round, driver_id, driver_code, team_id, overall,
        qualifying, race_pace, racecraft, consistency, result, overtaking, defending) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)")?;
    let evi = tx.prepare("insert into analysis.driver_rating_evidence (output_id, event_key, driver_id, category, m, v, prior_mean, prior_var,
        post_mean, score, detail) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)")?;
    let bat = tx.prepare("insert into analysis.driver_rating_battles (output_id, event_key, attacker, defender, first_lap, laps, pace_diff,
        tyre_diff, p, passed) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)")?;
    // season means: (season, driver) -> (code, team counts, rows)
    let mut seasons: BTreeMap<(i64, String), (String, BTreeMap<String, i32>, Vec<[f64; 8]>)> = BTreeMap::new();
    for r in &run.races {
        for (d, code, team, ev) in &r.drivers {
            let row = &run.scored[&(r.event.clone(), d.clone())];
            let s = |c: &str| row[c].3;
            let o = overall(row);
            tx.execute(&ins, &[&out_id, &r.event, &(r.season as i32), &r.round, d, code, team, &o, &s("qualifying"), &s("race_pace"),
                &s("racecraft"), &s("consistency"), &s("result"), &s("overtaking"), &s("defending")])?;
            for (cat, _) in CATEGORIES {
                let (mu, s2, post, sc) = row[cat];
                let (e, detail) = &ev[cat];
                tx.execute(&evi, &[&out_id, &r.event, d, &cat, &e.map(|x| x.0), &e.map(|x| x.1), &mu, &s2, &post, &sc, detail])?;
            }
            let entry = seasons.entry((r.season, d.clone())).or_insert_with(|| (code.clone(), BTreeMap::new(), vec![]));
            if let Some(t) = team {
                *entry.1.entry(t.clone()).or_default() += 1;
            }
            entry.2.push([o, s("qualifying"), s("race_pace"), s("racecraft"), s("consistency"), s("result"), s("overtaking"), s("defending")]);
        }
        for (b, d, p) in &r.battles {
            tx.execute(&bat, &[&out_id, &r.event, &b.attacker, &b.defender, &(b.first_lap as i32), &(b.laps as i32), d, &b.tyre_diff, p, &b.passed])?;
        }
    }
    for ((season, d), (code, teams, rows)) in &seasons {
        let team = teams.iter().max_by_key(|(t, n)| (**n, std::cmp::Reverse((*t).clone()))).map(|(t, _)| t.clone());
        let n = rows.len() as f64;
        let mean = |k: usize| rows.iter().map(|r| r[k]).sum::<f64>() / n;
        tx.execute("insert into analysis.driver_rating_seasons (output_id, season, driver_id, driver_code, team_id, races, overall, qualifying,
            race_pace, racecraft, consistency, result, overtaking, defending) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
            &[&out_id, &(*season as i32), d, code, &team, &(rows.len() as i32), &mean(0), &mean(1), &mean(2), &mean(3), &mean(4), &mean(5), &mean(6), &mean(7)])?;
    }
    for (cat, w) in CATEGORIES {
        let (c0, tau) = run.constants[cat];
        tx.execute("insert into analysis.driver_rating_constants (output_id, name, season, value) values ($1, $2, null, $3)",
            &[&out_id, &format!("category/{cat}"), &format!("c0 {c0:.6}; tau {tau:.6}; weight {w}")])?;
    }
    for (season, m) in &run.models {
        tx.execute("insert into analysis.driver_rating_constants (output_id, name, season, value) values ($1, 'models', $2, $3)",
            &[&out_id, &(*season as i32), &format!("{m:?}")])?;
    }
    Ok(())
}
