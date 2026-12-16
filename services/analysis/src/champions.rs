//! Champions and their cars: every season's cars in qualifying (from 1950) and in the race (from 1996), each on two bases - car
//! only (the drivers taken out) and team pace (as driven) - how close the field was, each title and its runner-up, and every
//! driver's seasons and counting figures. One output as of the latest race. The pace of every Grand Prix comes from
//! [`crate::champion_pace`]: one rule for every season, skills as known before each weekend.
//!
//! Season. A car's figure is the median of its Grand Prix figures, rebased on the quickest regular car (measured in at least
//! half of the season's Grand Prix; only regular cars are ranked; cars within 0.005 % share a rank). The field: the 2nd, 3rd,
//! middle (median) and last regular car. Ranges: 80 % of 1,000 draws per season (the Grand Prix resampled with replacement;
//! car only also each driver's skill moved once for the season by its uncertainty). A season has no car-only figures when too
//! few of its regular cars ([`MIN_SHARE`], [`MIN_LINKED`]) have drivers linked to the other teams' through earlier teammates in
//! at least half of its Grand Prix: 1950-1953, and 1996-1997, where the site's chain starts again; the reason is stored.
//!
//! Drivers. Main car of a season: the constructor of most of their starts (ties: the later one). Championship place and points:
//! the standings after the season's last race; titles and runner-up places as the statistics credit them (at the finale).
//! Counting figures from the event statistics, over four spans: the whole career, the first 12 seasons, title seasons, the
//! other seasons; front row = grid 1 or 2; the best 50 consecutive starts in the span (most wins, then most podiums, then the
//! earliest).

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::Result;
use postgres::Transaction;

use crate::archive::Archive;
use crate::car_race::percentile;
use crate::champion_pace::{self, Pace, EARLY};
use crate::normals::Normals;
use crate::pipeline::fingerprint::{fingerprint, sha256, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills::{self, GapRow, STARTED};
use crate::teammates::race_history;
use crate::title_odds;

pub const DRAWS: usize = 1000;
/// Cars this close (%) share a rank.
pub const LEVEL: f64 = 0.005;
pub const SPANS: [&str; 4] = ["career", "first12", "titles", "other"];
/// Car pace (driver taken out) and team pace (the team's quickest lap as driven).
pub const BASES: [&str; 2] = ["car", "team"];
/// Qualifying from 1950, the race from 1996.
pub const SESSIONS: [&str; 2] = ["qualifying", "race"];
/// Every (session, basis).
pub const VIEWS: [View; 4] = [(SESSIONS[0], BASES[0]), (SESSIONS[0], BASES[1]), (SESSIONS[1], BASES[0]), (SESSIONS[1], BASES[1])];
pub type View = (&'static str, &'static str);
/// Before a season's car-only figures are stored, at least this share of its regular teams, and at least [`MIN_LINKED`] of them,
/// need a regular car whose drivers are linked to the other teams' through earlier teammates.
pub const MIN_SHARE: f64 = 2.0 / 3.0;
pub const MIN_LINKED: usize = 3;

/// 2003-2005 qualifying: one lap, run in championship order.
pub fn weak(session: &str, season: i64) -> bool {
    session == "qualifying" && (2003..=2005).contains(&season)
}

fn median(v: &mut [f64]) -> f64 {
    crate::pace::median(v)
}

/// Season figures of the cars from per-event figures, over the given event indices: team -> median, rebased on the quickest
/// regular car.
fn season_cars(cars: &[BTreeMap<String, f64>], pick: &[usize], regular: &BTreeSet<String>) -> BTreeMap<String, f64> {
    let mut by: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for &i in pick {
        for (t, v) in &cars[i] {
            by.entry(t).or_default().push(*v);
        }
    }
    let med: BTreeMap<String, f64> = by.into_iter().map(|(t, mut v)| (t.to_string(), median(&mut v))).collect();
    let base = med.iter().filter(|(t, _)| regular.contains(*t)).map(|(_, v)| *v).fold(f64::INFINITY, f64::min);
    if !base.is_finite() {
        return BTreeMap::new();
    }
    med.into_iter().map(|(t, v)| (t, v - base)).collect()
}

/// Rank among the regular cars (shared within [`LEVEL`]) and the gap to the quickest other regular car.
pub fn rank(cars: &BTreeMap<String, f64>, regular: &BTreeSet<String>, team: &str) -> Option<(i32, i32, f64)> {
    let me = *cars.get(team)?;
    if !regular.contains(team) {
        return None;
    }
    let others: Vec<f64> = cars.iter().filter(|(t, _)| regular.contains(*t) && t.as_str() != team).map(|(_, v)| *v).collect();
    let of = others.len() as i32 + 1;
    let r = 1 + others.iter().filter(|v| **v < me - LEVEL).count() as i32;
    let next = others.iter().copied().fold(f64::INFINITY, f64::min);
    Some((r, of, if next.is_finite() { me - next } else { 0.0 }))
}

/// The field of a season: 2nd, 3rd, middle and last regular car.
pub fn field(cars: &BTreeMap<String, f64>, regular: &BTreeSet<String>) -> Option<[Option<f64>; 4]> {
    let mut v: Vec<f64> = cars.iter().filter(|(t, _)| regular.contains(*t)).map(|(_, v)| *v).collect();
    if v.is_empty() {
        return None;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let last = *v.last().unwrap();
    let (second, third) = (v.get(1).copied(), v.get(2).copied());
    let middle = median(&mut v.clone());
    Some([second, third, Some(middle), Some(last)])
}

/// A season's 2nd, 3rd, middle and last car: the gaps and their draws.
type FieldRow<'a> = ((View, i64), [Option<f64>; 4], &'a [Vec<f64>; 4]);

/// Per view, every season's place by the middle and by the last car's gap (1 = the closest), each with its 80 % range over the
/// draws (the seasons' draws are independent, so the i-th draws of all seasons are one joint draw).
fn season_places(rows: &[FieldRow]) -> BTreeMap<(View, i64), [[Option<i32>; 3]; 2]> {
    let mut out: BTreeMap<(View, i64), [[Option<i32>; 3]; 2]> = BTreeMap::new();
    for view in VIEWS {
        for (k, f) in [2usize, 3].into_iter().enumerate() {
            let of: Vec<&FieldRow> = rows.iter().filter(|r| r.0 .0 == view && r.1[f].is_some() && r.2[f].len() == DRAWS).collect();
            for x in &of {
                let place = |v: &dyn Fn(&FieldRow) -> f64| 1 + of.iter().filter(|o| v(o) < v(x)).count() as i32;
                let mut d: Vec<f64> = (0..DRAWS).map(|i| place(&|o| o.2[f][i]) as f64).collect();
                out.entry(x.0).or_default()[k] =
                    [Some(place(&|o| o.1[f].unwrap())), Some(percentile(&mut d, 10.0).round() as i32), Some(percentile(&mut d, 90.0).round() as i32)];
            }
        }
    }
    out
}

/// A season's cars measured on one basis.
pub struct Measured {
    pub cars: BTreeMap<String, f64>,
    pub regular: BTreeSet<String>,
    pub present: BTreeMap<String, usize>,
    pub draws: Vec<BTreeMap<String, f64>>,
    pub n: usize,
}

/// Season figures from per-event figures (point), with [`DRAWS`] draws: each draw's events from `draw`, resampled with
/// replacement. `total`: the season's Grand Prix (a regular car has a figure in at least half of them).
pub fn measure(seed: &str, total: usize, point: &[BTreeMap<String, f64>], draw: &mut dyn FnMut(&mut Normals) -> Vec<BTreeMap<String, f64>>) -> Measured {
    let n = point.len();
    let mut present: BTreeMap<String, usize> = BTreeMap::new();
    for ev in point {
        for t in ev.keys() {
            *present.entry(t.clone()).or_default() += 1;
        }
    }
    let regular: BTreeSet<String> = present.iter().filter(|(_, c)| **c * 2 >= total).map(|(t, _)| t.clone()).collect();
    let all: Vec<usize> = (0..n).collect();
    let cars = season_cars(point, &all, &regular);
    let mut rng = Normals::new(seed);
    let mut draws = Vec::with_capacity(DRAWS);
    if n > 0 {
        for _ in 0..DRAWS {
            let ev = draw(&mut rng);
            let pick: Vec<usize> = (0..n).map(|_| rng.below(n)).collect();
            draws.push(season_cars(&ev, &pick, &regular));
        }
    }
    Measured { cars, regular, present, draws, n }
}

/// One driver's start at a Grand Prix, from the event statistics.
#[derive(Debug, Clone, Default)]
pub struct Start {
    pub event: String,
    pub win: bool,
    pub podium: bool,
    pub pole: bool,
    pub fastest: bool,
    pub retired: bool,
    pub grid: Option<i32>,
}

/// Counting figures over a span's starts, with the best 50 consecutive starts.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Counts {
    pub starts: i32,
    pub wins: i32,
    pub podiums: i32,
    pub fastest: i32,
    pub retired: i32,
    pub poles: i32,
    pub pole_wins: i32,
    pub front: i32,
    pub front_wins: i32,
    /// Started 2nd, and won from there.
    pub second: i32,
    pub second_wins: i32,
    pub back: i32,
    pub back_wins: i32,
    pub best50: Option<Run>,
}

