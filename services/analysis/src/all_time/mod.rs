//! The all-time rating: one number for a driver's whole career, from every race and sprint since 1950. One output as of the latest
//! race.
//!
//! Every driver and every car has a level on the chess scale (400 points: ten wins to one; [`AVERAGE`] is the average driver on the
//! grid). What is expected of a driver is driver and car together. The levels are those of [`crate::level`], the calculation behind the
//! driver skill of the site; the rating hears the results as well as the speeds, and lets levels move further.
//!
//! - Results: the finishing order, the gap at the flag against the usual one of the three seasons before, and the qualifying order
//!   ([`crate::level::results`]). A teammate counts far more than any other driver.
//! - Speeds: one lap and the race ([`crate::level::speeds`]). They tell how quick the car is, and the driver in it.
//! - Rain counts in full.
//! - Places lost before the start make the race harder. Qualifying does not count with a heavy grid penalty known before it; without a
//!   proper lap a driver is compared only with those already out ([`contests`]).
//! - A new driver is weaker at first and learns with every race. Beating a newcomer earns less, losing to one costs more, and the
//!   rating is the level driven at right now.
//! - A contest adds up to zero, uses only what was known before it, and is counted once: a new race never changes an earlier rating.
//!
//! The peak is the highest rating held after a race, from the 20th race on; drivers with 25 races or more have one.

pub mod contests;

use std::collections::{BTreeMap, HashSet};

use anyhow::Result;
use postgres::Transaction;

use crate::champion_pace::EARLY;
use crate::history::reliability::Reliability;
use crate::history::results::EventTable;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::level::results::Judge;
use crate::level::speeds::{hear, Heard, Hearing};
use crate::level::{self, Carry, Settings, NEW_DRIVER_SD};
use contests::{Contest, End, Sheets, Upstream};

/// The average driver on the grid.
pub const AVERAGE: f64 = 1500.0;
/// Chosen by how well the levels foretell the next contest's results, on halves of the seasons in turn.
const SETTINGS: Settings = Settings { new_driver: NEW_DRIVER_SD, race: 11.0, winter: 41.8, lap_winter: 20.0, seat: 0.0, form: 90.0 };
const HEARING: Hearing = Hearing { own: [2.21, 2.97, 2.97], finish: 1.0, tail: 0.0 };

/// Races a driver needs for a place among the others, and the first one a peak can come from.
pub const RANKED: usize = 25;
const SETTLED: usize = 20;
/// The likely range, in SDs of the rating either way. A peak is the highest of many ratings, so its range has to be wider.
const RANGE: f64 = 1.28;
const PEAK_RANGE: f64 = 1.1 * RANGE;

const RACES: &str = "results.race";
const SPRINTS: &str = "results.sprint";
const QUALIFYING: &str = "results.qualifying";
const RELIABILITY: &str = "results.reliability";

/// One driver after one contest.
#[derive(Debug, Clone)]
struct Change {
    contest: usize,
    driver: String,
    team: String,
    end: End,
    /// The level driven at right now, and how unsure it is (SD).
    rating: f64,
    sd: f64,
    /// Points won or lost in the contest, and those a new driver still lacks after it.
    change: f64,
    to_learn: f64,
}

/// Rates every contest in turn, season by season. `heard`: the speeds of a season.
fn rate(contests: &[Contest], heard: &dyn Fn(i64) -> Result<Heard>) -> Result<Vec<Change>> {
    let judge = Judge::new(contests);
    let mut carry = Carry::new(SETTINGS);
    let (mut out, mut from) = (vec![], 0);
    for of in contests.chunk_by(|a, b| a.season == b.season) {
        let year = of[0].season;
        for c in level::season(&mut carry, year, of, &heard(year)?, Some((&judge, from)), &mut |_, _| Ok(()), None)? {
            let x = &of[c.contest].field[c.at];
            out.push(Change { contest: from + c.contest, driver: x.driver.clone(), team: x.team.clone(), end: x.end, rating: AVERAGE + c.level, sd: c.sd, change: c.change,
                to_learn: c.to_learn });
        }
        from += of.len();
    }
    Ok(out)
}

/// A driver's career in the rating: indices into the changes.
#[derive(Debug, PartialEq)]
struct Career {
    races: Vec<usize>,
    /// None with fewer than [`RANKED`] races.
    peak: Option<usize>,
}

fn careers(contests: &[Contest], changes: &[Change]) -> BTreeMap<String, Career> {
    let mut out: BTreeMap<String, Career> = BTreeMap::new();
    for (i, c) in changes.iter().enumerate().filter(|(_, c)| !contests[c.contest].sprint) {
        out.entry(c.driver.clone()).or_insert(Career { races: vec![], peak: None }).races.push(i);
    }
    for x in out.values_mut().filter(|x| x.races.len() >= RANKED) {
        // the first of equal ones
        x.peak = x.races[SETTLED - 1..].iter().copied().reduce(|a, b| if changes[b].rating > changes[a].rating { b } else { a });
    }
    out
}

pub struct AllTime {
    up: crate::threads::Once<BTreeMap<String, String>>,
}

