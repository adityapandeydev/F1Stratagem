//! A finished season simulated again, lap by lap, from the pace measured in it, with other drivers in some seats.
//!
//! Everybody keeps the pace they were measured with. A changed seat gets the pace of the car without its drivers plus the new
//! driver's skill at that race, taken to carry over in full. The grid is simulated from qualifying pace and the real grid penalties; real
//! breakdowns and disqualifications stay; accidents, safety cars and stops are drawn. Nothing is forecast.

use std::collections::{BTreeSet, HashMap};

use anyhow::{anyhow, bail, ensure, Context, Result};
use nalgebra::{DMatrix, SymmetricEigen};
use predictor_race_native::sim;
use rayon::prelude::*;

use super::inputs::{guest_name, Breakdown, Kind, MeasuredRace, Penalty, RaceSettings, Season, Settings, Traits, KINDS};
use super::random::{name, For, Stream};
use super::weekend::{accident_chance, apply_penalties, championship, classify, fastest_lap, knockout, GridPenalty};

/// Spread between drivers, % of a lap (the skill fits' own prior): a stand-in without a skill is an average driver.
const STAND_IN: super::inputs::Kinds<f64> = super::inputs::Kinds { race: 0.28, qualifying: 0.30 };
/// What a replay adds to measured pace, % of a lap: a qualifying lap, dry and wet, and a deviation of the seat that lasts the
/// whole season. The best values on the replays of 2018 to 2026.
const QUALIFYING_LAP: f64 = 0.1;
const WET_QUALIFYING_LAP: f64 = 0.7;
const SEASON: f64 = 0.05;

/// A car of a race: `driver` drives it, as good as in `year` (none: the replayed season); `original` drove it.
#[derive(Debug, Clone, PartialEq)]
pub struct Seat {
    pub driver: String,
    pub team: String,
    pub original: String,
    pub year: Option<i64>,
}

impl Seat {
    pub fn name(&self) -> String {
        self.year.map_or_else(|| self.driver.clone(), |year| guest_name(&self.driver, year))
    }

    fn changed(&self) -> bool {
        self.driver != self.original || self.year.is_some()
    }
}

/// Who drives what. Without `year` the two drivers exchange seats in the races `replacing` drove `car`; with `year` the driver as
/// good as in that season takes the seat and `replacing` sits out.
#[derive(Debug, Clone)]
pub struct Swap {
    pub car: String,
    pub replacing: String,
    pub driver: String,
    pub year: Option<i64>,
}

impl Swap {
    pub fn seats(&self, mut seats: Vec<Seat>) -> Vec<Seat> {
        if !seats.iter().any(|s| s.original == self.replacing && s.team == self.car) {
            return seats;
        }
        for s in &mut seats {
            if s.original == self.replacing {
                (s.driver, s.year) = (self.driver.clone(), self.year);
            } else if self.year.is_none() && s.original == self.driver {
                s.driver = self.replacing.clone();
            }
        }
        seats
    }

    /// The original drivers whose seats use the car without its drivers, with the swap and without it, so that the two seasons
    /// differ by nothing but the driver.
    pub fn own(&self) -> BTreeSet<&str> {
        let mut own = BTreeSet::from([self.replacing.as_str()]);
        if self.year.is_none() {
            own.insert(&self.driver);
        }
        own
    }
}

/// Draws of every skill, race and qualifying together.
struct Skills {
    draws: usize,
    column: HashMap<(usize, String, Option<i64>), usize>,
    /// where the qualifying skills begin
    qualifying: usize,
    /// per skill its figure at every race
    by_race: Vec<Vec<f64>>,
    /// draw by draw, one column per skill
    deviation: Vec<f64>,
}