/// Consecutive starts: their events in order, how each ended (`won`, `podium` or `neither`) and whether it was from pole.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Run {
    pub wins: i32,
    pub podiums: i32,
    pub poles: i32,
    pub events: Vec<String>,
    pub results: Vec<&'static str>,
    pub on_pole: Vec<bool>,
}

pub fn counts(starts: &[&Start]) -> Counts {
    let mut c = Counts::default();
    for s in starts {
        let front = s.grid.is_some_and(|g| (1..=2).contains(&g));
        c.starts += 1;
        c.wins += s.win as i32;
        c.podiums += s.podium as i32;
        c.fastest += s.fastest as i32;
        c.retired += s.retired as i32;
        c.poles += s.pole as i32;
        c.pole_wins += (s.pole && s.win) as i32;
        c.front += front as i32;
        c.front_wins += (front && s.win) as i32;
        c.second += (s.grid == Some(2)) as i32;
        c.second_wins += (s.grid == Some(2) && s.win) as i32;
        c.back += !front as i32;
        c.back_wins += (!front && s.win) as i32;
    }
    if starts.len() >= 50 {
        let mut best: Option<(i32, i32, usize)> = None;
        for i in 0..=starts.len() - 50 {
            let w = &starts[i..i + 50];
            let key = (w.iter().filter(|s| s.win).count() as i32, w.iter().filter(|s| s.podium).count() as i32);
            if best.is_none_or(|b| key > (b.0, b.1)) {
                best = Some((key.0, key.1, i));
            }
        }
        let (wins, podiums, i) = best.unwrap();
        let w = &starts[i..i + 50];
        c.best50 = Some(Run {
            wins,
            podiums,
            poles: w.iter().filter(|s| s.pole).count() as i32,
            events: w.iter().map(|s| s.event.clone()).collect(),
            results: w.iter().map(|s| if s.win { "won" } else if s.podium { "podium" } else { "neither" }).collect(),
            on_pole: w.iter().map(|s| s.pole).collect(),
        });
    }
    c
}

