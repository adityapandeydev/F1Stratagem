//! Who was at fault: what race control and the stewards said about contact in a race, and the crashes without another car that
//! are known to be the driver's own mistake. Every season is read by the same rules; nothing else may blame a driver.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use anyhow::{Context, Result};

use crate::table::Table;

/// Crashes and spins without another car, looked up one by one: whether it was the driver's own mistake, in a few words, and the source.
pub const LONE_CRASHES: &str = include_str!("../../../../packages/f1data/src/f1data/config/retirements/lone-crashes.csv");
/// The stewards' decisions about contact (f1data's reference table).
pub const DECISIONS: &str = "reference/collision_decisions.parquet";
/// A penalty follows the incident it is for within this many laps.
const DECIDED_WITHIN: i64 = 25;
/// How a race can end through contact: with one of these a driver at fault ended his own race.
const CONTACT: [&str; 11] = ["Accident", "Spun off", "Collision", "Collision damage", "Accident damage", "Puncture", "Undertray", "Suspension",
    "Wheel", "Damage", "Retired"];

/// What is known of one race, by driver code.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Blame {
    /// at fault for a collision
    pub guilty: BTreeSet<String>,
    /// at fault for a collision -> the lap it happened on
    pub caused: BTreeMap<String, i64>,
    /// hit or forced off by a driver who was penalised for it -> the lap
    pub hit: BTreeMap<String, i64>,
    /// a crash without another car -> (his own mistake, what happened)
    pub crashes: HashMap<String, (bool, String)>,
}

impl Blame {
    /// His own doing ended his race, in words; none when it was not, or nobody knows.
    pub fn ended_by_himself(&self, code: &str, cause: Option<&str>) -> Option<String> {
        match self.crashes.get(code) {
            Some((true, what)) => Some(what.clone()),
            _ if self.guilty.contains(code) && cause.is_some_and(|c| CONTACT.contains(&c)) => Some("a collision he was at fault for".into()),
            _ => None,
        }
    }
}

struct Note {
    lap: i64,
    cars: BTreeSet<String>,
    collision: bool,
}

/// The driver codes in brackets, in order: "CARS 1 (VER) AND 44 (HAM)".
fn cars(message: &str) -> Vec<String> {
    message.split('(').skip(1).filter_map(|p| p.split_once(')').map(|x| x.0)).filter(|c| c.len() == 3 && c.chars().all(char::is_alphanumeric)).map(String::from).collect()
}

/// Race control's messages of a race, in order: (lap, message).
pub fn race_control(messages: &[(Option<i64>, String)]) -> Blame {
    let mut notes: Vec<Note> = vec![];
    let mut penalties: Vec<(i64, String, bool)> = vec![];
    for (lap, m) in messages {
        let (m, Some(lap)) = (m.to_uppercase(), *lap) else { continue };
        let named = cars(&m);
        let has = |w: &str| m.contains(w);
        let collision = has("COLLISION");
        if named.is_empty() {
            continue;
        }
        if has("PENALTY") && !has("SERVED") && !has("CORRECTION") && !has("INCIDENT INVOLVING") || has("BLACK FLAG") {
            if collision || has("FORCING") {
                penalties.push((lap, named[0].clone(), collision));
            }
        } else if named.len() >= 2 && (has("NOTED") || has("INVESTIG") || has("REVIEWED")) && !has("NO FURTHER") && !has("NO INVESTIGATION") {
            notes.push(Note { lap, cars: named.into_iter().collect(), collision });
        }
    }
    let mut out = Blame::default();
    for (lap, by, collision) in penalties {
        if collision {
            out.guilty.insert(by.clone());
        }
        // the incident it is for: the last one of the same kind that names him, else the last one of any kind
        let near: Vec<&Note> = notes.iter().filter(|n| n.cars.contains(&by) && n.lap <= lap && n.lap >= lap - DECIDED_WITHIN).collect();
        let Some(about) = near.iter().rfind(|n| n.collision == collision).or(near.last()) else { continue };
        let same: Vec<&&Note> = if near.iter().any(|n| n.collision == collision) { near.iter().filter(|n| n.collision == collision).collect() } else { near.iter().collect() };
        let first = same.iter().filter(|n| n.cars == about.cars).map(|n| n.lap).min().unwrap_or(about.lap);
        let earliest = |m: &mut BTreeMap<String, i64>, who: &String| {
            let l = m.entry(who.clone()).or_insert(first);
            *l = (*l).min(first);
        };
        for who in about.cars.iter().filter(|c| **c != by) {
            earliest(&mut out.hit, who);
            if collision {
                earliest(&mut out.caused, &by);
            }
        }
    }
    out
}

/// The stewards' decisions that put a collision in a race down to a driver: (event, car number).
pub fn decisions(root: &Path) -> Result<BTreeSet<(String, String)>> {
    let t = Table::read(&root.join(DECISIONS))?;
    let (ev, session, number) = (t.strings("event_key")?, t.strings("session")?, t.strings("driver_number")?);
    let (collision, cleared) = (t.bools("collision")?, t.bools("cleared")?);
    Ok((0..t.len()).filter(|&i| session[i].as_deref() == Some("R") && collision[i] == Some(true) && cleared[i] == Some(false))
        .filter_map(|i| Some((ev[i].clone()?, number[i].clone()?))).filter(|(e, _)| !crate::pipeline::is_sealed(e)).collect())
}

