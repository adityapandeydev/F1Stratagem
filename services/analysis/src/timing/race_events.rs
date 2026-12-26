//! Job `races.events`: what happened in every race and sprint from 2018.
//!
//! - The start: each car's grid slot (after penalties; pit lane starts marked) against its place at the end of lap 1.
//! - Neutralisations from the track status feed: safety car (deployed until the next status), virtual safety car
//!   (deployed until it ends) and red flag (until the next status), each with the laps it covered (the leader's laps).
//! - Penalties from race control: time penalties, drive-throughs, stop-and-go, black flags (disqualified), black and
//!   orange flags (car damage), black and white flags (warnings) and reprimands, with the lap and the stated reason; grid
//!   penalties served at this race from the stewards' decisions.
//! - Retirements: the cause from f1data's `config/retirements/retirements.csv` (from F1DB), else the timing feed's status.
//! - Passes on track: car A behind car B at the end of a lap and ahead at the end of the next, both cars on track for
//!   both laps, neither car on an in-lap or an out-lap, and the lap's track status known for both and free of safety
//!   car, virtual safety car and red flag (a local yellow does not stop it; a lap with no status does). Lap 1 is the start and is counted there, not as passes. A position change on track is counted whatever
//!   its cause, so a car slowing with a problem counts as passed.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};

use super::entrants::Entrants;
use crate::laps::{self, Lap};
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const FIRST_SEASON: i64 = 2018;
pub const RETIREMENTS: &str = include_str!("../../../../packages/f1data/src/f1data/config/retirements/retirements.csv");

/// A penalty or flag from a race control message.
#[derive(Debug, Clone, PartialEq)]
pub struct Penalty {
    pub number: String,
    pub kind: &'static str,
    pub seconds: Option<i32>,
    pub reason: String,
}

/// The penalties and flags of a session's race control messages, each once, with the message it was first given in.
pub fn penalties(messages: &[Option<String>]) -> Vec<(usize, Penalty)> {
    let mut seen = std::collections::HashSet::new();
    let given = messages.iter().enumerate().filter_map(|(i, m)| Some((i, penalty(m.as_deref()?)?)));
    given.filter(|(_, p)| seen.insert((p.number.clone(), p.kind, p.seconds, p.reason.clone()))).collect()
}

/// Reads a race control message: None when it is not a penalty or a flag for one car.
pub fn penalty(message: &str) -> Option<Penalty> {
    let m = message.trim();
    let m = m.strip_prefix("FIA STEWARDS:").unwrap_or(m).trim();
    if m.starts_with("CORRECTION") || m.contains("PENALTY SERVED") || m.contains("UNDER INVESTIGATION") || m.contains("NOTED") {
        return None;
    }
    let kind = if m.contains("SECOND TIME PENALTY") {
        "time"
    } else if m.contains("DRIVE THROUGH PENALTY") {
        "drive_through"
    } else if m.contains("STOP/GO PENALTY") || m.contains("STOP-AND-GO PENALTY") || m.contains("STOP AND GO PENALTY") {
        "stop_go"
    } else if m.contains("BLACK AND WHITE FLAG") {
        "warning"
    } else if m.contains("BLACK AND ORANGE FLAG") {
        "damage_flag"
    } else if m.contains("BLACK FLAG") {
        "black_flag"
    } else if m.contains("REPRIMAND") {
        "reprimand"
    } else {
        return None;
    };
    let words: Vec<&str> = m.split_whitespace().collect();
    let seconds = words.iter().position(|w| *w == "SECOND").and_then(|k| k.checked_sub(1)).and_then(|k| words[k].parse().ok());
    // the car: the number after the last "CAR" before the reason
    let head = m.split(" - ").next().unwrap_or(m);
    let after = head.rsplit_once("CAR ")?.1;
    let number: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
    if number.is_empty() {
        return None;
    }
    let reason = match m.split_once(" - ") {
        Some((_, r)) => r.trim().to_string(),
        None => match after.split_once('-') {
            Some((_, r)) => r.trim().to_string(),
            None => String::new(),
        },
    };
    Some(Penalty { number, kind, seconds, reason })
}

/// A neutralisation: kind ("sc", "vsc", "red") and its session-time span (s).
#[derive(Debug, Clone, PartialEq)]
pub struct Neutral {
    pub kind: &'static str,
    pub start: f64,
    pub end: Option<f64>,
}

