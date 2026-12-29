//! The most dominant cars: for every finished season since 1950 its cars with the drivers taken out, how far ahead the best one was,
//! and the season Grand Prix by Grand Prix. One output as of the last finished season; a running season is not in it.
//!
//! Pace. [`crate::champion_pace`]: qualifying from 1950 (not 2003-2005: one lap with race fuel, in running order), the race from 1996
//! from lap times and before that from the finish.
//! A season whose cars cannot be freed of their drivers (as in [`crate::champions`]) uses that session as driven.
//!
//! Season. A car's figure in a session: the median of its Grand Prix figures ahead of the middle car's, divided by the usual gap
//! between two teammates of the three seasons before ([`speeds::usual`]), so that every year is on one scale; drawn towards the middle by
//! how unsure the session's cars are on average against how far apart cars usually are ([`crate::level::CARS_APART`]): the same part for
//! every car of it, so that the order stays the measured one. Sessions count the same. Only cars measured in every session used.
//!
//! How sure. Draws of the whole season ([`champions::measure`]): its Grands Prix with replacement, and every driver's skill moved by its
//! uncertainty, once for the season and in both sessions together, because a driver who is better than thought is so in every car and
//! session of the year ([`Shifts`]). Ranges are 80 % of the draws, the chance to be the best car the share of them it leads.
//!
//! Grand Prix by Grand Prix. The same distances of one weekend, not drawn towards the middle, each behind the weekend's best car; and
//! a line through the season ([`crate::rookies::line`]) for each car, behind the best line.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use anyhow::{Context, Result};
use nalgebra::SymmetricEigen;
use postgres::Transaction;

use crate::all_time::contests::{self, median, Contest, Upstream};
use crate::archive::Archive;
use crate::car_race::percentile;
use crate::champion_pace::{self, Pace};
use crate::champions::{self, output_ids, MIN_LINKED, MIN_SHARE};
use crate::history::reliability::Reliability;
use crate::history::results::EventTable;
use crate::level::skill::Weekend;
use crate::level::speeds::{self, Source, FULL, LAP_TIMES};
use crate::level::{CARS_APART, M, RACE_WORTH};
use crate::normals::Normals;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};

/// Cars nearest in lead whose races won are averaged.
const ALIKE: usize = 15;
/// Width of the line through a season, Grands Prix.
const WIDTH: f64 = 1.5;
const CALENDARS: [&str; 2] = ["reference/events.parquet", "external/jolpica/tables/races.parquet"];
const UP: [&str; 6] = ["pace.team_qualifying", "results.race", "pace.car_qualifying", "pace.race", "pace.car_race", "results.reliability"];

type Cars = BTreeMap<String, f64>;

/// One session of a season.
struct Part {
    race: bool,
    driven: bool,
    /// Per car: ahead of the middle one, the same in every draw, and % behind the quickest.
    ahead: Cars,
    draws: Vec<Cars>,
    pct: Cars,
}

/// `name`: the session's name in the draws' seed; `mates`: the usual gap between two teammates (%); `spread`: how far apart cars are, in
/// those gaps.
fn part(name: &str, season: i64, p: &Pace, mates: f64, spread: f64, shifts: &Shifts) -> Option<Part> {
    let n = p.team.len();
    let mut draw = 0;
    let car = champions::measure(&format!("dominant/{name}/car/{season}"), n, &p.car, &mut |_| {
        draw += 1;
        p.car_moved(&shifts.of(draw - 1, usize::from(name == "qualifying"), &p.sd))
    });
    let teams = p.team.iter().flat_map(|t| t.keys()).collect::<BTreeSet<_>>().into_iter().filter(|t| p.team.iter().filter(|e| e.contains_key(*t)).count() * 2 >= n).count();
    let linked = car.regular.iter().filter(|t| p.linked.iter().filter(|l| l.contains(*t)).count() * 2 >= n).count();
    let driven = linked < MIN_LINKED || (linked as f64) < MIN_SHARE * teams as f64 || car.regular.len() < 3;
    let m = if driven { champions::measure(&format!("dominant/{name}/team/{season}"), n, &p.team, &mut |_| p.team.clone()) } else { car };
    if m.regular.len() < 3 {
        return None;
    }
    let keep = |c: &Cars| -> Cars { c.iter().filter(|x| m.regular.contains(x.0)).map(|x| (x.0.clone(), *x.1)).collect() };
    let ahead = |c: &Cars| -> Cars {
        let mid = median(c.values().copied().collect());
        c.iter().map(|(t, v)| (t.clone(), (mid - v) / mates)).collect()
    };
    let pct = keep(&m.cars);
    let raw: Vec<Cars> = m.draws.iter().map(|d| ahead(&keep(d))).collect();
    // drawn to the middle by the cars' average variance in the draws against the usual spread of the cars
    let var = pct.keys().map(|t| {
        let v: Vec<f64> = raw.iter().filter_map(|d| d.get(t).copied()).collect();
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / v.len() as f64
    }).sum::<f64>() / pct.len() as f64;
    let sure = 1.0 / (1.0 + var / spread.powi(2));
    let drawn = |c: Cars| -> Cars { c.into_iter().map(|(t, v)| (t, sure * v)).collect() };
    Some(Part { race: name != "qualifying", driven, ahead: drawn(ahead(&pct)), draws: raw.into_iter().map(drawn).collect(), pct })
}

