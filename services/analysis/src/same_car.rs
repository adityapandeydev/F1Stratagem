//! Job `drivers.same_car`: how many of their races the winners since 1996 would have won with an average driver in their seat, every rival,
//! the teammate and all cars as they were. [`crate::title_odds`] asks the same of whole titles, with the same skills and the same kind of
//! chance; before 1996 no driver's race skill is measured.
//!
//! Car. The speeds of one lap and of the race ([`crate::level::speeds`]; not the qualifying of 2003-2005) with the driver's skill of the
//! season ([`crate::full_skills`]) taken out, in usual gaps between two teammates. For a race it is read from the season's other Grands
//! Prix, the nearest counting most ([`line`]): its own weekend would say of the winner's good day that it was the car.
//!
//! Race. Everyone who started in a car that did not break down; a car that fails lets nobody win. Pace = car + skill, the mean of the
//! sessions measured; the chance to win is the softmax of slope x pace. One slope for every race, fitted on who won
//! ([`title_odds::slope`]), for each season on the others. With an average driver in the seat the skill is 0: full skills are against the
//! average driver of the season's races.
//!
//! How sure. Draws: every skill moved by its error, together with those it hangs on through teammates and through the years, in the car
//! and in the driver alike, both sessions the same way, because a driver better than thought is so in both; the slope fitted on races
//! drawn with replacement. Ranges are 80 % of the draws.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result};
use nalgebra::SymmetricEigen;
use postgres::Transaction;
use rayon::prelude::*;

use crate::car_race::percentile;
use crate::champions::weak;
use crate::fastest_drivers::named;
use crate::history::{reliability::Reliability, results::EventTable};
use crate::level::skill::Kind;
use crate::level::speeds::{usual, Source, LAP_TIMES};
use crate::level::M;
use crate::normals::Normals;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::rows::Rows;
use crate::title_odds::{chances, slope};
use crate::without_luck::{broken, FAILURES};

const DRAWS: usize = 400;
/// Grands Prix over which another one's weight falls to 61 %. Wide: the car of a weekend is known far less well than the car of a season.
const WIDTH: f64 = 6.0;
/// Seasons away a skill may be borrowed from when a driver had no teammate to be compared with.
const BORROW: i64 = 2;

/// A skill: its place in the session's list, and what it is multiplied with to be in usual gaps.
type Skill = Option<(usize, usize, f64)>;

struct Car {
    driver: usize,
    team: usize,
    won: bool,
    skill: [Skill; 2],
}

struct Race {
    season: usize,
    at: usize,
    cars: Vec<Car>,
}

/// One session kind of one season: per car its Grands Prix, each with the average gap and the drivers it was measured with.
struct Measured {
    cars: Vec<Vec<(usize, f64, Vec<Skill>)>>,
}

struct Year {
    season: i64,
    events: usize,
    sessions: [Option<Measured>; 2],
}

/// Per car and Grand Prix what the season's other Grands Prix say, `points`: per car (Grand Prix, value). Each Grand Prix's own level is
/// taken out first, so that a car missing at one is not helped or hurt by it.
fn line(points: &[Vec<(usize, f64)>], events: usize) -> Vec<Vec<f64>> {
    let mean = |v: &mut dyn Iterator<Item = f64>| { let (s, n) = v.fold((0.0, 0.0), |a, x| (a.0 + x, a.1 + 1.0)); s / n };
    let mut car: Vec<f64> = points.iter().map(|p| mean(&mut p.iter().map(|x| x.1))).collect();
    let mut level = vec![0.0; events];
    for _ in 0..60 {
        let mut sums = vec![(0.0, 0.0); events];
        for (p, c) in points.iter().zip(&car) {
            for (e, v) in p {
                sums[*e] = (sums[*e].0 + v - c, sums[*e].1 + 1.0);
            }
        }
        level = sums.into_iter().map(|(s, n)| if n > 0.0 { s / n } else { 0.0 }).collect();
        car = points.iter().map(|p| mean(&mut p.iter().map(|(e, v)| v - level[*e]))).collect();
    }
    points.iter().zip(&car).map(|(p, c)| (0..events).map(|at| {
        let (s, n) = p.iter().filter(|x| x.0 != at).fold((0.0, 0.0), |a, (e, v)| {
            let w = (-0.5 * ((*e as f64 - at as f64) / WIDTH).powi(2)).exp();
            (a.0 + w * (v - level[*e]), a.1 + w)
        });
        if n > 0.01 { s / n } else { *c }
    }).collect()).collect()
}

