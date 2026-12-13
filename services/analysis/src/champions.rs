//! Champions and their cars: every season's cars from 1950 on one-lap pace, on two bases - car only (the driver taken out) and
//! team pace (the team's quickest lap as driven) - how close the field was, each title and its runner-up, and every driver's
//! seasons and counting figures. One output as of the latest race.
//!
//! From 1996: the published qualifying pace of each Grand Prix, one session each (the dry session, before 2018 also one of
//! undecided weather, with the most teams measured; ties: the main qualifying session). Team pace = `pace.team_qualifying`'s
//! achieved pace (P); car only = `pace.car_qualifying`'s car figure (skills known before the weekend, laps of drivers knocked
//! out early projected to the final segment). Car-only draws move each driver's skill once per season by the median of their
//! published skill SDs; a car moves by minus the mean of its drivers' moves.
//!
//! 1950-1995. Per Grand Prix, each driver's quickest qualifying lap (F1DB's best time of the weekend, f1data's
//! `qualifying_times_early`; the Indianapolis 500 is not in it; no weather record: every Grand Prix is counted); a lap 15 % or
//! more off the quickest is not a measured lap. Team pace = the constructor's quickest lap. Car only: a full-data qualifying
//! skill fit (the model and pinned settings of [`crate::full_skills`], experience bins from every start since 1950) over every
//! qualifying teammate gap: from 1996 the unified teammate table's rows; before, each pair of drivers of the same entrant and
//! constructor at a Grand Prix (gaps of 5 % or more left out: a car in trouble). The pre-1996 gaps' variance is measured per
//! decade (the scatter of a pair's gaps around its season mean), times n/2 where n drivers of one car give n(n-1)/2 pairs. A
//! driver's car estimate = their lap's gap to the quickest lap - their skill that season; a car's = the mean of its drivers' in
//! the entrant that set the constructor's quickest lap (works and private teams could run one constructor's cars); each Grand
//! Prix re-zeroed on its quickest car. A driver with no teammate comparison that season has skill 0 (the model's average driver).
//!
//! Season. A car's figure is the median of its Grand Prix figures, rebased on the quickest regular car (measured in at least
//! half of the season's Grand Prix; only regular cars are ranked; cars within 0.005 % share a rank). The field: the 2nd, 3rd,
//! middle (median) and last regular car. Ranges: 80 % of 1,000 joint draws per season (the Grand Prix resampled with
//! replacement; car only before 1996 also the season's skills drawn from their joint posterior).
//!
//! Drivers. Main car of a season: the constructor of most of their starts (ties: the later one). Championship place and points:
//! the standings after the season's last race; titles and runner-up places as the statistics credit them (at the finale).
//! Counting figures from the event statistics, over four spans: the whole career, the first 12 seasons, title seasons, the
//! other seasons; front row = grid 1 or 2; the best 50 consecutive starts in the span (most wins, then most podiums, then the
//! earliest).

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::Result;
use nalgebra::{DMatrix, DVector};
use postgres::{GenericClient, Transaction};

use crate::car_race::{cholesky_lower, percentile};
use crate::full_skills::full_fit;
use crate::normals::Normals;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills::{self, GapRow, Obs, STARTED};

pub const EARLY: &str = "external/f1db/tables/qualifying_times_early.parquet";
pub const DRAWS: usize = 1000;
/// A lap this far (%) or further off the quickest is not a measured lap.
pub const MAX_LAP_PCT: f64 = 15.0;
/// Pre-1996 teammate gaps this large (%) or larger are left out of the skill fit.
pub const MAX_PAIR_PCT: f64 = 5.0;
/// Cars this close (%) share a rank.
pub const LEVEL: f64 = 0.005;
pub const SPANS: [&str; 4] = ["career", "first12", "titles", "other"];
/// Car pace (driver taken out) and team pace (the team's quickest lap as driven).
pub const BASES: [&str; 2] = ["car", "team"];

/// 2003-2005: one-lap qualifying run in championship order.
pub fn weak(season: i64) -> bool {
    (2003..=2005).contains(&season)
}