/// Per draw of a season how far every driver's skill is moved, in SDs of it: in both sessions, and together with those of the drivers it is
/// tied to through teammates.
#[derive(Default)]
struct Shifts {
    at: HashMap<String, usize>,
    /// Two rows a driver, race and one lap; one column a draw.
    by: M,
}

impl Shifts {
    /// How two drivers' errors hang together comes from the Grand Prix nearest the middle of the season that has both.
    fn new(season: i64, weekends: &[(Arc<Weekend>, BTreeSet<String>)]) -> Shifts {
        let at: HashMap<String, usize> = weekends.iter().flat_map(|w| w.1.iter().cloned()).collect::<BTreeSet<_>>().into_iter().zip(0..).collect();
        let n = 2 * at.len();
        let mut together = M::identity(n, n);
        let mut known: HashSet<(usize, usize)> = HashSet::new();
        let mut order: Vec<usize> = (0..weekends.len()).collect();
        order.sort_by_key(|i| (2 * i + 1).abs_diff(weekends.len()));
        for (w, names) in order.into_iter().map(|i| &weekends[i]) {
            let names: Vec<&str> = names.iter().map(String::as_str).collect();
            let r = w.together(&names);
            for (i, a) in names.iter().map(|d| at[*d]).enumerate() {
                for (j, b) in names.iter().map(|d| at[*d]).enumerate() {
                    if known.insert((a, b)) {
                        together.view_mut((2 * a, 2 * b), (2, 2)).copy_from(&r.view((2 * i, 2 * j), (2, 2)));
                    }
                }
            }
        }
        // put together from several weekends: tiny negative values are cut
        let eigen = SymmetricEigen::new((&together + together.transpose()) / 2.0);
        let mut root = eigen.eigenvectors;
        for (mut col, value) in root.column_iter_mut().zip(eigen.eigenvalues.iter()) {
            col *= value.max(0.0).sqrt();
        }
        let mut rng = Normals::new(&format!("dominant/skills/{season}"));
        Shifts { at, by: root * M::from_fn(n, champions::DRAWS, |_, _| rng.normal()) }
    }

    /// `kind`: 0 the race, 1 one lap; `sd`: every driver's uncertainty in it.
    fn of<'a>(&self, draw: usize, kind: usize, sd: &'a BTreeMap<String, f64>) -> HashMap<&'a str, f64> {
        sd.iter().filter_map(|(d, sd)| Some((d.as_str(), sd * self.by[(2 * self.at.get(d)? + kind, draw)]))).collect()
    }
}

/// The best other car's figure: the highest of the rest.
fn rest(cars: &Cars, best: &str) -> f64 {
    cars.iter().filter(|x| x.0 != best).map(|x| *x.1).fold(f64::NEG_INFINITY, f64::max)
}

struct Season {
    season: i64,
    races: usize,
    /// Cars, best first, ahead of the middle one.
    cars: Vec<(String, f64)>,
    lead: [f64; 3],
    middle: [f64; 3],
    p_best: f64,
    driven: bool,
    /// (race, lead in usual gaps, lead in %)
    sessions: Vec<(bool, f64, f64)>,
}

