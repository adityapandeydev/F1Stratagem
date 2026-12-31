//! Job `races.win_chance`: every driver's chance of winning after every lap since 1996, the lap a race turned on, and the biggest
//! comebacks and lost wins.
//!
//! - A chance uses only what was known when the lap ended ([`model`]), and is learnt from the races of earlier seasons. The first
//!   ten seasons have none or few before them: each is learnt from the other nine. So a later race never changes an earlier chance.
//! - The race turned on the lap from which its winner stayed the favourite ([`story`]).
//! - Every season also stores how often drivers with a given chance went on to win, to show that 70 % means 70 %.

mod model;
pub(crate) mod races;
mod story;

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::fastest_drivers::named;
use crate::history::circuits::CircuitFacts;
use crate::history::results::EventTable;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::rows::Rows;
use crate::timing::session_laps::SessionLaps;
use races::{Sources, LAPS, STOPS};

/// Lap times start here; the seasons before [`ALONE`] learn from each other.
pub(crate) const FIRST: i64 = 1996;
const ALONE: i64 = 2006;
/// The feed's laps start here.
const FEED: i64 = 2018;
/// Upper ends of the chances counted together.
const BINS: [f64; 13] = [0.002, 0.01, 0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1.01];

/// Whether the chances of `season` are learnt from the races of `other`.
fn learns(season: i64, other: i64) -> bool {
    if season < ALONE { other < ALONE && other != season } else { other < season }
}

pub struct WinChance;

