//! Job `swap.season`: every driver of a season in every car of it, simulated [`DRAWS`](super::DRAWS) times, and every driver's own
//! season simulated the same way to compare with. One output per season since 2018 for which the prediction engine has written how its
//! races run.
//!
//! - The driver replaced is the car's lead: the one with the most measured races in it, then the most measured qualifyings. Of equal
//!   ones the driver who scored fewer points in the car, and of equal points the one with the worse finishes ([`fewest_points`]).
//! - A season takes minutes, and outputs further up change when nothing of the season did (a race of another season adds rows to the
//!   same files). So an output carries a hash of all it was made from, the simulation's code included, and the swaps of one with the
//!   same hash are copied: only those it does not have are simulated.
//!
//! A season's cars and drivers are swapped once the season is over and checked for the last time on 31 December: a running season is not
//! simulated (2026 is, it came before the rule).
//!
//! [`ask`] works out any other swap when somebody asks for it: another driver replaced, or a driver of another season. Those are
//! kept with the season's output and go with it.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use anyhow::{Context, Result};
use postgres::{Client, Transaction};

use super::inputs::{read_settings, settings_file, Guest, Settings};
use super::measured::{self, Measured};
use super::replay::{Replay, Swap};
use super::{replay, same_season, swapped, unswapped, Outcome, DRAWS};
use crate::pipeline::fingerprint::{fingerprint, sha256};
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};

pub const KIND: &str = "swap.season";
/// First season with measured race pace.
const FIRST: i64 = 2018;
/// From this season on a season is swapped only once its numbers are final. 2026 came before the rule.
const FIRST_CLOSED: i64 = 2027;
/// Swaps kept because somebody asked for them, the latest ones.
const KEPT: i64 = 2000;
/// A change of any of these makes every swap anew.
const CODE: [&str; 6] = [include_str!("measured.rs"), include_str!("mod.rs"), include_str!("random.rs"), include_str!("replay.rs"), include_str!("weekend.rs"),
    include_str!("../../../predictor/kernels/race/src/sim.rs")];

pub struct SeasonSwaps;

fn content(m: &Measured, settings: &str) -> Result<String> {
    let code: Vec<String> = CODE.iter().flat_map(|c| c.lines()).map(str::to_owned).collect();
    let made_from = serde_json::to_string(&(&m.season, &m.breakdowns, &m.penalties, DRAWS, super::SEED))?;
    Ok(sha256([code.join("\n"), made_from, settings.to_string()].join("\n").as_bytes()))
}

/// Every car and driver of the season, the fewest points in the car first, sprints included; of equal points the worse finishes in
/// Grands Prix first, as a championship is decided.
fn fewest_points(tx: &mut Transaction, inputs: &Inputs) -> Result<Vec<(String, String)>> {
    let mut ids: Vec<i64> = vec![];
    for kind in ["results.race", "results.sprint"] {
        let fps: BTreeMap<String, String> =
            inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
        ids.extend(crate::champions::output_ids(tx, kind, &fps)?.into_values());
    }
    Ok(tx.query("select constructor_id, driver_id from analysis.event_results
                 where output_id = any($1) and driver_id is not null and constructor_id is not null group by 1, 2
                 order by sum(coalesce(points, 0)), array_append(array_agg(position order by position) filter (where session = 'race' and position is not null), 99) desc, 2",
        &[&ids])?.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// The driver replaced in a car: (driver, measured races, measured qualifyings), the one with fewer points first.
fn lead<'a>(drivers: impl DoubleEndedIterator<Item = (&'a str, usize, usize)>) -> Option<&'a str> {
    drivers.rev().max_by_key(|d| (d.1, d.2)).map(|d| d.0)
}

/// Who can be simulated, and in which cars.
struct Field {
    /// Drivers with a race and a qualifying skill who started, and the car of most of their starts.
    drivers: Vec<(String, String)>,
    /// Every car and its lead.
    leads: Vec<(String, String)>,
}