fn season(y: i64, races: usize, parts: &[Part]) -> Option<Season> {
    let teams: BTreeSet<&String> = parts.first()?.ahead.keys().filter(|t| parts.iter().all(|p| p.ahead.contains_key(*t))).collect();
    if teams.len() < 2 {
        return None;
    }
    let only = |c: &Cars| -> Cars { c.iter().filter(|x| teams.contains(x.0)).map(|x| (x.0.clone(), *x.1)).collect() };
    let mean = |of: &[&Cars]| -> Cars {
        teams.iter().filter_map(|t| {
            let v: Vec<f64> = of.iter().filter_map(|c| c.get(*t).copied()).collect();
            (!v.is_empty()).then(|| ((*t).clone(), v.iter().sum::<f64>() / v.len() as f64))
        }).collect()
    };
    let mut cars: Vec<(String, f64)> = mean(&parts.iter().map(|p| &p.ahead).collect::<Vec<_>>()).into_iter().collect();
    cars.sort_by(|a, b| b.1.total_cmp(&a.1));
    let best = cars[0].0.clone();
    let draws: Vec<Cars> = (0..parts[0].draws.len()).map(|i| mean(&parts.iter().map(|p| &p.draws[i]).collect::<Vec<_>>())).collect();
    let (mut leads, mut middles) = (vec![], vec![]);
    for d in &draws {
        if let Some(b) = d.get(&best) {
            leads.push(b - rest(d, &best));
            middles.push(*b);
        }
    }
    let p_best = leads.iter().filter(|l| **l > 0.0).count() as f64 / leads.len() as f64;
    let range = |v: &mut Vec<f64>, x: f64| [x, percentile(v, 10.0), percentile(v, 90.0)];
    Some(Season {
        season: y,
        races,
        lead: range(&mut leads, cars[0].1 - cars[1].1),
        middle: range(&mut middles, cars[0].1),
        p_best,
        driven: parts.iter().any(|p| p.driven),
        sessions: parts.iter().map(|p| {
            let (a, pct) = (only(&p.ahead), only(&p.pct));
            (p.race, a[&best] - rest(&a, &best), pct.iter().filter(|x| *x.0 != best).map(|x| *x.1).fold(f64::INFINITY, f64::min) - pct[&best])
        }).collect(),
        cars,
    })
}

/// Grand Prix by Grand Prix: (event, car) -> behind the best car, as measured and on the line. `sessions`: per event each car's distance
/// ahead of the middle one, one map per session; a weekend counts with every session measured in it.
fn by_race(events: &[String], sessions: &[HashMap<String, Cars>]) -> BTreeMap<(String, String), (Option<f64>, Option<f64>)> {
    let weekend: Vec<Cars> = events.iter().map(|e| {
        let there: Vec<&Cars> = sessions.iter().filter_map(|s| s.get(e)).collect();
        let Some(first) = there.first() else { return Cars::new() };
        first.keys().filter(|t| there.iter().all(|c| c.contains_key(*t))).map(|t| (t.clone(), there.iter().map(|c| c[t]).sum::<f64>() / there.len() as f64)).collect()
    }).collect();
    let mut points: BTreeMap<&String, Vec<(i32, f64)>> = BTreeMap::new();
    for (i, w) in weekend.iter().enumerate() {
        for (t, v) in w {
            points.entry(t).or_default().push((i as i32, *v));
        }
    }
    let lines: BTreeMap<&String, (i32, Vec<f64>)> = points.iter().filter(|p| p.1.len() >= 3).map(|(t, p)| {
        let (from, to) = (p[0].0, p[p.len() - 1].0);
        (*t, (from, crate::rookies::line(p, from, to, WIDTH)))
    }).collect();
    let mut out = BTreeMap::new();
    for (i, e) in events.iter().enumerate() {
        let best = weekend[i].values().copied().fold(f64::NEG_INFINITY, f64::max);
        let on = |t: &String| lines.get(t).and_then(|(from, l)| l.get(usize::try_from(i as i32 - from).ok()?).copied());
        let top = lines.keys().filter_map(|t| on(t)).fold(f64::NEG_INFINITY, f64::max);
        for t in points.keys() {
            let row = (weekend[i].get(*t).map(|v| best - v), on(t).map(|v| top - v));
            if row != (None, None) {
                out.insert((e.clone(), (*t).clone()), row);
            }
        }
    }
    out
}