impl Product for WinChance {
    fn kind(&self) -> &'static str {
        "races.win_chance"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut read: Vec<(i64, String, String)> = vec![];
        for p in [Box::new(EventTable::race()) as Box<dyn Product>, Box::new(EventTable::qualifying())] {
            for t in p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)) {
                read.push((t.scope_key[..4].parse()?, format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs)));
            }
        }
        let last = read.iter().map(|r| r.0).max().unwrap_or(0);
        let laps = SessionLaps::new();
        for t in laps.targets(data)? {
            let s = data.sessions.get(&t.scope_key).context("unknown session")?;
            if s.season >= FEED && s.session_type == "R" && !is_sealed(&s.event_key) {
                read.push((s.season, format!("{}/{}", laps.kind(), t.scope_key), fingerprint(laps.kind(), &t.inputs)));
            }
        }
        let mut shared = Inputs::new();
        for t in CircuitFacts::new().targets(data)? {
            shared.insert(format!("circuits.facts/{}", t.scope_key), fingerprint("circuits.facts", &t.inputs));
        }
        for t in [LAPS, STOPS] {
            shared.insert(format!("table/{t}"), data.table(t)?);
        }
        Ok((FIRST..=last).map(|season| {
            let mut inputs = shared.clone();
            inputs.extend(read.iter().filter(|r| r.0 >= FIRST && (r.0 == season || learns(season, r.0))).map(|r| (r.1.clone(), r.2.clone())));
            Target { scope_key: season.to_string(), as_of_event: String::new(), inputs }
        }).collect())
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let ids = ["results.race", "results.qualifying", "laps.session", "circuits.facts"].map(|k| named(tx, target, k));
        let [results, qualifying, laps, circuits] = ids;
        let all = races::load(data.root(), tx, &Sources { results: &results?, qualifying: &qualifying?, laps: &laps?, circuits: &circuits? })?;
        let moments = model::moments(&all);
        let chances = model::chances(&all, &moments, season, |other| learns(season, other));
        let mine: Vec<&model::Moment> = moments.iter().filter(|m| all[m.race].season == season).collect();

        let mut race_rows = Rows::of(tx, "analysis.win_chance_races", "output_id, event_key, season, round, race_name, circuit_id, laps, scheduled, winner_id, slow_laps, favourite_from, favourites, turn_lap, turn_from,
            turn_cause, lowest, lowest_lap, reason")?;
        let mut driver_rows = Rows::of(tx, "analysis.win_chance_drivers", "output_id, event_key, driver_id, driver_code, name, team_id, team_name, grid, finish, best, best_lap, chances, places, stops")?;
        let mut run_rows = Rows::of(tx, "analysis.win_chance_runs", "output_id, event_key, from_lap, to_lap, driver_id, before, after, place_before, place_after, stops, slow, other_id, other_stops, out_ids")?;
        let mut bins = vec![(0.0f64, 0i32, 0i32, std::collections::BTreeSet::new()); BINS.len()];
        for (i, race) in all.iter().enumerate().filter(|(_, r)| r.season == season) {
            let round: i32 = race.event[5..].parse()?;
            let (n, scheduled, none) = (race.laps as i32, race.scheduled as i32, None::<i32>);
            let winner = race.winner().map(|w| race.cars[w].driver.as_str());
            if let Some(why) = race.missing() {
                race_rows.add(&[&out_id, &race.event, &(season as i32), &round, &race.name, &race.circuit, &n, &scheduled, &winner, &Vec::<i32>::new(), &Vec::<i32>::new(), &Vec::<&str>::new(), &none, &None::<&str>,
                    &None::<&str>, &None::<f64>, &none, &why])?;
                continue;
            }
            let w = race.winner().context("a winner")?;
            let mut lines: story::Lines = vec![vec![None; race.laps + 1]; race.cars.len()];
            let mut places = vec![vec![None; race.laps + 1]; race.cars.len()];
            for (m, p) in mine.iter().zip(&chances).filter(|(m, _)| m.race == i) {
                for (d, &p) in m.drivers.iter().zip(p) {
                    (lines[d.car][m.lap], places[d.car][m.lap]) = (Some(p), Some(d.place));
                    let b = &mut bins[BINS.iter().position(|b| p < *b).context("a chance above 1")?];
                    b.0 += p;
                    b.1 += (d.car == w) as i32;
                    b.2 += 1;
                    b.3.insert(i);
                }
            }
            for (c, car) in race.cars.iter().enumerate() {
                if c == w || car.at(race.laps).is_some() || car.finish.is_some() {
                    (lines[c][race.laps], places[c][race.laps]) = (Some((c == w) as i32 as f64), car.finish.map(|f| f as usize));
                }
            }
            let slow: Vec<usize> = mine.iter().filter(|m| m.race == i && m.slow).map(|m| m.lap).collect();
            let told = story::tell(race, &lines, &places, &slow);
            let id = |c: usize| race.cars[c].driver.as_str();
            let ints = |v: &[usize]| v.iter().map(|x| *x as i32).collect::<Vec<i32>>();
            // the last lap is the result, not a chance
            let low = story::held(&lines[w][..race.laps], false).context("the winner's chances")?;
            let (from, who): (Vec<usize>, Vec<&str>) = told.favourites.iter().map(|f| (f.0, id(f.1))).unzip();
            race_rows.add(&[&out_id, &race.event, &(season as i32), &round, &race.name, &race.circuit, &n, &scheduled, &winner, &ints(&slow), &ints(&from), &who, &(told.turn.lap as i32), &told.turn.from.map(id),
                &told.turn.cause.as_str(), &low.1, &(low.0 as i32), &None::<&str>])?;
            for (c, car) in race.cars.iter().enumerate() {
                let best = story::held(&lines[c][..race.laps], true).with_context(|| format!("{}: {} has no chance", race.event, car.driver))?;
                let line: Vec<Option<f32>> = lines[c].iter().map(|p| p.map(|p| p as f32)).collect();
                let place: Vec<Option<i16>> = places[c].iter().map(|p| p.map(|p| p as i16)).collect();
                driver_rows.add(&[&out_id, &race.event, &car.driver, &car.code, &car.name, &car.team, &car.team_name, &car.grid, &car.finish, &best.1, &(best.0 as i32), &line, &place, &ints(&car.stops)])?;
            }
            for r in &told.runs {
                let place = |p: Option<usize>| p.map(|p| p as i32);
                run_rows.add(&[&out_id, &race.event, &(r.from as i32), &(r.to as i32), &id(r.car), &r.before, &r.after, &place(r.place_before), &place(r.place_after), &(r.stops as i32), &r.slow, &r.other.map(id),
                    &(r.other_stops as i32), &r.out.iter().map(|c| id(*c)).collect::<Vec<_>>()])?;
            }
        }
        let mut check_rows = Rows::of(tx, "analysis.win_chance_checks", "output_id, season, below, said, won, laps, races")?;
        for (below, (said, won, laps, races)) in BINS.iter().zip(bins) {
            check_rows.add(&[&out_id, &(season as i32), below, &said, &won, &laps, &(races.len() as i32)])?;
        }
        for rows in [race_rows, driver_rows, run_rows, check_rows] {
            rows.save(tx)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::learns;

    #[test]
    fn a_season_never_learns_from_a_later_one_or_itself() {
        assert!((2006..2030).all(|s| (1996..2030).all(|o| learns(s, o) == (o < s))));
        assert!((1996..2006).all(|s| (1996..2030).all(|o| learns(s, o) == (o < 2006 && o != s))));
    }
}
