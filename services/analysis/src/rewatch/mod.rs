//! Job `races.rewatch`: how much every race since 1996 is worth watching again, in three lists.
//!
//! - Thrillers, every race: how open it was in its last third and overall, how often the favourite changed, and how small the
//!   winner's chance once was.
//! - Comebacks, races with a win from almost no chance or a drive through most of the field.
//! - Masterclass ([`pace`]): races whose winner was clear of everyone, the teammate too, by a pit stop's worth of pure pace, to the end.
//!
//! Every part of a score is the share of all races that have less of it, so that no unit needs a weight of its own. What is not known for
//! every season (passes) is stored and shown, but in no score. Over the three lists together a race stands where its best place in one of
//! them puts it.

mod pace;

use std::cmp::Reverse;
use std::collections::HashMap;

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::fastest_drivers::named;
use crate::level::speeds::DriverSpeeds;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::rows::Rows;
use crate::timing::race_events::RaceEvents;
use crate::win_chance::races::{self, Sources};
use crate::win_chance::{WinChance, FIRST};
use pace::Pace;

/// Where the end of a race begins: the turn of its last third.
const END: f64 = 0.7;
/// Weights of the thriller score: open at the end, open overall, changes of the favourite, the winner's lowest chance.
const THRILLER: [f64; 4] = [0.35, 0.20, 0.20, 0.25];
/// Weights of the comeback score: the winner's lowest chance, the best drive through the field.
const COMEBACK: [f64; 2] = [0.6, 0.4];
/// Weights of the masterclass score: ahead of the next driver, laps quicker than everyone, ahead in the last third.
const MASTERCLASS: [f64; 3] = [0.6, 0.2, 0.2];
/// A comeback is a win from at most this chance, or a drive past at least this many cars.
const SLIM: f64 = 0.1;
const CARS: usize = 15;

/// What is counted of one race.
struct Told {
    event: String,
    open: Vec<f64>,
    end: f64,
    mean: f64,
    changes: usize,
    lowest: f64,
    climb: Option<Climb>,
    rain: bool,
    slowed: usize,
    slow_laps: usize,
    passes: Option<i64>,
    pace: Option<Pace>,
}

/// A driver who was behind `cars` that they beat to the flag, and the place they had fallen to.
#[derive(Debug, PartialEq)]
struct Climb {
    cars: usize,
    driver: String,
    place: i16,
}

/// A driver's places after every lap (none once out), the last the classified one.
struct Line {
    driver: String,
    places: Vec<Option<i16>>,
}

/// The best drive through the field: from a driver's lowest place, the cars ahead of it then that finished behind it. Cars that went out
/// are not counted: nobody drove past them.
fn climb(lines: &[Line], laps: usize) -> Option<Climb> {
    let end = |l: &Line| l.places.get(laps).copied().flatten();
    lines.iter().filter_map(|x| {
        let finish = end(x)?;
        // the latest of the laps on the lowest place
        let (lap, place) = x.places[..laps].iter().enumerate().filter_map(|(k, p)| Some((k, (*p)?))).max_by_key(|&(k, p)| (p, k))?;
        let cars = lines.iter().filter(|y| y.places.get(lap).copied().flatten().is_some_and(|p| p < place) && end(y).is_some_and(|f| f > finish)).count();
        Some((Climb { cars, driver: x.driver.clone(), place }, finish))
    }).filter(|x| x.0.cars > 0).max_by_key(|(c, finish)| (c.cars, Reverse(*finish))).map(|x| x.0)
}

/// Runs of neighbouring laps.
fn spells(laps: &[i32]) -> usize {
    laps.iter().enumerate().filter(|(i, k)| *i == 0 || laps[i - 1] != **k - 1).count()
}

/// The share of the other values below each one, 0 to 100; equal values share theirs.
fn part(values: &[f64]) -> Vec<f64> {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let others = (values.len().max(2) - 1) as f64;
    values.iter().map(|v| {
        let (below, up_to) = (sorted.partition_point(|x| x < v), sorted.partition_point(|x| x <= v));
        100.0 * (below as f64 + (up_to - below - 1) as f64 / 2.0) / others
    }).collect()
}

/// [`part`] among the races that have the value.
fn part_of(values: &[Option<f64>]) -> Vec<Option<f64>> {
    let mut known = part(&values.iter().flatten().copied().collect::<Vec<_>>()).into_iter();
    values.iter().map(|v| v.and_then(|_| known.next())).collect()
}

/// Places by score, the highest first; an equal score goes to the race with the higher `then`, then to the later one.
fn places(scores: &[Option<f64>], then: &[f64]) -> Vec<Option<usize>> {
    let mut order: Vec<usize> = (0..scores.len()).filter(|i| scores[*i].is_some()).collect();
    order.sort_by(|&a, &b| scores[b].unwrap_or(0.0).total_cmp(&scores[a].unwrap_or(0.0)).then(then[b].total_cmp(&then[a])).then(b.cmp(&a)));
    let mut out = vec![None; scores.len()];
    for (n, i) in order.into_iter().enumerate() {
        out[i] = Some(n + 1);
    }
    out
}