/// (event, driver code) -> (his own mistake, what happened).
pub fn lone_crashes() -> Result<HashMap<(String, String), (bool, String)>> {
    let mut out = HashMap::new();
    for line in LONE_CRASHES.lines().skip(1) {
        let row: Vec<&str> = line.split(',').collect();
        let at = |i: usize| row.get(i).copied().filter(|_| row.len() == 6).with_context(|| format!("lone-crashes.csv: not six fields: {line}"));
        let key = (format!("{}-{:02}", at(0)?, at(1)?.parse::<u32>()?), at(2)?.to_string());
        let own = match at(3)? {
            "yes" => true,
            "no" => false,
            x => anyhow::bail!("lone-crashes.csv: own_mistake is {x:?}, not yes or no"),
        };
        out.insert(key, (own, at(4)?.to_string()));
    }
    Ok(out)
}

/// Everything known of one race. `dir`: the archived session; `codes`: car number -> driver code.
pub fn read(dir: &Path, event: &str, codes: &HashMap<String, String>, decided: &BTreeSet<(String, String)>,
    crashes: &HashMap<(String, String), (bool, String)>) -> Result<Blame> {
    let t = Table::read(&dir.join("race_control.parquet"))?;
    let messages: Vec<(Option<i64>, String)> = t.f64s("Lap")?.into_iter().zip(t.strings("Message")?).filter_map(|(l, m)| Some((l.map(|l| l as i64), m?))).collect();
    let mut out = race_control(&messages);
    out.guilty.extend(decided.iter().filter(|(e, _)| e == event).filter_map(|(_, n)| codes.get(n).cloned()));
    let guilty: HashSet<String> = out.guilty.iter().cloned().collect();
    // a driver at fault is no victim: neither in the same incident nor in the race's other ones
    out.hit.retain(|d, _| !guilty.contains(d));
    out.crashes = crashes.iter().filter(|((e, _), _)| e == event).map(|((_, d), v)| (d.clone(), v.clone())).collect();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(lap: i64, m: &str) -> (Option<i64>, String) {
        (Some(lap), m.to_string())
    }

    #[test]
    fn a_penalty_names_the_one_at_fault_and_the_one_he_hit() {
        let b = race_control(&[
            at(3, "TURN 4 INCIDENT INVOLVING CARS 33 (VER) AND 44 (HAM) NOTED - CAUSING A COLLISION"),
            at(4, "FIA STEWARDS: TURN 4 INCIDENT INVOLVING CARS 33 (VER) AND 44 (HAM) UNDER INVESTIGATION - CAUSING A COLLISION"),
            at(5, "FIA STEWARDS: TURN 1 INCIDENT INVOLVING CARS 4 (NOR) AND 16 (LEC) REVIEWED NO FURTHER INVESTIGATION - CAUSING A COLLISION"),
            at(9, "FIA STEWARDS: 10 SECOND TIME PENALTY FOR CAR 44 (HAM) - CAUSING A COLLISION"),
            at(12, "FIA STEWARDS: PENALTY SERVED - 10 SECOND TIME PENALTY FOR CAR 44 (HAM) - CAUSING A COLLISION"),
        ]);
        assert_eq!(b.guilty, BTreeSet::from(["HAM".to_string()]));
        assert_eq!((b.hit.get("VER"), b.caused.get("HAM"), b.hit.len()), (Some(&3), Some(&3), 1));
    }

    #[test]
    fn forced_off_is_a_victim_without_a_collision() {
        let b = race_control(&[at(20, "INCIDENT INVOLVING CARS 1 (VER) AND 4 (NOR) NOTED - FORCING ANOTHER DRIVER OFF THE TRACK"),
            at(22, "10 SECOND TIME PENALTY FOR CAR 1 (VER) - FORCING ANOTHER DRIVER OFF THE TRACK")]);
        assert!(b.guilty.is_empty() && b.caused.is_empty());
        assert_eq!(b.hit, BTreeMap::from([("NOR".to_string(), 20)]));
    }

    #[test]
    fn a_crash_alone_is_never_his_fault_until_that_is_known() {
        let mut b = Blame::default();
        assert_eq!(b.ended_by_himself("VER", Some("Spun off")), None);
        b.crashes.insert("VER".into(), (false, "the rear wing did not close".into()));
        assert_eq!(b.ended_by_himself("VER", Some("Spun off")), None);
        b.crashes.insert("HAD".into(), (true, "touched the wall".into()));
        assert_eq!(b.ended_by_himself("HAD", Some("Accident")).as_deref(), Some("touched the wall"));
        // at fault for a collision, but stopped by the engine later
        b.guilty.insert("OCO".into());
        assert_eq!(b.ended_by_himself("OCO", Some("Engine")), None);
        assert!(b.ended_by_himself("OCO", Some("Collision damage")).is_some());
    }

    #[test]
    fn every_looked_up_crash_has_a_cause_and_a_source() {
        let mut seen = HashSet::new();
        for line in LONE_CRASHES.lines().skip(1) {
            let row: Vec<&str> = line.split(',').collect();
            assert!(row.len() == 6 && !row[4].is_empty() && row[5].starts_with("https://"), "{row:?}");
            assert!(seen.insert((row[0].to_string(), row[1].to_string(), row[2].to_string())), "twice: {row:?}");
        }
        assert!(lone_crashes().unwrap().len() == seen.len() && seen.len() > 50);
    }
}