/// Neutralisations from the track status feed, in time order: (session time s, status code).
pub fn neutrals(status: &[(f64, String)]) -> Vec<Neutral> {
    let mut out: Vec<Neutral> = vec![];
    let mut open: Option<Neutral> = None;
    for (t, s) in status {
        let kind = match s.as_str() {
            "4" => Some("sc"),
            "6" => Some("vsc"),
            "5" => Some("red"),
            _ => None,
        };
        // VSC ending (7) keeps the VSC open until the next status; yellow (2) does not end a neutralisation
        if s == "7" || (s == "2" && open.is_some()) {
            continue;
        }
        if let Some(mut n) = open.take() {
            if Some(n.kind) == kind {
                open = Some(n);
                continue;
            }
            n.end = Some(*t);
            out.push(n);
        }
        if let Some(kind) = kind {
            open = Some(Neutral { kind, start: *t, end: None });
        }
    }
    out.extend(open);
    out
}

/// A race's neutralisations from its laps and track status, each with the leader's laps it ran over: from the lap under way
/// when it started (from the race start on), to the lap under way when it ended (none: it ran to the end).
pub fn race_neutrals(session: &[Lap], status: &[(f64, String)]) -> Vec<(Neutral, Option<i32>, Option<i32>)> {
    // the leader's lap ends: lap n ended for the leader at the earliest end of lap n
    let mut leader: BTreeMap<u32, f64> = BTreeMap::new();
    for l in session {
        if let Some(t) = l.time {
            let e = leader.entry(l.lap_number).or_insert(t);
            *e = e.min(t);
        }
    }
    let lap_at = |t: f64| leader.iter().find(|(_, &end)| end >= t).map(|(&n, _)| n as i32).or_else(|| leader.keys().last().map(|&n| n as i32));
    let first_lap_start = session.iter().filter(|l| l.lap_number == 1).filter_map(|l| Some(l.time? - l.lap_time?)).fold(f64::INFINITY, f64::min);
    let last = leader.values().last().copied().unwrap_or(f64::INFINITY);
    neutrals(status)
        .into_iter()
        .filter(|n| n.start <= last && n.end.is_none_or(|e| e >= first_lap_start))
        .map(|n| {
            let (from, to) = (lap_at(n.start.max(first_lap_start)), n.end.and_then(lap_at));
            (n, from, to)
        })
        .collect()
}

/// The lap at whose end the race is first run at racing speed: 1 normally. After a start behind the safety car it is the
/// lap after the one race control names for the standing start or for the safety car coming in ("STANDING START" or
/// "SAFETY CAR IN THIS LAP" after "RACE START", with no safety car deployed or red flag between): the laps before it are
/// run behind the safety car and their positions are not racing positions. `messages` = (lap, message) in time order.
pub fn start_lap(messages: &[(Option<f64>, &str)]) -> u32 {
    let mut started = false;
    for (lap, m) in messages {
        let m = m.to_uppercase();
        if m.trim() == "RACE START" {
            started = true;
            continue;
        }
        if !started {
            continue;
        }
        if m.contains("RED FLAG") || m.contains("SAFETY CAR DEPLOYED") {
            return 1;
        }
        if m.contains("STANDING START") || m.contains("SAFETY CAR IN THIS LAP") {
            return lap.map_or(1, |l| l as u32 + 1);
        }
    }
    1
}

/// Passes on track: (lap, passer, passed, the passer's new position). `laps` = every lap of the session; laps up to
/// `start` (the real start, [`start_lap`]) are not racing laps.
pub fn passes(laps: &[Lap], start: u32) -> Vec<(u32, String, String, u32)> {
    let mut at: BTreeMap<u32, HashMap<&str, &Lap>> = BTreeMap::new();
    for l in laps {
        at.entry(l.lap_number).or_default().insert(l.driver.as_str(), l);
    }
    // the lap's track status must be known and free of safety car, virtual safety car and red flag (4-7); a lap with no
    // status is not evidence of a pass under racing conditions. Yellow flags (2) stay: they are local to a sector
    let ok = |l: &Lap| {
        !l.pit_in && !l.pit_out && l.position.is_some()
            && l.track_status.as_deref().is_some_and(|t| !t.is_empty() && !t.contains(['4', '5', '6', '7']))
    };
    let mut out = vec![];
    for (&lap, now) in at.iter().filter(|(&n, _)| n > start) {
        let Some(before) = at.get(&(lap - 1)) else { continue };
        let mut cars: Vec<(&str, u32, u32)> = now
            .iter()
            .filter_map(|(d, l)| {
                let b = before.get(d)?;
                (ok(l) && b.position.is_some() && !b.pit_in).then(|| (*d, b.position.unwrap(), l.position.unwrap()))
            })
            .collect();
        cars.sort_by_key(|c| c.2);
        for (i, a) in cars.iter().enumerate() {
            for b in &cars[i + 1..] {
                if a.1 > b.1 {
                    out.push((lap, a.0.to_string(), b.0.to_string(), a.2));
                }
            }
        }
    }
    out
}