/// The races as one set of skills sees them: per race and car the pace, and the pace with an average driver in it (lower is quicker).
fn paces(years: &[Year], races: &[Race], skills: &[Vec<f64>; 2]) -> Vec<Vec<[f64; 2]>> {
    let of = |s: &Skill| s.map_or(0.0, |(k, i, by)| skills[k][i] * by);
    let lines: Vec<[Option<Vec<Vec<f64>>>; 2]> = years.iter().map(|y| [0, 1].map(|k| y.sessions[k].as_ref().map(|m| {
        let points: Vec<Vec<(usize, f64)>> = m.cars.iter().map(|c| c.iter().map(|(e, gap, d)| (*e, gap - d.iter().map(of).sum::<f64>() / d.len() as f64)).collect()).collect();
        line(&points, y.events)
    }))).collect();
    races.iter().map(|r| {
        let found: Vec<Option<[f64; 2]>> = r.cars.iter().map(|c| {
            let (mut pace, mut car, mut n) = (0.0, 0.0, 0.0);
            for (lines, skill) in lines[r.season].iter().zip(&c.skill) {
                if let Some(v) = lines.as_ref().and_then(|l| l.get(c.team)).filter(|l| !l[r.at].is_nan()).map(|l| l[r.at]) {
                    (pace, car, n) = (pace + v + of(skill), car + v, n + 1.0);
                }
            }
            (n > 0.0).then(|| [pace / n, car / n])
        }).collect();
        // a car never measured in the season was too slow to be
        let last = found.iter().flatten().map(|x| x[0]).fold(f64::NEG_INFINITY, f64::max);
        found.into_iter().map(|x| x.unwrap_or([last; 2])).collect()
    }).collect()
}

fn who_won(paces: &[Vec<[f64; 2]>], races: &[Race]) -> Vec<(Vec<f64>, usize)> {
    paces.iter().zip(races).filter_map(|(p, r)| Some((p.iter().map(|x| x[0]).collect(), r.cars.iter().position(|c| c.won)?))).collect()
}

/// Per race and car the chance to win with an average driver in it.
fn average(paces: &[[f64; 2]], slope: f64) -> Vec<f64> {
    let mut x: Vec<f64> = paces.iter().map(|p| p[0]).collect();
    (0..x.len()).map(|i| {
        let own = std::mem::replace(&mut x[i], paces[i][1]);
        let p = chances(&x, slope)[i];
        x[i] = own;
        p
    }).collect()
}

/// A root of a covariance that keeps the order of its rows.
fn root(cov: M) -> M {
    let e = SymmetricEigen::new((&cov + cov.transpose()) / 2.0);
    let d = M::from_diagonal(&e.eigenvalues.map(|v| v.max(0.0).sqrt()));
    &e.eigenvectors * d * e.eigenvectors.transpose()
}

/// The skills of a session: driver and season of each, the figure (% of a lap, lower is quicker), and a root of their covariance.
struct Skills {
    at: HashMap<(String, i64), usize>,
    mean: Vec<f64>,
    root: M,
}

fn skills(tx: &mut Transaction, ids: &[i64], kind: Kind) -> Result<Skills> {
    let (mut at, mut mean) = (HashMap::new(), vec![]);
    for r in tx.query("select driver_id, season, mean_pct from analysis.full_skills where output_id = any($1) and kind = $2 and param = 'skill' order by idx", &[&ids, &kind.name()])? {
        at.insert((r.get(0), i64::from(r.get::<_, i32>(1))), mean.len());
        mean.push(r.get(2));
    }
    let rows: Vec<Vec<f64>> = tx.query("select cov from analysis.full_skill_cov where output_id = any($1) and kind = $2 order by idx", &[&ids, &kind.name()])?.iter().map(|r| r.get(0)).collect();
    anyhow::ensure!(rows.len() == mean.len(), "the skills and their covariance are not of one size");
    Ok(Skills { at, root: root(M::from_fn(mean.len(), mean.len(), |i, j| rows[i][j])), mean })
}

pub struct SameCar;

impl Product for SameCar {
    fn kind(&self) -> &'static str {
        "drivers.same_car"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let (mut inputs, mut latest) = (Inputs::new(), None);
        for p in [Box::new(EventTable::race()) as Box<dyn Product>, Box::new(Reliability::new()), Box::new(crate::full_skills::FullSkills::new())] {
            for t in p.targets(data)?.into_iter().filter(|t| t.scope_key.as_str() >= "1996" && !is_sealed(&t.scope_key)) {
                if p.kind() == "results.race" {
                    latest = latest.max(Some(t.scope_key.clone()));
                }
                inputs.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
            }
        }
        let Some(latest) = latest else { return Ok(vec![]) };
        inputs.extend(data.skills.inputs(data, latest[..4].parse()?)?);
        inputs.insert("config/car-failures".into(), sha256(FAILURES.as_bytes()));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let last: i64 = target.as_of_event[..4].parse()?;
        let speeds = data.skills.years(data, tx, last)?;
        let full = named(tx, target, "skills.full")?;
        let known = [skills(tx, &full, Kind::Lap)?, skills(tx, &full, Kind::Race)?];
        let sources = [Source::Lap, Source::Laps];
        let gaps: BTreeMap<i64, [f64; 2]> = (LAP_TIMES..=last).map(|y| (y, sources.map(|s| usual(&speeds, s, y)))).collect();
        // the season's own skill; without one the other session's, then the nearest season's; a driver never compared counts as average
        let skill = |k: usize, d: &str, y: i64| -> Skill {
            (0..=BORROW).flat_map(|n| [y - n, y + n]).find_map(|z| [k, 1 - k].into_iter().find_map(|k| {
                let i = known[k].at.get(&(d.to_string(), z)).filter(|_| k == 1 || !weak("qualifying", z))?;
                Some((k, *i, 1.0 / gaps.get(&z)?[k]))
            }))
        };

