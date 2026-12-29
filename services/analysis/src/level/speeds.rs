//! What measured speeds tell about drivers and cars, from 1950 on, and where they are stored: one output per season.
//!
//! Speeds, one session per Grand Prix and source, each driver in % behind the quickest:
//! - one lap: 1950-1995 every driver's best time of the weekend; from 1996 the best qualifying lap, projected to the final part
//!   ([`crate::car_quali::projected`]), of the dry session with the most teams measured. Not heard in 2003-2005, when it was driven with
//!   race fuel; those sessions still say how far apart teammates were.
//! - race: before 1996 the average lap from the finish ([`finish_laps`]); from 1996 to 2017 lap times and stop laps
//!   ([`race_history`]); from 2018 the published race pace.
//! - in the rain, sessions without such a speed: the gap between teammates only, from 1996.
//!
//! How they are heard. Everything is measured in the usual gap between two teammates of the three seasons before, so a level means the
//! same in every era. A driver is compared with the field through the car: a car far off the pace counts for less than its full
//! distance, the gap to the teammate counts in full. Two teammates share the car's own good or bad weekend.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::all_time::contests::{median, Contest, End, Sheets, Upstream};
use crate::archive::Archive;
use crate::champion_pace::{self, EARLY, MAX_PAIR_PCT};
use crate::champions::output_ids;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills;
use crate::teammates::qualifying::{history_dir, read_csv};
use crate::teammates::race_history;
use crate::threads::{Kept, Once};

pub const KIND: &str = "skills.speeds";
/// First season with lap times of every race.
pub const LAP_TIMES: i64 = 1996;
/// First season with full lap data.
pub const FULL: i64 = 2018;
/// Drivers a session needs to be heard: one against the other says nothing about either car.
pub const FEWEST: usize = 5;

/// Points of one usual gap between teammates, on one lap and in the race.
pub const POINTS: [f64; 2] = [269.0, 192.0];
/// What the car's own weekend is worth, in usual gaps, on one lap and in the race (SD), and how much of it both share.
const CAR_WEEKEND: [f64; 2] = [0.74, 0.93];
const SAME_WEEKEND: f64 = 0.6;
/// The scatter two teammates share within one session, in usual gaps.
const SHARED: [f64; 2] = [5.0, 2.2];
/// Usual gaps off the middle at which a car's distance counts half.
const BEND: f64 = 100.0;
/// In the rain: the scatter of a driver, in usual gaps; the largest gap believed (%); and two teammates share so much that the session
/// says nothing about their car (points).
const WET: [f64; 2] = [3.5, 1.5];
const WET_GAP: f64 = 4.0;
const OPEN: f64 = 3000.0;
/// Fewer gaps than this say nothing about what is usual.
const ENOUGH_GAPS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Source {
    Lap,
    Finish,
    Laps,
    WetLap,
    WetRace,
}

impl Source {
    const ALL: [Source; 5] = [Source::Lap, Source::Finish, Source::Laps, Source::WetLap, Source::WetRace];

    fn name(self) -> &'static str {
        ["one lap", "finish", "race laps", "wet one lap", "wet race"][self as usize]
    }

    fn one_lap(self) -> bool {
        matches!(self, Source::Lap | Source::WetLap)
    }
}

/// How a use hears the speeds: a driver's own scatter from one lap, the finish and race laps (usual gaps); what a gap from the finish
/// is worth against one from lap times; and from which distance to the teammate on a gap is believed less (usual gaps; 0: never).
#[derive(Debug, Clone, Copy)]
pub struct Hearing {
    pub own: [f64; 3],
    pub finish: f64,
    pub tail: f64,
}

impl Hearing {
    /// Points of one usual gap.
    pub fn points(&self, s: Source) -> f64 {
        POINTS[usize::from(!s.one_lap())] * if s == Source::Finish { self.finish } else { 1.0 }
    }
}

/// One driver's speed: % behind the quickest.
#[derive(Debug, Clone, PartialEq)]
pub struct Measured {
    pub driver: String,
    pub team: String,
    pub entrant: String,
    pub gap: f64,
}

#[derive(Debug, Clone)]
pub struct Session {
    pub event: String,
    pub source: Source,
    pub drivers: Vec<Measured>,
}