fn weigh<const N: usize>(weights: [f64; N], parts: [f64; N]) -> f64 {
    weights.iter().zip(parts).map(|(w, p)| w * p).sum()
}

pub struct Rewatch;

impl Product for Rewatch {
    fn kind(&self) -> &'static str {
        "races.rewatch"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        // the races are read as the chances read them, so from the same outputs
        let mut inputs = Inputs::new();
        for t in WinChance.targets(data)? {
            inputs.insert(format!("{}/{}", WinChance.kind(), t.scope_key), fingerprint(WinChance.kind(), &t.inputs));
            inputs.extend(t.inputs);
        }
        let Some(latest) = inputs.keys().filter_map(|k| k.strip_prefix("results.race/")).max().map(String::from) else { return Ok(vec![]) };
        for p in [Box::new(RaceEvents::new()) as Box<dyn Product>, Box::new(DriverSpeeds::new())] {
            for t in p.targets(data)?.into_iter().filter(|t| t.scope_key[..4].parse::<i64>().is_ok_and(|y| y >= FIRST) && !crate::pipeline::is_sealed(&t.scope_key)) {
                inputs.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
            }
        }
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let ids = ["results.race", "results.qualifying", "laps.session", "circuits.facts", "races.win_chance", "races.events", "skills.speeds"].map(|k| named(tx, target, k));
        let [results, qualifying, laps, circuits, chances, events, speeds] = ids;
        let chances = chances?;
        let all = races::load(data.root(), tx, &Sources { results: &results?, qualifying: &qualifying?, laps: &laps?, circuits: &circuits? })?;

        let mut lines: HashMap<String, Vec<(Line, Vec<Option<f32>>)>> = HashMap::new();
        for r in tx.query("select event_key, driver_id, places, chances from analysis.win_chance_drivers where output_id = any($1) order by event_key, driver_id", &[&chances])? {
            lines.entry(r.get(0)).or_default().push((Line { driver: r.get(1), places: r.get(2) }, r.get(3)));
        }
        let rain: HashMap<String, f64> = tx.query("select event_key, race from analysis.weekend_rain where output_id = any($1)", &[&speeds?])?.iter().map(|r| (r.get(0), r.get(1))).collect();
        let passes: HashMap<String, i64> = tx.query("select event_key, passes::bigint from analysis.race_event_sessions where output_id = any($1) and session = 'race'", &[&events?])?.iter().map(|r| (r.get(0), r.get(1))).collect();

        let mut told = vec![];
        for r in tx.query("select event_key, laps, slow_laps, cardinality(favourites), lowest from analysis.win_chance_races where output_id = any($1) and reason is null order by event_key", &[&chances])? {
            let (event, n, slow, favourites): (String, i32, Vec<i32>, i32) = (r.get(0), r.get(1), r.get(2), r.get(3));
            let (n, drivers) = (n as usize, lines.remove(&event).with_context(|| format!("{event}: no chances"))?);
            // the last lap is the result
            let open: Vec<f64> = (0..n).map(|k| 1.0 - drivers.iter().filter_map(|d| d.1.get(k).copied().flatten()).fold(0.0, f32::max) as f64).collect();
            let mean = |x: &[f64]| x.iter().sum::<f64>() / x.len() as f64;
            let late = ((n as f64 * END).ceil() as usize).min(n - 1);
            // the first lap is slow in every race
            let slow: Vec<i32> = slow.into_iter().filter(|k| *k > 1).collect();
            let race = all.iter().find(|x| x.event == event).with_context(|| format!("{event}: no race"))?;
            told.push(Told {
                end: mean(&open[late..]),
                mean: mean(&open),
                changes: favourites as usize - 1,
                lowest: r.get(4),
                climb: climb(&drivers.into_iter().map(|d| d.0).collect::<Vec<_>>(), n),
                rain: rain.get(&event).is_some_and(|x| *x > 0.0),
                slowed: spells(&slow),
                slow_laps: slow.len(),
                passes: passes.get(&event).copied(),
                pace: pace::of(race, &slow),
                open,
                event,
            });
        }

        let every = |f: &dyn Fn(&Told) -> f64| part(&told.iter().map(f).collect::<Vec<_>>());
        let some = |f: &dyn Fn(&Pace) -> Option<f64>| part_of(&told.iter().map(|t| t.pace.as_ref().and_then(f)).collect::<Vec<_>>());
        let (end, mean, changes, lowest) = (every(&|t| t.end), every(&|t| t.mean), every(&|t| t.changes as f64), every(&|t| -t.lowest));
        let (climbed, slowed) = (every(&|t| t.climb.as_ref().map_or(0, |c| c.cars) as f64), every(&|t| t.slow_laps as f64));
        let passed = part_of(&told.iter().map(|t| t.passes.map(|p| p as f64)).collect::<Vec<_>>());
        let (ahead, mate, quickest, late) = (some(&|p| Some(p.ahead)), some(&|p| p.teammate), some(&|p| Some(p.quickest as f64 / p.compared as f64)), some(&|p| p.ahead_late));