        let results = named(tx, target, "results.race")?;
        let reliability = named(tx, target, "results.reliability")?;
        let broke = broken(tx, &reliability)?;
        let mut drivers: BTreeMap<String, usize> = BTreeMap::new();
        let mut teams: HashMap<(usize, String), usize> = HashMap::new();
        let mut years: Vec<Year> = vec![];
        let mut races: Vec<Race> = vec![];
        let mut starts: BTreeMap<(usize, usize), (i32, i32)> = BTreeMap::new();
        let mut events: HashMap<String, (usize, usize)> = HashMap::new();
        for r in tx.query("select r.event_key, r.season, r.driver_id, r.constructor_id, coalesce(r.position, 0) from analysis.event_results r
                join analysis.reliability x on x.output_id = any($2) and x.event_key = r.event_key and x.driver_id = r.driver_id and x.started
                where r.output_id = any($1) and r.season >= 1996 order by r.event_key, r.position, r.driver_id", &[&results, &reliability])? {
            let (event, season, driver, won): (String, i64, String, bool) = (r.get(0), i64::from(r.get::<_, i32>(1)), r.get(2), r.get::<_, i32>(4) == 1);
            if years.last().is_none_or(|y| y.season != season) {
                years.push(Year { season, events: 0, sessions: [None, None] });
            }
            let y = years.len() - 1;
            if !events.contains_key(&event) {
                events.insert(event.clone(), (y, years[y].events));
                races.push(Race { season: y, at: years[y].events, cars: vec![] });
                years[y].events += 1;
            }
            let n = drivers.len();
            let d = *drivers.entry(driver.clone()).or_insert(n);
            let s = starts.entry((d, y)).or_default();
            *s = (s.0 + 1, s.1 + i32::from(won));
            let next = teams.keys().filter(|k| k.0 == y).count();
            let team = *teams.entry((y, r.get(3))).or_insert(next);
            if won || !broke.contains_key(&(event, driver.clone())) {
                races.last_mut().context("a race")?.cars.push(Car { driver: d, team, won, skill: [0, 1].map(|k| skill(k, &driver, season)) });
            }
        }
        for (i, y) in years.iter_mut().enumerate() {
            let cars = teams.keys().filter(|k| k.0 == i).count();
            for s in &speeds.get(&y.season).context("speeds of every season")?.sessions {
                let Some(k) = sources.iter().position(|x| *x == s.source).filter(|k| *k == 1 || !weak("qualifying", y.season)) else { continue };
                let Some((_, at)) = events.get(&s.event) else { continue };
                let mut of: BTreeMap<usize, (f64, Vec<Skill>)> = BTreeMap::new();
                for x in &s.drivers {
                    if let Some(t) = teams.get(&(i, x.team.clone())) {
                        let c = of.entry(*t).or_default();
                        c.0 += x.gap / gaps[&y.season][k];
                        c.1.push(skill(k, &x.driver, y.season));
                    }
                }
                let m = y.sessions[k].get_or_insert_with(|| Measured { cars: (0..cars).map(|_| vec![]).collect() });
                for (t, (gap, d)) in of {
                    m.cars[t].push((*at, gap / d.len() as f64, d));
                }
            }
        }