/// One season's speeds, and how wet each Grand Prix was (race, qualifying).
#[derive(Debug, Clone, Default)]
pub struct Year {
    pub sessions: Vec<Session>,
    pub wet: HashMap<String, [f64; 2]>,
}

/// Every season's speeds by season.
pub type Years = BTreeMap<i64, Arc<Year>>;

/// A driver's speed in points against the others of the session, and its variance: the driver's own, and what teammates share.
#[derive(Debug, Clone)]
pub struct Speed {
    pub driver: String,
    pub points: f64,
    pub own: f64,
    pub shared: f64,
}

/// What one season's Grands Prix tell: per event its sessions (one lap or race).
#[derive(Debug, Clone, Default)]
pub struct Heard {
    pub at: HashMap<String, Vec<(bool, Vec<Speed>)>>,
}

/// What the car's own weekend adds to two speeds of one car (points squared).
pub fn car_weekend(race_i: bool, race_j: bool) -> f64 {
    let of = |race: bool| CAR_WEEKEND[usize::from(race)] * POINTS[usize::from(race)];
    of(race_i) * of(race_j) * if race_i == race_j { 1.0 } else { SAME_WEEKEND }
}

fn curve(x: f64) -> f64 {
    x / (1.0 + x.abs() / BEND)
}

impl Session {
    /// Whether the skill of season `y` hears it: enough drivers, and not a lap driven with race fuel.
    pub fn heard(&self, y: i64) -> bool {
        self.drivers.len() >= FEWEST && !(self.source == Source::Lap && crate::champions::weak("qualifying", y))
    }

    /// Every two teammates: (first, second, the second's gap to the first).
    pub fn pairs(&self) -> impl Iterator<Item = (&Measured, &Measured, f64)> {
        self.drivers.iter().enumerate().flat_map(move |(i, a)| {
            self.drivers[i + 1..].iter().filter(move |b| a.team == b.team && a.entrant == b.entrant).map(move |b| (a, b, b.gap - a.gap))
        })
    }

    fn middle(&self) -> f64 {
        median(self.drivers.iter().map(|x| x.gap).collect())
    }

    /// Every car's average.
    fn cars(&self) -> BTreeMap<(&str, &str), f64> {
        let mut m: BTreeMap<(&str, &str), (f64, f64)> = BTreeMap::new();
        for x in &self.drivers {
            let z = m.entry((&x.team, &x.entrant)).or_default();
            z.0 += x.gap;
            z.1 += 1.0;
        }
        m.into_iter().map(|(k, z)| (k, z.0 / z.1)).collect()
    }
}

/// The usual gap between two teammates (%) of one source in season `y`: the median of the three seasons before it. A source's first three
/// seasons have no three before them and take a fixed start, so that no later season says anything about an earlier one.
pub fn usual(years: &Years, source: Source, y: i64) -> f64 {
    let (source, first, start) = match source {
        Source::Lap | Source::WetLap => (Source::Lap, 1950, 1.6),
        Source::Finish => (Source::Finish, 1950, 1.2),
        Source::Laps | Source::WetRace => (Source::Laps, LAP_TIMES, 0.54),
    };
    let of = |z: i64| -> Vec<f64> {
        years.get(&z).into_iter().flat_map(|x| &x.sessions).filter(|s| s.source == source).flat_map(|s| s.pairs().map(|p| p.2.abs())).collect()
    };
    // with too few gaps in those seasons, what was usual before
    (first + 3..=y).rev().map(|z| (z - 3..z).flat_map(of).collect::<Vec<f64>>()).find(|v| v.len() >= ENOUGH_GAPS).map_or(start, median)
}