impl Field {
    /// `points`: the cars and drivers of [`fewest_points`].
    fn of(m: &Measured, replay: &Replay, points: &[(String, String)]) -> Result<Field> {
        let mut raced = BTreeSet::new();
        for (measured, race) in replay.races() {
            raced.extend(replay.seats(measured, race)?.into_iter().map(|s| (s.original, s.team)));
        }
        let known = |d: &str| {
            let has = |p: &[super::inputs::Param]| p.iter().any(|p| p.season == Some(m.season.season) && p.driver == d);
            has(&m.season.params.race) && has(&m.season.params.qualifying)
        };
        let mut drivers: Vec<(String, String)> = vec![];
        // of equal numbers of starts the car driven first
        let mut starts: Vec<&(String, String, usize)> = m.starts.iter().filter(|(d, t, _)| known(d) && raced.contains(&(d.clone(), t.clone()))).collect();
        starts.sort_by_key(|s| std::cmp::Reverse(s.2));
        for (d, t, _) in starts {
            if !drivers.iter().any(|x| x.0 == *d) {
                drivers.push((d.clone(), t.clone()));
            }
        }
        let sessions = |d: &str, t: &str| {
            let seats = || m.season.races.iter().flat_map(|r| &r.seats).filter(move |s| s.driver == d && s.team == t);
            (seats().filter(|s| s.race.is_some()).count(), seats().filter(|s| s.qualifying.is_some()).count())
        };
        let mut teams: Vec<&String> = raced.iter().map(|x| &x.1).collect();
        teams.sort();
        teams.dedup();
        let leads = teams.into_iter().filter_map(|t| {
            let here = points.iter().filter(|(team, d)| team == t && raced.contains(&(d.clone(), t.clone())));
            let lead = lead(here.map(|(_, d)| {
                let (race, qualifying) = sessions(d, t);
                (d.as_str(), race, qualifying)
            }))?;
            known(lead).then(|| (t.clone(), lead.to_owned()))
        }).collect();
        Ok(Field { drivers, leads })
    }
}

/// One swap: the car, who was in it, who is put in it and from which season. The driver replaced by themself: their season as it was.
struct Key<'a> {
    car: &'a str,
    replaced: &'a str,
    driver: &'a str,
    year: i64,
}

impl Key<'_> {
    /// Of a driver of the same season.
    fn swap(&self) -> Swap {
        Swap { car: self.car.into(), replacing: self.replaced.into(), driver: self.driver.into(), year: None }
    }
}

/// The swaps by simulated season: two that are the same one stand together.
fn seasons(replay: &Replay, keys: &[Key]) -> Result<Vec<Vec<usize>>> {
    let mut out: Vec<Vec<usize>> = vec![];
    let mut taken = vec![false; keys.len()];
    for (i, k) in keys.iter().enumerate() {
        if std::mem::replace(&mut taken[i], true) {
            continue;
        }
        let mut one = vec![i];
        let back = keys.iter().enumerate().skip(i + 1).find(|(j, b)| !taken[*j] && b.driver == k.replaced && b.replaced == k.driver);
        if let Some((j, b)) = back {
            if same_season(replay, &k.swap(), &b.swap())? {
                taken[j] = true;
                one.push(j);
            }
        }
        out.push(one);
    }
    Ok(out)
}

fn save(tx: &mut Transaction, output: i64, season: i64, swaps: &[(Key, Outcome)], skills: Option<i64>, asked: bool) -> Result<()> {
    for (k, o) in swaps {
        let n = tx.execute(
            "insert into analysis.driver_swaps (output_id, season, team_id, replaced_id, driver_id, driver_season, skills_output, asked_at, races, average_finish, retired_rate,
                 place_probs, points_p10, points_p50, points_p90, title_probs)
             values ($1, $2, $3, $4, $5, $6, $7, case when $8 then now() end, $9, $10, $11, $12, $13, $14, $15, $16) on conflict do nothing",
            &[&output, &(season as i32), &k.car, &k.replaced, &k.driver, &(k.year as i32), &skills, &asked, &(o.races.len() as i32), &o.average_finish, &o.retired, &o.places,
                &o.points[0], &o.points[1], &o.points[2], &o.title])?;
        if n == 0 {
            continue; // somebody else was quicker
        }
        let mut rows = crate::rows::Rows::of(tx, "analysis.driver_swap_races",
            "output_id, team_id, replaced_id, driver_id, driver_season, event_key, place_probs, retired_prob, average_finish, points")?;
        for r in &o.races {
            rows.add(&[&output, &k.car, &k.replaced, &k.driver, &(k.year as i32), &r.event_key, &r.places, &r.retired, &r.average_finish, &r.points])?;
        }
        rows.save(tx)?;
    }
    Ok(())
}