/// The average share of races won by the [`ALIKE`] other cars with the closest lead.
fn alike(leads: &[(f64, f64)], i: usize) -> f64 {
    let mut o: Vec<(f64, f64)> = leads.iter().enumerate().filter(|(k, _)| *k != i).map(|(_, x)| ((x.0 - leads[i].0).abs(), x.1)).collect();
    o.sort_by(|a, b| a.0.total_cmp(&b.0));
    o.truncate(ALIKE);
    o.iter().map(|x| x.1).sum::<f64>() / o.len() as f64
}

pub struct DominantCars {
    up: crate::threads::Once<(Option<String>, Inputs)>,
}

impl DominantCars {
    pub fn new() -> Self {
        DominantCars { up: crate::threads::Once::new() }
    }

    /// The last race of the last finished season, and the outputs of the finished seasons this reads.
    fn upstream(&self, data: &DataVersions) -> Result<&(Option<String>, Inputs)> {
        self.up.get_or_make(|| {
            let calendar = crate::tables::calendars(&Archive::locate(Some(data.root()))?)?;
            let races: BTreeSet<String> = EventTable::race().targets(data)?.into_iter().map(|t| t.scope_key).filter(|e| !is_sealed(e)).collect();
            let last = calendar.iter().filter_map(|(y, c)| c.last().filter(|e| races.contains(*e)).map(|e| (*y, e.clone()))).max();
            let mut out = Inputs::new();
            let Some((year, event)) = last else { return Ok((None, out)) };
            let kinds: [Box<dyn Product>; 6] = [Box::new(crate::team_quali::TeamQualifyingPace::new()), Box::new(EventTable::race()),
                Box::new(crate::car_quali::CarQualifyingPace::new()), Box::new(crate::timing::race_pace::RacePaceRace::new()),
                Box::new(crate::car_race::CarRacePace::new()), Box::new(Reliability::new())];
            for (kind, p) in UP.iter().zip(&kinds) {
                anyhow::ensure!(*kind == p.kind(), "{kind} is not {}", p.kind());
                for t in p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key) && t.scope_key[..4].parse::<i64>().is_ok_and(|y| y <= year)) {
                    out.insert(format!("{kind}/{}", t.scope_key), fingerprint(kind, &t.inputs));
                }
            }
            out.extend(data.skills.inputs(data, year)?);
            Ok((Some(event), out))
        })?;
        Ok(self.up.get().unwrap())
    }
}