/// Event -> output id of the outputs with exactly these fingerprints.
pub fn output_ids(tx: &mut Transaction, kind: &str, fps: &BTreeMap<String, String>) -> Result<HashMap<String, i64>> {
    let (scopes, prints): (Vec<String>, Vec<String>) = fps.iter().map(|(s, f)| (s.clone(), f.clone())).unzip();
    let mut out = HashMap::new();
    for r in tx.query(
        "select distinct on (o.scope_key) o.scope_key, o.id from analysis.outputs o join unnest($2::text[], $3::text[]) as t(s, f)
         on o.scope_key = t.s and o.fingerprint = t.f where o.kind = $1 order by o.scope_key, o.id desc",
        &[&kind, &scopes, &prints],
    )? {
        out.insert(r.get(0), r.get(1));
    }
    anyhow::ensure!(out.len() == fps.len(), "{kind}: {} of {} outputs with the declared fingerprints", out.len(), fps.len());
    Ok(out)
}

const UP: [&str; 9] = ["pace.team_qualifying", "teammates.unified", "results.race", "stats.event", "standings.event", "pace.car_qualifying", "pace.race",
    "pace.car_race", "skills.full"];

pub struct Champions {
    up: OnceCell<Vec<BTreeMap<String, String>>>,
}

impl Champions {
    pub fn new() -> Self {
        Champions { up: OnceCell::new() }
    }

    fn upstream(&self, data: &DataVersions) -> Result<&Vec<BTreeMap<String, String>>> {
        if self.up.get().is_none() {
            let fp = |p: &dyn Product| -> Result<BTreeMap<String, String>> {
                Ok(p.targets(data)?
                    .into_iter()
                    .filter(|t| !is_sealed(&t.scope_key))
                    .map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs)))
                    .collect())
            };
            let v = vec![
                fp(&crate::team_quali::TeamQualifyingPace::new())?,
                fp(&crate::teammates::unified::TeammatesUnified::new())?,
                fp(&crate::history::results::EventTable::race())?,
                fp(&crate::history::stats::Stats::new())?,
                fp(&crate::history::standings::Standings::new())?,
                fp(&crate::car_quali::CarQualifyingPace::new())?,
                fp(&crate::timing::race_pace::RacePaceRace::new())?,
                fp(&crate::car_race::CarRacePace::new())?,
                fp(&crate::full_skills::FullSkills::new())?,
            ];
            let _ = self.up.set(v);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for Champions {
    fn default() -> Self {
        Self::new()
    }
}

/// Each season's last event among the given event keys.
fn last_events<'a>(events: impl Iterator<Item = &'a String>) -> BTreeMap<i64, String> {
    let mut out: BTreeMap<i64, String> = BTreeMap::new();
    for e in events {
        let y: i64 = e[..4].parse().unwrap_or(0);
        let slot = out.entry(y).or_default();
        if e > slot {
            *slot = e.clone();
        }
    }
    out
}

impl Product for Champions {
    fn kind(&self) -> &'static str {
        "champions.cars"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 3: qualifying 1950-1995 on skills known before each weekend (no hindsight); race pace from 1996; constructors' titles
        // 4: the chance of each title with an average driver in the champion's place; the quickest other car; the teams
        // 5: each season's place among all seasons by the middle and the last car
        // 6: the best run of 50 starts race by race
        6
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let up = self.upstream(data)?;
        let Some(latest) = up[2].keys().max().cloned() else { return Ok(vec![]) };
        let mut inputs = Inputs::new();
        let finals = last_events(up[2].keys());
        for (kind, fps) in UP.iter().zip(up) {
            for (scope, fp) in fps {
                // the standings after each season's last race only
                if *kind == "standings.event" && !finals.values().any(|e| e == scope) {
                    continue;
                }
                inputs.insert(format!("{kind}/{scope}"), fp.clone());
            }
        }
        inputs.insert(format!("table/{EARLY}"), data.table(EARLY)?);
        for t in race_history::INPUT_TABLES {
            inputs.insert(format!("table/{t}"), data.table(t)?);
        }
        let archive = Archive::locate(Some(data.root()))?;
        let conditions = crate::teammates::qualifying::history_dir(&archive).join(race_history::CONDITIONS);
        inputs.insert(format!("f1data/history/{}", race_history::CONDITIONS), sha256(&std::fs::read(conditions)?));
        inputs.insert("calibration/skills".into(), crate::calibration::skills_identity());
        inputs.insert("calibration/race-history-m2".into(), crate::calibration::identity(crate::calibration::RACE_HISTORY_M2));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let latest = target.as_of_event.clone();
        let latest_season: i64 = latest[..4].parse()?;
        let mut fps: HashMap<&str, BTreeMap<String, String>> = HashMap::new();
        for (key, fp) in &target.inputs {
            if let Some((kind, scope)) = key.split_once('/') {
                if let Some(k) = UP.iter().find(|k| **k == kind) {
                    fps.entry(k).or_default().insert(scope.to_string(), fp.clone());
                }
            }
        }
        let ids = |tx: &mut Transaction, k: &str| -> Result<HashMap<String, i64>> { output_ids(tx, k, &fps.get(k).cloned().unwrap_or_default()) };
        let (tq, uni, results, stats, standings, car, race, car_race, full) = (ids(tx, UP[0])?, ids(tx, UP[1])?, ids(tx, UP[2])?, ids(tx, UP[3])?,
            ids(tx, UP[4])?, ids(tx, UP[5])?, ids(tx, UP[6])?, ids(tx, UP[7])?, ids(tx, UP[8])?);
        let list = |m: &HashMap<String, i64>| -> Vec<i64> { m.values().copied().collect() };

