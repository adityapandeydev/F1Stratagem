//! How fast every car and driver goes through slow, medium and fast corners over a season, from the lowest speed at every numbered
//! turn in dry qualifying (output `telemetry.corner_speeds`, one per season; from the run laps of [`crate::corners`]).
//!
//! - Laps: every measured run lap within 1 % of the driver's own best, so a turn rests on several laps, not on one.
//! - A turn: the lowest speed within 60 m of it, never past the middle to the next turn. Its kind comes from the field's own speed there
//!   (the quickest eight laps): slow under 120 km/h, medium under 200, fast from 200. A turn on a flat-out stretch says something of
//!   the engine and the wings, not of cornering: it is kept as flat and counts for no season.
//! - The track gets quicker from one part of qualifying to the next: what the same drivers gained in that kind of turn is taken off, so
//!   that a driver out in the first part is not slow for that.
//! - The season: every turn has its speed and every driver his difference to it (least squares), so that a missed weekend, or one
//!   without fast corners, costs nobody anything. A team is its quicker driver of each session.
//! - Every session keeps each driver's mean speed at every turn, as the track was in its last part, for the cards of one weekend.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};

use crate::corners::{corner_kind, Corners};
use crate::full_skills::exact;
use crate::pace::median;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};

/// Laps within this of the driver's best, and drivers within this of the quickest.
const QUICK: f64 = 1.01;
const WITHIN_FIELD: f64 = 1.07;
/// The quickest laps that say how fast the field takes a turn.
const FIELD_LAPS: usize = 8;
/// How far from its place on the map a turn's lowest speed is looked for, for one lap and for the field (m).
const REACH_M: f64 = 60.0;
const FIELD_REACH_M: f64 = 110.0;
pub const KINDS: [&str; 3] = ["slow", "medium", "fast"];
/// The kind of a turn on a flat-out stretch, after the three.
const FLAT: usize = KINDS.len();
/// Drivers needed in both parts of qualifying to say what the track gained.
const SAME_DRIVERS: usize = 5;
/// A single turn counts at most this much for or against a driver (km/h), and how often the fit goes round.
const MOST: f64 = 12.0;
const ROUNDS: usize = 60;
/// Turns and sessions a season figure needs.
const MIN_TURNS: usize = 8;
pub const MIN_SESSIONS: usize = 3;

/// One lap through one turn.
#[derive(Debug, Clone)]
struct Pass {
    session: usize,
    turn: usize,
    kind: usize,
    who: String,
    /// part of qualifying: 1, 2, 3
    part: u8,
    speed: f64,
}

/// One run lap: driver, part, lap time, speed every step.
struct Run {
    who: String,
    part: Option<u8>,
    lap_s: f64,
    speed: Vec<f32>,
}

/// The passes of one session: `turns` = places on the reference lap in order; `straights` = its flat-out stretches (m).
fn session_passes(session: usize, runs: &[Run], step: f64, turns: &[f64], straights: &[(f64, f64)]) -> Vec<Pass> {
    let quickest = runs.iter().map(|r| r.lap_s).fold(f64::INFINITY, f64::min);
    let mut best: HashMap<&str, f64> = HashMap::new();
    for r in runs.iter().filter(|r| r.lap_s <= quickest * WITHIN_FIELD) {
        let b = best.entry(&r.who).or_insert(f64::INFINITY);
        *b = b.min(r.lap_s);
    }
    let mut laps: Vec<&Run> = runs.iter().filter(|r| best.get(r.who.as_str()).is_some_and(|b| r.lap_s <= b * QUICK)).collect();
    laps.sort_by(|a, b| a.lap_s.total_cmp(&b.lap_s));
    let Some(n) = laps.iter().map(|r| r.speed.len()).min().filter(|n| *n > 2) else { return vec![] };
    let field: Vec<f64> = (0..n).map(|i| median(&mut laps.iter().take(FIELD_LAPS).map(|r| f64::from(r.speed[i])).collect::<Vec<_>>())).collect();
    // the steps within `reach` of turn j, never past the middle to its neighbours
    let window = |j: usize, reach: f64| {
        let at = turns[j];
        let lo = (at - reach).max(if j > 0 { (turns[j - 1] + at) / 2.0 } else { 0.0 });
        let hi = (at + reach).min(turns.get(j + 1).map_or(n as f64 * step, |next| (next + at) / 2.0));
        ((lo / step).ceil() as usize, ((hi / step).floor() as usize).min(n - 1))
    };
    let mut out = vec![];
    for (j, &at) in turns.iter().enumerate() {
        let ((i0, i1), (k0, k1)) = (window(j, REACH_M), window(j, FIELD_REACH_M));
        if i1 < i0 + 2 {
            continue;
        }
        let flat = straights.iter().any(|(a, b)| *a <= at && at <= *b);
        let kind = if flat { FLAT } else { corner_kind(field[k0..=k1].iter().copied().fold(f64::INFINITY, f64::min)) };
        for r in &laps {
            let Some(part) = r.part else { continue };
            let speed = f64::from(r.speed[i0..=i1].iter().copied().fold(f32::INFINITY, f32::min));
            out.push(Pass { session, turn: j, kind, who: r.who.clone(), part, speed });
        }
    }
    out
}