pub struct RaceEvents {
    entrants: crate::threads::Once<Entrants>,
}

impl RaceEvents {
    pub fn new() -> Self {
        RaceEvents { entrants: crate::threads::Once::new() }
    }

    fn entrants(&self, data: &DataVersions) -> Result<&Entrants> {
        self.entrants.get_or_make(|| Entrants::load(data.root()))
    }
}

impl Default for RaceEvents {
    fn default() -> Self {
        Self::new()
    }
}

/// The retirement rows of one race or sprint: car number -> cause.
pub(crate) fn causes(season: i64, round: i32, session: &str) -> HashMap<String, String> {
    RETIREMENTS
        .lines()
        .skip(1)
        .filter_map(|l| {
            let c: Vec<&str> = l.splitn(8, ',').collect();
            (c.len() == 8 && c[0] == season.to_string() && c[1] == round.to_string() && c[2] == session)
                .then(|| (c[3].to_string(), c[7].trim_matches('"').to_string()))
        })
        .collect()
}

/// Grid penalties served at this race (event key, "R" or "S"): car number -> (places, back of grid, pit lane, decision).
fn grid_penalties(root: &std::path::Path, event: &str, served: &str) -> Result<Vec<(String, Option<i64>, bool, bool, String)>> {
    penalties_in(&Table::read(&root.join("reference/grid_penalties.parquet"))?, event, served)
}

/// The penalties in force (not superseded) served at one race, from the grid penalties table.
fn penalties_in(t: &Table, event: &str, served: &str) -> Result<Vec<(String, Option<i64>, bool, bool, String)>> {
    let (ev, sv, num, places, back, pit, decision, sup) = (
        t.strings("event_key")?,
        t.strings("served")?,
        t.strings("driver_number")?,
        t.i64s("places")?,
        t.bools("back_of_grid")?,
        t.bools("pit_lane")?,
        t.strings("decision")?,
        t.i64s("superseded_utc")?,
    );
    Ok((0..t.len())
        .filter(|&i| ev[i].as_deref() == Some(event) && sv[i].as_deref() == Some(served) && sup[i].is_none())
        .map(|i| (num[i].clone().unwrap_or_default(), places[i], back[i].unwrap_or(false), pit[i].unwrap_or(false), decision[i].clone().unwrap_or_default()))
        .collect())
}

/// Whether the feed's grid place means a start from the pit lane: 0, or a place behind the last of the `cars` (a car that
/// leaves for the pit lane after the grid is published keeps its slot empty and is listed behind everyone).
fn off_the_grid(place: f64, cars: usize) -> bool {
    place == 0.0 || place > cars as f64
}