impl Skills {
    fn new(season: &Season, draws: usize, seed: u64) -> Result<Self> {
        let race = season.params.race.len();
        let size = race + season.params.qualifying.len();
        let mut cov = DMatrix::<f64>::zeros(size, size);
        let (mut column, mut by_race) = (HashMap::new(), vec![vec![]; size]);
        for (k, kind) in KINDS.into_iter().enumerate() {
            let (offset, block) = (k * race, season.cov.get(kind));
            ensure!(block.len() == season.params.get(kind).len(), "one row of the covariance per skill");
            for (i, row) in block.iter().enumerate() {
                ensure!(row.len() == block.len(), "a square covariance");
                for (j, &value) in row.iter().enumerate() {
                    cov[(offset + i, offset + j)] = value;
                }
            }
            for (i, p) in season.params.get(kind).iter().enumerate() {
                column.insert((k, p.driver.clone(), p.season), offset + i);
                ensure!(p.by_race.len() == season.races.len(), "a skill of {} at every race", p.driver);
                by_race[offset + i].clone_from(&p.by_race);
            }
        }
        for c in &season.together {
            let (i, j) = (c.race, race + c.qualifying);
            (cov[(i, j)], cov[(j, i)]) = (c.cov, c.cov);
        }
        // between two drivers race and one lap are taken as apart: tiny negative values are cut
        let eigen = SymmetricEigen::new(cov);
        let mut root = eigen.eigenvectors.clone();
        for (mut col, value) in root.column_iter_mut().zip(eigen.eigenvalues.iter()) {
            col *= value.max(0.0).sqrt();
        }
        let streams: Vec<Stream> = (0..size).map(|j| Stream::new(seed, For::Skill, 0, j as u64)).collect();
        let normal = DMatrix::from_fn(size, draws, |j, d| streams[j].normal(d));
        Ok(Skills { draws, column, qualifying: race, by_race, deviation: (root * normal).as_slice().to_vec() })
    }

    /// The skill of a driver in a season; without one the driver's wet adjustment.
    fn at(&self, kind: Kind, driver: &str, season: Option<i64>) -> Option<usize> {
        self.column.get(&(kind as usize, driver.to_owned(), season)).copied()
    }

    fn deviation(&self, draw: usize, at: usize) -> f64 {
        self.deviation[draw * self.by_race.len() + at]
    }

    /// `race`: its place in the season.
    fn value(&self, draw: usize, at: Option<usize>, race: usize) -> f64 {
        at.map_or(0.0, |at| self.by_race[at][race] + self.deviation(draw, at))
    }
}

/// One simulated Grand Prix or sprint: draws x seats, row by row.
pub struct Race {
    pub event: String,
    pub sprint: bool,
    pub seats: Vec<Seat>,
    pub places: Vec<usize>,
    pub retired: Vec<bool>,
    pub points: Vec<f64>,
}

/// A simulated season; `points` and `rank` draw by draw, one column per driver of `drivers`.
pub struct Simulated {
    pub draws: usize,
    pub races: Vec<Race>,
    pub drivers: Vec<String>,
    pub points: Vec<f64>,
    pub rank: Vec<usize>,
}

pub struct Replay {
    pub season: Season,
    pub settings: Settings,
    /// attack and defence by driver name, a driver of another season under their `guest_name`
    pub traits: HashMap<String, Traits>,
    /// cars out in every draw: (event, sprint, driver) -> the lap, 0.5 for a disqualification
    out: HashMap<(String, bool, String), f64>,
    penalties: Vec<Penalty>,
}

/// One session to classify.
struct Session<'a> {
    race: &'a RaceSettings,
    round: usize,
    sprint: bool,
    seats: &'a [Seat],
}

impl Replay {
    pub fn new(season: Season, settings: Settings, breakdowns: &[Breakdown], penalties: &[Penalty]) -> Result<Self> {
        ensure!(season.season == settings.season, "inputs of {} with settings of {}", season.season, settings.season);
        let mut out = HashMap::new();
        for b in breakdowns {
            out.insert((b.event_key.clone(), b.sprint, b.driver.clone()), 1.0 + f64::from(b.laps));
        }
        for d in &settings.disqualified {
            out.insert((d.event_key.clone(), d.session == "sprint", d.driver_id.clone()), 0.5);
        }
        let traits = settings.drivers.clone();
        Ok(Replay { season, settings, traits, out, penalties: penalties.to_vec() })
    }

