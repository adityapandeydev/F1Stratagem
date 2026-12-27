//! The all-time rating: one number for a driver's whole career, from every race and sprint since 1950. One output as of the latest
//! race.
//!
//! Every driver and every car has a level on the chess scale (400 points: ten wins to one; [`rating::AVERAGE`] is the average driver
//! on the grid). What is expected of a driver is driver and car together. After each contest every driver is compared with every
//! other: a win over a stronger one earns more, a defeat by a weaker one costs more, and a teammate counts far more than any other
//! driver. Levels carry their uncertainty, so how far a contest moves a driver follows from how sure the rating is, and a result also
//! tells about the car. A car's level can change during a season.
//!
//! - Counted: the finishing order, the gap at the flag against the usual one of the three seasons before, and the qualifying order.
//! - Places lost before the start make the race harder. Qualifying does not count with a heavy grid penalty known before it; without a
//!   proper lap a driver is compared only with those already out ([`contests`]).
//! - An own mistake and a collision count part of a defeat; whatever was not the driver's doing counts nothing.
//! - A driver who beat the teammate loses nothing when the car finished at least where it belongs, and is forgiven part of the loss
//!   otherwise ([`rating`]).
//! - A new driver is weaker at first and learns with every race. Beating a newcomer earns less, losing to one costs more, and the
//!   rating is the level driven at right now ([`rating`]).
//! - A contest adds up to zero, uses only what was known before it, and is counted once: a new race never changes an earlier rating.
//!
//! The peak is the highest rating held after a race, from the 20th race on; drivers with 25 races or more have one. Every change is
//! stored with the parts it is made of.

pub mod contests;
pub mod rating;

use std::collections::{BTreeMap, HashSet};

use anyhow::Result;
use postgres::Transaction;

use crate::champion_pace::EARLY;
use crate::history::reliability::Reliability;
use crate::history::results::EventTable;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use contests::{Contest, End, Upstream};
use rating::Change;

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
        let contests = contests::load(tx, data.root(), &up, &heavy)?;
        let changes = rating::rate(&contests)?;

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
            "output_id, event_key, session, driver_id, rating, change, race_teammate, race_field, gap_teammate, gap_field,
             qualifying_teammate, qualifying_field, newcomer_limit, teammate_rule, to_learn")?;
        for c in &changes {
            let (at, p) = (&contests[c.contest], &c.parts);
            rows.add(&[&out_id, &at.event, &if at.sprint { "sprint" } else { "race" }, &c.driver, &c.rating, &c.change, &p.race_teammate, &p.race_field, &p.gap_teammate,
                &p.gap_field, &p.qualifying_teammate, &p.qualifying_field, &p.newcomer, &p.teammate_rule, &c.to_learn])?;
        }
        rows.save(tx)?;
        Ok(())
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
        Contest { event: event.into(), season: event[..4].parse().unwrap(), sprint: false, field }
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
    fn a_contest_adds_up_to_zero_and_so_do_the_parts_of_a_change() {
        let h = history();
        let c = rating::rate(&h).unwrap();
        for k in 0..h.len() {
            assert!(c.iter().filter(|x| x.contest == k).map(|x| x.change).sum::<f64>().abs() < 1e-9);
        }
        assert!(c.iter().all(|x| (x.parts.sum() - x.change).abs() < 1e-6), "the parts are the change");
    }

    #[test]
    fn a_new_race_never_changes_an_earlier_rating() {
        let h = history();
        let (all, before) = (rating::rate(&h).unwrap(), rating::rate(&h[..h.len() - 1]).unwrap());
        assert!(before.iter().zip(&all).all(|(a, b)| a.driver == b.driver && a.rating.to_bits() == b.rating.to_bits()));
    }

    #[test]
    fn a_new_driver_is_weaker_at_first_and_who_raced_in_the_first_season_is_never_new() {
        let mut h = history();
        h.iter_mut().filter(|c| c.season > 2010).flat_map(|c| &mut c.field).filter(|x| x.driver == "D2").for_each(|x| x.driver = "D3".into());
        let c = rating::rate(&h).unwrap();
        assert!(c.iter().filter(|x| x.driver != "D3").all(|x| x.to_learn == 0.0));
        let left: Vec<f64> = c.iter().filter(|x| x.driver == "D3").map(|x| x.to_learn).collect();
        assert!(left.len() == 50 && left[0] < 200.0 && left.windows(2).all(|w| w[1] < w[0]) && left[49] > 0.0);
        // the points of a race are won at the level to be reached; the rating is that level without what is missing
        let at = |k: usize| of(&c, k, "D3");
        assert!((21..30).all(|k| (at(k).rating + at(k).to_learn - at(k - 1).rating - at(k - 1).to_learn - at(k).change).abs() < 1e-9));
    }

    #[test]
    fn a_race_moves_only_those_who_took_part() {
        let mut h = history();
        let mut away = contest("2015-11", &["B1", "A2", "C1", "B2", "C2", "D1", "D2"]);
        h.push(away.clone());
        away.event = "2015-12".into();
        away.field.push(h[0].field.iter().find(|x| x.driver == "A1").map(|x| Entry { position: 8, ..x.clone() }).unwrap());
        h.push(away);
        let c = rating::rate(&h).unwrap();
        let (last, back) = (of(&c, 59, "A1"), of(&c, 61, "A1"));
        assert!((back.rating - back.change - last.rating).abs() < 1e-9);
    }

    #[test]
    fn a_stop_that_was_not_the_drivers_doing_counts_nothing_in_the_race() {
        let mut h = history();
        let mut x = contest("2016-01", &["B1", "A2", "B2", "C1", "C2", "D1", "D2", "A1"]);
        for (end, below) in [(End::NotOwn, false), (End::Own, true)] {
            x.field[7].end = end;
            x.field.iter_mut().for_each(|e| e.qualifying = None);
            h.push(x.clone());
            let c = rating::rate(&h).unwrap();
            let p = of(&c, h.len() - 1, "A1").parts;
            assert_eq!(p.race_teammate < -1e-9, below, "{end:?}");
            h.pop();
        }
    }

    #[test]
    fn a_peak_needs_25_races_and_never_lies_below_the_rating_after_the_last_race() {
        let h = history();
        let c = rating::rate(&h[..24]).unwrap();
        assert!(careers(&h[..24], &c).values().all(|x| x.peak.is_none() && x.races.len() == 24));
        let c = rating::rate(&h).unwrap();
        for x in careers(&h, &c).values() {
            let p = x.peak.unwrap();
            assert!(c[p].rating >= c[*x.races.last().unwrap()].rating && x.races.iter().position(|i| *i == p).unwrap() >= SETTLED - 1);
        }
    }
}