/// Takes off what the same drivers gained from one part of the session to the next, by kind of turn. Returns what they had gained by
/// the last part, by session and kind.
fn even_out(passes: &mut [Pass]) -> HashMap<(usize, usize), f64> {
    let mut top: BTreeMap<(usize, usize), BTreeMap<u8, HashMap<(usize, &str), f64>>> = BTreeMap::new();
    for p in passes.iter() {
        let v = top.entry((p.session, p.kind)).or_default().entry(p.part).or_default().entry((p.turn, &p.who)).or_insert(f64::NEG_INFINITY);
        *v = v.max(p.speed);
    }
    let mut gain: HashMap<(usize, usize, u8), f64> = HashMap::new();
    let mut last = HashMap::new();
    for ((s, k), parts) in &top {
        let mut sum = 0.0;
        for ((_, a), (part, b)) in parts.iter().zip(parts.iter().skip(1)) {
            let mut d: Vec<f64> = b.iter().filter_map(|(who, v)| Some(v - a.get(who)?)).collect();
            sum += if d.len() >= SAME_DRIVERS { median(&mut d) } else { 0.0 };
            gain.insert((*s, *k, *part), sum);
        }
        last.insert((*s, *k), sum);
    }
    for p in passes.iter_mut() {
        p.speed -= gain.get(&(p.session, p.kind, p.part)).copied().unwrap_or(0.0);
    }
    last
}

/// One entry's season in one kind of turn.
#[derive(Debug, Clone, PartialEq)]
pub struct Season {
    pub who: String,
    pub turns: usize,
    pub sessions: usize,
    /// slower than the quickest at the slowest point of such a turn
    pub off_kmh: f64,
    pub off_pct: f64,
}