        // every Grand Prix's pace, per session and season
        let archive = Archive::locate(Some(data.root()))?;
        let result_fps: HashMap<String, String> = fps[UP[2]].iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        let exp = skills::experience_through(tx, &result_fps, latest_season)?;
        let mut laps = champion_pace::early_laps(data.root())?;
        laps.retain(|l| l.season < 1996);
        let mut qualifying = champion_pace::early_qualifying(&laps, &exp)?;
        qualifying.extend(champion_pace::modern_qualifying(tx, &list(&tq), &list(&car))?);
        let mut rows: Vec<GapRow> = tx
            .query(&format!("select {} from analysis.teammate_gaps where output_id = any($1) and {} and season < 2018 order by {}",
                            skills::GAP_COLUMNS, skills::GAP_FILTER, skills::GAP_ORDER), &[&list(&uni)])?
            .iter()
            .map(GapRow::from_row)
            .collect();
        exp.apply(&mut rows);
        let mut races = champion_pace::history_race(&archive, &rows, &skills::weekend_starts(&archive)?, &exp)?;
        races.extend(champion_pace::modern_race(tx, &list(&race), &list(&car_race))?);
        let pace: [(&'static str, BTreeMap<i64, Pace>); 2] = [(SESSIONS[0], qualifying), (SESSIONS[1], races)];

        // per view and season: the cars' figures, with draws
        let mut car_rows: BTreeMap<(View, i64, String), CarRow> = BTreeMap::new();
        let mut field_rows: BTreeMap<(View, i64), ([Option<f64>; 4], [Vec<f64>; 4], usize, usize)> = BTreeMap::new();
        let mut draws_by: BTreeMap<(View, i64), Vec<BTreeMap<String, f64>>> = BTreeMap::new();
        let mut measured: Vec<(View, i64, Measured)> = Vec::new();
        let mut unmeasured: Vec<(View, i64, String)> = Vec::new();
        for (session, seasons) in &pace {
            for (&season, p) in seasons {
                let n = p.team.len();
                let team = measure(&format!("champions/{session}/team/{season}"), n, &p.team, &mut |_| p.team.clone());
                let cars = measure(&format!("champions/{session}/car/{season}"), n, &p.car, &mut |rng| p.car_draw(rng));
                // the regular cars whose drivers are linked to the other teams' in at least half of the season's Grand Prix
                let linked = cars.regular.iter().filter(|t| p.linked.iter().filter(|l| l.contains(*t)).count() * 2 >= n).count();
                if (linked as f64) < MIN_SHARE * team.regular.len() as f64 || linked < MIN_LINKED {
                    unmeasured.push(((session, BASES[0]), season, format!(
                        "Only {linked} of the {} regular cars had drivers linked to the other teams through earlier teammates, so the drivers cannot be taken out.",
                        team.regular.len())));
                } else {
                    measured.push(((session, BASES[0]), season, cars));
                }
                measured.push(((session, BASES[1]), season, team));
            }
        }
        for (view, season, m) in measured {
            let Measured { cars, regular, present, draws, n } = m;
            if let Some(f) = field(&cars, &regular) {
                let mut dv: [Vec<f64>; 4] = Default::default();
                for d in &draws {
                    if let Some(g) = field(d, &regular) {
                        for k in 0..4 {
                            if let Some(x) = g[k] {
                                dv[k].push(x);
                            }
                        }
                    }
                }
                field_rows.insert((view, season), (f, dv, n, regular.len()));
            }
            for (team, &gap) in &cars {
                let mut gaps: Vec<f64> = draws.iter().filter_map(|d| d.get(team).copied()).collect();
                let r = rank(&cars, &regular, team);
                let (mut ranks, mut nexts, mut first) = (Vec::new(), Vec::new(), 0usize);
                for d in &draws {
                    if let Some((rk, _, nx)) = rank(d, &regular, team) {
                        ranks.push(rk as f64);
                        nexts.push(nx);
                        first += (rk == 1) as usize;
                    }
                }
                let lohi = |v: &mut Vec<f64>| -> (f64, f64) { if v.is_empty() { (f64::NAN, f64::NAN) } else { (percentile(v, 10.0), percentile(v, 90.0)) } };
                let (glo, ghi) = lohi(&mut gaps);
                let (rlo, rhi) = lohi(&mut ranks);
                let (nlo, nhi) = lohi(&mut nexts);
                car_rows.insert((view, season, team.clone()), CarRow {
                    events: present.get(team).copied().unwrap_or(0) as i32,
                    regular: regular.contains(team),
                    gap, glo, ghi,
                    rank: r.map(|x| (x.0, rlo.round() as i32, rhi.round() as i32, x.1, first as f64 / DRAWS as f64, x.2, nlo, nhi)),
                });
            }
            draws_by.insert((view, season), draws);
        }

        // drivers: names, main teams, team names
        let res_ids: Vec<i64> = results.values().copied().collect();
        let mut names: HashMap<String, String> = HashMap::new();
        let mut team_names: HashMap<(i64, String), String> = HashMap::new();
        let mut team_starts: BTreeMap<(String, i64), BTreeMap<String, (i32, String)>> = BTreeMap::new();
        for r in tx.query(&format!("select event_key, driver_id, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''), constructor_id,
                                    coalesce(constructor_name, constructor_id) from analysis.event_results where output_id = any($1) and session = 'race' and {STARTED}
                                    order by event_key"), &[&res_ids])? {
            let (event, driver, team): (String, String, Option<String>) = (r.get(0), r.get(1), r.get(4));
            if is_sealed(&event) {
                continue;
            }
            let season: i64 = event[..4].parse()?;
            names.insert(driver.clone(), format!("{} {}", r.get::<_, String>(2), r.get::<_, String>(3)).trim().to_string());
            let Some(team) = team else { continue };
            team_names.insert((season, team.clone()), r.get(5));
            let e = team_starts.entry((driver, season)).or_default().entry(team).or_default();
            e.0 += 1;
            e.1 = e.1.clone().max(event);
        }
        let main_team = |d: &str, y: i64| -> Option<String> {
            team_starts.get(&(d.to_string(), y)).and_then(|m| m.iter().max_by(|a, b| (a.1 .0, &a.1 .1).cmp(&(b.1 .0, &b.1 .1))).map(|(t, _)| t.clone()))
        };

        // starts and titles from the event statistics
        let stat_ids: Vec<i64> = stats.values().copied().collect();
        let mut starts: BTreeMap<String, Vec<Start>> = BTreeMap::new();
        let mut champion: BTreeMap<i64, String> = BTreeMap::new();
        let mut runner: BTreeMap<i64, String> = BTreeMap::new();
        for r in tx.query("select event_key, entity_id, starts, wins, podiums, poles, coalesce(fastest_laps, 0), retirements, best_grid, titles, runner_ups
                           from analysis.stats where output_id = any($1) and scope = 'event' and entity_type = 'driver' order by event_key, entity_id",
                          &[&stat_ids])? {
            let (event, driver): (String, String) = (r.get(0), r.get(1));
            if is_sealed(&event) {
                continue;
            }
            let season: i64 = event[..4].parse()?;
            if r.get::<_, i32>(9) > 0 {
                champion.insert(season, driver.clone());
            }
            if r.get::<_, i32>(10) > 0 {
                runner.insert(season, driver.clone());
            }
            if r.get::<_, i32>(2) > 0 {
                starts.entry(driver).or_default().push(Start {
                    event, win: r.get::<_, i32>(3) > 0, podium: r.get::<_, i32>(4) > 0, pole: r.get::<_, i32>(5) > 0, fastest: r.get::<_, i32>(6) > 0,
                    retired: r.get::<_, i32>(7) > 0, grid: r.get(8),
                });
            }
        }
        let makers: BTreeMap<i64, String> = tx
            .query("select event_key, entity_id from analysis.stats where output_id = any($1) and scope = 'event' and entity_type = 'constructor' and titles > 0",
                   &[&stat_ids])?
            .iter()
            .map(|r| Ok((r.get::<_, String>(0)[..4].parse()?, r.get(1))))
            .collect::<Result<_>>()?;
        let st_ids: Vec<i64> = standings.values().copied().collect();
        let mut table: HashMap<(i64, String), (Option<i32>, f64)> = HashMap::new();
        for r in tx.query("select season, entity_id, position, points from analysis.standings where output_id = any($1) and championship = 'drivers'", &[&st_ids])? {
            table.insert((r.get::<_, i32>(0) as i64, r.get(1)), (r.get(2), r.get(3)));
        }

        let field_point: BTreeMap<(View, i64), [Option<f64>; 4]> = field_rows.iter().map(|(k, f)| (*k, f.0)).collect();
        let mut places = season_places(&field_rows.iter().map(|(k, f)| (*k, f.0, &f.1)).collect::<Vec<_>>());
        // write: field and cars
        for (((session, basis), season), (f, mut dv, n, teams)) in field_rows {
            let [m, l] = places.remove(&((session, basis), season)).unwrap_or_default();
            let lh = |v: &mut Vec<f64>| if v.is_empty() { (None, None) } else { (Some(percentile(v, 10.0)), Some(percentile(v, 90.0))) };
            let [(s_lo, s_hi), (t_lo, t_hi), (m_lo, m_hi), (l_lo, l_hi)] = [lh(&mut dv[0]), lh(&mut dv[1]), lh(&mut dv[2]), lh(&mut dv[3])];
            let conditions = match (session, season) {
                ("qualifying", ..=1995) => "every Grand Prix counted (no weather record)",
                ("qualifying", 1996..=2017) => "dry sessions and sessions of undecided weather",
                ("qualifying", _) => "dry sessions",
                (_, ..=2017) => "dry races and races of undecided weather, from lap times and stop laps only",
                _ => "every race with a counted race pace, wet laps on their own tyres",
            };
            tx.execute(
                "insert into analysis.champion_field (output_id, season, events, teams, second_pct, second_lo, second_hi, third_pct, third_lo, third_hi,
                     middle_pct, middle_lo, middle_hi, last_pct, last_lo, last_hi, weak, conditions, basis, session, middle_rank, middle_rank_lo,
                     middle_rank_hi, last_rank, last_rank_lo, last_rank_hi)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)",
                &[&out_id, &(season as i32), &(n as i32), &(teams as i32), &f[0], &s_lo, &s_hi, &f[1], &t_lo, &t_hi, &f[2].unwrap(), &m_lo.unwrap_or(f64::NAN),
                  &m_hi.unwrap_or(f64::NAN), &f[3].unwrap(), &l_lo.unwrap_or(f64::NAN), &l_hi.unwrap_or(f64::NAN), &weak(session, season), &conditions, &basis, &session,
                  &m[0], &m[1], &m[2], &l[0], &l[1], &l[2]],
            )?;
        }
        let name_of = |season: i64, team: &str| team_names.get(&(season, team.to_string())).cloned().unwrap_or_else(|| team.trim_start_matches("f1db:").to_string());
        for (((session, basis), season, team), c) in &car_rows {
            let name = name_of(*season, team);
            let r = c.rank;
            // the quickest other regular car
            let next: Option<String> = r.and_then(|_| {
                car_rows
                    .range(((*session, *basis), *season, String::new())..)
                    .take_while(|(k, _)| k.0 == (*session, *basis) && k.1 == *season)
                    .filter(|(k, x)| x.regular && k.2 != *team)
                    .min_by(|a, b| a.1.gap.total_cmp(&b.1.gap))
                    .map(|(k, _)| name_of(*season, &k.2))
            });
            tx.execute(
                "insert into analysis.champion_cars (output_id, season, team_id, team_name, events, regular, gap_pct, gap_lo, gap_hi, rank, rank_lo, rank_hi,
                     of_teams, p_fastest, vs_next_pct, vs_next_lo, vs_next_hi, basis, session, next_team_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)",
                &[&out_id, &(*season as i32), team, &name, &c.events, &c.regular, &c.gap, &c.glo, &c.ghi, &r.map(|x| x.0), &r.map(|x| x.1), &r.map(|x| x.2),
                  &r.map(|x| x.3), &r.map(|x| x.4), &r.map(|x| x.5), &r.map(|x| x.6), &r.map(|x| x.7), basis, session, &next],
            )?;
        }