    /// The races that are simulated: those measured that have settings (a sealed race has none).
    pub fn races(&self) -> Vec<(&MeasuredRace, &RaceSettings)> {
        let settings: HashMap<&str, &RaceSettings> = self.settings.races.iter().map(|r| (r.event_key.as_str(), r)).collect();
        self.season.races.iter().filter_map(|m| Some((m, *settings.get(m.event_key.as_str())?))).collect()
    }

    /// The cars that took the start.
    pub fn seats(&self, measured: &MeasuredRace, race: &RaceSettings) -> Result<Vec<Seat>> {
        let team: HashMap<&str, &str> = measured.seats.iter().map(|s| (s.driver.as_str(), s.team.as_str())).collect();
        race.cars
            .iter()
            .map(|c| {
                let d = &c.driver_id;
                let team = team.get(d.as_str()).with_context(|| format!("{}: no seat of {d}, who started", race.event_key))?;
                Ok(Seat { driver: d.clone(), team: (*team).to_owned(), original: d.clone(), year: None })
            })
            .collect()
    }

    /// Pace of every seat in every draw, % slower than the quickest.
    fn pace(&self, kind: Kind, measured: &MeasuredRace, round: usize, seats: &[Seat], skills: &Skills, seed: u64,
            own: &BTreeSet<&str>) -> Result<Vec<f64>> {
        let (n, spread) = (seats.len(), &self.season.spreads);
        let at = self.season.races.iter().position(|r| r.event_key == measured.event_key).context("a race of the season")?;
        let mut out = vec![0.0; skills.draws * n];
        let (day_for, car_for) = match kind {
            Kind::Race => (For::RaceDay, For::RaceCar),
            Kind::Qualifying => (For::QualifyingDay, For::QualifyingCar),
        };
        for (i, seat) in seats.iter().enumerate() {
            let who = name(&seat.original);
            let day = Stream::new(seed, day_for, round, who);
            let before = measured.seats.iter().find(|s| s.driver == seat.original);
            let lap = before.and_then(|s| match kind {
                Kind::Race => s.race.as_ref().map(|p| (p.gap_pct, (spread.c * p.range_var).sqrt())),
                Kind::Qualifying => s.qualifying.as_ref().map(|p| (p.gap_pct, 0.0)),
            });
            let own = own.contains(seat.original.as_str());
            if let (Some((gap, sd)), false, false) = (lap, seat.changed(), own) {
                (0..skills.draws).for_each(|d| out[d * n + i] = gap + sd * day.normal(d));
                continue;
            }
            let car = measured.cars.iter().find(|c| c.team == seat.team).with_context(|| format!("no car of {}", seat.team))?.get(kind);
            let car = car.with_context(|| format!("{}: no {kind:?} pace of {}", measured.event_key, seat.team))?;
            let offset = if kind == Kind::Race { 0 } else { skills.qualifying };
            let coef: Vec<(usize, f64)> = car.coef.iter().map(|(&i, &c)| (offset + i, c)).collect();
            let form = match kind {
                Kind::Race => spread.tau,
                Kind::Qualifying if car.wet_share >= 0.5 => spread.tau_q_wet,
                Kind::Qualifying => spread.tau_q_dry,
            } / std::f64::consts::SQRT_2;
            let year = seat.year.unwrap_or(self.season.season);
            let skill = skills.at(kind, &seat.driver, Some(year));
            if skill.is_none() && (seat.changed() || own) {
                bail!("no {kind:?} skill of {} in {year}", seat.driver);
            }
            let wet = skills.at(kind, &seat.name(), None);
            let (chassis, stand_in) = (Stream::new(seed, car_for, round, name(&seat.team)),
                                       Stream::new(seed, For::StandIn, round * 2 + kind as usize, who));
            for d in 0..skills.draws {
                let without: f64 = car.raw_pct + car.noise_var.sqrt() * chassis.normal(d) + coef.iter().map(|&(i, c)| c * skills.deviation(d, i)).sum::<f64>();
                let driver = match skill {
                    Some(i) => skills.value(d, Some(i), at),
                    None => STAND_IN.get(kind) * stand_in.normal(d),
                };
                out[d * n + i] = without + driver + car.wet_share * skills.value(d, wet, at) + form * day.normal(d);
            }
        }
        Ok(out)
    }