/// Copies the swaps of the output `old` that are `wanted` or that somebody asked for. Returns the car, the driver replaced and the
/// driver of each.
fn copy(tx: &mut Transaction, old: i64, new: i64, wanted: &[Key]) -> Result<BTreeSet<(String, String, String)>> {
    let column = |f: fn(&Key) -> String| wanted.iter().map(f).collect::<Vec<_>>();
    let there = tx.query("insert into analysis.driver_swaps
            select $1, s.season, s.team_id, s.replaced_id, s.driver_id, s.driver_season, s.skills_output, case when w.car is null then s.asked_at end, s.races,
                   s.average_finish, s.retired_rate, s.place_probs, s.points_p10, s.points_p50, s.points_p90, s.title_probs
            from analysis.driver_swaps s left join unnest($3::text[], $4::text[], $5::text[]) w(car, replaced, driver)
                 on (w.car, w.replaced, w.driver) = (s.team_id, s.replaced_id, s.driver_id)
            where s.output_id = $2 and s.skills_output is null and (w.car is not null or s.asked_at is not null)
            returning team_id, replaced_id, driver_id",
        &[&new, &old, &column(|k| k.car.into()), &column(|k| k.replaced.into()), &column(|k| k.driver.into())])?;
    tx.execute("insert into analysis.driver_swap_races
            select $1, r.team_id, r.replaced_id, r.driver_id, r.driver_season, r.event_key, r.place_probs, r.retired_prob, r.average_finish, r.points
            from analysis.driver_swap_races r join analysis.driver_swaps s on s.output_id = $1
                 and (s.team_id, s.replaced_id, s.driver_id, s.driver_season) = (r.team_id, r.replaced_id, r.driver_id, r.driver_season)
            where r.output_id = $2", &[&new, &old])?;
    Ok(there.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect())
}

/// Whether the season is over and its numbers are final: its year-end check of the source data is recorded and covers its last race
/// (`record-sweep`).
fn is_final(season: i64) -> Result<bool> {
    Ok(crate::store::connect()?.query_one("select exists (select 1 from analysis.data_sweeps where kind = 'year_end' and season = $1
        and through_event >= (select max(event_key) from analysis.event_results_current where season = $1 and session = 'race'))", &[&(season as i32)])?.get(0))
}

/// Simulates on one thread; several of these work at the same time.
fn alone<T: Send>(f: impl FnOnce() -> Result<T> + Send) -> Result<T> {
    rayon::ThreadPoolBuilder::new().num_threads(1).build()?.install(f)
}

impl Product for SeasonSwaps {
    fn kind(&self) -> &'static str {
        KIND
    }

    fn stage(&self) -> Stage {
        Stage::Card
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let upstream: [Box<dyn Product>; 9] = [Box::new(crate::history::results::EventTable::race()), Box::new(crate::history::results::EventTable::sprint()),
            Box::new(crate::history::reliability::Reliability::new()), Box::new(crate::timing::race_events::RaceEvents::new()), Box::new(crate::timing::grid_penalties::GridPenalties),
            Box::new(crate::timing::race_pace::RacePaceRace::new()), Box::new(crate::car_quali::CarQualifyingPace::new()),
            Box::new(crate::teammates::qualifying::TeammatesQualifying::new()), Box::new(crate::season_skills::SeasonSkills::new())];
        let mut all: Vec<(String, String, String, String)> = vec![]; // season or "all", input name, its fingerprint, latest event
        for p in &upstream {
            for t in p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)) {
                let season = t.scope_key.split('-').next().unwrap_or_default().to_string();
                all.push((season, format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs), t.as_of_event));
            }
        }
        let mut out = vec![];
        for season in FIRST.. {
            let skills = format!("skills.season_end/{season}");
            let Some(as_of_event) = all.iter().find(|a| a.1 == skills).map(|a| a.3.clone()) else { break };
            if season >= FIRST_CLOSED && !is_final(season)? {
                break;
            }
            let settings = settings_file(season);
            if !data.root().join(&settings).is_file() {
                continue;
            }
            let name = season.to_string();
            let mut inputs: Inputs = all.iter().filter(|a| a.0 == name || a.0 == "all").map(|a| (a.1.clone(), a.2.clone())).collect();
            inputs.insert(settings.clone(), data.table(&settings)?);
            out.push(Target { scope_key: name, as_of_event, inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let settings = read_settings(data.root(), season)?;
        let m = measured::read(tx, &target.inputs, season)?;
        let content = content(&m, &data.table(&settings_file(season))?)?;
        tx.execute("insert into analysis.driver_swap_seasons (output_id, season, as_of_event, draws, content) values ($1, $2, $3, $4, $5)",
            &[&out_id, &(season as i32), &target.as_of_event, &(DRAWS as i32), &content])?;
        let replay = replay(&m, &settings, None)?;
        let field = Field::of(&m, &replay, &fewest_points(tx, &target.inputs)?)?;
        let mut todo: Vec<Key> = field.drivers.iter().map(|(d, car)| Key { car, replaced: d, driver: d, year: season }).collect();
        for (d, own) in &field.drivers {
            todo.extend(field.leads.iter().filter(|(car, lead)| car != own && lead != d).map(|(car, lead)| Key { car, replaced: lead, driver: d, year: season }));
        }
        if let Some(r) = tx.query_opt("select output_id from analysis.driver_swap_seasons_current where season = $1 and content = $2", &[&(season as i32), &content])? {
            let there = copy(tx, r.get(0), out_id, &todo)?;
            todo.retain(|k| !there.contains(&(k.car.into(), k.replaced.into(), k.driver.into())));
        }
        if todo.is_empty() {
            return Ok(());
        }
        let seasons = seasons(&replay, &todo)?;
        let outcomes = crate::threads::in_parallel(&seasons, |one| {
            let k = &todo[one[0]];
            alone(|| if k.replaced == k.driver {
                Ok(vec![unswapped(&replay, k.driver, DRAWS)?])
            } else {
                swapped(&replay, &one.iter().map(|&i| todo[i].swap()).collect::<Vec<_>>(), DRAWS)
            }).with_context(|| format!("{season}: {} for {} in {}", k.driver, k.replaced, k.car))
        })?;
        println!("  {KIND}: {season}, {} drivers, {} cars, {} swaps, {} seasons simulated {DRAWS} times", field.drivers.len(), field.leads.len(), todo.len(), seasons.len());
        let mut found: Vec<(usize, Outcome)> = seasons.into_iter().flatten().zip(outcomes.into_iter().flatten()).collect();
        found.sort_by_key(|x| x.0);
        save(tx, out_id, season, &todo.into_iter().zip(found.into_iter().map(|x| x.1)).collect::<Vec<_>>(), None, false)
    }
}

/// A swap somebody asked for; `replacing` none: a driver of another season in every car, in the place of its lead.
pub struct Asked<'a> {
    pub season: i64,
    pub car: Option<&'a str>,
    pub replacing: Option<&'a str>,
    pub driver: &'a str,
    pub from: i64,
}