        for ((session, basis), season, reason) in &unmeasured {
            tx.execute("insert into analysis.champion_unmeasured (output_id, season, session, basis, reason) values ($1,$2,$3,$4,$5)",
                       &[&out_id, &(*season as i32), session, basis, reason])?;
        }

        // drivers' seasons, titles and spans
        let mut seasons_of: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
        for (d, ss) in &starts {
            let ys: BTreeSet<i64> = ss.iter().map(|s| s.event[..4].parse().unwrap_or(0)).collect();
            for y in ys {
                let Some(team) = main_team(d, y) else { continue };
                let n = ss.iter().filter(|s| s.event.starts_with(&format!("{y}-"))).count() as i32;
                let (place, points) = table.get(&(y, d.clone())).map_or((None, None), |(p, pts)| (*p, Some(*pts)));
                let won = champion.get(&y) == Some(d);
                tx.execute(
                    "insert into analysis.champion_driver_seasons (output_id, driver_id, driver_name, season, team_id, starts, place, points, champion)
                     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
                    &[&out_id, d, &names.get(d).cloned().unwrap_or_else(|| d.clone()), &(y as i32), &team, &n, &place, &points, &won],
                )?;
                seasons_of.entry(d.clone()).or_default().push((y, team));
            }
        }
        for ((&y, d), view) in champion.iter().flat_map(|x| VIEWS.map(|v| (x, v))) {
            let Some(r) = runner.get(&y) else { continue };
            let (Some(ct), Some(rt)) = (main_team(d, y), main_team(r, y)) else { continue };
            let margin = table.get(&(y, d.clone())).map_or(0.0, |x| x.1) - table.get(&(y, r.clone())).map_or(0.0, |x| x.1);
            let point = match (car_rows.get(&(view, y, ct.clone())), car_rows.get(&(view, y, rt.clone()))) {
                (Some(a), Some(b)) => Some(b.gap - a.gap),
                _ => None,
            };
            let mut diffs: Vec<f64> = draws_by.get(&(view, y)).map(|ds| ds.iter().filter_map(|d| Some(d.get(&rt)? - d.get(&ct)?)).collect()).unwrap_or_default();
            let (lo, hi) = if point.is_some() && !diffs.is_empty() && ct != rt { (Some(percentile(&mut diffs, 10.0)), Some(percentile(&mut diffs, 90.0))) } else { (None, None) };
            let rt_name = team_names.get(&(y, rt.clone())).cloned().unwrap_or_else(|| rt.clone());
            tx.execute(
                "insert into analysis.champion_titles (output_id, season, driver_id, team_id, runner_id, runner_name, runner_team_id, runner_team_name, margin_points,
                     same_team, car_diff_pct, car_diff_lo, car_diff_hi, basis, session) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
                &[&out_id, &(y as i32), d, &ct, r, &names.get(r).cloned().unwrap_or_else(|| r.clone()), &rt, &rt_name, &margin, &(ct == rt), &point, &lo, &hi, &view.1, &view.0],
            )?;
        }

        // each title with an average driver in the champion's place
        let mut skill: HashMap<(String, String, i64), f64> = HashMap::new();
        for r in tx.query("select kind, driver_id, season, mean_pct from analysis.full_skills where output_id = any($1) and param = 'skill'", &[&list(&full)])? {
            skill.insert((r.get(0), r.get(1), r.get::<_, i32>(2) as i64), r.get(3));
        }
        let mut contested: Vec<title_odds::Season> = Vec::new();
        let mut without: BTreeMap<i64, String> = BTreeMap::new();
        let race_from = field_point.keys().filter(|k| k.0 .0 == SESSIONS[1]).map(|k| k.1).min().unwrap_or(i64::MAX);
        for (&y, d) in &champion {
            if y < race_from {
                without.insert(y, format!("Race pace is measured from {race_from}."));
                continue;
            }
            if let Some((_, _, why)) = unmeasured.iter().find(|u| u.1 == y) {
                without.insert(y, why.clone());
                continue;
            }
            // the car's gap and the driver's skill in one session
            let of = |k: usize, d: &str, team: &str| -> Option<(f64, f64)> {
                let car = car_rows.get(&((SESSIONS[k], BASES[0]), y, team.to_string())).filter(|c| c.regular)?;
                Some((car.gap, *skill.get(&(SESSIONS[k].to_string(), d.to_string(), y))?))
            };
            let mut drivers: Vec<title_odds::Entrant> = Vec::new();
            let mut busiest = 0;
            for (d, ss) in &starts {
                let n = ss.iter().filter(|s| s.event.starts_with(&format!("{y}-"))).count() as i32;
                busiest = busiest.max(n);
                let Some(team) = main_team(d, y).filter(|_| n > 0) else { continue };
                if let (Some(q), Some(r)) = (of(0, d, &team), of(1, d, &team)) {
                    drivers.push(title_odds::Entrant { driver: d.clone(), team, starts: n, car: [q.0, r.0], skill: [q.1, r.1] });
                }
            }
            drivers.retain(|x| x.starts * 2 >= busiest);
            match drivers.iter().position(|x| x.driver == *d) {
                Some(c) => contested.push(title_odds::Season { season: y, drivers, champion: c }),
                None => {
                    without.insert(y, "The champion's car or skill is not measured in both qualifying and the race.".into());
                }
            }
        }
        let odds: BTreeMap<i64, title_odds::Odds> = title_odds::odds(&contested).into_iter().map(|o| (o.season, o)).collect();
        for (y, d) in &champion {
            let Some(team) = main_team(d, *y) else { continue };
            let o = odds.get(y);
            tx.execute(
                "insert into analysis.champion_odds (output_id, season, driver_id, team_id, team_name, car_chance, seat_chance, own_chance, favourite, reason)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
                &[&out_id, &(*y as i32), d, &team, &name_of(*y, &team), &o.map(|x| x.car), &o.map(|x| x.seat), &o.map(|x| x.own), &o.map(|x| x.favourite), &without.get(y)],
            )?;
        }

        // the teams a driver started for in these seasons, in order, by the names they raced under
        let raced_for = |d: &str, seasons: &BTreeSet<i64>| -> Vec<String> {
            let mut v: Vec<(String, String)> = Vec::new();
            for y in seasons {
                for (team, (_, last)) in team_starts.get(&(d.to_string(), *y)).into_iter().flatten() {
                    v.push((last.clone(), name_of(*y, team)));
                }
            }
            v.sort();
            let mut out: Vec<String> = Vec::new();
            for (_, n) in v {
                if !out.contains(&n) {
                    out.push(n);
                }
            }
            out
        };
        for (d, ys) in &seasons_of {
            let titles: BTreeSet<i64> = ys.iter().map(|x| x.0).filter(|y| champion.get(y) == Some(d)).collect();
            for (span, view) in SPANS.iter().flat_map(|sp| VIEWS.map(|v| (*sp, v))) {
                let chosen: Vec<&(i64, String)> = match span {
                    "career" => ys.iter().collect(),
                    "first12" => ys.iter().take(12).collect(),
                    "titles" => ys.iter().filter(|x| titles.contains(&x.0)).collect(),
                    _ => ys.iter().filter(|x| !titles.contains(&x.0)).collect(),
                };
                let set: BTreeSet<i64> = chosen.iter().map(|x| x.0).collect();
                let ss: Vec<&Start> = starts[d].iter().filter(|s| set.contains(&s.event[..4].parse().unwrap_or(0))).collect();
                let c = counts(&ss);
                let (mut car_n, mut fast, mut gaps, mut vt, mut vo, mut mid, mut thr) = (0, 0, vec![], vec![], vec![], vec![], vec![]);
                for (y, team) in &chosen {
                    if let Some(row) = car_rows.get(&(view, *y, team.clone())) {
                        if let Some(r) = row.rank {
                            car_n += 1;
                            fast += (r.0 == 1) as i32;
                            if !weak(view.0, *y) {
                                gaps.push(row.gap);
                                if titles.contains(y) { vt.push(r.5) } else { vo.push(r.5) }
                            }
                        }
                    }
                    if let Some(f) = field_point.get(&(view, *y)) {
                        mid.extend(f[2]);
                        thr.extend(f[1]);
                    }
                }
                let avg = |v: &[f64]| if v.is_empty() { None } else { Some(v.iter().sum::<f64>() / v.len() as f64) };
                let run = c.best50.as_ref();
                tx.execute(
                    "insert into analysis.champion_driver_spans (output_id, driver_id, span, first_season, last_season, seasons, starts, titles, wins, podiums,
                         fastest_laps, retirements, poles, pole_wins, front_rows, front_row_wins, back_starts, back_wins, car_seasons, fastest_car_seasons,
                         avg_gap_pct, vs_next_titles_pct, vs_next_other_pct, field_middle_pct, field_third_pct, best50_wins,
                         best50_podiums, best50_poles, basis, session, team_titles, teams, second_starts, second_wins, best50_events, best50_results,
                         best50_on_pole)
                     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37)",
                    &[&out_id, d, &span, &chosen.first().map(|x| x.0 as i32), &chosen.last().map(|x| x.0 as i32), &(chosen.len() as i32), &c.starts,
                      &(chosen.iter().filter(|x| titles.contains(&x.0)).count() as i32), &c.wins, &c.podiums, &c.fastest, &c.retired, &c.poles, &c.pole_wins,
                      &c.front, &c.front_wins, &c.back, &c.back_wins, &car_n, &fast, &avg(&gaps), &avg(&vt), &avg(&vo), &avg(&mid), &avg(&thr),
                      &run.map(|r| r.wins), &run.map(|r| r.podiums), &run.map(|r| r.poles),
                      &view.1, &view.0, &(chosen.iter().filter(|(y, t)| makers.get(y) == Some(t)).count() as i32),
                      &raced_for(d, &set), &c.second, &c.second_wins, &run.map(|r| &r.events), &run.map(|r| &r.results), &run.map(|r| &r.on_pole)],
                )?;
            }
        }
        Ok(())
    }
}