/// One season as a use hears it, from its speeds and those of the seasons before.
pub fn hear(years: &Years, y: i64, how: &Hearing) -> Heard {
    let mut out = Heard::default();
    let Some(year) = years.get(&y) else { return out };
    let mut ruler: HashMap<Source, f64> = HashMap::new();
    for s in year.sessions.iter().filter(|s| s.heard(y)) {
        let u = *ruler.entry(s.source).or_insert_with(|| usual(years, s.source, y));
        let (one, k, pt) = (s.source.one_lap(), usize::from(!s.source.one_lap()), how.points(s.source));
        let speeds = if matches!(s.source, Source::WetLap | Source::WetRace) {
            s.drivers.iter().map(|x| Speed { driver: x.driver.clone(), points: -pt * x.gap / u, own: (pt * WET[k]).powi(2), shared: OPEN * OPEN }).collect()
        } else {
            let (m, cars) = (s.middle(), s.cars());
            s.drivers.iter().map(|x| {
                let c = cars[&(x.team.as_str(), x.entrant.as_str())];
                let far = if how.tail > 0.0 { (2.0 * (x.gap - c).abs() / u / how.tail).max(1.0) } else { 1.0 };
                Speed { driver: x.driver.clone(), points: pt * (curve((m - c) / u) + (c - x.gap) / u), own: (pt * how.own[s.source as usize] * far).powi(2),
                    shared: (pt * SHARED[k]).powi(2) }
            }).collect()
        };
        out.at.entry(s.event.clone()).or_default().push((one, speeds));
    }
    out
}

/// Average laps of the races before 1996, from the finish: time and laps. Who was lapped is stopped by the flag about half a lap further
/// than counted.
pub fn finish_laps(contests: &[Contest]) -> Vec<Session> {
    let mut out = vec![];
    for c in contests.iter().filter(|c| c.season < LAP_TIMES && !c.sprint) {
        let ran: Vec<_> = c.field.iter().filter(|x| x.end == End::Ran && x.share == 1.0).filter_map(|x| Some((x, x.laps.filter(|l| *l > 0)?))).collect();
        let Some(all) = ran.iter().map(|x| x.1).max() else { continue };
        let Some(won) = ran.iter().filter(|x| x.1 == all).filter_map(|x| x.0.ms).filter(|t| *t > 0).min() else { continue };
        let laps = ran.into_iter().filter_map(|(x, laps)| {
            let ms = match x.ms.filter(|t| *t > 0) {
                Some(ms) if laps == all => ms as f64 / all as f64,
                _ if laps < all => won as f64 / (laps as f64 + 0.5),
                _ => return None,
            };
            Some(champion_pace::Lap { event: c.event.clone(), season: c.season, driver: Some(x.driver.clone()), team: x.team.clone(), entrant: Some(x.entrant.clone()), ms })
        }).collect::<Vec<_>>();
        out.extend(best_laps(&laps, Source::Finish));
    }
    out
}

/// One session per Grand Prix from one time per driver and car: every driver's best, without a car in trouble (5 % or more off the
/// quickest of the same team and entrant).
fn best_laps(laps: &[champion_pace::Lap], source: Source) -> Vec<Session> {
    let mut out = vec![];
    for (event, laps) in champion_pace::seasons(laps).into_values().flat_map(|s| s.events) {
        let mut quickest: BTreeMap<(&str, &Option<String>), f64> = BTreeMap::new();
        for (_, t, e, g) in &laps {
            let q = quickest.entry((t, e)).or_insert(f64::INFINITY);
            *q = q.min(*g);
        }
        let mut own: BTreeMap<&str, Measured> = BTreeMap::new();
        for (d, t, e, g) in &laps {
            let Some(d) = d.as_deref() else { continue };
            if g - quickest[&(t.as_str(), e)] < MAX_PAIR_PCT && own.get(d).is_none_or(|u| *g < u.gap) {
                own.insert(d, Measured { driver: d.into(), team: t.clone(), entrant: e.clone().unwrap_or_default(), gap: *g });
            }
        }
        out.push(Session { event, source, drivers: own.into_values().collect() });
    }
    out
}

// ---------- pipeline output: `skills.speeds`, one target per season ----------

const WET_BEFORE: &str = "race-conditions-1950-1995.csv";
const WET_QUALIFYING: &str = "qualifying-conditions-1996-2017.csv";
const RAIN: &str = "wet or mixed";

/// kind -> scope -> fingerprint
type Prints = HashMap<&'static str, BTreeMap<String, String>>;

#[derive(Default)]
pub struct DriverSpeeds {
    up: Once<Prints>,
    sheets: Once<Sheets>,
    early: Once<Vec<champion_pace::Lap>>,
    history: Once<HashMap<i64, Vec<Session>>>,
}

