//! Reads what the findings are measured on, race by race, from the finished outputs the target names.

use std::collections::{BTreeMap, HashMap};

use anyhow::Result;
use postgres::Transaction;

use crate::fastest_drivers::named;
use crate::pipeline::Target;

/// A race since 1996 whose chances of winning are known, in the order of the calendar.
#[derive(Default)]
pub struct Race {
    pub event: String,
    pub laps: i32,
    pub winner: String,
    pub turn: Option<Turn>,
    pub drivers: Vec<Driver>,
    /// the most cars a driver was behind and still beat, who, and the place that driver had fallen to
    pub climb: Option<(i32, String, i32)>,
    /// the winner's pure pace ahead of the next driver (s a lap), and the laps quicker than everyone of those compared
    pub pace: Option<(f64, i32, i32)>,
    /// laps on which the field was slowed; the first lap is slow in every race
    pub slow: Vec<i32>,
    /// what is known from 2018
    pub modern: Option<Modern>,
}

pub struct Turn {
    pub lap: i32,
    pub from: Option<String>,
    pub cause: String,
}

#[derive(Default)]
pub struct Driver {
    pub id: String,
    pub code: String,
    pub grid: i32,
    pub finish: Option<i32>,
    /// running at the flag; out: raced and was not
    pub home: bool,
    pub out: bool,
    /// after lap 0 (the start), 1, ...; empty once out, the last is the result
    pub chances: Vec<Option<f32>>,
    pub places: Vec<Option<i16>>,
    pub stops: Vec<i32>,
}

impl Driver {
    pub fn chance(&self, lap: usize) -> f64 {
        self.chances.get(lap).copied().flatten().unwrap_or(0.0) as f64
    }
    pub fn place(&self, lap: usize) -> Option<i32> {
        self.places.get(lap).copied().flatten().map(i32::from)
    }
}

#[derive(Default)]
pub struct Modern {
    /// by driver code: every lap with its time and tyres
    pub laps: HashMap<String, Vec<Lap>>,
    /// passes made on the track, by driver
    pub made: HashMap<String, i32>,
    pub passes: Vec<Pass>,
    pub undercuts: Vec<Undercut>,
    pub stops: Vec<Stop>,
    pub luck: Vec<Luck>,
    /// the field was slowed, and who it moved could not be measured
    pub luck_unknown: bool,
    /// driver, seconds lost, laps in traffic, racing laps
    pub traffic: Vec<(String, f64, i32, i32)>,
    pub fights: Vec<Fight>,
}

pub struct Lap {
    pub lap: i32,
    pub time: Option<f64>,
    pub compound: Option<String>,
    pub age: Option<f64>,
    pub stint: Option<i32>,
    /// into or out of the pits
    pub pit: bool,
}

pub struct Pass {
    pub lap: i32,
    pub passer: String,
    pub passed: String,
    pub turn: Option<String>,
}

pub struct Undercut {
    pub first: String,
    pub second: String,
    pub lap: i32,
    pub second_lap: i32,
    pub before: f64,
    pub after: f64,
}

pub struct Stop {
    pub driver: String,
    pub lap: i32,
    pub loss: f64,
    pub green: bool,
    pub penalty: bool,
}

/// A car that stopped during a neutralisation.
pub struct Luck {
    pub driver: String,
    pub kind: String,
    pub lap: i32,
    pub before: i32,
    pub after: i32,
    pub usual: f64,
    pub cost: f64,
}

pub struct Fight {
    pub defender: String,
    pub attacker: String,
    pub laps: Vec<i16>,
    pub gaps: Vec<f32>,
    pub likely: f64,
    pub lost: bool,
}

/// Statuses of a car that was running at the flag.
fn home(status: &str) -> bool {
    status == "Finished" || status == "Lapped" || status.starts_with('+')
}

/// A driver's first stop from the lap a penalty was given on: it was served there.
pub const SERVED: &str = "select distinct x.session_id, x.driver_number, x.lap from (select e.session_id, e.driver_number, min(q.lap) lap from analysis.race_penalties e
    join analysis.pit_stops q on q.output_id = any($2) and q.session_id = e.session_id and q.driver_number = e.driver_number and q.lap >= e.lap
    where e.output_id = any($1) and e.kind in ('time', 'drive_through', 'stop_go') group by e.session_id, e.driver_number, e.lap) x";