impl AllTime {
    pub fn new() -> Self {
        AllTime { up: crate::threads::Once::new() }
    }

    /// `kind/event` -> fingerprint of every output this reads.
    fn upstream(&self, data: &DataVersions) -> Result<&BTreeMap<String, String>> {
        self.up.get_or_make(|| {
            let mut out = BTreeMap::new();
            let kinds: [Box<dyn Product>; 4] = [Box::new(EventTable::race()), Box::new(EventTable::sprint()), Box::new(EventTable::qualifying()), Box::new(Reliability::new())];
            for p in &kinds {
                for t in p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)) {
                    // a weekend counts once its race is over
                    if p.kind() == RACES || out.contains_key(&format!("{RACES}/{}", t.scope_key)) {
                        out.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
                    }
                }
            }
            Ok(out)
        })?;
        Ok(self.up.get().unwrap())
    }
}

impl Default for AllTime {
    fn default() -> Self {
        Self::new()
    }
}

/// The ids of the exact outputs of one kind that a target names.
fn ids(tx: &mut Transaction, target: &Target, kind: &str) -> Result<Vec<i64>> {
    let fps = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
    let mut v: Vec<i64> = crate::champions::output_ids(tx, kind, &fps)?.into_values().collect();
    v.sort_unstable();
    Ok(v)
}

impl Product for AllTime {
    fn kind(&self) -> &'static str {
        "ratings.all_time"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut inputs: Inputs = self.upstream(data)?.clone();
        let Some(latest) = inputs.keys().filter_map(|k| k.strip_prefix(RACES)?.strip_prefix('/')).max().map(str::to_string) else { return Ok(vec![]) };
        inputs.extend(data.skills.inputs(data, latest[..4].parse()?)?);
        for t in [EARLY, contests::TIMES] {
            inputs.insert(format!("table/{t}"), data.table(t)?);
        }
        inputs.insert("penalties/before_qualifying".into(), sha256(format!("{:?}", crate::ratings::known_before_qualifying(data)?).as_bytes()));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let mut results = ids(tx, target, RACES)?;
        results.extend(ids(tx, target, SPRINTS)?);
        let up = Upstream { results, qualifying: ids(tx, target, QUALIFYING)?, reliability: ids(tx, target, RELIABILITY)? };
        let heavy: HashSet<(String, String)> = crate::ratings::known_before_qualifying(data)?.into_keys().collect();
        let mut contests = contests::load(tx, &Sheets::read(data.root())?, &up, &heavy)?;
        let years = data.skills.years(data, tx, target.as_of_event[..4].parse()?)?;
        for c in contests.iter_mut().filter(|c| !c.sprint) {
            c.wet = years.get(&c.season).and_then(|y| y.wet.get(&c.event)).copied().unwrap_or_default();
        }
        let changes = rate(&contests, &|y| hear(&years, y, &HEARING))?;