    /// Qualifying places of every draw, from pace and a lap of noise per part of qualifying.
    fn qualifying(&self, pace: &[f64], round: usize, seats: &[Seat], lap: f64, seed: u64, purpose: For) -> Vec<usize> {
        let n = seats.len();
        let streams: Vec<Stream> = seats.iter().map(|s| Stream::new(seed, purpose, round, name(&s.original))).collect();
        let mut out = vec![0; pace.len()];
        for (d, (places, pace)) in out.chunks_mut(n).zip(pace.chunks(n)).enumerate() {
            knockout(n, |part, car| pace[car] + lap * streams[car].normal(3 * d + part), places);
        }
        out
    }

    /// Starting slots after the weekend's real grid penalties: a car keeps its own, a driver's go when somebody else
    /// drives the car.
    fn grid(&self, s: &Session, mut slots: Vec<usize>) -> Vec<usize> {
        let mut found: Vec<Option<GridPenalty>> = vec![None; s.seats.len()];
        for p in self.penalties.iter().filter(|p| p.event_key == s.race.event_key && p.sprint == s.sprint) {
            for (seat, found) in s.seats.iter().zip(&mut found) {
                if seat.original == p.driver && (p.of_car || !seat.changed()) {
                    let sum = found.get_or_insert_default();
                    sum.places += i64::from(p.places.unwrap_or(0));
                    sum.back |= p.back_of_grid;
                    sum.pit_lane |= p.pit_lane;
                }
            }
        }
        if found.iter().any(Option::is_some) {
            slots.chunks_mut(s.seats.len()).for_each(|row| apply_penalties(row, &found, s.race.grid_rule == "art42"));
        }
        slots
    }

    /// The simulator's race: a sprint is a third of the laps without pit stops.
    pub fn simulator(&self, race: &RaceSettings, sprint: bool, traits: &[Traits], pace: &[f64]) -> Result<sim::Race> {
        let s = &self.settings;
        let laps = if sprint { race.laps.div_ceil(3).max(1) } else { race.laps };
        let mut strategy = sim::Strategy { wear: 0.0, pit_loss: 0.0, sc_ratio: 1.0, stops_mean: 1.0, stint_noise: 0.0, window: 0,
                                           residuals: vec![], deviate: vec![], team: vec![], team_mean: vec![], team_sd: vec![] };
        if !sprint {
            strategy = sim::Strategy {
                wear: race.wear,
                pit_loss: race.pit_loss,
                sc_ratio: race.neutral_stop_ratio,
                stops_mean: race.stops,
                window: s.stop_window,
                residuals: s.slow_stops.clone(),
                deviate: stop_changes(&s.stop_changes, s.stop_bands, pace, traits.len()),
                team: race.cars.iter().filter_map(|c| c.wear_team).collect(),
                team_mean: race.team_wear_mean.clone(),
                team_sd: race.team_wear_sd.clone(),
                ..strategy
            };
        }
        Ok(sim::Race {
            coef: race.pass_coef.as_slice().try_into().context("six pass coefficients")?,
            term: race.circuit_term,
            laps,
            start_noise: 0.0,
            start_spacing: s.start_spacing,
            scale: s.lap_noise_pct * race.lap_seconds / 100.0,
            battle_gap: s.battle_gap,
            min_follow: s.min_follow,
            follow: s.follow.clone(),
            follow_release: s.follow_release,
            windows: s.stop_shares.clone(),
            attack: traits.iter().map(|t| t.attack).collect(),
            defence: traits.iter().map(|t| t.defence).collect(),
            exit_shift: race.exit_shift,
            neutral: sim::Neutral {
                hazard: race.neutral_hazard[..laps].to_vec(),
                kinds: race.neutral_kinds,
                lengths: [race.neutral_laps.sc.clone(), race.neutral_laps.vsc.clone(), race.neutral_laps.red.clone()],
                sc_gap: s.sc_gap,
                red_end: race.red_end,
            },
            strategy,
        })
    }