impl DriverSpeeds {
    pub fn new() -> Self {
        Self::default()
    }

    fn upstream(&self, data: &DataVersions) -> Result<&Prints> {
        self.up.get_or_make(|| {
            let kinds: [Box<dyn Product>; 7] = [Box::new(crate::history::results::EventTable::race()), Box::new(crate::history::results::EventTable::sprint()),
                Box::new(crate::history::reliability::Reliability::new()), Box::new(crate::teammates::qualifying::TeammatesQualifying::new()),
                Box::new(crate::team_quali::TeamQualifyingPace::new()), Box::new(crate::timing::race_pace::RacePaceRace::new()),
                Box::new(crate::teammates::unified::TeammatesUnified::new())];
            kinds.iter().map(|p| Ok((p.kind(), p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key))
                .map(|t| (t.scope_key.clone(), fingerprint(p.kind(), &t.inputs))).collect()))).collect()
        })
    }

    /// One lap from 1996: of every Grand Prix the session with the most teams measured.
    fn one_lap(&self, y: i64, target: &Target, tx: &mut Transaction) -> Result<Vec<Session>> {
        let mut most: BTreeMap<String, (usize, Session)> = BTreeMap::new();
        for s in crate::car_quali::projected_season(tx, target, y)? {
            if !["dry", "uncertain"].contains(&s.info.class.as_str()) {
                continue;
            }
            // ties: the main session, which comes first
            if s.laps.is_empty() || most.get(&s.info.event).is_some_and(|m| m.0 >= s.teams) {
                continue;
            }
            let best = s.laps.iter().map(|l| l.proj).fold(f64::INFINITY, f64::min);
            let drivers = s.laps.iter().map(|l| Measured { driver: l.driver.clone(), team: l.team.clone(), entrant: String::new(), gap: 100.0 * (l.proj / best - 1.0) }).collect();
            most.insert(s.info.event.clone(), (s.teams, Session { event: s.info.event.clone(), source: Source::Lap, drivers }));
        }
        Ok(most.into_values().map(|x| x.1).collect())
    }

    /// Races from 1996 to 2017 that were not wet, from lap times and stop laps.
    fn history(&self, data: &DataVersions) -> Result<&HashMap<i64, Vec<Session>>> {
        self.history.get_or_make(|| {
            let races: Vec<_> = race_history::load(&Archive::locate(Some(data.root()))?)?.into_iter().filter(|r| r.condition != race_history::WET).collect();
            let mut out: HashMap<i64, Vec<Session>> = HashMap::new();
            for (r, s) in races.iter().zip(crate::threads::in_parallel(&races, |r| {
                let Some((terms, base)) = race_history::driver_terms(&r.laps, &r.stops, race_history::THRESHOLD) else { return Ok(None) };
                let known: Vec<(String, String, f64)> = terms.into_iter().filter_map(|(d, (t, v))| Some((d, t?, v))).collect();
                let best = known.iter().map(|x| x.2).fold(f64::INFINITY, f64::min);
                let drivers: Vec<Measured> = known.into_iter().map(|(driver, team, v)| Measured { driver, team, entrant: String::new(), gap: (v - best) / base * 100.0 }).collect();
                Ok((!drivers.is_empty()).then(|| Session { event: r.event.clone(), source: Source::Laps, drivers }))
            })?) {
                out.entry(r.season).or_default().extend(s);
            }
            Ok(out)
        })
    }
}

/// The outputs of one kind a target names, by scope.
fn named(tx: &mut Transaction, target: &Target, kind: &str) -> Result<BTreeMap<String, i64>> {
    let fps = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
    Ok(output_ids(tx, kind, &fps)?.into_iter().collect())
}

/// Races from 2018: the published race pace of every counted race that measured its own tyre wear.
fn full_laps(tx: &mut Transaction, ids: &[i64]) -> Result<Vec<Session>> {
    let mut out: BTreeMap<String, Session> = BTreeMap::new();
    for r in tx.query("select d.event_key, d.driver_id, d.team_id, d.gap_pct from analysis.race_pace_drivers d join analysis.race_pace p on p.output_id = d.output_id
                       and p.session_id = d.session_id where d.output_id = any($1) and p.counted and p.historical_wear is null and d.driver_id is not null and d.team_id is not null
                       and d.gap_pct is not null order by d.event_key, d.driver_id", &[&ids])? {
        let event: String = r.get(0);
        out.entry(event.clone()).or_insert(Session { event, source: Source::Laps, drivers: vec![] })
            .drivers.push(Measured { driver: r.get(1), team: r.get(2), entrant: String::new(), gap: r.get(3) });
    }
    Ok(out.into_values().collect())
}

