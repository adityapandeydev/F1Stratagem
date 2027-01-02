//! Job `races.findings`: the five things every Grand Prix since 2018 showed.
//!
//! [`measure`] takes the best finding of every kind from every race: the latest turn, the deepest fall from pole, the best undercut and so
//! on, each with one size. A finding counts by how rare it is: the share of the races up to this one that had as much. A share has no unit,
//! so that laps, seconds and places stand on one scale, and nobody is favoured. The five rarest are kept, no driver in more than two.

mod load;
mod measure;

use std::collections::HashMap;

use anyhow::Result;
use postgres::Transaction;

use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::rewatch::Rewatch;
use crate::rows::Rows;
pub(crate) use load::SERVED;
use measure::{Best, Finding};

/// The findings of a race that are kept.
const KEPT: usize = 5;
/// As many of them at most are about one driver.
const PER_DRIVER: usize = 2;
/// The first season with every lap's places and tyres.
const SINCE: &str = "2018";

/// A finding with how many of how many races had as much.
struct Ranked<'a> {
    found: &'a Finding,
    kind: &'static str,
    had: usize,
    races: usize,
}

/// The rarest of a race's findings (`at`: its place in the order of the races). `kinds`: every kind with every race's best; a race that
/// cannot be compared has none.
fn rarest<'a>(kinds: &'a [(&'static str, Vec<Option<Best>>)], at: usize) -> Vec<Ranked<'a>> {
    let mut all: Vec<Ranked> = kinds.iter().filter_map(|(kind, races)| {
        let mine = races[at].as_ref()?;
        let known = || races[..=at].iter().flatten();
        Some(Ranked { found: mine.found.as_ref()?, kind, had: known().filter(|b| b.size >= mine.size).count(), races: known().count() })
    }).collect();
    // a stable sort: of two as rare, the kind that is named first
    all.sort_by(|a, b| (a.had * b.races).cmp(&(b.had * a.races)));
    let mut about: HashMap<&str, usize> = HashMap::new();
    all.retain(|r| {
        let Some(d) = r.found.driver.as_deref() else { return true };
        let n = about.entry(d).or_default();
        *n += 1;
        *n <= PER_DRIVER
    });
    all.truncate(KEPT);
    all
}

pub struct Findings;

impl Product for Findings {
    fn kind(&self) -> &'static str {
        "races.findings"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        use crate::timing::{pit_stops::PitStops, sc_luck::SafetyCarLuck, traffic::Traffic, undercuts::Undercuts};
        // what Rewatch reads is needed here too: the results, the laps, the chances and the race events
        let Some(all) = Rewatch.targets(data)?.pop() else { return Ok(vec![]) };
        let mut inputs: Inputs = all.inputs.clone();
        inputs.insert(format!("{}/{}", Rewatch.kind(), all.scope_key), fingerprint(Rewatch.kind(), &all.inputs));
        for p in [Box::new(PitStops::new()) as Box<dyn Product>, Box::new(Undercuts::new()), Box::new(SafetyCarLuck::new()), Box::new(Traffic::new()),
            Box::new(crate::pass_places::PassPlaces::new()), Box::new(crate::ratings::held_off::HeldOff)] {
            for t in p.targets(data)?.into_iter().filter(|t| !crate::pipeline::is_sealed(&t.as_of_event)) {
                inputs.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
            }
        }
        Ok(vec![Target { inputs, ..all }])
    }

    fn compute(&self, target: &Target, _: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let races = load::races(tx, target)?;
        let kinds = measure::kinds(&races);
        let mut rows = Rows::of(tx, "analysis.race_findings", "output_id, event_key, place, kind, driver_id, other_id, lap, had, races, figures")?;
        for (i, r) in races.iter().enumerate().filter(|(_, r)| r.event.as_str() >= SINCE) {
            for (k, x) in rarest(&kinds, i).into_iter().enumerate() {
                let f = x.found;
                rows.add(&[&out_id, &r.event, &(k as i16 + 1), &x.kind, &f.driver, &f.other, &f.lap.map(|l| l as i16), &(x.had as i32), &(x.races as i32), &f.figures])?;
            }
        }
        rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn best(size: f64, driver: &str) -> Option<Best> {
        Some(Best { size, found: Some(Finding { driver: Some(driver.into()), other: None, lap: None, figures: serde_json::json!({}) }) })
    }

    #[test]
    fn the_rarest_come_first_and_a_later_race_changes_nothing() {
        let kinds = [
            ("turn", vec![best(3.0, "a"), best(9.0, "b"), best(5.0, "c"), best(99.0, "d")]),
            // not known in the first race
            ("traffic", vec![None, best(1.0, "b"), best(4.0, "x"), best(99.0, "d")]),
        ];
        let of = rarest(&kinds, 2);
        assert_eq!(of.iter().map(|r| (r.kind, r.had, r.races)).collect::<Vec<_>>(), [("traffic", 1, 2), ("turn", 2, 3)]);
    }

    #[test]
    fn a_race_without_it_is_compared_but_shows_nothing() {
        let kinds = [("neutral", vec![Some(Best { size: 0.0, found: None }), best(2.0, "a")])];
        assert!(rarest(&kinds, 0).is_empty());
        assert_eq!((rarest(&kinds, 1)[0].had, rarest(&kinds, 1)[0].races), (1, 2));
    }

    #[test]
    fn nobody_is_in_more_than_two_and_five_are_kept() {
        let kinds: Vec<(&'static str, Vec<Option<Best>>)> = vec![("turn", vec![best(1.0, "a")]), ("pole", vec![best(1.0, "a")]), ("undercut", vec![best(1.0, "a")]),
            ("neutral", vec![best(1.0, "b")]), ("slump", vec![best(1.0, "c")]), ("traffic", vec![best(1.0, "d")]), ("start", vec![best(1.0, "e")])];
        assert_eq!(rarest(&kinds, 0).iter().map(|r| r.kind).collect::<Vec<_>>(), ["turn", "pole", "neutral", "slump", "traffic"]);
    }
}