        let thriller: Vec<f64> = (0..told.len()).map(|i| weigh(THRILLER, [end[i], mean[i], changes[i], lowest[i]])).collect();
        let comeback: Vec<Option<f64>> = told.iter().enumerate().map(|(i, t)| (t.lowest <= SLIM || t.climb.as_ref().is_some_and(|c| c.cars >= CARS)).then(|| weigh(COMEBACK, [lowest[i], climbed[i]]))).collect();
        let master: Vec<Option<f64>> = told.iter().enumerate().map(|(i, t)| t.pace.as_ref().is_some_and(|p| p.masterclass()).then(|| weigh(MASTERCLASS, [ahead[i], quickest[i], late[i]].map(|x| x.unwrap_or(0.0))))).collect();
        let lists = [("thriller", places(&thriller.iter().copied().map(Some).collect::<Vec<_>>(), &thriller)), ("comeback", places(&comeback, &thriller)), ("masterclass", places(&master, &thriller))];
        // a race's best place, in the first list that has it
        let best: Vec<(usize, &str)> = (0..told.len()).map(|i| lists.iter().filter_map(|(kind, at)| Some((at[i]?, *kind))).min_by_key(|x| x.0).expect("a place among the thrillers")).collect();
        let whole = places(&best.iter().map(|b| Some(-(b.0 as f64))).collect::<Vec<_>>(), &thriller);

        let mut rows = Rows::of(tx, "analysis.rewatch_races", "output_id, event_key, place, kind, thriller, thriller_place, comeback, comeback_place, masterclass, masterclass_place, open_laps, open_last, open_part,
            changes, changes_part, lowest_part, climb, climb_id, climb_place, climb_part, rain, slowed, slowed_part, passes, passes_part, ahead, ahead_part, teammate, teammate_part, quickest, compared, quickest_part,
            ahead_late, ahead_late_part, open_line, ahead_line")?;
        let int = |x: Option<usize>| x.map(|x| x as i32);
        let hundredths = |v: &[f64]| v.iter().map(|x| (x.clamp(0.0, 1.0) * 100.0).round() as i16).collect::<Vec<i16>>();
        for (i, t) in told.iter().enumerate() {
            let nobody: Vec<usize> = (0..t.open.len()).filter(|k| t.open[*k] > 0.5).collect();
            let open_part = (THRILLER[0] * end[i] + THRILLER[1] * mean[i]) / (THRILLER[0] + THRILLER[1]);
            let (c, p) = (t.climb.as_ref(), t.pace.as_ref());
            rows.add(&[&out_id, &t.event, &int(whole[i]), &best[i].1, &thriller[i], &int(lists[0].1[i]), &comeback[i], &int(lists[1].1[i]), &master[i], &int(lists[2].1[i]),
                &(nobody.len() as i32), &(nobody.last().copied().unwrap_or(0) as i32), &open_part, &(t.changes as i32), &changes[i], &lowest[i],
                &(c.map_or(0, |c| c.cars) as i32), &c.map(|c| c.driver.as_str()), &c.map(|c| c.place as i32), &climbed[i], &t.rain, &(t.slowed as i32), &slowed[i],
                &t.passes.map(|p| p as i32), &passed[i], &p.map(|p| p.ahead), &ahead[i], &p.and_then(|p| p.teammate), &mate[i], &p.map(|p| p.quickest as i32), &p.map(|p| p.compared as i32), &quickest[i],
                &p.and_then(|p| p.ahead_late), &late[i], &hundredths(&t.open), &master[i].and(p).map(|p| hundredths(&p.line))])?;
        }
        rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_is_the_share_of_the_others_below() {
        assert_eq!(part(&[3.0, 1.0, 2.0]), [100.0, 0.0, 50.0]);
        // two level in the middle of four
        assert_eq!(part(&[5.0, 5.0, 9.0, 1.0]), [50.0, 50.0, 100.0, 0.0]);
        assert_eq!(part_of(&[None, Some(1.0), None, Some(2.0)]), [None, Some(0.0), None, Some(100.0)]);
    }

    #[test]
    fn places_leave_out_the_races_without_a_score() {
        assert_eq!(places(&[Some(1.0), None, Some(4.0), Some(1.0)], &[0.0, 0.0, 0.0, 9.0]), [Some(3), None, Some(1), Some(2)]);
    }

    #[test]
    fn a_climb_counts_the_cars_beaten_and_not_those_that_went_out() {
        let line = |driver: &str, places: [Option<i16>; 4]| Line { driver: driver.into(), places: places.to_vec() };
        let field = [
            line("a", [Some(1), Some(1), Some(1), Some(2)]),
            line("b", [Some(2), Some(2), None, None]),
            line("c", [Some(3), Some(3), Some(2), Some(3)]),
            line("d", [Some(2), Some(4), Some(3), Some(1)]),
        ];
        assert_eq!(climb(&field, 3), Some(Climb { cars: 2, driver: "d".into(), place: 4 }));
    }

    #[test]
    fn neighbouring_laps_are_one_spell() {
        assert_eq!(spells(&[]), 0);
        assert_eq!(spells(&[4, 5, 6, 20, 21, 30]), 3);
    }
}