/// Works the swap out and keeps it, unless it is there already. Returns how many were simulated.
pub fn ask(client: &mut Client, root: &Path, a: &Asked) -> Result<usize> {
    let mut tx = client.build_transaction().read_only(true).isolation_level(postgres::IsolationLevel::RepeatableRead).start()?;
    let r = tx.query_opt("select o.id, o.inputs from analysis.outputs o where o.current and o.kind = $1 and o.scope_key = $2", &[&KIND, &a.season.to_string()])?
        .with_context(|| format!("the races of {} are not simulated", a.season))?;
    let (output, inputs): (i64, Inputs) = (r.get(0), serde_json::from_value(r.get(1))?);
    let m = measured::read(&mut tx, &inputs, a.season)?;
    let points = fewest_points(&mut tx, &inputs)?;
    let settings: Settings = read_settings(root, a.season)?;
    let guest: Option<(Guest, i64)> = if a.from == a.season { None } else { Some(measured::guest(&mut tx, root, a.season, a.driver, a.from)?) };
    let here: Vec<(String, String)> = tx.query("select team_id, replaced_id from analysis.driver_swaps where output_id = $1 and driver_id = $2 and driver_season = $3",
        &[&output, &a.driver, &(a.from as i32)])?.iter().map(|r| (r.get(0), r.get(1))).collect();
    tx.commit()?;
    let replay = replay(&m, &settings, guest.as_ref().map(|g| &g.0))?;
    let seats: Vec<(String, String)> = match (a.car, a.replacing) {
        (Some(car), Some(d)) => vec![(car.into(), d.into())],
        _ => Field::of(&m, &replay, &points)?.leads,
    };
    let pool = rayon::ThreadPoolBuilder::new().num_threads(crate::threads::count()).build()?;
    let mut made = 0;
    for (car, replaced) in seats.iter().filter(|s| !here.contains(s)) {
        let swap = Swap { car: car.clone(), replacing: replaced.clone(), driver: a.driver.into(), year: guest.as_ref().map(|_| a.from) };
        let o = pool.install(|| swapped(&replay, &[swap], DRAWS))?.remove(0);
        let mut tx = client.transaction()?;
        save(&mut tx, output, a.season, &[(Key { car, replaced, driver: a.driver, year: a.from }, o)], guest.as_ref().map(|g| g.1), true)?;
        tx.execute("delete from analysis.driver_swaps where asked_at < (select asked_at from analysis.driver_swaps where asked_at is not null order by asked_at desc offset $1 limit 1)", &[&KEPT])?;
        tx.commit()?;
        made += 1;
    }
    Ok(made)
}

#[cfg(test)]
mod tests {
    use super::lead;

    #[test]
    fn of_two_equally_measured_the_one_with_fewer_points_is_replaced() {
        assert_eq!(lead([("sainz", 20, 20), ("albon", 20, 20)].into_iter()), Some("sainz"));
        assert_eq!(lead([("sainz", 20, 20), ("albon", 20, 21)].into_iter()), Some("albon"));
        assert_eq!(lead([("sainz", 20, 20), ("albon", 21, 18)].into_iter()), Some("albon"));
    }
}