/// One driver's quickest lap at a Grand Prix.
#[derive(Debug, Clone)]
pub struct Lap {
    pub event: String,
    pub season: i64,
    pub driver: Option<String>,
    pub team: String,
    /// The car's entrant that round (1950-1995).
    pub entrant: Option<String>,
    pub ms: f64,
}

/// One lap of a season's Grand Prix: driver, team, entrant, gap % to the event's quickest lap.
pub type EventLap = (Option<String>, String, Option<String>, f64);

/// A season's Grand Prix: per event, its laps.
#[derive(Debug, Clone, Default)]
pub struct Season {
    pub events: Vec<Vec<EventLap>>,
}

/// Groups laps by season and event, with each lap as its gap to the event's quickest; laps 15 % or more off dropped.
pub fn seasons(laps: &[Lap]) -> BTreeMap<i64, Season> {
    let mut by: BTreeMap<(i64, &str), Vec<&Lap>> = BTreeMap::new();
    for l in laps {
        by.entry((l.season, &l.event)).or_default().push(l);
    }
    let mut out: BTreeMap<i64, Season> = BTreeMap::new();
    for ((season, _), ls) in by {
        let best = ls.iter().map(|l| l.ms).fold(f64::INFINITY, f64::min);
        let ev: Vec<EventLap> = ls
            .iter()
            .map(|l| (l.driver.clone(), l.team.clone(), l.entrant.clone(), (l.ms / best - 1.0) * 100.0))
            .filter(|x| x.3 < MAX_LAP_PCT)
            .collect();
        if ev.iter().map(|x| &x.1).collect::<BTreeSet<_>>().len() >= 2 {
            out.entry(season).or_default().events.push(ev);
        }
    }
    out
}