/// The season in one kind of turn, the quickest first. `passes`: (session, turn, who) -> the mean speed.
fn season(passes: &BTreeMap<(usize, usize, String), f64>, min_sessions: usize) -> Vec<Season> {
    let mut d: BTreeMap<&str, f64> = passes.keys().map(|k| (k.2.as_str(), 0.0)).collect();
    let mut turn: BTreeMap<(usize, usize), f64> = BTreeMap::new();
    for _ in 0..ROUNDS {
        let mut sums: BTreeMap<(usize, usize), (f64, f64)> = BTreeMap::new();
        for ((s, t, who), v) in passes {
            let e = sums.entry((*s, *t)).or_default();
            *e = (e.0 + v - d[who.as_str()], e.1 + 1.0);
        }
        turn = sums.into_iter().map(|(k, (s, n))| (k, s / n)).collect();
        let mut sums: BTreeMap<&str, (f64, f64)> = BTreeMap::new();
        for ((s, t, who), v) in passes {
            let e = sums.entry(who).or_default();
            *e = (e.0 + (v - turn[&(*s, *t)] - d[who.as_str()]).clamp(-MOST, MOST) + d[who.as_str()], e.1 + 1.0);
        }
        d = sums.into_iter().map(|(k, (s, n))| (k, s / n)).collect();
        let mid = median(&mut d.values().copied().collect::<Vec<_>>());
        d.values_mut().for_each(|v| *v -= mid);
    }
    let mut seen: BTreeMap<&str, (usize, BTreeSet<usize>)> = BTreeMap::new();
    for (s, _, who) in passes.keys() {
        let e = seen.entry(who).or_default();
        e.0 += 1;
        e.1.insert(*s);
    }
    let mut out: Vec<(f64, Season)> = d.iter().filter(|(who, _)| seen[*who].0 >= MIN_TURNS && seen[*who].1.len() >= min_sessions)
        .map(|(who, v)| (*v, Season { who: who.to_string(), turns: seen[who].0, sessions: seen[who].1.len(), off_kmh: 0.0, off_pct: 0.0 })).collect();
    out.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.who.cmp(&b.1.who)));
    let Some(best) = out.first().map(|x| x.0) else { return vec![] };
    let speed = turn.values().sum::<f64>() / turn.len() as f64 + best;
    out.into_iter().map(|(v, s)| Season { off_kmh: best - v, off_pct: 100.0 * (best - v) / speed, ..s }).collect()
}

/// Every driver's speeds through every turn of every session: (session, turn, driver, kind) -> their sum and the laps.
fn through(passes: &[Pass]) -> BTreeMap<(usize, usize, &str, usize), (f64, i32)> {
    let mut out = BTreeMap::new();
    for p in passes {
        let e = out.entry((p.session, p.turn, p.who.as_str(), p.kind)).or_insert((0.0, 0));
        *e = (e.0 + p.speed, e.1 + 1);
    }
    out
}

/// The mean speed of everybody in `who` through every turn of one kind.
fn by_turn(passes: &[Pass], kind: usize, who: &dyn Fn(&Pass) -> Option<String>) -> BTreeMap<(usize, usize, String), f64> {
    let mut sums: BTreeMap<(usize, usize, String), (f64, f64)> = BTreeMap::new();
    for p in passes.iter().filter(|p| p.kind == kind) {
        if let Some(w) = who(p) {
            let e = sums.entry((p.session, p.turn, w)).or_default();
            *e = (e.0 + p.speed, e.1 + 1.0);
        }
    }
    sums.into_iter().map(|(k, (s, n))| (k, s / n)).collect()
}

pub struct CornerSpeeds;

impl CornerSpeeds {
    fn upstream(data: &DataVersions) -> Result<BTreeMap<i64, BTreeMap<String, String>>> {
        let corners = Corners::new();
        let mut out: BTreeMap<i64, BTreeMap<String, String>> = BTreeMap::new();
        for t in corners.targets(data)? {
            let s = data.sessions.get(&t.scope_key).context("unknown session")?;
            if !is_sealed(&s.event_key) {
                out.entry(s.season).or_default().insert(t.scope_key.clone(), fingerprint(corners.kind(), &t.inputs));
            }
        }
        Ok(out)
    }
}