impl Product for RaceEvents {
    fn kind(&self) -> &'static str {
        "races.events"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let grid = Table::read(&data.root().join("reference/grid_penalties.parquet"))?;
        let mut out = vec![];
        for s in data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S")) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let round: i32 = s.event_key.split_once('-').context("event key")?.1.parse()?;
            let name = if s.session_type == "S" { "sprint" } else { "race" };
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("entrants/{}", s.session_id), entrants.version(&s.session_id));
            let mut c: Vec<String> = causes(s.season, round, name).into_iter().map(|(k, v)| format!("{k}={v}")).collect();
            c.sort();
            inputs.insert(format!("retirements/{}", s.session_id), c.join(";"));
            // the same penalty records the calculation reads: served at this session, in force, every field used
            let g = penalties_in(&grid, &s.event_key, if name == "sprint" { "S" } else { "R" })?;
            inputs.insert(format!("grid_penalties/{}", s.session_id), format!("{g:?}"));
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let dir = data.root().join("sessions").join(info.season.to_string()).join(&info.session_id).join("normalized");
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let name = if info.session_type == "S" { "sprint" } else { "race" };
        let lap_table = Table::read(&dir.join("laps.parquet"))?;
        let rows = laps::from_table(&lap_table)?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let numbers = lap_table.strings("DriverNumber")?;
        let code_of: HashMap<String, String> = rows.iter().filter_map(|(i, l)| Some((numbers[*i].clone()?, l.driver.clone()))).collect();
        // the leader's lap ends: lap n ended for the leader at the earliest end of lap n
        let mut leader: BTreeMap<u32, f64> = BTreeMap::new();
        for l in &session {
            if let Some(t) = l.time {
                let e = leader.entry(l.lap_number).or_insert(t);
                *e = e.min(t);
            }
        }
        // results
        let res = Table::read(&dir.join("results.parquet"))?;
        let (rnum, rcode, rteam, rpos, rclass, rgrid, rstatus, rlaps) = (
            res.strings("DriverNumber")?,
            res.strings("Abbreviation")?,
            res.strings("TeamName")?,
            res.f64s("Position")?,
            res.strings("ClassifiedPosition")?,
            res.f64s("GridPosition")?,
            res.strings("Status")?,
            res.f64s("Laps")?,
        );
        let cause = causes(info.season, round, name);
        // race control, in time order: the real start and the penalties
        let rc = Table::read(&dir.join("race_control.parquet"))?;
        let (msg, lap) = (rc.strings("Message")?, rc.f64s("Lap")?);
        let mut order: Vec<usize> = (0..rc.len()).collect();
        if rc.has("Time") {
            let t = rc.i64s("Time")?;
            order.sort_by_key(|&i| (t[i].unwrap_or(i64::MAX), i));
        }
        let start = start_lap(&order.iter().filter_map(|&i| Some((lap[i], msg[i].as_deref()?))).collect::<Vec<_>>());
        // the position at the end of the first racing lap (lap 1, or the lap of a start behind the safety car)
        let lap1: HashMap<&str, u32> = session.iter().filter(|l| l.lap_number == start).filter_map(|l| Some((l.driver.as_str(), l.position?))).collect();
        let pass = passes(&session, start);
        let entrants = self.entrants(data)?.of(&info.session_id);
        let grid_pens = grid_penalties(data.root(), &info.event_key, if name == "sprint" { "S" } else { "R" })?;
        let mut starters = 0;
        let mut race_event_drivers_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_event_drivers",
            "output_id, session_id, driver_number, driver_code, driver_id, team_name, team_id, grid,
             pit_lane_start, lap1, finish, position_text, status, laps, cause, passes_made, passes_lost",
        )?;
        for i in 0..res.len() {
            let Some(num) = rnum[i].clone() else { continue };
            let code = rcode[i].clone().or_else(|| code_of.get(&num).cloned()).unwrap_or_default();
            let e = entrants.get(num.as_str());
            // a pit lane start: the feed says so, or the stewards' decision (the feed can give such a car a grid slot)
            let pit_lane = rgrid[i].is_some_and(|g| off_the_grid(g, res.len())) || grid_pens.iter().any(|g| g.0 == num && g.3);
            let grid = rgrid[i].map(|g| g as i32).filter(|_| !pit_lane);
            let status = rstatus[i].clone().unwrap_or_default();
            if status != "Did not start" {
                starters += 1;
            }
            let made = pass.iter().filter(|p| p.1 == code).count() as i32;
            let lost = pass.iter().filter(|p| p.2 == code).count() as i32;
            let finished = status == "Finished" || status == "Lapped" || status.starts_with('+');
            let why = (!finished).then(|| cause.get(&num).cloned().unwrap_or_else(|| status.clone()));
            race_event_drivers_rows.add(&[&output_id, &info.session_id, &num, &code, &e.and_then(|e| e.driver_id.clone()), &rteam[i].clone().unwrap_or_default(),
                  &e.and_then(|e| e.team_id.clone()), &grid.filter(|g| *g > 0), &pit_lane, &lap1.get(code.as_str()).map(|p| *p as i32),
                  &rpos[i].map(|p| p as i32), &rclass[i], &status, &rlaps[i].map(|l| l as i32), &why, &made, &lost])?;
        }
        race_event_drivers_rows.save(tx)?;
        let mut race_passes_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_passes",
            "output_id, session_id, lap, passer, passed, position",
        )?;
        for (lap, a, b, at) in &pass {
            race_passes_rows.add(&[&output_id, &info.session_id, &(*lap as i32), a, b, &(*at as i32)])?;
        }
        race_passes_rows.save(tx)?;
        // neutralisations
        let ts = Table::read(&dir.join("track_status.parquet"))?;
        let (tt, st) = (ts.i64s("Time")?, ts.strings("Status")?);
        let status: Vec<(f64, String)> = (0..ts.len()).filter_map(|i| Some((tt[i]? as f64 / 1e9, st[i].clone()?))).collect();
        let mut race_neutral_rows = crate::rows::Rows::of(
            tx,
            "analysis.race_neutral",
            "output_id, session_id, kind, from_lap, to_lap, start_s, end_s",
        )?;
        for (n, from, to) in race_neutrals(&session, &status) {
            race_neutral_rows.add(&[&output_id, &info.session_id, &n.kind, &from, &to, &n.start, &n.end])?;
        }
        race_neutral_rows.save(tx)?;
        // penalties: race control, then grid penalties served here
        for (i, p) in penalties(&msg) {
            tx.execute(
                "insert into analysis.race_penalties (output_id, session_id, driver_number, driver_code, lap, kind, seconds, places, reason, message)
                 values ($1, $2, $3, $4, $5, $6, $7, null, $8, $9)",
                &[&output_id, &info.session_id, &p.number, &code_of.get(&p.number).cloned().unwrap_or_default(), &lap[i].map(|l| l as i32),
                  &p.kind, &p.seconds, &p.reason, &msg[i]],
            )?;
        }
        for (num, places, back, pit, decision) in grid_pens {
            let kind = if pit { "pit_lane_start" } else if back { "back_of_grid" } else { "grid" };
            tx.execute(
                "insert into analysis.race_penalties (output_id, session_id, driver_number, driver_code, lap, kind, seconds, places, reason, message)
                 values ($1, $2, $3, $4, null, $5, null, $6, '', $7)",
                &[&output_id, &info.session_id, &num, &code_of.get(&num).cloned().unwrap_or_default(), &kind, &places.map(|p| p as i32), &decision],
            )?;
        }
        tx.execute(
            "insert into analysis.race_event_sessions (output_id, session_id, event_key, season, round, session, laps, starters, passes, start_lap)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
            &[&output_id, &info.session_id, &info.event_key, &(info.season as i32), &round, &name, &leader.keys().last().map(|&n| n as i32),
              &starters, &(pass.len() as i32), &(start as i32)],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_behind_the_last_car_is_the_pit_lane() {
        assert!(off_the_grid(0.0, 22) && off_the_grid(23.0, 22)); // Las Vegas 2026: place 7 empty, 23 in a field of 22
        assert!(!off_the_grid(22.0, 22) && !off_the_grid(1.0, 22));
    }

    #[test]
    fn reads_penalty_messages() {
        let p = penalty("FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 31 (OCO) - SPEEDING IN THE PIT LANE").unwrap();
        assert_eq!((p.number.as_str(), p.kind, p.seconds, p.reason.as_str()), ("31", "time", Some(5), "SPEEDING IN THE PIT LANE"));
        let p = penalty("10 SECOND STOP/GO PENALTY FOR CAR 5 (VET) - UNSAFE RELEASE").unwrap();
        assert_eq!((p.kind, p.seconds), ("stop_go", Some(10)));
        let p = penalty("FIA STEWARDS: STOP-AND-GO PENALTY FOR CAR 18 (STR) - CAUSING A COLLISION").unwrap();
        assert_eq!((p.kind, p.seconds, p.number.as_str()), ("stop_go", None, "18"));
        let p = penalty("BLACK AND WHITE FLAG FOR CAR 16 (LEC) -TRACK LIMITS").unwrap();
        assert_eq!((p.kind, p.reason.as_str()), ("warning", "TRACK LIMITS"));
        assert_eq!(penalty("BLACK AND ORANGE FLAG FOR CAR 4").unwrap().kind, "damage_flag");
        assert_eq!(penalty("FIA STEWARDS: BLACK FLAG FOR CAR 2 (SAR)").unwrap().kind, "black_flag");
        let p = penalty("FIA STEWARDS: REPRIMAND (DRIVING) FOR CAR 63 (RUS) - CAUSING A COLLISION").unwrap();
        assert_eq!((p.kind, p.number.as_str()), ("reprimand", "63"));
        let p = penalty("FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 44 (HAM) (12:03:44)").unwrap();
        assert_eq!((p.number.as_str(), p.reason.as_str()), ("44", ""));
        assert_eq!(penalty("FIA STEWARDS: LAP 1 TURN 4 INCIDENT 10 SECOND TIME PENALTY FOR CAR 1 (VER) - CAUSING A COLLISION").unwrap().seconds, Some(10));
        assert!(penalty("FIA STEWARDS: PENALTY SERVED - 5 SECOND TIME PENALTY FOR CAR 31 (OCO)").is_none());
        assert!(penalty("FIA STEWARDS: INCIDENT INVOLVING CAR 31 (OCO) UNDER INVESTIGATION - TRACK LIMITS").is_none());
    }

    #[test]
    fn neutralisations_run_until_the_next_status() {
        let s = |v: &[(f64, &str)]| v.iter().map(|(t, s)| (*t, s.to_string())).collect::<Vec<_>>();
        let n = neutrals(&s(&[(10.0, "1"), (20.0, "2"), (30.0, "4"), (35.0, "2"), (60.0, "1"), (70.0, "6"), (80.0, "7"), (85.0, "1"), (90.0, "5")]));
        assert_eq!(n, vec![
            Neutral { kind: "sc", start: 30.0, end: Some(60.0) },
            Neutral { kind: "vsc", start: 70.0, end: Some(85.0) },
            Neutral { kind: "red", start: 90.0, end: None },
        ]);
    }

    fn lap(driver: &str, n: u32, pos: u32) -> Lap {
        Lap {
            driver: driver.into(), team: String::new(), lap_number: n, lap_time: Some(90.0), time: Some(n as f64 * 90.0), sector1_time: None,
            sector2_time: None, stint: Some(1), pit_in: false, pit_out: false, compound: None, tyre_life: None, fresh_tyre: None,
            track_status: Some("1".into()), position: Some(pos), deleted: false, accurate: true,
        }
    }

    #[test]
    fn no_pass_on_a_lap_without_track_status_but_one_under_a_yellow() {
        let mut laps = vec![lap("A", 1, 1), lap("B", 1, 2), lap("A", 2, 2), lap("B", 2, 1)];
        laps[3].track_status = None;
        assert!(passes(&laps, 1).is_empty());
        laps[3].track_status = Some("2".into());
        laps[2].track_status = Some("12".into());
        assert_eq!(passes(&laps, 1), vec![(2, "B".to_string(), "A".to_string(), 1)]);
    }

    #[test]
    fn passes_leave_out_stops_and_neutralised_laps() {
        // lap 2: B passes A on track; lap 3: C gains on A, but A is on an in-lap; lap 4: under a safety car
        let mut laps = vec![lap("A", 1, 1), lap("B", 1, 2), lap("C", 1, 3), lap("A", 2, 2), lap("B", 2, 1), lap("C", 2, 3)];
        let mut a3 = lap("A", 3, 3);
        a3.pit_in = true;
        laps.extend([a3, lap("B", 3, 1), lap("C", 3, 2)]);
        let mut c4 = lap("C", 4, 1);
        c4.track_status = Some("14".into());
        laps.extend([lap("A", 4, 3), lap("B", 4, 2), c4]);
        assert_eq!(passes(&laps, 1), vec![(2, "B".to_string(), "A".to_string(), 1)]);
    }

    #[test]
    fn a_start_behind_the_safety_car_starts_after_the_standing_start() {
        let m = |v: &[(f64, &'static str)]| v.iter().map(|(l, x)| (Some(*l), *x)).collect::<Vec<_>>();
        // 2026 Bahrain GP in Malaysia: race start behind the safety car, standing start called on lap 2
        assert_eq!(start_lap(&m(&[(1.0, "FORMATION LAP(S) BEHIND SAFETY CAR"), (1.0, "SAFETY CAR LIGHTS ON"), (1.0, "RACE START"),
            (2.0, "MARSHALS ON TRACK AT TURN 11"), (2.0, "STANDING START")])), 3);
        // a normal start: the standing start is announced before the race start
        assert_eq!(start_lap(&m(&[(1.0, "SAFETY CAR LIGHTS ON"), (1.0, "STANDING START"), (1.0, "RACE START"), (2.0, "RED FLAG - RACE SUSPENDED"),
            (3.0, "STANDING START")])), 1);
        // a safety car during the race, then its end
        assert_eq!(start_lap(&m(&[(1.0, "RACE START"), (3.0, "SAFETY CAR DEPLOYED"), (5.0, "SAFETY CAR IN THIS LAP")])), 1);
        // a rolling start: the safety car comes in at the end of lap 2
        assert_eq!(start_lap(&m(&[(1.0, "RACE START"), (2.0, "SAFETY CAR IN THIS LAP")])), 3);
        assert_eq!(start_lap(&m(&[(1.0, "FORMATION LAP(S) BEHIND SAFETY CAR"), (1.0, "STANDING START")])), 1);
    }
}