pub fn races(tx: &mut Transaction, target: &Target) -> Result<Vec<Race>> {
    let mut ids = HashMap::new();
    for kind in ["results.race", "laps.session", "races.win_chance", "races.events", "races.rewatch", "pits.stops", "pits.undercuts", "races.safety_car_luck", "laps.traffic",
        "telemetry.passes", "races.held_off"] {
        ids.insert(kind, named(tx, target, kind)?);
    }
    let status: HashMap<(String, String), String> = tx.query("select event_key, driver_id, status from analysis.event_results where output_id = any($1)", &[&ids["results.race"]])?
        .iter().map(|r| ((r.get(0), r.get(1)), r.get(2))).collect();

    let mut races: BTreeMap<String, Race> = BTreeMap::new();
    for r in tx.query("select event_key, laps, winner_id, slow_laps, turn_lap, turn_from, turn_cause from analysis.win_chance_races where output_id = any($1) and reason is null", &[&ids["races.win_chance"]])? {
        let (event, turn): (String, Option<i32>) = (r.get(0), r.get(4));
        let turn = turn.zip(r.get(6)).map(|(lap, cause)| Turn { lap, from: r.get(5), cause });
        races.insert(event.clone(), Race { event, laps: r.get(1), winner: r.get::<_, Option<String>>(2).unwrap_or_default(), slow: r.get::<_, Vec<i32>>(3).into_iter().filter(|&l| l > 1).collect(), turn, ..Default::default() });
    }
    for r in tx.query("select event_key, driver_id, coalesce(driver_code, ''), grid, finish, chances, places, stops from analysis.win_chance_drivers where output_id = any($1) order by event_key, finish nulls last, driver_id", &[&ids["races.win_chance"]])? {
        let (event, id): (String, String) = (r.get(0), r.get(1));
        let status = status.get(&(event.clone(), id.clone())).map_or("", String::as_str);
        let (home, out) = (home(status), !home(status) && !["", "Disqualified", "Did not start", "Withdrew"].contains(&status));
        if let Some(x) = races.get_mut(&event) {
            x.drivers.push(Driver { id, code: r.get(2), grid: r.get(3), finish: r.get(4), home, out, chances: r.get(5), places: r.get(6), stops: r.get(7) });
        }
    }
    for r in tx.query("select event_key, climb, climb_id, climb_place, ahead, quickest, compared from analysis.rewatch_races where output_id = any($1)", &[&ids["races.rewatch"]])? {
        if let Some(x) = races.get_mut(r.get::<_, &str>(0)) {
            x.climb = r.get::<_, Option<String>>(2).zip(r.get(3)).map(|(who, from)| (r.get(1), who, from));
            x.pace = r.get::<_, Option<f64>>(4).zip(r.get(5)).zip(r.get(6)).map(|((a, q), c)| (a, q, c));
        }
    }

    // from 2018: by session
    let mut event_of: HashMap<String, String> = HashMap::new();
    for r in tx.query("select session_id, event_key from analysis.race_event_sessions where output_id = any($1) and session = 'race'", &[&ids["races.events"]])? {
        if let Some(x) = races.get_mut(r.get::<_, &str>(1)) {
            x.modern = Some(Modern::default());
            event_of.insert(r.get(0), r.get(1));
        }
    }
    let sessions: Vec<String> = event_of.keys().cloned().collect();
    let mut each = |tx: &mut Transaction, kind: &str, sql: &str, take: &dyn Fn(&postgres::Row, &mut Modern)| -> Result<()> {
        for r in tx.query(sql, &[&ids[kind], &sessions])? {
            if let Some(m) = event_of.get(r.get::<_, &str>(0)).and_then(|e| races.get_mut(e)).and_then(|x| x.modern.as_mut()) {
                take(&r, m);
            }
        }
        Ok(())
    };
    each(tx, "laps.session", "select session_id, driver_code, lap_number, lap_time_s, compound, tyre_age::float8, stint::int, pit_in or pit_out from analysis.laps where output_id = any($1) and session_id = any($2) and driver_code is not null order by session_id, driver_code, lap_number",
        &|r, m| m.laps.entry(r.get(1)).or_default().push(Lap { lap: r.get(2), time: r.get(3), compound: r.get(4), age: r.get(5), stint: r.get(6), pit: r.get::<_, Option<bool>>(7).unwrap_or(false) }))?;
    each(tx, "races.events", "select session_id, driver_id, passes_made from analysis.race_event_drivers where output_id = any($1) and session_id = any($2) and driver_id is not null",
        &|r, m| { m.made.insert(r.get(1), r.get(2)); })?;
    each(tx, "telemetry.passes", "select session_id, lap, passer, passed, turn from analysis.pass_places where output_id = any($1) and session_id = any($2) order by session_id, lap, position",
        &|r, m| m.passes.push(Pass { lap: r.get(1), passer: r.get(2), passed: r.get(3), turn: r.get(4) }))?;
    each(tx, "races.safety_car_luck", "select d.session_id, d.driver_id, l.kind, l.from_lap, d.place_before, d.place_after, l.green_loss_s, l.neutral_loss_s from analysis.race_sc_luck_drivers d
        join analysis.race_sc_luck l using (output_id, session_id, seq) where d.output_id = any($1) and d.session_id = any($2) and l.measured and d.took = 'under' and d.driver_id is not null
        and d.place_before is not null and d.place_after is not null and l.green_loss_s is not null and l.neutral_loss_s is not null",
        &|r, m| m.luck.push(Luck { driver: r.get(1), kind: r.get(2), lap: r.get(3), before: r.get(4), after: r.get(5), usual: r.get(6), cost: r.get(7) }))?;
    each(tx, "races.safety_car_luck", "select distinct session_id from analysis.race_sc_luck where output_id = any($1) and session_id = any($2) and not measured", &|_, m| m.luck_unknown = true)?;
    each(tx, "laps.traffic", "select session_id, driver_id, lost_s, traffic_laps, racing_laps from analysis.traffic_drivers where output_id = any($1) and session_id = any($2) and driver_id is not null and lost_s is not null",
        &|r, m| m.traffic.push((r.get(1), r.get(2), r.get(3), r.get(4))))?;

    let (events, pits) = (&ids["races.events"], &ids["pits.stops"]);
    let served: Vec<(String, String, i32)> = tx.query(SERVED, &[events, pits])?.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    let paid = |session: &str, car: &str, lap: i32| served.iter().any(|s| s.0 == session && s.1 == car && s.2 == lap);
    for r in tx.query("select session_id, driver_id, lap, loss_s, condition, driver_number from analysis.pit_stops where output_id = any($1) and session_id = any($2) and driver_id is not null and loss_s is not null", &[pits, &sessions])? {
        let (session, lap): (String, i32) = (r.get(0), r.get(2));
        if let Some(m) = event_of.get(&session).and_then(|e| races.get_mut(e)).and_then(|x| x.modern.as_mut()) {
            m.stops.push(Stop { driver: r.get(1), lap, loss: r.get(3), green: r.get::<_, Option<&str>>(4) == Some("green"), penalty: paid(&session, r.get(5), lap) });
        }
    }
    for r in tx.query("select session_id, first_id, second_id, first_lap, second_lap, gap_before_s, gap_after_s, first_number, second_number from analysis.pit_undercuts
        where output_id = any($1) and session_id = any($2) and first_id is not null and second_id is not null", &[&ids["pits.undercuts"], &sessions])? {
        let (session, lap, second_lap): (String, i32, i32) = (r.get(0), r.get(3), r.get(4));
        if paid(&session, r.get(7), lap) || paid(&session, r.get(8), second_lap) {
            continue;
        }
        if let Some(m) = event_of.get(&session).and_then(|e| races.get_mut(e)).and_then(|x| x.modern.as_mut()) {
            m.undercuts.push(Undercut { first: r.get(1), second: r.get(2), lap, second_lap, before: r.get(5), after: r.get(6) });
        }
    }
    for r in tx.query("select event_key, defender_id, attacker_id, laps, gaps, likely, lost_to is not null from analysis.race_fights where output_id = any($1) order by event_key, defender_id, attacker_id, laps", &[&ids["races.held_off"]])? {
        if let Some(m) = races.get_mut(r.get::<_, &str>(0)).and_then(|x| x.modern.as_mut()) {
            m.fights.push(Fight { defender: r.get(1), attacker: r.get(2), laps: r.get(3), gaps: r.get(4), likely: r.get(5), lost: r.get(6) });
        }
    }
    Ok(races.into_values().collect())
}