impl Product for CornerSpeeds {
    fn kind(&self) -> &'static str {
        "telemetry.corner_speeds"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        Ok(Self::upstream(data)?.into_iter().map(|(season, sessions)| {
            let inputs: Inputs = sessions.into_iter().map(|(s, f)| (format!("telemetry.corners/{s}"), f)).collect();
            Target { scope_key: season.to_string(), as_of_event: String::new(), inputs }
        }).collect())
    }

    fn compute(&self, target: &Target, _: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let mut passes: Vec<Pass> = vec![];
        let mut places: Vec<(String, Vec<String>)> = vec![]; // session id, its turns in order
        let mut in_session: HashMap<(usize, String), (String, Option<String>, String)> = HashMap::new(); // code, team id, team that day
        let mut name: HashMap<String, (String, Option<String>, String)> = HashMap::new(); // driver -> code, team id, team (the latest)
        let mut team_name: HashMap<String, (Option<String>, String)> = HashMap::new();
        let mut team_of: HashMap<(usize, String), String> = HashMap::new(); // (session, driver) -> team
        let mut quicker: HashMap<(usize, String), (f64, String)> = HashMap::new(); // (session, team) -> its quicker driver
        for (session, (key, fp)) in target.inputs.iter().enumerate() {
            let id = key.strip_prefix("telemetry.corners/").context("an input that is no corner session")?;
            let out = exact(tx, "telemetry.corners", id, fp)?;
            let mut runs = vec![];
            let mut step = 10.0;
            for r in tx.query("select coalesce(driver_id, driver_code), driver_code, team_id, team_name, segment, lap_time_s, step_m, speed
                from analysis.corner_run_laps where output_id = $1 order by lap_time_s, driver_number, run", &[&out])? {
                let (who, team_id, team): (String, Option<String>, String) = (r.get(0), r.get(2), r.get(3));
                let (segment, lap_s): (Option<String>, f64) = (r.get(4), r.get(5));
                let key = team_id.clone().unwrap_or_else(|| team.clone());
                step = r.get(6);
                name.insert(who.clone(), (r.get(1), team_id.clone(), team.clone()));
                in_session.insert((session, who.clone()), (r.get(1), team_id.clone(), team.clone()));
                team_name.insert(key.clone(), (team_id, team));
                team_of.insert((session, who.clone()), key.clone());
                quicker.entry((session, key)).or_insert_with(|| (lap_s, who.clone())); // laps come in lap-time order
                runs.push(Run { who, part: segment.and_then(|s| s.chars().last()?.to_digit(10)).map(|d| d as u8), lap_s, speed: r.get(7) });
            }
            let (turns, names): (Vec<f64>, Vec<String>) = tx.query("select min(distance_m), turn from analysis.corner_driver_turns
                where output_id = $1 group by turn, turn_order order by 1", &[&out])?.iter().map(|r| (r.get::<_, f64>(0), r.get::<_, String>(1))).unzip();
            places.push((id.to_string(), names));
            let straights: Vec<(f64, f64)> = tx.query("select start_m, end_m from analysis.corner_sections where output_id = $1 and straight", &[&out])?
                .iter().map(|r| (r.get(0), r.get(1))).collect();
            passes.extend(session_passes(session, &runs, step, &turns, &straights));
        }
        let gained = even_out(&mut passes);
        let mut rows = crate::rows::Rows::of(tx, "analysis.corner_turn_speeds",
            "output_id, session_id, driver_id, driver_code, team_id, team_name, turn, kind, laps, speed")?;
        for ((session, turn, who, kind), (sum, laps)) in through(&passes) {
            let (code, team_id, team) = &in_session[&(session, who.to_string())];
            let id = (who != code.as_str()).then(|| who.to_string());
            let speed = sum / laps as f64 + gained[&(session, kind)];
            let kind = KINDS.get(kind).copied().unwrap_or("flat");
            rows.add(&[&output_id, &places[session].0, &id, code, team_id, team, &places[session].1[turn], &kind, &laps, &speed])?;
        }
        rows.save(tx)?;
        passes.retain(|p| p.kind != FLAT);
        let sessions = passes.iter().map(|p| p.session).collect::<BTreeSet<_>>().len();
        let mut rows = crate::rows::Rows::of(tx, "analysis.corner_speeds",
            "output_id, season, who, driver_id, driver_code, team_id, team_name, kind, turns, sessions, off_kmh, off_pct")?;
        let year: i32 = target.scope_key.parse()?;
        let of_team = |p: &Pass| {
            let t = team_of.get(&(p.session, p.who.clone()))?;
            (quicker[&(p.session, t.clone())].1 == p.who).then(|| t.clone())
        };
        for (k, kind) in KINDS.iter().enumerate() {
            for (who, teams) in [("driver", false), ("team", true)] {
                let all = if teams { by_turn(&passes, k, &of_team) } else { by_turn(&passes, k, &|p| Some(p.who.clone())) };
                for s in season(&all, MIN_SESSIONS.min(sessions)) {
                    let (id, code, team_id, team) = if teams {
                        let (id, team) = &team_name[&s.who];
                        (None, None, id.clone(), team.clone())
                    } else {
                        let (code, id, team) = &name[&s.who];
                        (Some(s.who.clone()), Some(code.clone()), id.clone(), team.clone())
                    };
                    rows.add(&[&output_id, &year, &who, &id, &code, &team_id, &team, kind, &(s.turns as i32), &(s.sessions as i32), &s.off_kmh, &s.off_pct])?;
                }
            }
        }
        rows.save(tx)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(who: &str, part: u8, lap_s: f64, at_100: f32) -> Run {
        // 300 m: 200 km/h everywhere but round the turn at 100 m
        Run { who: who.into(), part: Some(part), lap_s, speed: (0..30).map(|i| if (8..=12).contains(&i) { at_100 } else { 200.0 }).collect() }
    }

    #[test]
    fn the_lowest_speed_at_a_turn_and_its_kind() {
        let runs = [run("a", 1, 80.0, 90.0), run("a", 2, 79.5, 92.0), run("a", 2, 83.0, 60.0), run("b", 1, 80.2, 88.0)];
        let p = session_passes(0, &runs, 10.0, &[100.0, 250.0], &[(200.0, 290.0)]);
        // the slow lap is no quick lap; the turn on the straight is a flat one
        assert!(p.iter().filter(|x| x.turn == 1).all(|x| x.kind == FLAT) && p.iter().any(|x| x.turn == 1));
        assert_eq!(p.iter().filter(|x| x.turn == 0).map(|x| (x.who.as_str(), x.turn, x.kind, x.speed)).collect::<Vec<_>>(), [("a", 0, 0, 92.0), ("a", 0, 0, 90.0), ("b", 0, 0, 88.0)]);
        assert_eq!([119.9, 120.0, 199.9, 200.0].map(corner_kind), [0, 1, 1, 2]);
    }

    #[test]
    fn a_track_that_gets_quicker_is_no_merit_of_those_still_out() {
        let mut p = vec![];
        for (i, who) in ["a", "b", "c", "d", "e", "f"].iter().enumerate() {
            p.push(Pass { session: 0, turn: 0, kind: 1, who: who.to_string(), part: 1, speed: 150.0 - i as f64 });
            if i < 5 {
                p.push(Pass { session: 0, turn: 0, kind: 1, who: who.to_string(), part: 2, speed: 152.0 - i as f64 });
            }
        }
        let gained = even_out(&mut p);
        assert!(p.iter().filter(|x| x.who == "a").all(|x| (x.speed - 150.0).abs() < 1e-9));
        // as the track was at the end: 2 km/h more for everybody, the one who went out first too
        assert_eq!(gained[&(0, 1)], 2.0);
        assert_eq!(through(&p)[&(0, 0, "a", 1)].1, 2);
    }

    #[test]
    fn a_missed_weekend_costs_nothing() {
        // b is 1 km/h and c 3 km/h slower everywhere; c missed the quick circuits
        let mut v = BTreeMap::new();
        for s in 0..6 {
            for t in 0..4 {
                let base = 100.0 + 10.0 * s as f64 + t as f64;
                for (who, off) in [("a", 0.0), ("b", 1.0), ("c", 3.0)] {
                    if who != "c" || s < 3 {
                        v.insert((s, t, who.to_string()), base - off);
                    }
                }
            }
        }
        let s = season(&v, 3);
        assert_eq!(s.iter().map(|x| x.who.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
        assert!((s[1].off_kmh - 1.0).abs() < 1e-6 && (s[2].off_kmh - 3.0).abs() < 1e-6 && s[2].turns == 12 && s[2].sessions == 3, "{s:?}");
        assert!(season(&v, 4).len() == 2);
    }
}
