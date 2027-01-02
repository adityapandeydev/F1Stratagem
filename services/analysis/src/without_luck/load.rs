//! Reads the races since 1996 and everything in them that is luck, from the finished outputs the target names.

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{bail, Context, Result};
use postgres::Transaction;

use super::{BREAKDOWN, QUALIFYING, SAFETY_CAR, SLOW_STOP};
use crate::fastest_drivers::named;
use crate::pipeline::Target;

/// Exits filed as a crash that the car caused, and qualifyings the car spoiled, each with its source.
pub(crate) const FAILURES: &str = include_str!("../../config/car-failures.csv");
/// Causes filed apart from the breakdowns: the tyre failed, nobody made a mistake.
const TYRES: [&str; 4] = ["Tyre", "Puncture", "Tyre puncture", "Puncture damage"];
/// A car this much longer in the pit lane than is usual in the race had a slow stop (s). The time lost on the track would not do: it also
/// holds the laps behind slower cars after the stop.
const SLOW: f64 = 2.0;
/// Fewer stops say nothing about the usual one.
const STOPS: usize = 5;
/// A car whose last full lap ended at most this many laps before the field was slowed is the one it was slowed for.
const CAUSED: f64 = 2.0;

pub struct Race {
    pub event: String,
    pub season: i32,
    pub laps: i32,
    pub cars: Vec<Car>,
    /// what each place was paid, without the point for the fastest lap
    pub points: Vec<f64>,
    /// the places are known lap by lap
    pub followed: bool,
    pub luck: Vec<Luck>,
    pub spells: Vec<Spell>,
}

pub struct Car {
    pub driver: String,
    pub team: String,
    pub grid: i32,
    pub qualified: Option<i32>,
    /// the place at the flag, none when not classified
    pub finish: Option<i32>,
    pub points: f64,
    pub laps: i32,
    pub home: bool,
    pub fastest: bool,
    pub places: Vec<Option<i16>>,
    pub broke: bool,
    /// the driver's other qualifyings of the season, those a car spoiled left out
    pub usual: Vec<i32>,
}

impl Car {
    /// The place after a lap; out of the race: the last one known.
    pub fn place(&self, lap: i32) -> i32 {
        let start = if self.grid > 0 { self.grid } else { self.qualified.unwrap_or(99) };
        if lap <= 0 {
            return start;
        }
        self.places.get(lap as usize).or(self.places.last()).copied().flatten().map_or(start, i32::from)
    }
}

/// A piece of luck of one car.
pub struct Luck {
    pub car: usize,
    pub kind: u8,
    pub what: String,
    pub lap: i32,
    pub before: Option<i32>,
    pub after: Option<i32>,
    pub seconds: Option<f64>,
    /// of a safety car: which spell
    pub spell: Option<usize>,
    /// the lap before a breakdown on which the car was still well
    pub well: i32,
}

/// The field slowed once: who it moved, and the cars it was slowed for when all of them had broken down.
pub struct Spell {
    pub from: i32,
    pub to: i32,
    pub moved: Vec<Moved>,
    pub caused_by: Vec<usize>,
}

/// Places from 1 among the cars compared. `settled`: the place after it without what both cars of a pair did on equal terms on the restart lap.
pub struct Moved {
    pub car: usize,
    pub before: i32,
    pub after: i32,
    pub settled: i32,
    pub owed: bool,
    pub kind: String,
}