struct CarRow {
    events: i32,
    regular: bool,
    gap: f64,
    glo: f64,
    ghi: f64,
    /// (rank, rank_lo, rank_hi, of, p_fastest, vs_next, vs_next_lo, vs_next_hi)
    rank: Option<(i32, i32, i32, i32, f64, f64, f64, f64)>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seasons_are_placed_from_the_closest_with_the_range_of_the_draws() {
        let flat = |m: f64, l: f64| [vec![], vec![], vec![m; DRAWS], vec![l; DRAWS]];
        // 2001 swaps places with 2002 in half of its draws
        let mut swing = flat(0.5, 3.0);
        swing[2] = (0..DRAWS).map(|i| if i % 2 == 0 { 0.5 } else { 1.5 }).collect();
        let (b, c) = (flat(1.0, 2.0), flat(2.0, 1.0));
        let of = |m: f64, l: f64| [None, None, Some(m), Some(l)];
        let p = season_places(&[((VIEWS[1], 2001), of(0.5, 3.0), &swing), ((VIEWS[1], 2002), of(1.0, 2.0), &b), ((VIEWS[1], 2003), of(2.0, 1.0), &c)]);
        assert_eq!(p[&(VIEWS[1], 2001)], [[Some(1), Some(1), Some(2)], [Some(3), Some(3), Some(3)]]);
        assert_eq!(p[&(VIEWS[1], 2003)], [[Some(3), Some(3), Some(3)], [Some(1), Some(1), Some(1)]]);
    }