impl Default for DominantCars {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for DominantCars {
    fn kind(&self) -> &'static str {
        "cars.dominant"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let (last, inputs) = self.upstream(data)?;
        let Some(last) = last else { return Ok(vec![]) };
        let mut inputs = inputs.clone();
        for t in CALENDARS {
            inputs.insert(format!("table/{t}"), data.table(t)?);
        }
        Ok(vec![Target { scope_key: "all".into(), as_of_event: last.clone(), inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let year: i64 = target.as_of_event[..4].parse()?;
        let mut fps: HashMap<&str, BTreeMap<String, String>> = HashMap::new();
        for (key, fp) in &target.inputs {
            if let Some((k, scope)) = key.split_once('/').and_then(|(kind, scope)| Some((UP.iter().find(|k| **k == kind)?, scope))) {
                fps.entry(k).or_default().insert(scope.to_string(), fp.clone());
            }
        }
        let mut ids = |kind: &str| -> Result<Vec<i64>> {
            let mut v: Vec<i64> = output_ids(tx, kind, &fps.get(kind).cloned().unwrap_or_default())?.into_values().collect();
            v.sort_unstable();
            Ok(v)
        };
        let (team_q, results, car_q, race, car_race, reliability) = (ids(UP[0])?, ids(UP[1])?, ids(UP[2])?, ids(UP[3])?, ids(UP[4])?, ids(UP[5])?);

        // every Grand Prix's pace, per session and season
        let up = Upstream { results: results.clone(), qualifying: vec![], reliability: reliability.clone() };
        let contests: Vec<Contest> = contests::load(tx, &contests::Sheets::read(data.root())?, &up, &HashSet::new())?.into_iter().filter(|c| !c.sprint).collect();
        let mut qualifying = champion_pace::from_speeds(data, tx, Source::Lap, 1950, LAP_TIMES - 1)?;
        qualifying.extend(champion_pace::modern_qualifying(tx, &team_q, &car_q)?);
        let finish = champion_pace::from_speeds(data, tx, Source::Finish, 1950, LAP_TIMES - 1)?;
        let mut races = champion_pace::from_speeds(data, tx, Source::Laps, LAP_TIMES, FULL - 1)?;
        races.extend(champion_pace::modern_race(tx, &race, &car_race)?);
        let pace = [("qualifying", &qualifying, Source::Lap), ("finish", &finish, Source::Finish), ("race", &races, Source::Laps)];
        let years = data.skills.years(data, tx, year)?;

        let mut wins: HashMap<(i64, &str), i32> = HashMap::new();
        let mut held: BTreeMap<i64, Vec<String>> = BTreeMap::new();
        for c in &contests {
            held.entry(c.season).or_default().push(c.event.clone());
            for t in c.field.iter().filter(|x| x.position == 1).map(|x| x.team.as_str()).collect::<BTreeSet<_>>() {
                *wins.entry((c.season, t)).or_default() += 1;
            }
        }
        let mut names: HashMap<(i64, String), String> = HashMap::new();
        for r in tx.query("select event_key, constructor_id, coalesce(constructor_name, constructor_id) from analysis.event_results
                           where output_id = any($1) and session = 'race' and constructor_id is not null order by event_key", &[&results])? {
            names.insert((r.get::<_, String>(0)[..4].parse()?, r.get(1)), r.get(2));
        }
        let mut starts: HashMap<(i64, String), (i32, i32)> = HashMap::new();
        for r in tx.query("select season, constructor_id, count(*) filter (where outcome = 'broke'), count(*) from analysis.reliability
                           where output_id = any($1) and started group by 1, 2", &[&reliability])? {
            starts.insert((r.get::<_, i32>(0) as i64, r.get(1)), (r.get::<_, i64>(2) as i32, r.get::<_, i64>(3) as i32));
        }

        let mut seasons = vec![];
        let mut by = crate::rows::Rows::of(tx, "analysis.dominant_races", "output_id, season, event_key, session, team_id, behind, line")?;
        for (&y, events) in &held {
            let mut parts = vec![];
            // per session used: (race, per event each car ahead of the middle one)
            let mut weekends: Vec<(bool, HashMap<String, Cars>)> = vec![];
            let spread = CARS_APART / RACE_WORTH;
            // the skills before every Grand Prix used, of the drivers taken out there
            let mut taken: BTreeMap<&String, BTreeSet<String>> = BTreeMap::new();
            for p in pace.iter().filter_map(|x| x.1.get(&y)) {
                for (e, d) in p.events.iter().zip(&p.drivers) {
                    taken.entry(e).or_default().extend(d.values().flatten().cloned());
                }
            }
            let known = taken.into_iter().map(|(e, names)| Ok((data.skills.weekend(data, tx, e)?, names))).collect::<Result<Vec<_>>>()?;
            let shifts = Shifts::new(y, &known);
            for (name, of, source) in &pace {
                let Some(p) = of.get(&y).filter(|p| !p.team.is_empty() && !champions::weak(name, y)) else { continue };
                let mates = speeds::usual(&years, *source, y)?;
                let Some(x) = part(name, y, p, mates, spread, &shifts) else { continue };
                let (keys, cars) = if x.driven { (&p.team_events, &p.team) } else { (&p.events, &p.car) };
                weekends.push((x.race, keys.iter().zip(cars).map(|(e, c)| {
                    let c: Cars = c.iter().filter(|t| x.pct.contains_key(t.0)).map(|t| (t.0.clone(), *t.1)).collect();
                    let mid = median(c.values().copied().collect());
                    (e.clone(), c.into_iter().map(|(t, v)| (t, (mid - v) / mates)).collect())
                }).collect()));
                parts.push(x);
            }
            let Some(s) = season(y, events.len(), &parts) else { continue };
            let teams: HashSet<&String> = s.cars.iter().map(|c| &c.0).collect();
            for view in ["both", "qualifying", "race"] {
                // only the season's cars, so that a weekend's best car is always one of them
                let used: Vec<HashMap<String, Cars>> = weekends.iter().filter(|w| view == "both" || w.0 == (view == "race"))
                    .map(|w| w.1.iter().map(|(e, c)| (e.clone(), c.iter().filter(|x| teams.contains(x.0)).map(|x| (x.0.clone(), *x.1)).collect::<Cars>())).filter(|x| !x.1.is_empty()).collect())
                    .collect();
                for ((e, t), (behind, line)) in by_race(events, &used) {
                    by.add(&[&out_id, &(y as i32), &e, &view, &t, &behind, &line])?;
                }
            }
            seasons.push(s);
        }
        by.save(tx)?;

        let won = |s: &Season, t: &str| wins.get(&(s.season, t)).copied().unwrap_or(0);
        let leads: Vec<(f64, f64)> = seasons.iter().map(|s| (s.lead[0], won(s, &s.cars[0].0) as f64 / s.races as f64)).collect();
        let mut rows = crate::rows::Rows::of(tx, "analysis.dominant_seasons",
            "output_id, season, races, team_id, second_id, lead, lead_lo, lead_hi, middle, middle_lo, middle_hi, p_best, as_driven,
             qualifying_lead, qualifying_pct, race_lead, race_pct, alike_wins")?;
        let mut cars = crate::rows::Rows::of(tx, "analysis.dominant_cars", "output_id, season, team_id, team_name, place, behind, wins, breakdowns, starts")?;
        for (i, s) in seasons.iter().enumerate() {
            let y = s.season as i32;
            let of = |race: bool| s.sessions.iter().find(|x| x.0 == race);
            let (q, r) = (of(false), of(true));
            rows.add(&[&out_id, &y, &(s.races as i32), &s.cars[0].0, &s.cars[1].0, &s.lead[0], &s.lead[1], &s.lead[2], &s.middle[0], &s.middle[1], &s.middle[2],
                &s.p_best, &s.driven, &q.map(|x| x.1), &q.map(|x| x.2), &r.map(|x| x.1), &r.map(|x| x.2), &alike(&leads, i)])?;
            for (place, (t, v)) in s.cars.iter().enumerate() {
                let (broke, started) = starts.get(&(s.season, t.clone())).copied().unwrap_or_default();
                let name = names.get(&(s.season, t.clone())).with_context(|| format!("no name for {t} in {y}"))?;
                cars.add(&[&out_id, &y, t, name, &(place as i32 + 1), &(s.cars[0].1 - v), &won(s, t), &broke, &started])?;
            }
        }
        rows.save(tx)?;
        cars.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cars(v: &[(&str, f64)]) -> Cars {
        v.iter().map(|x| (x.0.to_string(), x.1)).collect()
    }

    fn part(race: bool, v: &[(&str, f64)]) -> Part {
        Part { race, driven: false, ahead: cars(v), draws: vec![cars(v); 10], pct: v.iter().map(|x| (x.0.to_string(), 2.0 - x.1)).collect() }
    }

    #[test]
    fn the_lead_is_the_average_of_the_sessions_and_needs_both() {
        let s = season(2020, 17, &[part(false, &[("a", 2.0), ("b", 0.0), ("c", -1.0), ("d", 5.0)]), part(true, &[("a", 1.0), ("b", 0.5), ("c", 0.0)])]).unwrap();
        assert_eq!(s.cars.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(), ["a", "b", "c"], "d has no race figure");
        assert!((s.lead[0] - 1.25).abs() < 1e-12 && (s.middle[0] - 1.5).abs() < 1e-12 && s.p_best == 1.0);
        assert_eq!(s.sessions, [(false, 2.0, 2.0), (true, 0.5, 0.5)]);
    }

    #[test]
    fn a_weekend_needs_every_session_measured_in_it() {
        let events: Vec<String> = (1..=4).map(|r| format!("2020-{r:02}")).collect();
        let q: HashMap<String, Cars> = events.iter().map(|e| (e.clone(), cars(&[("a", 1.0), ("b", 0.0), ("c", -1.0)]))).collect();
        let r: HashMap<String, Cars> = events[1..].iter().map(|e| (e.clone(), cars(&[("a", 0.0), ("b", 2.0)]))).collect();
        let x = by_race(&events, &[q, r]);
        let at = |e: usize, t: &str| x.get(&(events[e].clone(), t.to_string())).and_then(|v| v.0);
        assert_eq!((at(0, "a"), at(0, "b"), at(0, "c")), (Some(0.0), Some(1.0), Some(2.0)), "qualifying alone");
        assert_eq!((at(1, "a"), at(1, "b"), at(1, "c")), (Some(0.5), Some(0.0), None));
    }

    #[test]
    fn the_nearest_leads_leave_the_car_itself_out() {
        let l: Vec<(f64, f64)> = (0..40).map(|i| (i as f64, if i == 20 { 0.0 } else { 0.5 })).collect();
        assert!((alike(&l, 20) - 0.5).abs() < 1e-12);
    }
}