    /// One session run and classified.
    fn session(&self, s: &Session, pace: &[f64], grid: &[usize], seed: u64) -> Result<Race> {
        let (n, set) = (s.seats.len(), &self.settings);
        let traits: Vec<Traits> = s.seats.iter().map(|seat| self.traits.get(&seat.name()).copied().unwrap_or_default()).collect();
        let race = self.simulator(s.race, s.sprint, &traits, pace)?;
        let seconds: Vec<f64> = pace.iter().map(|p| p * s.race.lap_seconds / 100.0).collect();
        ensure!(seconds.iter().all(|x| x.is_finite()), "{}: a pace is not a number", s.race.event_key);
        let slots: Vec<f64> = grid.iter().map(|&g| g as f64).collect();
        let (run_for, accident_for) = if s.sprint { (For::SprintSimulator, For::SprintAccident) } else { (For::Simulator, For::Accident) };
        let run = Stream::new(seed, run_for, s.round, 0).seed();
        let order = sim::simulate(&race, &seconds, &slots, n, run, false, None).map_err(|e| anyhow!("{}: {e}", s.race.event_key))?;

        let luck: Vec<Stream> = s.seats.iter().map(|seat| Stream::new(seed, accident_for, s.round, name(&seat.original))).collect();
        let fastest = Stream::new(seed, For::FastestLap, s.round, 0);
        let key = |seat: &Seat| (s.race.event_key.clone(), s.sprint, seat.original.clone());
        let broken: Vec<f64> = s.seats.iter().map(|seat| self.out.get(&key(seat)).copied().unwrap_or(0.0)).collect();
        let (table, scale) = if s.sprint { (&set.points.sprint, set.sprint_accident_share) } else { (&set.points.race, 1.0) };
        let share = if s.sprint { 1.0 } else { s.race.points_share };
        let bonus = set.fastest_lap_point && !s.sprint && share == 1.0;
        let (mut places, mut retired, mut points) = (vec![0; order.len()], vec![false; order.len()], vec![0.0; order.len()]);
        for (d, order) in order.chunks(n).enumerate() {
            let row = d * n..(d + 1) * n;
            let (places, retired, points) = (&mut places[row.clone()], &mut retired[row.clone()], &mut points[row.clone()]);
            for (car, slot) in grid[row].iter().enumerate() {
                let chance = scale * accident_chance(s.race.cars[car].accident, *slot, set.accident_by_slot.level, set.accident_by_slot.slope);
                retired[car] = broken[car] == 0.0 && luck[car].uniform(d) < chance;
            }
            classify(order, retired, &broken, places);
            for car in 0..n {
                retired[car] |= broken[car] > 0.0;
                points[car] = if retired[car] { 0.0 } else { table.get(places[car] - 1).copied().unwrap_or(0.0) * share };
            }
            if let (true, Some(car)) = (bonus, fastest_lap(places, retired, &set.fastest_by_place, fastest.uniform(d))) {
                points[car] += f64::from(u8::from(places[car] <= 10));
            }
        }
        Ok(Race { event: s.race.event_key.clone(), sprint: s.sprint, seats: s.seats.to_vec(), places, retired, points })
    }