pub struct Season {
    pub races: Vec<Race>,
    /// (championship, who): points at the end, place, and whether they can be champion
    pub standings: HashMap<(&'static str, String), Standing>,
    /// points won outside the Grands Prix, by driver and team
    pub sprints: Vec<(String, String, f64)>,
}

pub struct Standing {
    pub points: f64,
    pub place: i32,
    pub barred: bool,
}

fn home(status: &str) -> bool {
    status == "Finished" || status == "Lapped" || status.starts_with('+')
}

/// (event, driver) -> part, of the races and of the qualifyings.
pub fn failures() -> Result<[HashMap<(String, String), String>; 2]> {
    let mut out = [HashMap::new(), HashMap::new()];
    for l in FAILURES.lines().skip(1).filter(|l| !l.trim().is_empty()) {
        let [event, session, driver, part, _] = l.split(',').collect::<Vec<_>>()[..] else { bail!("car failures file: {l:?}") };
        let at = ["race", "qualifying"].iter().position(|s| *s == session).with_context(|| format!("car failures file: session in {l:?}"))?;
        out[at].insert((event.into(), driver.into()), part.into());
    }
    Ok(out)
}

type Key = (String, String);

/// (event, driver) -> part, of every car that broke down in a race since 1996, a failed tyre and a crash the car caused among them.
pub(crate) fn broken(tx: &mut Transaction, reliability: &[i64]) -> Result<HashMap<Key, String>> {
    let [crashed, _] = failures()?;
    let mut broke: HashMap<Key, String> = HashMap::new();
    for r in tx.query("select event_key, driver_id, outcome, part, cause from analysis.reliability where output_id = any($1) and outcome <> 'ran' and season >= 1996", &[&reliability])? {
        let (key, cause): (Key, Option<&str>) = ((r.get(0), r.get(1)), r.get(4));
        let part = match crashed.get(&key) {
            Some(p) => p.clone(),
            None if cause.is_some_and(|c| TYRES.contains(&c)) => "Tyre".into(),
            None if r.get::<_, &str>(2) == "broke" => r.get::<_, Option<String>>(3).unwrap_or_default(),
            None => continue,
        };
        broke.insert(key, part);
    }
    Ok(broke)
}

pub fn middle(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    v[v.len() / 2]
}

pub fn seasons(tx: &mut Transaction, target: &Target) -> Result<BTreeMap<i32, Season>> {
    let mut ids = HashMap::new();
    for kind in ["results.race", "results.sprint", "results.qualifying", "results.reliability", "standings.event", "laps.session", "races.win_chance", "races.events", "races.held_off",
        "races.safety_car_luck", "pits.stops"] {
        ids.insert(kind, named(tx, target, kind)?);
    }
    let [_, spoiled] = failures()?;
    let mut qualified: HashMap<Key, i32> = HashMap::new();
    for r in tx.query("select event_key, driver_id, position from analysis.qualifying_results where output_id = any($1) and position is not null", &[&ids["results.qualifying"]])? {
        qualified.insert((r.get(0), r.get(1)), r.get(2));
    }
    let broke = broken(tx, &ids["results.reliability"])?;
    let mut info: HashMap<String, Option<i32>> = HashMap::new();
    for r in tx.query("select event_key, case when reason is null then laps end from analysis.win_chance_races where output_id = any($1)", &[&ids["races.win_chance"]])? {
        info.insert(r.get(0), r.get(1));
    }
    let mut lines: HashMap<Key, Vec<Option<i16>>> = HashMap::new();
    for r in tx.query("select event_key, driver_id, places from analysis.win_chance_drivers where output_id = any($1) and places is not null", &[&ids["races.win_chance"]])? {
        lines.insert((r.get(0), r.get(1)), r.get(2));
    }
    let mut slowed: HashMap<Key, i32> = HashMap::new();
    for r in tx.query("select event_key, driver_id, slowed_from::int from analysis.race_fight_cars where output_id = any($1) and slowed_from is not null", &[&ids["races.held_off"]])? {
        slowed.insert((r.get(0), r.get(1)), r.get(2));
    }

    let mut out: BTreeMap<i32, Season> = BTreeMap::new();
    let mut races: BTreeMap<String, Race> = BTreeMap::new();
    let mut crashes: HashMap<String, Vec<usize>> = HashMap::new();
    for r in tx.query("select event_key, season, driver_id, constructor_id, coalesce(grid, 0), position, position_text, points, coalesce(laps, 0), coalesce(status, ''), fastest_lap_rank
        from analysis.event_results where output_id = any($1) and season >= 1996 order by event_key, position, driver_id", &[&ids["results.race"]])? {
        let (event, season, driver): (String, i32, String) = (r.get(0), r.get(1), r.get(2));
        let key = (event.clone(), driver.clone());
        let (position, text, points, laps, status): (Option<i32>, &str, f64, i32, &str) = (r.get(5), r.get(6), r.get(7), r.get(8), r.get(9));
        let classified = text.parse::<i32>().is_ok();
        // the point for the fastest lap, paid to cars in the first ten from 2019 to 2024
        let fastest = (2019..=2024).contains(&season) && r.get::<_, Option<i32>>(10) == Some(1) && position.is_some_and(|p| p <= 10) && points > 0.0;
        let race = races.entry(event.clone()).or_insert_with(|| Race { event: event.clone(), season, laps: info.get(&event).copied().flatten().unwrap_or(0), cars: vec![], points: vec![],
            followed: info.get(&event).is_some_and(Option::is_some), luck: vec![], spells: vec![] });
        if !race.followed {
            race.laps = race.laps.max(laps);
        }
        if let Some(p) = position.filter(|_| classified) {
            race.points.resize(race.points.len().max(p as usize), 0.0);
            race.points[p as usize - 1] = points - f64::from(fastest);
        }
        let failed = broke.get(&key);
        if failed.is_none() && !classified && status != "Disqualified" {
            crashes.entry(event.clone()).or_default().push(race.cars.len());
        }
        if let Some(what) = failed {
            let well = (laps - 2).min(slowed.get(&key).map_or(i32::MAX, |l| l - 1)).max(0);
            race.luck.push(Luck { car: race.cars.len(), kind: BREAKDOWN, what: what.clone(), lap: laps, before: None, after: None, seconds: None, spell: None, well });
        }
        if let Some(what) = spoiled.get(&key) {
            race.luck.push(Luck { car: race.cars.len(), kind: QUALIFYING, what: what.clone(), lap: 0, before: qualified.get(&key).copied(), after: None, seconds: None, spell: None, well: 0 });
        }
        race.cars.push(Car { driver, team: r.get(3), grid: r.get(4), qualified: qualified.get(&key).copied(), finish: position.filter(|_| classified), points, laps, home: home(status), fastest,
            places: lines.remove(&key).unwrap_or_default(), broke: failed.is_some(), usual: vec![] });
    }
    for race in races.values_mut() {
        for i in race.luck.iter().filter(|l| l.kind == QUALIFYING).map(|l| l.car).collect::<Vec<_>>() {
            let (driver, from) = (race.cars[i].driver.clone(), format!("{}-", race.season));
            let mut usual: Vec<(&String, i32)> = qualified.iter().filter(|((e, d), _)| *d == driver && e.starts_with(&from) && !spoiled.contains_key(&(e.clone(), d.clone()))).map(|((e, _), p)| (e, *p)).collect();
            usual.sort();
            race.cars[i].usual = usual.into_iter().map(|u| u.1).collect();
        }
        // a car that broke before it set a time has no qualifying place: it is as far back as it started, from the pit lane last
        let last = race.cars.len() as i32;
        for l in race.luck.iter_mut().filter(|l| l.kind == QUALIFYING && l.before.is_none()) {
            l.before = Some(Some(race.cars[l.car].grid).filter(|g| *g > 0).unwrap_or(last));
        }
        for l in race.luck.iter_mut().filter(|l| l.kind == BREAKDOWN) {
            l.before = Some(race.cars[l.car].place(l.well)).filter(|p| *p < 99);
        }
    }
    modern(tx, &ids, &mut races, &crashes)?;

    for (_, race) in races {
        out.entry(race.season).or_insert_with(|| Season { races: vec![], standings: HashMap::new(), sprints: vec![] }).races.push(race);
    }
    for r in tx.query("select season, driver_id, constructor_id, points from analysis.event_results where output_id = any($1) and points > 0 order by event_key, driver_id", &[&ids["results.sprint"]])? {
        if let Some(s) = out.get_mut(&r.get(0)) {
            s.sprints.push((r.get(1), r.get(2), r.get(3)));
        }
    }
    for r in tx.query("select season, championship, entity_id, points, position, position_text from analysis.standings where output_id = any($1) and season >= 1996 order by event_key", &[&ids["standings.event"]])? {
        let of = if r.get::<_, &str>(1).starts_with("driver") { "drivers" } else { "constructors" };
        if let Some(s) = out.get_mut(&r.get(0)) {
            s.standings.insert((of, r.get(2)), Standing { points: r.get(3), place: r.get::<_, Option<i32>>(4).unwrap_or(999), barred: r.get::<_, Option<&str>>(5) == Some("EX") });
        }
    }
    Ok(out)
}

/// What is known from 2018: slow stops and safety cars.
fn modern(tx: &mut Transaction, ids: &HashMap<&str, Vec<i64>>, races: &mut BTreeMap<String, Race>, crashes: &HashMap<String, Vec<usize>>) -> Result<()> {
    struct Stop {
        car: usize,
        lap: i32,
        lane: Option<f64>,
        green: bool,
        served: bool,
    }
    let at = |races: &BTreeMap<String, Race>, event: &str, driver: &str| races.get(event).and_then(|r| r.cars.iter().position(|c| c.driver == driver));
    let served: HashSet<(String, String, i32)> = tx.query(crate::findings::SERVED, &[&ids["races.events"], &ids["pits.stops"]])?.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    let mut stops: HashMap<String, Vec<Stop>> = HashMap::new();
    for r in tx.query("select event_key, driver_id, lap, pit_lane_s, condition, session_id, driver_number from analysis.pit_stops where output_id = any($1) and session = 'race' and driver_id is not null
        order by event_key, lap, driver_id", &[&ids["pits.stops"]])? {
        if let Some(car) = at(races, r.get(0), r.get(1)) {
            stops.entry(r.get(0)).or_default().push(Stop { car, lap: r.get(2), lane: r.get(3), green: r.get::<_, Option<&str>>(4) == Some("green"), served: served.contains(&(r.get(5), r.get(6), r.get(2))) });
        }
    }
    // the session time at the end of every lap, and the usual length of a lap
    let (mut ends, mut times): (HashMap<String, HashMap<(usize, i32), f64>>, HashMap<String, Vec<f64>>) = (HashMap::new(), HashMap::new());
    for r in tx.query("select e.event_key, l.driver_id, l.lap_number, l.lap_end_s, l.lap_time_s from analysis.laps l join analysis.race_event_sessions e on e.session_id = l.session_id and e.output_id = any($2)
        where l.output_id = any($1) and e.session = 'race' and l.driver_id is not null and l.lap_end_s is not null order by e.event_key, l.driver_id, l.lap_number", &[&ids["laps.session"], &ids["races.events"]])? {
        let (event, lap, end, time): (&str, i32, f64, Option<f64>) = (r.get(0), r.get(2), r.get(3), r.get(4));
        if let Some(car) = at(races, event, r.get(1)) {
            let of = ends.entry(event.into()).or_default();
            of.insert((car, lap), end);
            if let (1, Some(t)) = (lap, time) {
                of.insert((car, 0), end - t);
            }
            times.entry(event.into()).or_default().extend(time);
        }
    }
    for (event, all) in &stops {
        let race = races.get_mut(event).expect("found above");
        let green: Vec<&Stop> = all.iter().filter(|s| s.green && !s.served && s.lane.is_some()).collect();
        let (Some(end), true) = (ends.get(event), green.len() >= STOPS) else { continue };
        let usual = middle(green.iter().filter_map(|s| s.lane).collect());
        for s in green {
            let extra = s.lane.unwrap_or_default() - usual;
            let Some(&mine) = end.get(&(s.car, s.lap + 2)).filter(|_| extra >= SLOW) else { continue };
            // who came past because of it, two laps later
            let past = race.cars.iter().enumerate().filter(|(i, c)| *i != s.car && c.finish.is_some() && !c.broke && end.get(&(*i, s.lap + 2)).is_some_and(|t| *t < mine && *t > mine - extra)).count() as i32;
            if past > 0 {
                let place = race.cars[s.car].place(s.lap + 2);
                race.luck.push(Luck { car: s.car, kind: SLOW_STOP, what: "Slow stop".into(), lap: s.lap, before: Some(place - past), after: Some(place), seconds: Some(extra), spell: None, well: 0 });
            }
        }
    }
    let mut starts: HashMap<(String, i32), f64> = HashMap::new();
    for r in tx.query("select e.event_key, n.from_lap, min(n.start_s) from analysis.race_neutral n join analysis.race_event_sessions e using (output_id, session_id)
        where n.output_id = any($1) and e.session = 'race' and n.from_lap is not null group by 1, 2", &[&ids["races.events"]])? {
        starts.insert((r.get(0), r.get(1)), r.get(2));
    }
    let mut spells: BTreeMap<(String, i32), Spell> = BTreeMap::new();
    for r in tx.query("select s.event_key, s.seq, s.kind, s.from_lap, s.to_lap, d.driver_id, d.place_before, d.place_after, d.took from analysis.race_sc_luck s join analysis.race_sc_luck_drivers d using (output_id, session_id, seq)
        where s.output_id = any($1) and s.measured and d.place_before is not null and d.place_after is not null and s.from_lap is not null and s.to_lap is not null order by s.event_key, s.seq, d.place_after", &[&ids["races.safety_car_luck"]])? {
        let Some(car) = at(races, r.get(0), r.get(5)) else { continue };
        let (kind, took): (String, &str) = (r.get(2), r.get(8));
        spells.entry((r.get(0), r.get(1))).or_insert_with(|| Spell { from: r.get(3), to: r.get(4), moved: vec![], caused_by: vec![] })
            .moved.push(Moved { car, before: r.get(6), after: r.get(7), settled: r.get(7), owed: took == "owed", kind: format!("{kind}:{took}") });
    }
    for ((event, _), mut s) in spells {
        let race = races.get_mut(&event).expect("found above");
        let fresh: HashSet<usize> = stops.get(&event).into_iter().flatten().filter(|x| !x.green && (s.from..=s.to).contains(&x.lap)).map(|x| x.car).collect();
        settle(&mut s.moved, &fresh, |car, lap| race.cars[car].places.get(lap as usize).copied().flatten().map(i32::from), s.to);
        if let (Some(&start), Some(end), Some(time)) = (starts.get(&(event.clone(), s.from)), ends.get(&event), times.get(&event)) {
            let lap = middle(time.clone());
            let just = |i: &usize| end.get(&(*i, race.cars[*i].laps)).is_some_and(|t| (-0.1..=CAUSED).contains(&((start - t) / lap)));
            if !crashes.get(&event).into_iter().flatten().any(|i| just(i)) {
                s.caused_by = race.luck.iter().filter(|l| l.kind == BREAKDOWN).map(|l| l.car).filter(just).collect();
            }
        }
        for m in s.moved.iter().filter(|m| !m.owed && m.before != m.settled) {
            race.luck.push(Luck { car: m.car, kind: SAFETY_CAR, what: m.kind.clone(), lap: s.from, before: Some(m.before), after: Some(m.settled), seconds: None, spell: Some(race.spells.len()), well: 0 });
        }
        race.spells.push(s);
    }
    Ok(())
}

/// Places swapped on the restart lap between two cars that both had the fresh tyres of the interruption, or both had not, were raced for.
fn settle(moved: &mut [Moved], fresh: &HashSet<usize>, place: impl Fn(usize, i32) -> Option<i32>, to: i32) {
    let places: Vec<(usize, Option<(i32, i32)>)> = moved.iter().map(|m| (m.car, place(m.car, to).zip(place(m.car, to + 1)))).collect();
    let n = moved.len() as i32;
    for m in moved {
        let Some((now, then)) = places.iter().find(|p| p.0 == m.car).and_then(|p| p.1) else { continue };
        let raced: i32 = places.iter().filter(|(car, _)| *car != m.car && fresh.contains(car) == fresh.contains(&m.car)).filter_map(|p| p.1)
            .map(|(a, b)| i32::from(b < then) - i32::from(a < now)).sum();
        m.settled = (m.after - raced).clamp(1, n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_failures_file_reads() {
        let [race, qualifying] = failures().unwrap();
        assert_eq!(race[&("2026-09".to_string(), "max_verstappen".to_string())], "Rear wing");
        assert!(qualifying.contains_key(&("2026-01".to_string(), "max_verstappen".to_string())));
    }

    /// Two cars on fresh tyres swap on the restart lap by themselves; a third without them falls behind both because of the tyres.
    #[test]
    fn a_mistake_on_the_restart_lap_is_no_luck() {
        let car = |car, before, after| Moved { car, before, after, settled: after, owed: false, kind: String::new() };
        let mut m = vec![car(1, 2, 1), car(0, 1, 2), car(2, 3, 3)];
        let places = [[1, 2], [2, 1], [3, 3]];
        settle(&mut m, &HashSet::from([0, 1]), |c, lap| Some(places[c][(lap - 10) as usize]), 10);
        assert_eq!(m.iter().map(|x| (x.car, x.settled)).collect::<Vec<_>>(), [(1, 2), (0, 1), (2, 3)]);
        let mut m = vec![car(1, 2, 1), car(0, 1, 2)];
        settle(&mut m, &HashSet::from([1]), |c, lap| Some(places[c][(lap - 10) as usize]), 10);
        assert_eq!(m.iter().map(|x| (x.car, x.settled)).collect::<Vec<_>>(), [(1, 1), (0, 2)]);
    }
}