        let mut rows = crate::rows::Rows::of(tx, "analysis.all_time_ratings",
            "output_id, driver_id, races, first_season, last_season, finished, own_mistakes, collisions, not_own,
             peak, peak_lo, peak_hi, peak_event, peak_team, final, final_lo, final_hi, final_event, final_team")?;
        for (driver, x) in careers(&contests, &changes) {
            let (peak, last) = (x.peak.map(|i| &changes[i]), &changes[x.races[x.races.len() - 1]]);
            let ended = |e: End| x.races.iter().filter(|&&i| changes[i].end == e).count() as i32;
            let event = |c: &Change| contests[c.contest].event.clone();
            let season = |i: usize| contests[changes[x.races[i]].contest].season as i32;
            rows.add(&[&out_id, &driver, &(x.races.len() as i32), &season(0), &season(x.races.len() - 1), &ended(End::Ran), &ended(End::Own), &ended(End::Collision),
                &ended(End::NotOwn), &peak.map(|p| p.rating), &peak.map(|p| p.rating - PEAK_RANGE * p.sd), &peak.map(|p| p.rating + PEAK_RANGE * p.sd), &peak.map(event),
                &peak.map(|p| p.team.clone()), &last.rating, &(last.rating - RANGE * last.sd), &(last.rating + RANGE * last.sd), &event(last), &last.team])?;
        }
        rows.save(tx)?;
        let mut rows = crate::rows::Rows::of(tx, "analysis.all_time_changes",
            "output_id, event_key, session, driver_id, rating, change, to_learn")?;
        for c in &changes {
            let at = &contests[c.contest];
            rows.add(&[&out_id, &at.event, &if at.sprint { "sprint" } else { "race" }, &c.driver, &c.rating, &c.change, &c.to_learn])?;
        }
        rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::contests::Entry;
    use super::*;

    /// Cars of two, in the order they finished; `team` = the letter, 1 the first driver and 2 the second.
    fn contest(event: &str, order: &[&str]) -> Contest {
        let field = order.iter().enumerate().map(|(i, d)| Entry {
            driver: d.to_string(), team: d[..1].to_string(), entrant: String::new(), position: i as i32 + 1, end: End::Ran, grid: i as i32 + 1,
            laps: Some(50), ms: Some(5_000_000 + 8_000 * i as i64), qualifying: Some(i as i32 + 1), part: 1, proper: true, share: 1.0,
        }).collect();
        Contest { event: event.into(), season: event[..4].parse().unwrap(), sprint: false, field, wet: [0.0; 2] }
    }

    /// Without measured speeds.
    fn rated(h: &[Contest]) -> Vec<Change> {
        rate(h, &|_| Ok(Heard::default())).unwrap()
    }

    /// Six seasons of ten races: the first driver of every team is ahead, team A is quickest, now and then the order changes.
    fn history() -> Vec<Contest> {
        let mut out = vec![];
        for y in 0..6 {
            for r in 0..10 {
                let mut o = vec!["A1", "A2", "B1", "B2", "C1", "C2", "D1", "D2"];
                o.swap((r * 3 + y) % 7, (r * 3 + y) % 7 + 1);
                out.push(contest(&format!("{}-{:02}", 2010 + y, r + 1), &o));
            }
        }
        out
    }

    fn of<'a>(changes: &'a [Change], contest: usize, driver: &str) -> &'a Change {
        changes.iter().find(|c| c.contest == contest && c.driver == driver).unwrap()
    }

    #[test]
    fn a_contest_adds_up_to_zero() {
        let h = history();
        let c = rated(&h);
        for k in 0..h.len() {
            assert!(c.iter().filter(|x| x.contest == k).map(|x| x.change).sum::<f64>().abs() < 1e-9);
        }
    }

    #[test]
    fn a_new_race_never_changes_an_earlier_rating() {
        let h = history();
        let (all, before) = (rated(&h), rated(&h[..h.len() - 1]));
        assert!(before.iter().zip(&all).all(|(a, b)| a.driver == b.driver && a.rating.to_bits() == b.rating.to_bits()));
    }

    #[test]
    fn a_new_driver_is_weaker_at_first_and_who_raced_in_the_first_season_is_never_new() {
        let mut h = history();
        h.iter_mut().filter(|c| c.season > 2010).flat_map(|c| &mut c.field).filter(|x| x.driver == "D2").for_each(|x| x.driver = "D3".into());
        let c = rated(&h);
        assert!(c.iter().filter(|x| x.driver != "D3").all(|x| x.to_learn == 0.0));
        let left: Vec<f64> = c.iter().filter(|x| x.driver == "D3").map(|x| x.to_learn).collect();
        assert!(left.len() == 50 && left[0] < 200.0 * level::whole() && left.windows(2).all(|w| w[1] < w[0]) && left[49] > 0.0);
        // the points of a race are won at the level to be reached; the rating is that level without what is missing. Between two races a little
        // of the form fades
        let at = |k: usize| of(&c, k, "D3");
        assert!((21..30).all(|k| (at(k).rating + at(k).to_learn - at(k - 1).rating - at(k - 1).to_learn - at(k).change).abs() < 1.0));
    }

    #[test]
    fn a_race_moves_only_those_who_took_part() {
        let mut h = history();
        let mut away = contest("2015-11", &["B1", "A2", "C1", "B2", "C2", "D1", "D2"]);
        h.push(away.clone());
        away.event = "2015-12".into();
        away.field.push(h[0].field.iter().find(|x| x.driver == "A1").map(|x| Entry { position: 8, ..x.clone() }).unwrap());
        h.push(away);
        let c = rated(&h);
        let (last, back) = (of(&c, 59, "A1"), of(&c, 61, "A1"));
        // two races away: a little of the form fades, nothing else
        assert!((back.rating - back.change - last.rating).abs() < 2.0, "{}", back.rating - back.change - last.rating);
    }

    #[test]
    fn a_stop_that_was_not_the_drivers_doing_counts_nothing_in_the_race() {
        let mut h = history();
        let mut x = contest("2016-01", &["B1", "A2", "B2", "C1", "C2", "D1", "D2", "A1"]);
        x.field.iter_mut().for_each(|e| e.qualifying = None);
        let mut lost = |end: End| {
            x.field[7].end = end;
            h.push(x.clone());
            let c = of(&rated(&h), h.len() - 1, "A1").change;
            h.pop();
            c
        };
        let (own, ran) = (lost(End::Own), lost(End::Ran));
        assert!(lost(End::NotOwn).abs() < own.abs() && own < 0.0 && ran < own, "a mistake costs a part of a defeat");
    }

    #[test]
    fn a_peak_needs_25_races_and_never_lies_below_the_rating_after_the_last_race() {
        let h = history();
        let c = rated(&h[..24]);
        assert!(careers(&h[..24], &c).values().all(|x| x.peak.is_none() && x.races.len() == 24));
        let c = rated(&h);
        for x in careers(&h, &c).values() {
            let p = x.peak.unwrap();
            assert!(c[p].rating >= c[*x.races.last().unwrap()].rating && x.races.iter().position(|i| *i == p).unwrap() >= SETTLED - 1);
        }
    }
}