    fn weekend(&self, measured: &MeasuredRace, race: &RaceSettings, skills: &Skills, seed: u64, swap: Option<&Swap>,
               own: &BTreeSet<&str>) -> Result<Vec<Race>> {
        let round: usize = race.event_key[5..].parse().context("the round of an event key")?;
        let mut seats = self.seats(measured, race)?;
        if let Some(swap) = swap {
            seats = swap.seats(seats);
        }
        let qualifying = self.pace(Kind::Qualifying, measured, round, &seats, skills, seed, own)?;
        let mut pace = self.pace(Kind::Race, measured, round, &seats, skills, seed, own)?;
        for (i, seat) in seats.iter().enumerate() {
            let lasting = Stream::new(seed, For::Season, 0, name(&seat.original));
            (0..skills.draws).for_each(|d| pace[d * seats.len() + i] += SEASON * lasting.normal(d));
        }
        let wet = measured.seats.iter().any(|s| s.qualifying.as_ref().is_some_and(|q| q.wet));
        let lap = if wet { WET_QUALIFYING_LAP } else { QUALIFYING_LAP };
        let mut slots = self.qualifying(&qualifying, round, &seats, lap, seed, For::Lap);
        let mut out = vec![];
        if race.sprint {
            let first = if self.settings.sprint_sets_grid { slots.clone() } else { self.qualifying(&qualifying, round, &seats, lap, seed, For::SprintLap) };
            let s = Session { race, round, sprint: true, seats: &seats };
            let sprint = self.session(&s, &pace, &self.grid(&s, first), seed)?;
            if self.settings.sprint_sets_grid {
                slots = sprint.places.clone();
            }
            out.push(sprint);
        }
        let s = Session { race, round, sprint: false, seats: &seats };
        out.push(self.session(&s, &pace, &self.grid(&s, slots), seed)?);
        Ok(out)
    }

    /// The season, `draws` times. The same `seed` gives everything but the changed seats the same luck.
    pub fn run(&self, draws: usize, seed: u64, swap: Option<&Swap>, own: &BTreeSet<&str>) -> Result<Simulated> {
        ensure!(draws > 0, "at least one simulated season");
        let skills = Skills::new(&self.season, draws, seed)?;
        let weekends: Vec<Vec<Race>> = self.races().par_iter().map(|(m, r)| self.weekend(m, r, &skills, seed, swap, own)).collect::<Result<_>>()?;
        let races: Vec<Race> = weekends.into_iter().flatten().collect();
        let mut drivers: Vec<String> = vec![];
        let at: Vec<Vec<usize>> = races.iter().map(|r| r.seats.iter().map(|s| {
            let who = s.name();
            drivers.iter().position(|d| *d == who).unwrap_or_else(|| {
                drivers.push(who);
                drivers.len() - 1
            })
        }).collect()).collect();
        let n = drivers.len();
        let deepest = races.iter().map(|r| r.seats.len()).max().unwrap_or(0);
        let (mut points, mut rank) = (vec![0.0; draws * n], vec![0; draws * n]);
        points.par_chunks_mut(n).zip(rank.par_chunks_mut(n)).enumerate().for_each(|(d, (points, rank))| {
            let mut finishes = vec![vec![0u16; deepest + 1]; n];
            for (race, at) in races.iter().zip(&at) {
                for (car, &driver) in at.iter().enumerate() {
                    let k = d * at.len() + car;
                    points[driver] += race.points[k];
                    if !race.sprint && !race.retired[k] {
                        finishes[driver][race.places[k]] += 1;
                    }
                }
            }
            rank.copy_from_slice(&championship(points, &finishes));
        });
        Ok(Simulated { draws, races, drivers, points, rank })
    }
}

/// Each car's three chances of another number of stops, by the rank of its mean pace: front, middle, back.
fn stop_changes(table: &[[f64; 3]], bands: [usize; 2], pace: &[f64], n: usize) -> Vec<f64> {
    if table.is_empty() {
        return vec![];
    }
    let mut mean = vec![0.0; n];
    pace.chunks(n).for_each(|row| row.iter().zip(&mut mean).for_each(|(p, m)| *m += p));
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| mean[a].total_cmp(&mean[b]));
    let mut out = vec![0.0; 3 * n];
    for (k, car) in order.into_iter().enumerate() {
        let band = usize::from(k + 1 > bands[0]) + usize::from(k + 1 > bands[1]);
        out[3 * car..3 * car + 3].copy_from_slice(&table[band]);
    }
    out
}