/// Teammates in the rain, every driver once a session.
fn wet_pairs(tx: &mut Transaction, ids: &[i64], raced: &HashSet<String>) -> Result<Vec<Session>> {
    let mut out: BTreeMap<(String, bool), Session> = BTreeMap::new();
    for r in tx.query(&format!("select event_key, session, team_id, driver_a, driver_b, gap_pct from analysis.teammate_gaps where output_id = any($1) and {}
                                and fit_condition = '{RAIN}' and session in ('race', 'qualifying') order by {}", skills::GAP_FILTER, skills::GAP_ORDER), &[&ids])? {
        let (event, race): (String, bool) = (r.get(0), r.get::<_, String>(1) == "race");
        // heard against the whole field already
        if race && raced.contains(&event) {
            continue;
        }
        let (team, a, b): (String, String, String) = (r.get(2), r.get(3), r.get(4));
        let s = out.entry((event.clone(), race)).or_insert(Session { event, source: if race { Source::WetRace } else { Source::WetLap }, drivers: vec![] });
        if s.drivers.iter().any(|x| x.driver == a || x.driver == b) {
            continue;
        }
        let gap: f64 = r.get(5);
        s.drivers.extend([(a, 0.0), (b, gap.clamp(-WET_GAP, WET_GAP))].map(|(driver, gap)| Measured { driver, team: team.clone(), entrant: String::new(), gap }));
    }
    Ok(out.into_values().collect())
}

/// How wet every Grand Prix of a season was: race, qualifying. Before 1996 qualifying has no record.
fn rain(tx: &mut Transaction, y: i64, unified: &[i64]) -> Result<HashMap<String, [f64; 2]>> {
    let mut out: HashMap<String, [f64; 2]> = HashMap::new();
    if y < FULL {
        let here = |e: &str| e.starts_with(&format!("{y}-"));
        for r in read_csv(&history_dir().join(if y < LAP_TIMES { WET_BEFORE } else { race_history::CONDITIONS }))?.iter().filter(|r| here(&r["event"]) && r["condition"] == RAIN) {
            out.entry(r["event"].clone()).or_default()[0] = 1.0;
        }
        if y >= LAP_TIMES {
            for r in read_csv(&history_dir().join(WET_QUALIFYING))?.iter().filter(|r| here(&r["event"]) && r["session"] == "qualifying" && r["condition"] == RAIN) {
                out.entry(r["event"].clone()).or_default()[1] = 1.0;
            }
        }
    } else {
        for r in tx.query(&format!("select distinct event_key, session from analysis.teammate_gaps where output_id = any($1) and fit_condition = '{RAIN}'
                                    and session in ('race', 'qualifying')"), &[&unified])? {
            out.entry(r.get(0)).or_default()[usize::from(r.get::<_, String>(1) != "race")] = 1.0;
        }
    }
    Ok(out)
}

impl Product for DriverSpeeds {
    fn kind(&self) -> &'static str {
        KIND
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let up = self.upstream(data)?;
        let csv = |name: &str| -> Result<String> { Ok(sha256(&std::fs::read(history_dir().join(name))?)) };
        let years: BTreeSet<i64> = up["results.race"].keys().filter_map(|e| e[..4].parse().ok()).collect();
        let mut out = vec![];
        for y in years {
            let mut inputs = Inputs::new();
            let mut add = |kind: &str, from: i64| {
                for (scope, fp) in up[kind].iter().filter(|(s, _)| s[..4].parse::<i64>().is_ok_and(|z| (from..=y).contains(&z))) {
                    inputs.insert(format!("{kind}/{scope}"), fp.clone());
                }
            };
            add("results.race", y);
            add("results.sprint", y);
            if y < LAP_TIMES {
                add("results.reliability", y);
            } else {
                for kind in ["teammates.qualifying", "pace.team_qualifying"] {
                    add(kind, crate::car_quali::era_start(y));
                }
                add("teammates.unified", y);
                if y >= FULL {
                    add("pace.race", y);
                }
            }
            if y < LAP_TIMES {
                inputs.insert(format!("table/{EARLY}"), data.table(EARLY)?);
                inputs.insert(format!("f1data/history/{WET_BEFORE}"), csv(WET_BEFORE)?);
            } else {
                inputs.insert("f1data/history/team-aliases".into(), csv(crate::teammates::unified::ALIASES)?);
            }
            if (LAP_TIMES..FULL).contains(&y) {
                for t in race_history::INPUT_TABLES {
                    inputs.insert(format!("table/{t}"), data.table(t)?);
                }
                for c in [race_history::CONDITIONS, WET_QUALIFYING] {
                    inputs.insert(format!("f1data/history/{c}"), csv(c)?);
                }
            }
            out.push(Target { scope_key: y.to_string(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let y: i64 = target.scope_key.parse()?;
        let mut ids = |kind: &str| -> Result<Vec<i64>> { Ok(named(tx, target, kind)?.into_values().collect()) };
        let (unified, race) = (ids("teammates.unified")?, ids("pace.race")?);
        let mut sessions = if y < LAP_TIMES {
            let up = Upstream { results: ids("results.race")?, qualifying: vec![], reliability: ids("results.reliability")? };
            let sheets = self.sheets.get_or_make(|| Sheets::read(data.root()))?;
            let early = self.early.get_or_make(|| champion_pace::early_laps(data.root()))?;
            let mut v = best_laps(&early.iter().filter(|l| l.season == y).cloned().collect::<Vec<_>>(), Source::Lap);
            v.extend(finish_laps(&crate::all_time::contests::load(tx, sheets, &up, &HashSet::new())?));
            v
        } else {
            let mut v = self.one_lap(y, target, tx)?;
            v.extend(if y < FULL { self.history(data)?.get(&y).cloned().unwrap_or_default() } else { full_laps(tx, &race)? });
            let raced = v.iter().filter(|s| s.source == Source::Laps).map(|s| s.event.clone()).collect();
            v.extend(wet_pairs(tx, &unified, &raced)?);
            v
        };
        sessions.retain(|s| !is_sealed(&s.event));
        let wet = rain(tx, y, &unified)?;
        let season = y as i32;
        let mut rows = crate::rows::Rows::of(tx, "analysis.driver_speeds", "output_id, season, event_key, source, driver_id, team_id, entrant, gap_pct")?;
        for s in &sessions {
            for x in &s.drivers {
                rows.add(&[&out_id, &season, &s.event, &s.source.name(), &x.driver, &x.team, &x.entrant, &x.gap])?;
            }
        }
        rows.save(tx)?;
        let mut rows = crate::rows::Rows::of(tx, "analysis.weekend_rain", "output_id, season, event_key, race, qualifying")?;
        for (e, w) in wet.iter().collect::<BTreeMap<_, _>>().into_iter().filter(|(e, _)| !is_sealed(e)) {
            rows.add(&[&out_id, &season, e, &w[0], &w[1]])?;
        }
        rows.save(tx)
    }
}

/// The stored speeds of the seasons a target needs, read once a run. Lives with the data versions, so that every kind shares it.
#[derive(Default)]
pub struct Stored {
    prints: Once<BTreeMap<i64, (String, Target)>>,
    kept: Kept<i64, Year>,
}

impl Stored {
    /// Season -> fingerprint of its speeds and the target they are made for.
    pub fn prints(&self, data: &DataVersions) -> Result<&BTreeMap<i64, (String, Target)>> {
        self.prints.get_or_make(|| DriverSpeeds::new().targets(data)?.into_iter().map(|t| Ok((t.scope_key.parse()?, (fingerprint(KIND, &t.inputs), t)))).collect())
    }

    /// The speeds of every season up to `last`.
    pub fn years(&self, data: &DataVersions, tx: &mut Transaction, last: i64) -> Result<Years> {
        let mut out = Years::new();
        for (&y, (fp, _)) in self.prints(data)?.range(..=last) {
            out.insert(y, self.kept.get_or_make(&y, || {
                let id = crate::full_skills::exact(tx, KIND, &y.to_string(), fp)?;
                let mut year = Year::default();
                for r in tx.query("select event_key, source, driver_id, team_id, entrant, gap_pct from analysis.driver_speeds where output_id = $1
                                   order by event_key, source, driver_id", &[&id])? {
                    let (event, name): (String, String) = (r.get(0), r.get(1));
                    let source = Source::ALL.into_iter().find(|s| s.name() == name).with_context(|| format!("unknown speed {name}"))?;
                    if year.sessions.last().is_none_or(|s| s.event != event || s.source != source) {
                        year.sessions.push(Session { event, source, drivers: vec![] });
                    }
                    year.sessions.last_mut().expect("session").drivers.push(Measured { driver: r.get(2), team: r.get(3), entrant: r.get(4), gap: r.get(5) });
                }
                for r in tx.query("select event_key, race, qualifying from analysis.weekend_rain where output_id = $1", &[&id])? {
                    year.wet.insert(r.get(0), [r.get(1), r.get(2)]);
                }
                Ok(year)
            })?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::all_time::contests::Entry;

    /// Seasons with one race each, two teammates `gap` apart in it.
    fn seasons(gaps: &[(i64, Source, f64)]) -> Years {
        let mut out = Years::new();
        for &(y, source, gap) in gaps {
            let mut year = out.get(&y).map(|x: &Arc<Year>| Year::clone(x)).unwrap_or_default();
            year.sessions.extend((1..=5).map(|k| Session { event: format!("{y}-{k:02}"), source, drivers: [("a", 0.0), ("b", gap)]
                .map(|(d, gap)| Measured { driver: d.into(), team: "t".into(), entrant: String::new(), gap }).into() }));
            out.insert(y, Arc::new(year));
        }
        out
    }

    #[test]
    fn a_later_season_never_changes_what_was_usual() {
        for (source, first) in [(Source::Lap, 1950), (Source::Finish, 1950), (Source::Laps, LAP_TIMES)] {
            let with = |last: f64| seasons(&(first..first + 6).map(|y| (y, source, if y == first + 5 { last } else { 0.1 * (y - first + 1) as f64 })).collect::<Vec<_>>());
            for y in first..first + 6 {
                assert_eq!(usual(&with(0.6), source, y), usual(&with(9.0), source, y), "{} {y}", source.name());
                let known: Years = with(0.6).into_iter().filter(|x| x.0 < y).collect();
                assert_eq!(usual(&with(0.6), source, y), usual(&known, source, y), "nothing of the season itself or later");
            }
            assert!((usual(&with(0.6), source, first + 3) - 0.2).abs() < 1e-12, "the median of the three before");
        }
    }

    #[test]
    fn a_session_of_a_few_drivers_is_not_heard() {
        let y = seasons(&[(2010, Source::Laps, 0.3)]);
        assert!(!y[&2010].sessions[0].heard(2010) && hear(&y, 2010, &Hearing { own: [1.0; 3], finish: 1.0, tail: 0.0 }).at.is_empty());
    }

    #[test]
    fn a_lapped_car_counts_half_a_lap_more() {
        let x = |d: &str, laps: i32, ms: Option<i64>, end: End| Entry { driver: d.into(), team: format!("team of {d}"), entrant: String::new(), position: 1, end, grid: 0,
            laps: Some(laps), ms, qualifying: None, part: 1, proper: true, share: 1.0 };
        let c = Contest { event: "1970-01".into(), season: 1970, sprint: false, wet: Default::default(),
            field: vec![x("a", 50, Some(5_000_000), End::Ran), x("b", 49, None, End::Ran), x("c", 20, None, End::NotOwn)] };
        let s = finish_laps(&[c]);
        let gaps: Vec<(&str, f64)> = s[0].drivers.iter().map(|m| (m.driver.as_str(), m.gap)).collect();
        assert_eq!((s.len(), gaps.len(), gaps[0]), (1, 2, ("a", 0.0)));
        assert!(gaps[1].0 == "b" && (gaps[1].1 - (50.0 / 49.5 - 1.0) * 100.0).abs() < 1e-9);
    }
}