/// Per event of a season: each car's figure, re-zeroed on the event's quickest car. A car's figure is the mean of its drivers'
/// gap - skill within the entrant that set the constructor's quickest lap (before 1996 one constructor's cars could be entered
/// by a works team and private teams; from 1996 one entrant per car).
fn event_cars(s: &Season, skill: &dyn Fn(&str) -> f64) -> Vec<BTreeMap<String, f64>> {
    s.events
        .iter()
        .map(|ev| {
            let mut works: BTreeMap<&str, (&Option<String>, f64)> = BTreeMap::new();
            for (_, t, e, g) in ev {
                let w = works.entry(t).or_insert((e, f64::INFINITY));
                if *g < w.1 {
                    *w = (e, *g);
                }
            }
            let mut sum: BTreeMap<String, (f64, f64)> = BTreeMap::new();
            for (d, t, e, g) in ev {
                if works[t.as_str()].0 != e {
                    continue;
                }
                let x = sum.entry(t.clone()).or_default();
                x.0 += g - d.as_deref().map_or(0.0, skill);
                x.1 += 1.0;
            }
            let cars: BTreeMap<String, f64> = sum.into_iter().map(|(t, (s, n))| (t, s / n)).collect();
            let min = cars.values().copied().fold(f64::INFINITY, f64::min);
            cars.into_iter().map(|(t, v)| (t, v - min)).collect()
        })
        .collect()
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

/// Pre-1996 teammate gaps: every pair of drivers of the same entrant and constructor at a Grand Prix, within [`MAX_PAIR_PCT`];
/// the measurement variance per decade from the pairs' scatter around their season mean, times n/2 for n drivers of one car.
pub fn early_pairs(laps: &[Lap]) -> Vec<GapRow> {
    let mut cars: BTreeMap<(&str, &str, &str), BTreeMap<&str, f64>> = BTreeMap::new();
    for l in laps {
        if let (Some(d), Some(e)) = (&l.driver, &l.entrant) {
            let t = cars.entry((&l.event, &l.team, e)).or_default().entry(d).or_insert(f64::INFINITY);
            *t = t.min(l.ms);
        }
    }
    let mut rows: Vec<(GapRow, f64)> = Vec::new();
    for ((event, _, _), ds) in &cars {
        let n = ds.len();
        let v: Vec<(&&str, &f64)> = ds.iter().collect();
        for i in 0..n {
            for j in i + 1..n {
                let (a, ta) = v[i];
                let (b, tb) = v[j];
                let gap = (tb - ta) / ta * 100.0;
                if gap.abs() >= MAX_PAIR_PCT {
                    continue;
                }
                let season: i64 = event[..4].parse().unwrap_or(0);
                rows.push((
                    GapRow {
                        event: event.to_string(),
                        exp_a: skills::REFERENCE_BIN,
                        exp_b: skills::REFERENCE_BIN,
                        season,
                        session: "qualifying".into(),
                        modern: false,
                        driver_a: a.to_string(),
                        driver_b: b.to_string(),
                        gap_pct: gap,
                        wet: false,
                        uncertain: false,
                        available_ns: 0,
                        m2: 0.0,
                    },
                    n as f64 / 2.0,
                ));
            }
        }
    }
    // scatter per decade: pairs of a season with 3 or more gaps
    let mut pair: BTreeMap<(i64, &str, &str), Vec<f64>> = BTreeMap::new();
    for (r, _) in &rows {
        pair.entry((r.season, &r.driver_a, &r.driver_b)).or_default().push(r.gap_pct);
    }
    let (mut ss, mut df): (BTreeMap<i64, f64>, BTreeMap<i64, f64>) = (BTreeMap::new(), BTreeMap::new());
    for ((season, _, _), g) in &pair {
        if g.len() >= 3 {
            let m = g.iter().sum::<f64>() / g.len() as f64;
            *ss.entry(season / 10).or_default() += g.iter().map(|x| (x - m).powi(2)).sum::<f64>();
            *df.entry(season / 10).or_default() += g.len() as f64 - 1.0;
        }
    }
    let all = ss.values().sum::<f64>() / df.values().sum::<f64>().max(1.0);
    let var = |season: i64| -> f64 {
        match (ss.get(&(season / 10)), df.get(&(season / 10))) {
            (Some(s), Some(d)) if *d >= 30.0 => s / d,
            _ => all,
        }
    };
    rows.into_iter().map(|(mut r, k)| {
        r.m2 = var(r.season) * k;
        r
    }).collect()
}

fn early_laps(root: &std::path::Path) -> Result<Vec<Lap>> {
    let t = crate::table::Table::read(&root.join(EARLY))?;
    let (ev, dr, te, en, ms) = (t.strings("event_key")?, t.strings("driver_id")?, t.strings("constructor_id")?, t.strings("entrant_id")?, t.i64s("time_ms")?);
    let mut out = Vec::new();
    for i in 0..t.len() {
        let (Some(event), Some(team), Some(ms)) = (ev[i].clone(), te[i].clone(), ms[i]) else { continue };
        out.push(Lap { season: event[..4].parse()?, event, driver: dr[i].clone(), team, entrant: en[i].clone(), ms: ms as f64 });
    }
    Ok(out)
}

/// Per event of a season (before 1996): each constructor's quickest lap, re-zeroed on the event's quickest (team pace).
fn event_teams(s: &Season) -> Vec<BTreeMap<String, f64>> {
    s.events
        .iter()
        .map(|ev| {
            let mut best: BTreeMap<String, f64> = BTreeMap::new();
            for (_, t, _, g) in ev {
                let b = best.entry(t.clone()).or_insert(f64::INFINITY);
                *b = b.min(*g);
            }
            rezero(best)
        })
        .collect()
}

fn rezero(m: BTreeMap<String, f64>) -> BTreeMap<String, f64> {
    let min = m.values().copied().fold(f64::INFINITY, f64::min);
    m.into_iter().map(|(t, v)| (t, v - min)).collect()
}

/// A season from 1996, from the published qualifying pace of its Grands Prix (one session each: the dry, or before 2018
/// undecided, session with the most teams measured; ties: the main qualifying session).
#[derive(Debug, Default)]
pub struct Modern {
    /// Team pace: each team's quickest valid lap, % behind the quickest team.
    pub team: Vec<BTreeMap<String, f64>>,
    /// Car pace: the published car figure (driver taken out with skills known before the weekend), re-zeroed per event.
    pub car: Vec<BTreeMap<String, f64>>,
    /// Per event and team: the drivers whose skill was taken out.
    pub drivers: Vec<BTreeMap<String, Vec<String>>>,
    /// Per driver: the season's typical skill uncertainty (median of their published skill SDs, %).
    pub sd: BTreeMap<String, f64>,
}

impl Modern {
    /// One draw of the car figures: each driver's skill moved once for the season by its uncertainty; a car moves by minus
    /// the mean of its drivers' moves; each event re-zeroed.
    pub fn car_draw(&self, rng: &mut Normals) -> Vec<BTreeMap<String, f64>> {
        let shift: BTreeMap<&str, f64> = self.sd.iter().map(|(d, sd)| (d.as_str(), rng.normal() * sd)).collect();
        self.car
            .iter()
            .zip(&self.drivers)
            .map(|(ev, ds)| {
                rezero(ev.iter().map(|(t, v)| {
                    let moved: Vec<f64> = ds.get(t).map(|v| v.iter().filter_map(|d| shift.get(d.as_str()).copied()).collect()).unwrap_or_default();
                    let m = if moved.is_empty() { 0.0 } else { moved.iter().sum::<f64>() / moved.len() as f64 };
                    (t.clone(), v - m)
                }).collect())
            })
            .collect()
    }
}

/// Every season from 1996 from the published team and car qualifying pace outputs.
fn modern_events<C: GenericClient>(c: &mut C, team_ids: &[i64], car_ids: &[i64]) -> Result<BTreeMap<i64, Modern>> {
    let mut team: BTreeMap<(String, String), BTreeMap<String, f64>> = BTreeMap::new();
    for r in c.query("select event_key, session, team_id, p_gap_pct from analysis.team_quali_pace where output_id = any($1)
                      and class in ('dry', 'uncertain') and p_gap_pct is not null", &[&team_ids])? {
        let (e, s, t, g): (String, String, String, f64) = (r.get(0), r.get(1), r.get(2), r.get(3));
        if !is_sealed(&e) {
            team.entry((e, s)).or_default().insert(t, g);
        }
    }
    // one session per Grand Prix: most teams measured, ties the main session ("qualifying" sorts first)
    let mut pick: BTreeMap<String, (String, BTreeMap<String, f64>)> = BTreeMap::new();
    for ((e, s), m) in team {
        if pick.get(&e).is_none_or(|p| m.len() > p.1.len()) {
            pick.insert(e, (s, m));
        }
    }
    let mut car: HashMap<(String, String), BTreeMap<String, f64>> = HashMap::new();
    for r in c.query("select event_key, session, team_id, car_gap_pct from analysis.car_quali_pace where output_id = any($1)
                      and car_gap_pct is not null", &[&car_ids])? {
        car.entry((r.get(0), r.get(1))).or_default().insert(r.get(2), r.get(3));
    }
    let mut drivers: HashMap<(String, String), BTreeMap<String, Vec<String>>> = HashMap::new();
    let mut sds: BTreeMap<(i64, String), Vec<f64>> = BTreeMap::new();
    for r in c.query("select event_key, session, team_id, driver_id, skill_sd from analysis.car_quali_drivers where output_id = any($1)
                      and car_estimate is not null and driver_id is not null order by event_key, session, team_id, driver_id", &[&car_ids])? {
        let (e, s, t, d, sd): (String, String, String, String, f64) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
        sds.entry((e[..4].parse()?, d.clone())).or_default().push(sd);
        drivers.entry((e, s)).or_default().entry(t).or_default().push(d);
    }
    let mut out: BTreeMap<i64, Modern> = BTreeMap::new();
    for (e, (s, m)) in pick {
        let season: i64 = e[..4].parse()?;
        let y = out.entry(season).or_default();
        if m.len() >= 2 {
            y.team.push(rezero(m));
        }
        let key = (e, s);
        if let Some(cm) = car.remove(&key).filter(|m| m.len() >= 2) {
            y.car.push(rezero(cm));
            y.drivers.push(drivers.remove(&key).unwrap_or_default());
        }
    }
    for ((season, d), mut v) in sds {
        if let Some(y) = out.get_mut(&season) {
            y.sd.insert(d, median(&mut v));
        }
    }
    Ok(out)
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
/// replacement.
pub fn measure(seed: &str, point: &[BTreeMap<String, f64>], draw: &mut dyn FnMut(&mut Normals) -> Vec<BTreeMap<String, f64>>) -> Measured {
    let n = point.len();
    let mut present: BTreeMap<String, usize> = BTreeMap::new();
    for ev in point {
        for t in ev.keys() {
            *present.entry(t.clone()).or_default() += 1;
        }
    }
    let regular: BTreeSet<String> = present.iter().filter(|(_, c)| **c * 2 >= n).map(|(t, _)| t.clone()).collect();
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
    pub back: i32,
    pub back_wins: i32,
    /// (first event, last event, wins, podiums, poles)
    pub best50: Option<(String, String, i32, i32, i32)>,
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
        c.best50 = Some((w[0].event.clone(), w[49].event.clone(), wins, podiums, w.iter().filter(|s| s.pole).count() as i32));
    }
    c
}

/// Event -> output id of the outputs with exactly these fingerprints.
fn output_ids(tx: &mut Transaction, kind: &str, fps: &BTreeMap<String, String>) -> Result<HashMap<String, i64>> {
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

const UP: [&str; 6] = ["pace.team_qualifying", "teammates.unified", "results.race", "stats.event", "standings.event", "pace.car_qualifying"];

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
        2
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
        inputs.insert("calibration/quali-skill".into(), crate::calibration::identity(crate::calibration::QUALI_SKILL));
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
        let (tq, uni, results, stats, standings, car) =
            (ids(tx, UP[0])?, ids(tx, UP[1])?, ids(tx, UP[2])?, ids(tx, UP[3])?, ids(tx, UP[4])?, ids(tx, UP[5])?);

        // laps and skills before 1996
        let mut laps = early_laps(data.root())?;
        laps.retain(|l| l.season < 1996 && !is_sealed(&l.event));
        let seasons = seasons(&laps);
        let uni_ids: Vec<i64> = uni.values().copied().collect();
        let mut modern: Vec<GapRow> = tx
            .query(&format!("select {} from analysis.teammate_gaps where output_id = any($1) and {} and session like 'qualifying%' order by {}",
                            skills::GAP_COLUMNS, skills::GAP_FILTER, skills::GAP_ORDER), &[&uni_ids])?
            .iter()
            .map(GapRow::from_row)
            .filter(|r| !is_sealed(&r.event))
            .collect();
        let mut early = early_pairs(&laps);
        let result_fps: HashMap<String, String> = fps[UP[2]].iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        let exp = skills::experience_through(tx, &result_fps, latest_season)?;
        exp.apply(&mut modern);
        exp.apply(&mut early);
        let qs = crate::calibration::quali_skill(&latest);
        let mut obs: Vec<Obs> = skills::quali_observations(&modern, &qs.value);
        obs.extend(early.iter().map(|r| Obs {
            season: r.season, driver_a: r.driver_a.clone(), driver_b: r.driver_b.clone(), gap_pct: r.gap_pct, wet: false,
            available_ns: 0, var: r.m2, exp_a: r.exp_a, exp_b: r.exp_b,
        }));
        let fit = full_fit(&obs, &|d, y| exp.season_bin(d, y), &qs.value)?;
        let mut at: HashMap<(String, i64), usize> = HashMap::new();
        for (i, p) in fit.params.iter().enumerate() {
            if let Some(y) = p.season {
                at.insert((p.driver.clone(), y), i);
            }
        }
        // from 1996: the published team and car qualifying pace
        let team_ids: Vec<i64> = tq.values().copied().collect();
        let car_ids: Vec<i64> = car.values().copied().collect();
        let modern_seasons = modern_events(tx, &team_ids, &car_ids)?;

        // per basis and season: the cars' figures, with draws
        let mut car_rows: BTreeMap<(&str, i64, String), CarRow> = BTreeMap::new();
        let mut field_rows: BTreeMap<(&str, i64), ([Option<f64>; 4], [Vec<f64>; 4], usize, usize)> = BTreeMap::new();
        let mut draws_by: BTreeMap<(&str, i64), Vec<BTreeMap<String, f64>>> = BTreeMap::new();
        let mut measured: Vec<(&str, i64, Measured)> = Vec::new();
        for (&season, s) in &seasons {
            let idx: Vec<usize> = {
                let mut v: Vec<usize> = at.iter().filter(|((_, y), _)| *y == season).map(|(_, i)| *i).collect();
                v.sort();
                v
            };
            let pos: HashMap<&str, usize> = idx.iter().enumerate().map(|(k, &i)| (fit.params[i].driver.as_str(), k)).collect();
            let mean = DVector::from_iterator(idx.len(), idx.iter().map(|&i| fit.params[i].mean));
            let point = event_cars(s, &|d| pos.get(d).map_or(0.0, |&k| mean[k]));
            let cov = DMatrix::from_fn(idx.len(), idx.len(), |a, b| fit.cov[(idx[a], idx[b])]);
            let l = if idx.is_empty() { DMatrix::zeros(0, 0) } else {
                cholesky_lower(&cov).or_else(|_| cholesky_lower(&(cov.clone() + DMatrix::identity(idx.len(), idx.len()) * 1e-10)))?
            };
            measured.push(("car", season, measure(&format!("champions/car/{season}"), &point, &mut |rng| {
                let z = DVector::from_iterator(idx.len(), (0..idx.len()).map(|_| rng.normal()));
                let sk = &mean + &l * z;
                event_cars(s, &|d| pos.get(d).map_or(0.0, |&k| sk[k]))
            })));
            let team = event_teams(s);
            measured.push(("team", season, measure(&format!("champions/team/{season}"), &team, &mut |_| team.clone())));
        }
        for (&season, m) in &modern_seasons {
            measured.push(("car", season, measure(&format!("champions/car/{season}"), &m.car, &mut |rng| m.car_draw(rng))));
            measured.push(("team", season, measure(&format!("champions/team/{season}"), &m.team, &mut |_| m.team.clone())));
        }
        for (basis, season, m) in measured {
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
                field_rows.insert((basis, season), (f, dv, n, regular.len()));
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
                car_rows.insert((basis, season, team.clone()), CarRow {
                    events: present.get(team).copied().unwrap_or(0) as i32,
                    regular: regular.contains(team),
                    gap, glo, ghi,
                    rank: r.map(|x| (x.0, rlo.round() as i32, rhi.round() as i32, x.1, first as f64 / DRAWS as f64, x.2, nlo, nhi)),
                });
            }
            draws_by.insert((basis, season), draws);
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
        let st_ids: Vec<i64> = standings.values().copied().collect();
        let mut table: HashMap<(i64, String), (Option<i32>, f64)> = HashMap::new();
        for r in tx.query("select season, entity_id, position, points from analysis.standings where output_id = any($1) and championship = 'drivers'", &[&st_ids])? {
            table.insert((r.get::<_, i32>(0) as i64, r.get(1)), (r.get(2), r.get(3)));
        }

        let field_point: BTreeMap<(&str, i64), [Option<f64>; 4]> = field_rows.iter().map(|(k, f)| (*k, f.0)).collect();
        // write: field and cars
        for ((basis, season), (f, mut dv, n, teams)) in field_rows {
            let lh = |v: &mut Vec<f64>| if v.is_empty() { (None, None) } else { (Some(percentile(v, 10.0)), Some(percentile(v, 90.0))) };
            let [(s_lo, s_hi), (t_lo, t_hi), (m_lo, m_hi), (l_lo, l_hi)] = [lh(&mut dv[0]), lh(&mut dv[1]), lh(&mut dv[2]), lh(&mut dv[3])];
            let conditions = match season {
                ..=1995 => "every Grand Prix counted (no weather record)",
                1996..=2017 => "dry sessions and sessions of undecided weather",
                _ => "dry sessions",
            };
            tx.execute(
                "insert into analysis.champion_field (output_id, season, events, teams, second_pct, second_lo, second_hi, third_pct, third_lo, third_hi,
                     middle_pct, middle_lo, middle_hi, last_pct, last_lo, last_hi, weak, conditions, basis)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)",
                &[&out_id, &(season as i32), &(n as i32), &(teams as i32), &f[0], &s_lo, &s_hi, &f[1], &t_lo, &t_hi, &f[2].unwrap(), &m_lo.unwrap_or(f64::NAN),
                  &m_hi.unwrap_or(f64::NAN), &f[3].unwrap(), &l_lo.unwrap_or(f64::NAN), &l_hi.unwrap_or(f64::NAN), &weak(season), &conditions, &basis],
            )?;
        }
        for ((basis, season, team), c) in &car_rows {
            let name = team_names.get(&(*season, team.clone())).cloned().unwrap_or_else(|| team.trim_start_matches("f1db:").to_string());
            let r = c.rank;
            tx.execute(
                "insert into analysis.champion_cars (output_id, season, team_id, team_name, events, regular, gap_pct, gap_lo, gap_hi, rank, rank_lo, rank_hi,
                     of_teams, p_fastest, vs_next_pct, vs_next_lo, vs_next_hi, basis) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)",
                &[&out_id, &(*season as i32), team, &name, &c.events, &c.regular, &c.gap, &c.glo, &c.ghi, &r.map(|x| x.0), &r.map(|x| x.1), &r.map(|x| x.2),
                  &r.map(|x| x.3), &r.map(|x| x.4), &r.map(|x| x.5), &r.map(|x| x.6), &r.map(|x| x.7), basis],
            )?;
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
        for ((&y, d), basis) in champion.iter().flat_map(|x| BASES.map(|b| (x, b))) {
            let Some(r) = runner.get(&y) else { continue };
            let (Some(ct), Some(rt)) = (main_team(d, y), main_team(r, y)) else { continue };
            let margin = table.get(&(y, d.clone())).map_or(0.0, |x| x.1) - table.get(&(y, r.clone())).map_or(0.0, |x| x.1);
            let point = match (car_rows.get(&(basis, y, ct.clone())), car_rows.get(&(basis, y, rt.clone()))) {
                (Some(a), Some(b)) => Some(b.gap - a.gap),
                _ => None,
            };
            let mut diffs: Vec<f64> = draws_by.get(&(basis, y)).map(|ds| ds.iter().filter_map(|d| Some(d.get(&rt)? - d.get(&ct)?)).collect()).unwrap_or_default();
            let (lo, hi) = if point.is_some() && !diffs.is_empty() && ct != rt { (Some(percentile(&mut diffs, 10.0)), Some(percentile(&mut diffs, 90.0))) } else { (None, None) };
            let rt_name = team_names.get(&(y, rt.clone())).cloned().unwrap_or_else(|| rt.clone());
            tx.execute(
                "insert into analysis.champion_titles (output_id, season, driver_id, team_id, runner_id, runner_name, runner_team_id, runner_team_name, margin_points,
                     same_team, car_diff_pct, car_diff_lo, car_diff_hi, basis) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
                &[&out_id, &(y as i32), d, &ct, r, &names.get(r).cloned().unwrap_or_else(|| r.clone()), &rt, &rt_name, &margin, &(ct == rt), &point, &lo, &hi, &basis],
            )?;
        }
        for (d, ys) in &seasons_of {
            let titles: BTreeSet<i64> = ys.iter().map(|x| x.0).filter(|y| champion.get(y) == Some(d)).collect();
            for (span, basis) in SPANS.iter().flat_map(|sp| BASES.map(|b| (*sp, b))) {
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
                    if let Some(row) = car_rows.get(&(basis, *y, team.clone())) {
                        if let Some(r) = row.rank {
                            car_n += 1;
                            fast += (r.0 == 1) as i32;
                            if !weak(*y) {
                                gaps.push(row.gap);
                                if titles.contains(y) { vt.push(r.5) } else { vo.push(r.5) }
                            }
                        }
                    }
                    if let Some(f) = field_point.get(&(basis, *y)) {
                        mid.extend(f[2]);
                        thr.extend(f[1]);
                    }
                }
                let avg = |v: &[f64]| if v.is_empty() { None } else { Some(v.iter().sum::<f64>() / v.len() as f64) };
                let (b_from, b_to, b_w, b_p, b_q) = match &c.best50 {
                    Some((a, b, w, p, q)) => (Some(a.clone()), Some(b.clone()), Some(*w), Some(*p), Some(*q)),
                    None => (None, None, None, None, None),
                };
                tx.execute(
                    "insert into analysis.champion_driver_spans (output_id, driver_id, span, first_season, last_season, seasons, starts, titles, wins, podiums,
                         fastest_laps, retirements, poles, pole_wins, front_rows, front_row_wins, back_starts, back_wins, car_seasons, fastest_car_seasons,
                         avg_gap_pct, vs_next_titles_pct, vs_next_other_pct, field_middle_pct, field_third_pct, best50_from, best50_to, best50_wins,
                         best50_podiums, best50_poles, basis)
                     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)",
                    &[&out_id, d, &span, &chosen.first().map(|x| x.0 as i32), &chosen.last().map(|x| x.0 as i32), &(chosen.len() as i32), &c.starts,
                      &(chosen.iter().filter(|x| titles.contains(&x.0)).count() as i32), &c.wins, &c.podiums, &c.fastest, &c.retired, &c.poles, &c.pole_wins,
                      &c.front, &c.front_wins, &c.back, &c.back_wins, &car_n, &fast, &avg(&gaps), &avg(&vt), &avg(&vo), &avg(&mid), &avg(&thr),
                      &b_from, &b_to, &b_w, &b_p, &b_q, &basis],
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

    fn lap(event: &str, d: &str, team: &str, entrant: Option<&str>, ms: f64) -> Lap {
        Lap { event: event.into(), season: event[..4].parse().unwrap(), driver: Some(d.into()), team: team.into(), entrant: entrant.map(Into::into), ms }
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
    fn the_works_entry_stands_for_the_constructor_and_skill_comes_out() {
        let laps = vec![lap("1957-01", "fangio", "maserati", Some("works"), 100_000.0), lap("1957-01", "behra", "maserati", Some("works"), 101_000.0),
                        lap("1957-01", "private", "maserati", Some("privateer"), 104_000.0), lap("1957-01", "moss", "vanwall", Some("vw"), 100_500.0)];
        let s = &seasons(&laps)[&1957];
        let skill = |d: &str| match d { "fangio" => -0.6, "behra" => 0.4, _ => 0.0 };
        let cars = &event_cars(s, &skill)[0];
        // maserati: mean of (0 + 0.6, 1 - 0.4) = 0.6; vanwall: 0.5; the privateer is not the works entry
        assert!((cars["vanwall"] - 0.0).abs() < 1e-9);
        assert!((cars["maserati"] - 0.1).abs() < 1e-9);
    }

    #[test]
    fn early_pairs_leave_out_big_gaps_and_weigh_cars_with_more_drivers_down() {
        let mut laps = Vec::new();
        for r in 1..=4 {
            let e = format!("1960-{r:02}");
            laps.push(lap(&e, "a", "lotus", Some("works"), 100_000.0));
            laps.push(lap(&e, "b", "lotus", Some("works"), 100_000.0 + 300.0 * r as f64));
            laps.push(lap(&e, "c", "cooper", Some("w"), 100_000.0));
            laps.push(lap(&e, "d", "cooper", Some("w"), 106_000.0));
        }
        let rows = early_pairs(&laps);
        assert!(rows.iter().all(|r| r.driver_a == "a" && r.driver_b == "b"), "the 6 % cooper gaps are out");
        assert_eq!(rows.len(), 4);
        // scatter of 0.3, 0.6, 0.9, 1.2 around 0.75, times n/2 = 1
        assert!((rows[0].m2 - 0.15).abs() < 1e-9, "{}", rows[0].m2);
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
        let refs: Vec<&Start> = v.iter().collect();
        let c = counts(&refs);
        assert_eq!((c.starts, c.wins, c.poles, c.pole_wins, c.front, c.front_wins, c.back_wins), (60, 11, 1, 1, 1, 1, 10));
        let b = c.best50.unwrap();
        assert_eq!((b.0.as_str(), b.2), ("2000-10", 11), "the earliest window with the most wins");
        assert!(counts(&refs[..49]).best50.is_none());
    }
}