        let pool = rayon::ThreadPoolBuilder::new().num_threads(crate::threads::count()).build()?;
        let base = paces(&years, &races, &known.each_ref().map(|k| k.mean.clone()));
        let won = who_won(&base, &races);
        let slopes: Vec<f64> = pool.install(|| (0..years.len()).into_par_iter().map(|y| {
            slope(&won.iter().zip(&races).filter(|x| x.1.season != y).map(|x| x.0.clone()).collect::<Vec<_>>())
        }).collect());
        let tally = |paces: &[Vec<[f64; 2]>], slope: &dyn Fn(usize) -> f64| -> HashMap<(usize, usize), f64> {
            let mut out = HashMap::new();
            for (p, r) in paces.iter().zip(&races) {
                for (c, chance) in r.cars.iter().zip(average(p, slope(r.season))) {
                    *out.entry((c.driver, r.season)).or_insert(0.0) += chance;
                }
            }
            out
        };
        let mean = tally(&base, &|y| slopes[y]);
        let drawn: Vec<HashMap<(usize, usize), f64>> = pool.install(|| (0..DRAWS).into_par_iter().map(|draw| {
            let mut rng = Normals::new(&format!("same-car/{draw}"));
            // one draw a driver and season, the same in both sessions
            let error: HashMap<&(String, i64), f64> = known[1].at.keys().chain(known[0].at.keys()).collect::<std::collections::BTreeSet<_>>().into_iter().map(|k| (k, rng.normal())).collect();
            let moved = known.each_ref().map(|k| {
                let mut z = nalgebra::DVector::zeros(k.mean.len());
                k.at.iter().for_each(|(who, i)| z[*i] = error[who]);
                (&k.root * z).iter().zip(&k.mean).map(|(a, b)| a + b).collect::<Vec<f64>>()
            });
            let again: Vec<(Vec<f64>, usize)> = (0..won.len()).map(|_| won[rng.below(won.len())].clone()).collect();
            let b = slope(&again);
            tally(&paces(&years, &races, &moved), &|_| b)
        }).collect());

        // the winners: each season, and all of them together
        struct Row<'a> {
            driver: &'a str,
            season: Option<i32>,
            starts: i32,
            wins: i32,
            average: [f64; 3],
        }
        let mut rows: [Vec<Row>; 2] = [vec![], vec![]];
        for (d, &i) in &drivers {
            let own: Vec<(usize, (i32, i32))> = starts.iter().filter(|x| x.0 .0 == i).map(|x| (x.0 .1, *x.1)).collect();
            let mut row = |to: usize, season, of: &[(usize, (i32, i32))]| {
                let sum = |from: &HashMap<(usize, usize), f64>| of.iter().filter_map(|(y, _)| from.get(&(i, *y))).sum::<f64>();
                let wins = of.iter().map(|x| x.1 .1).sum::<i32>();
                if wins > 0 {
                    let mut v: Vec<f64> = drawn.iter().map(sum).collect();
                    rows[to].push(Row { driver: d, season, starts: of.iter().map(|x| x.1 .0).sum(), wins, average: [sum(&mean), percentile(&mut v, 10.0), percentile(&mut v, 90.0)] });
                }
            };
            row(0, None, &own);
            own.iter().for_each(|x| row(1, Some(years[x.0].season as i32), &[*x]));
        }
        let mut out = Rows::of(tx, "analysis.same_car", "output_id, driver_id, season, starts, wins, average, low, high, place")?;
        for list in &mut rows {
            let added = |r: &Row| f64::from(r.wins) - r.average[0];
            list.sort_by(|a, b| added(b).total_cmp(&added(a)).then(a.driver.cmp(b.driver)).then(a.season.cmp(&b.season)));
            for (i, r) in list.iter().enumerate() {
                out.add(&[&out_id, &r.driver, &r.season, &r.starts, &r.wins, &r.average[0], &r.average[1], &r.average[2], &(i as i32 + 1)])?;
            }
        }
        out.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_car_is_read_from_its_other_races() {
        // one race in which the first car was far quicker than in all the others
        let day = |good: f64| vec![(0..9).map(|e| (e, if e == 4 { good } else { 1.0 })).collect::<Vec<_>>(), (0..9).map(|e| (e, 2.0)).collect(), (0..9).map(|e| (e, 3.0)).collect()];
        let (plain, great) = (line(&day(1.0), 9), line(&day(-5.0), 9));
        let lead = |l: &[Vec<f64>], e: usize| l[1][e] - l[0][e];
        assert!((lead(&plain, 4) - 1.0).abs() < 1e-9);
        assert!((lead(&great, 4) - 1.0).abs() < 1e-9, "its own day does not count: {}", lead(&great, 4));
        assert!(lead(&great, 5) > lead(&great, 0), "the days around it do");
    }

    #[test]
    fn an_average_driver_wins_less_than_a_good_one_and_as_much_as_themself() {
        let race = [[0.0, 1.0], [1.0, 1.0], [2.0, 1.5]];
        let real = chances(&race.map(|x| x[0]), -1.5);
        let with = average(&race, -1.5);
        assert!(with[0] < real[0] && with[2] > real[2]);
        assert!((with[1] - real[1]).abs() < 1e-12, "the second is the average driver");
    }

    #[test]
    fn the_root_gives_the_covariance_back() {
        let cov = M::from_row_slice(2, 2, &[4.0, 1.0, 1.0, 9.0]);
        let r = root(cov.clone());
        assert!((&r * r.transpose() - cov).abs().max() < 1e-9);
    }
}