    #[test]
    fn cars_level_within_the_tolerance_share_a_rank_and_only_regular_cars_count() {
        let cars: BTreeMap<String, f64> = [("a", 0.0), ("b", 0.004), ("c", 0.5), ("d", 0.2)].iter().map(|(t, v)| (t.to_string(), *v)).collect();
        let regular: BTreeSet<String> = ["a", "b", "c"].iter().map(|t| t.to_string()).collect();
        assert_eq!(rank(&cars, &regular, "b").map(|r| (r.0, r.1)), Some((1, 3)));
        assert!((rank(&cars, &regular, "c").unwrap().2 - 0.5).abs() < 1e-12);
        assert!(rank(&cars, &regular, "d").is_none(), "not regular: not ranked");
        assert!((rank(&cars, &regular, "a").unwrap().2 + 0.004).abs() < 1e-12, "minus: ahead of the quickest other car");
        let f = field(&cars, &regular).unwrap();
        assert_eq!((f[0], f[1], f[3]), (Some(0.004), Some(0.5), Some(0.5)));
        assert!((f[2].unwrap() - 0.004).abs() < 1e-12);
    }

    #[test]
    fn a_regular_car_has_a_figure_in_half_of_the_seasons_grand_prix() {
        let ev = |v: &[(&str, f64)]| -> BTreeMap<String, f64> { v.iter().map(|(t, x)| (t.to_string(), *x)).collect() };
        let point = vec![ev(&[("a", 0.0), ("b", 1.0)]), ev(&[("a", 0.0), ("b", 1.0), ("c", 0.5)])];
        let m = measure("test", 4, &point, &mut |_| point.clone());
        assert_eq!(m.regular.iter().cloned().collect::<Vec<_>>(), ["a", "b"], "two of four is half, one is not");
        assert!((m.cars["b"] - 1.0).abs() < 1e-12);
    }

    #[test]
    fn counts_and_the_best_fifty_starts() {
        let mut v: Vec<Start> = (0..60).map(|i| Start { event: format!("2000-{i:02}"), grid: Some(3), ..Default::default() }).collect();
        for i in 10..20 {
            v[i].win = true;
            v[i].podium = true;
        }
        v[10].grid = Some(1);
        v[10].pole = true;
        v[59].win = true;
        v[58].grid = Some(2);
        v[59].grid = Some(2);
        let refs: Vec<&Start> = v.iter().collect();
        let c = counts(&refs);
        assert_eq!((c.starts, c.wins, c.poles, c.pole_wins, c.front, c.front_wins, c.second, c.second_wins, c.back_wins), (60, 11, 1, 1, 3, 2, 2, 1, 9));
        let b = c.best50.unwrap();
        assert_eq!((b.events[0].as_str(), b.wins), ("2000-10", 11), "the earliest window with the most wins");
        assert_eq!((b.events.len(), b.results[0], b.results[9], b.results[10], b.on_pole[0], b.poles), (50, "won", "won", "neither", true, 1));
        assert_eq!(b.results.iter().filter(|r| **r == "won").count() as i32, b.wins);
        assert!(counts(&refs[..49]).best50.is_none());
    }
}
