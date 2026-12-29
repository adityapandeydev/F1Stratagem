//! Race pace from the laps behind other cars, beside the laps in clear air.
//!
//! A lap within 2 s of the car ahead is the slower of two things: what the driver could do himself behind another car, or what the
//! car ahead allowed. Behind a quicker car it is nearly a measurement; right behind a slower one it only says "at least this quick".
//! Nothing decides between the two beforehand: the density of the lap time is that of the slower of the two.
//!
//! - Own pace behind a car: the pace in clear air plus the usual loss for the gap at the start of the lap ([`Usual::loss`]).
//! - What the car ahead allowed: held cars settle at a gap with a known spread ([`Usual::settled`], [`Usual::spread`]); a gap at the
//!   line wider than that speaks for the driver's own pace.
//! - Laps on which the car ahead changed (a pass, being passed, lapping, being lapped) have usual losses of their own.
//! - Tyres, fuel and track come from the fit of the clear laps. A lap it cannot place (a tyre or lap number no car ran in clear air)
//!   takes them from a fit of all laps together, in which a held lap counts as what the driver could have done (EM).
//! - Every driver's pace is a density over a grid: his clear laps times his other laps. Its middle is the figure, its 80 % its range.
//!
//! The usual losses were measured on 2019, 2021 (cars up to 2021) and 2023, 2025 (cars from 2022), against the pace in clear air of the
//! same drivers in the same races. They are the same for every car. Only the race's own laps say how quick a car is.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use nalgebra::{DMatrix, DVector};

use crate::laps::Lap;

/// The usual losses and gaps of one generation of cars.
#[derive(Debug, Clone, Copy)]
pub struct Usual {
    /// % of a lap, by kind of lap: the same car ahead at both ends with a gap at the start up to 0.5, 0.8, 1.2, 1.6, 2.0 s and more;
    /// then a place gained, a place lost, another car ahead at the same place, being lapped, lapping.
    pub loss: [f64; 11],
    /// Spread of a lap against that of a lap in clear air.
    pub noise: f64,
    /// The gap held cars settle at: middle and spread of its logarithm.
    pub settled: f64,
    pub spread: f64,
}

pub const UP_TO_2021: Usual = Usual {
    loss: [0.3929, -0.0734, -0.0091, 0.1092, 0.0387, -0.0136, 0.2132, 1.2374, 0.2623, 1.6076, 0.235],
    noise: 1.2239,
    settled: -0.2843,
    spread: 0.5625,
};
pub const FROM_2022: Usual = Usual {
    loss: [-0.295, -0.3414, -0.1012, 0.072, 0.0487, -0.0279, 0.169, 1.0199, 0.27, 1.8854, 0.1741],
    noise: 1.2788,
    settled: -0.4553,
    spread: 0.5238,
};

pub fn usual(season: i64) -> &'static Usual {
    if season > 2021 { &FROM_2022 } else { &UP_TO_2021 }
}

/// The method's settings, as a fingerprint input: a change measures every race again.
pub fn identity() -> String {
    format!("{UP_TO_2021:?};{FROM_2022:?};{BANDS:?};{SHARE};{EXTRA};{CLEAR_SHARE};{CLEAR_EXTRA};{SHOWN};{SURE};{MIN_LAPS};{MIN_DRIVERS}")
}

const BANDS: [f64; 5] = [0.5, 0.8, 1.2, 1.6, 2.0];
/// A driver's laps in traffic are alike: they count with this share, and their common error adds this much (% of a lap).
const SHARE: f64 = 0.6;
const EXTRA: f64 = 0.12;
/// The same for his laps in clear air: the variance times this, plus this much.
const CLEAR_SHARE: f64 = 2.5;
const CLEAR_EXTRA: f64 = 0.12;
/// A figure is given with a range (half its 80 %) up to this (% of a lap); wider, the laps say too little.
pub const SHOWN: f64 = 1.0;
/// A team's figure comes from a driver with a range up to this.
pub const SURE: f64 = 0.75;
/// Laps a driver needs, and drivers with clear laps a race needs.
const MIN_LAPS: usize = 5;
const MIN_DRIVERS: usize = 6;
/// Share of laps that say nothing (a mistake, a problem): five times as spread.
const ODD: f64 = 0.03;
/// Within this many seconds a car is behind another.
const BEHIND_S: f64 = 2.0;

/// A lap of the clear-air fit, after its trim.
#[derive(Debug, Clone)]
pub struct ClearLap {
    pub driver: String,
    pub compound: String,
    pub age: f64,
    pub lap: u32,
    pub time: f64,
}

/// One driver's pace against the mean of the drivers with clear laps.
#[derive(Debug, Clone)]
pub struct DriverPace {
    pub driver: String,
    /// Seconds a lap.
    pub gap_s: f64,
    /// The 80 % range (s), and half of it in % of a lap.
    pub range_s: [f64; 2],
    pub half_pct: f64,
    /// Indices into the race's laps: in clear air, and behind or among other cars.
    pub clear: Vec<usize>,
    pub traffic: Vec<usize>,
    grid: Vec<f64>,
    density: Vec<f64>,
}

impl DriverPace {
    /// The pace (s) below which this share of the density lies.
    pub fn at(&self, share: f64) -> f64 {
        quantile(&self.grid, &self.density, share)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Clear,
    Behind,
    Changed,
}

struct Marked {
    index: usize,
    kind: Kind,
    band: usize,
    gap_end: f64,
}

fn normal(u: f64) -> f64 {
    (-0.5 * u * u).exp() / (2.0 * std::f64::consts::PI).sqrt()
}

/// The normal distribution's share below `u`, within 1.2e-7 of its value also far out (Chebyshev fit of erfc, Numerical Recipes).
fn cumulative(u: f64) -> f64 {
    let z = u.abs() / std::f64::consts::SQRT_2;
    let t = 1.0 / (1.0 + 0.5 * z);
    const C: [f64; 10] = [-1.26551223, 1.00002368, 0.37409196, 0.09678418, -0.18628806, 0.27886807, -1.13520398, 1.48851587, -0.82215223, 0.17087277];
    let tail = 0.5 * t * (-z * z + C.iter().rev().fold(0.0, |sum, c| sum * t + c)).exp();
    if u > 0.0 { 1.0 - tail } else { tail }
}

fn quantile(grid: &[f64], density: &[f64], share: f64) -> f64 {
    let (mut sum, mut before) = (0.0, 0.0);
    for (i, w) in density.iter().enumerate() {
        sum += w;
        if sum >= share {
            if i == 0 {
                return grid[0];
            }
            return grid[i - 1] + (grid[i] - grid[i - 1]) * ((share - before) / (sum - before)).clamp(0.0, 1.0);
        }
        before = sum;
    }
    grid[grid.len() - 1]
}

/// Every usable racing lap and its kind. The rules of a usable lap are those of the clear-air fit; only the traffic rule differs.
fn mark(race: &[Lap]) -> Vec<Marked> {
    // each line's crossings in order; the finish line at the end of an in-lap is the pit lane
    let lines: [Vec<(f64, usize)>; 3] = [0, 1, 2].map(|k| {
        let mut v: Vec<(f64, usize)> = (0..race.len())
            .filter(|&i| k < 2 || !race[i].pit_in)
            .filter_map(|i| [race[i].sector1_time, race[i].sector2_time, race[i].time][k].map(|t| (t, i)))
            .collect();
        v.sort_by(|a, b| a.0.total_cmp(&b.0));
        v
    });
    let ahead = |k: usize, i: usize| -> Option<(f64, Option<usize>)> {
        let t = [race[i].sector1_time, race[i].sector2_time, race[i].time][k]?;
        let before = lines[k].partition_point(|(c, _)| *c <= t);
        Some(match lines[k][..before].iter().rev().find(|(_, j)| race[*j].driver != race[i].driver) {
            Some((c, j)) => (t - c, Some(*j)),
            None => (f64::INFINITY, None),
        })
    };
    let at: HashMap<(&str, u32), usize> = race.iter().enumerate().map(|(i, l)| ((l.driver.as_str(), l.lap_number), i)).collect();
    let lap_of = |i: usize, other: Option<usize>| other.map_or(0, |j| race[j].lap_number as i64 - race[i].lap_number as i64);
    let mut out = vec![];
    for (i, l) in race.iter().enumerate() {
        let usable = (l.is_slick() || l.is_wet_tyre()) && l.is_green() && !l.is_pit_lap() && !l.deleted && l.lap_number > 1 && l.accurate
            && l.lap_time.is_some() && l.tyre_life.is_some();
        let (Some(a), Some(b), Some(end)) = (ahead(0, i), ahead(1, i), ahead(2, i)) else { continue };
        if !usable {
            continue;
        }
        let nearest = a.0.min(b.0).min(end.0);
        if nearest > BEHIND_S {
            out.push(Marked { index: i, kind: Kind::Clear, band: 0, gap_end: 99.0 });
            continue;
        }
        let Some(&p) = at.get(&(l.driver.as_str(), l.lap_number - 1)) else { continue };
        let Some(start) = ahead(2, p) else { continue };
        let same = end.1.zip(start.1).is_some_and(|(x, y)| race[x].driver == race[y].driver);
        let gap_end = if end.0.is_finite() { end.0 } else { 99.0 };
        let gap_start = if start.0.is_finite() { start.0 } else { 99.0 };
        if same {
            if gap_start < 6.0 && gap_end < 8.0 {
                out.push(Marked { index: i, kind: Kind::Behind, band: BANDS.iter().filter(|b| **b < gap_start).count(), gap_end: gap_end.max(0.05) });
            }
            continue;
        }
        let (now, then) = (lap_of(i, end.1), lap_of(p, start.1));
        let places = l.position.zip(race[p].position).map_or(0, |(x, y)| x as i64 - y as i64);
        let band = if now > 0 {
            9
        } else if now < 0 || (then < 0 && gap_start <= BEHIND_S) {
            10
        } else if places < 0 {
            6
        } else if places > 0 {
            7
        } else {
            8
        };
        out.push(Marked { index: i, kind: Kind::Changed, band, gap_end: gap_end.max(0.05) });
    }
    out
}

/// Columns: drivers, lap numbers, compounds, and each compound's wear.
struct Columns {
    drivers: BTreeMap<String, usize>,
    laps: BTreeMap<u32, usize>,
    compounds: BTreeMap<String, usize>,
    wear: bool,
}

/// Tyre age in the fits is counted in 20 laps, to keep the columns alike in size.
const AGE: f64 = 20.0;

impl Columns {
    fn new<'a>(rows: impl Iterator<Item = (&'a str, u32, &'a str)> + Clone, wear: bool) -> Self {
        let number = |v: BTreeSet<String>| v.into_iter().enumerate().map(|(i, k)| (k, i)).collect::<BTreeMap<_, _>>();
        Columns {
            drivers: number(rows.clone().map(|r| r.0.to_string()).collect()),
            laps: rows.clone().map(|r| r.1).collect::<BTreeSet<_>>().into_iter().enumerate().map(|(i, k)| (k, i)).collect(),
            compounds: number(rows.map(|r| r.2.to_string()).collect()),
            wear,
        }
    }
    fn width(&self) -> usize {
        self.drivers.len() + self.laps.len() + self.compounds.len() * if self.wear { 2 } else { 1 }
    }
    /// The lap's columns and values without its driver; none when the lap number or compound has no column.
    fn row(&self, lap: u32, compound: &str, age: f64) -> Option<Vec<(usize, f64)>> {
        let c = *self.compounds.get(compound)?;
        let first = self.drivers.len() + self.laps.len();
        let mut r = vec![(self.drivers.len() + self.laps.get(&lap)?, 1.0), (first + c, 1.0)];
        if self.wear {
            r.push((first + self.compounds.len() + c, age / AGE));
        }
        Some(r)
    }
}

/// The fit of the clear laps, able to say what it leaves open.
struct ClearFit {
    columns: Columns,
    beta: DVector<f64>,
    v_t: DMatrix<f64>,
    singular: Vec<f64>,
    /// Spread of a clear lap (s).
    sigma: f64,
    base: f64,
}

impl ClearFit {
    fn new(laps: &[ClearLap], wear: bool) -> Option<Self> {
        let columns = Columns::new(laps.iter().map(|l| (l.driver.as_str(), l.lap, l.compound.as_str())), wear);
        let mut x = DMatrix::zeros(laps.len(), columns.width());
        for (i, l) in laps.iter().enumerate() {
            x[(i, columns.drivers[&l.driver])] = 1.0;
            for (j, v) in columns.row(l.lap, &l.compound, l.age)? {
                x[(i, j)] = v;
            }
        }
        let y = DVector::from_iterator(laps.len(), laps.iter().map(|l| l.time));
        let svd = x.clone().svd(true, true);
        let largest = svd.singular_values.iter().copied().fold(0.0, f64::max);
        let keep: Vec<usize> = (0..svd.singular_values.len()).filter(|&i| svd.singular_values[i] > 1e-9 * largest).collect();
        let v_t = svd.v_t.as_ref()?.select_rows(&keep);
        let u = svd.u.as_ref()?.select_columns(&keep);
        let singular: Vec<f64> = keep.iter().map(|&i| svd.singular_values[i]).collect();
        let mut part = u.transpose() * &y;
        part.iter_mut().zip(&singular).for_each(|(p, s)| *p /= s);
        let beta = v_t.transpose() * part;
        let left = &y - &x * &beta;
        let sigma = (left.norm_squared() / laps.len().saturating_sub(keep.len()).max(1) as f64).sqrt();
        let mut times: Vec<f64> = laps.iter().map(|l| l.time).collect();
        Some(ClearFit { columns, beta, v_t, singular, sigma, base: crate::pace::median(&mut times) })
    }

    /// A combination of the coefficients: its value and its variance per lap variance; none when the laps leave it open.
    fn estimate(&self, row: &[(usize, f64)]) -> Option<(f64, f64)> {
        let mut c = DVector::zeros(self.columns.width());
        row.iter().for_each(|(j, v)| c[*j] += v);
        let inside = &self.v_t * &c;
        let outside = (&c - self.v_t.transpose() * &inside).norm();
        (outside < 1e-6 * c.norm().max(1.0))
            .then(|| (c.dot(&self.beta), inside.iter().zip(&self.singular).map(|(p, s)| (p / s).powi(2)).sum()))
    }
}

/// All laps of the race fitted together, a held lap as what the driver could have done.
struct TogetherFit {
    drivers: BTreeMap<String, f64>,
    /// Lap index -> its time less tyres, fuel and track.
    own: HashMap<usize, f64>,
}

struct Row {
    index: usize,
    driver: String,
    lap: u32,
    compound: String,
    age: f64,
    time: f64,
    kind: Kind,
    band: usize,
    gap_end: f64,
}

impl TogetherFit {
    fn new(rows: &[Row], sigma: f64, base: f64, usual: &Usual, wear: bool) -> Option<Self> {
        let mut count: HashMap<&str, usize> = HashMap::new();
        rows.iter().for_each(|r| *count.entry(r.driver.as_str()).or_default() += 1);
        let rows: Vec<&Row> = rows.iter().filter(|r| count[r.driver.as_str()] >= MIN_LAPS).collect();
        if rows.is_empty() {
            return None;
        }
        let one = base / 100.0;
        let sigma = sigma.max(0.1 * one);
        let columns = Columns::new(rows.iter().map(|r| (r.driver.as_str(), r.lap, r.compound.as_str())), wear);
        let x: Vec<Vec<(usize, f64)>> = rows
            .iter()
            .map(|r| {
                let mut v = columns.row(r.lap, &r.compound, r.age).expect("own column");
                v.push((columns.drivers[&r.driver], 1.0));
                v
            })
            .collect();
        struct Lapse { clear: bool, y: f64, sd: f64, below: f64, at: f64 }
        let l: Vec<Lapse> = rows
            .iter()
            .map(|r| {
                let clear = r.kind == Kind::Clear;
                let v = (r.gap_end.ln() - usual.settled) / usual.spread;
                Lapse {
                    clear,
                    y: r.time - if clear { 0.0 } else { usual.loss[r.band] * one },
                    sd: if clear { sigma } else { usual.noise * sigma },
                    below: if clear { 1.0 } else { cumulative(v) },
                    at: if clear { 0.0 } else { normal(v) / (usual.spread * r.gap_end) },
                }
            })
            .collect();
        let width = columns.width();
        let mut target: Vec<f64> = l.iter().map(|l| l.y).collect();
        let mut weight: Vec<f64> = l.iter().map(|l| if l.clear { 1.0 } else { 0.5 } / (l.sd * l.sd)).collect();
        let mut beta: Option<DVector<f64>> = None;
        let mut fitted = vec![0.0; rows.len()];
        for _ in 0..60 {
            let mut a = DMatrix::<f64>::identity(width, width) * 1e-6;
            let mut b = DVector::<f64>::zeros(width);
            for (i, r) in x.iter().enumerate() {
                for &(j, v) in r {
                    b[j] += weight[i] * v * target[i];
                    for &(k, w) in r {
                        a[(j, k)] += weight[i] * v * w;
                    }
                }
            }
            let next = a.cholesky()?.solve(&b);
            let step = beta.as_ref().map_or(f64::INFINITY, |old| {
                x.iter().map(|r| r.iter().map(|(j, v)| v * (next[*j] - old[*j])).sum::<f64>().abs()).fold(0.0, f64::max)
            });
            for (i, r) in x.iter().enumerate() {
                fitted[i] = r.iter().map(|(j, v)| v * next[*j]).sum();
            }
            beta = Some(next);
            if step < 2e-3 * one {
                break;
            }
            for (i, l) in l.iter().enumerate() {
                let u = (l.y - fitted[i]) / l.sd;
                let (own, held) = (normal(u) / l.sd * l.below, l.at * cumulative(u).max(1e-9));
                let good = (1.0 - ODD) * (own + held);
                let odd = ODD * normal(u / 5.0) / (5.0 * l.sd);
                let share = if l.clear { 1.0 } else { own / (own + held + 1e-300) };
                let quicker = fitted[i] - l.sd * normal(u) / cumulative(u).max(1e-9);
                target[i] = share * l.y + (1.0 - share) * quicker;
                weight[i] = good / (good + odd + 1e-300) / (l.sd * l.sd);
            }
        }
        let beta = beta?;
        Some(TogetherFit {
            own: rows.iter().enumerate().map(|(i, r)| (r.index, r.time - (fitted[i] - beta[columns.drivers[&r.driver]]))).collect(),
            drivers: columns.drivers.iter().map(|(d, j)| (d.clone(), beta[*j])).collect(),
        })
    }
}

const STEP: f64 = 0.01;
const REACH: i64 = 600;

/// The density smeared by a normal spread (% of a lap); beyond the grid's ends nothing comes in.
fn widen(density: &[f64], sd: f64) -> Vec<f64> {
    let reach = ((9.0 * sd / STEP).ceil() as usize).min(density.len() - 1);
    let kernel: Vec<f64> = (0..=reach).map(|k| normal(k as f64 * STEP / sd)).collect();
    (0..density.len())
        .map(|i| {
            let (from, to) = (i.saturating_sub(reach), (i + reach).min(density.len() - 1));
            (from..=to).map(|j| density[j] * kernel[i.abs_diff(j)]).sum()
        })
        .collect()
}

/// Every driver's pace of a race. `clear`: the laps the clear-air fit kept; `wear`: whether it has a wear term; `rates`: tyre wear
/// taken off beforehand (s per lap of age), as it was from the clear laps. None when too few drivers have clear laps.
pub fn driver_paces(race: &[Lap], clear: &[ClearLap], wear: bool, rates: Option<&BTreeMap<&str, f64>>, usual: &Usual) -> Option<Vec<DriverPace>> {
    let fit = ClearFit::new(clear, wear)?;
    let with_clear: Vec<&String> = fit.columns.drivers.keys().collect();
    if with_clear.len() < MIN_DRIVERS {
        return None;
    }
    let marked = mark(race);
    let rows: Vec<Row> = marked
        .iter()
        .filter_map(|m| {
            let l = &race[m.index];
            let (compound, age) = (l.compound.clone()?, l.tyre_life?);
            let off = match rates {
                Some(r) => r.get(compound.as_str())? * age,
                None => 0.0,
            };
            Some(Row { index: m.index, driver: l.driver.clone(), lap: l.lap_number, compound, age, time: l.lap_time? - off, kind: m.kind, band: m.band, gap_end: m.gap_end })
        })
        .collect();
    let one = 100.0 / fit.base; // % of a lap per second
    // the clear laps behind the figure: those the fit kept, not every lap driven in clear air
    let kept: HashSet<(&str, u32)> = clear.iter().map(|c| (c.driver.as_str(), c.lap)).collect();
    let together = TogetherFit::new(&rows, fit.sigma, fit.base, usual, wear);
    let drivers: BTreeSet<&str> = rows.iter().map(|r| r.driver.as_str()).collect();
    let mut out = vec![];
    for driver in drivers {
        let me = fit.columns.drivers.get(driver);
        let others: Vec<usize> = fit.columns.drivers.values().copied().filter(|j| Some(j) != me).collect();
        let mean: Vec<(usize, f64)> = others.iter().map(|j| (*j, 1.0 / others.len() as f64)).collect();
        // his clear laps
        let own = me.and_then(|j| {
            let mut row = vec![(*j, 1.0)];
            row.extend(mean.iter().map(|(k, v)| (*k, -v)));
            fit.estimate(&row)
        });
        let mean_of_others = together.as_ref().map(|t| {
            let v: Vec<f64> = fit.columns.drivers.iter().filter(|(_, j)| Some(*j) != me).filter_map(|(d, _)| t.drivers.get(d).copied()).collect();
            v.iter().sum::<f64>() / v.len() as f64
        });
        // his other laps, as his own pace against the mean of the others: (value %, spread %, band, gap)
        let mut placed: Vec<(f64, f64, &Row)> = vec![];
        let mut unplaced: Vec<&Row> = vec![];
        for r in rows.iter().filter(|r| r.driver == driver && r.kind != Kind::Clear) {
            let known = fit.columns.row(r.lap, &r.compound, r.age).and_then(|mut row| {
                row.extend(&mean);
                fit.estimate(&row)
            });
            match known {
                Some((shared, open)) if open < 1.0 => placed.push((r.time - shared, open, r)),
                _ => unplaced.push(r),
            }
        }
        if let (Some(t), Some(m)) = (&together, mean_of_others.filter(|_| together.as_ref().is_some_and(|t| t.drivers.contains_key(driver)))) {
            placed.extend(unplaced.into_iter().filter_map(|r| Some((t.own.get(&r.index)? - m, 0.5, r))));
        }
        if own.is_none() && placed.len() < MIN_LAPS {
            continue;
        }
        // the grid: % of a lap round the mean, moved for a car far from it
        let guess = own.map(|o| o.0 * one).unwrap_or_else(|| crate::pace::median(&mut placed.iter().map(|p| p.0 * one).collect::<Vec<_>>()));
        let middle = if guess.abs() > 3.0 { guess.round() } else { 0.0 };
        let grid: Vec<f64> = (-REACH..=REACH).map(|k| middle + k as f64 * STEP).collect();
        let mut density = match own {
            Some((g, open)) => {
                let variance = CLEAR_SHARE * open * (one * fit.sigma).powi(2) + CLEAR_EXTRA.powi(2);
                grid.iter().map(|x| (-(x - g * one).powi(2) / (2.0 * variance)).exp()).collect()
            }
            None => vec![1.0; grid.len()],
        };
        if !placed.is_empty() {
            let logs: Vec<f64> = grid
                .iter()
                .map(|x| {
                    placed
                        .iter()
                        .map(|(value, open, r)| {
                            let sd = one * fit.sigma.max(0.1 / one) * usual.noise * (1.0 + open).sqrt();
                            let u = (one * value - usual.loss[r.band] - x) / sd;
                            let v = (r.gap_end.ln() - usual.settled) / usual.spread;
                            let good = normal(u) / sd * cumulative(v) + normal(v) / (usual.spread * r.gap_end) / one * cumulative(u);
                            ((1.0 - ODD) * good + ODD * normal(u / 5.0) / (5.0 * sd) + 1e-300).ln()
                        })
                        .sum::<f64>()
                        * SHARE
                })
                .collect();
            let top = logs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let other = widen(&logs.iter().map(|l| (l - top).exp()).collect::<Vec<_>>(), EXTRA);
            density.iter_mut().zip(other).for_each(|(d, o)| *d *= o);
        }
        let sum: f64 = density.iter().sum();
        if !(sum > 0.0) {
            continue;
        }
        density.iter_mut().for_each(|d| *d /= sum);
        // against the mean of all drivers with clear laps, himself included
        let scale = if me.is_some() { others.len() as f64 / (others.len() + 1) as f64 } else { 1.0 } / one;
        let [lo, middle, hi] = [0.1, 0.5, 0.9].map(|q| quantile(&grid, &density, q));
        out.push(DriverPace {
            driver: driver.to_string(),
            gap_s: middle * scale,
            range_s: [lo * scale, hi * scale],
            half_pct: (hi - lo) / 2.0,
            clear: rows.iter().filter(|r| r.driver == driver && r.kind == Kind::Clear && own.is_some() && kept.contains(&(driver, r.lap))).map(|r| r.index).collect(),
            traffic: placed.iter().map(|p| p.2.index).collect(),
            grid: grid.iter().map(|g| g * scale).collect(),
            density,
        });
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A race of twelve cars on one tyre, 0.1 s a lap apart, stopping at different times. The thirteenth follows the first all race although it is
    /// just as quick, and stops with it.
    fn race(follower: f64) -> Vec<Lap> {
        let mut out = vec![];
        let mut start = vec![0.0; 13];
        for (k, s) in start.iter_mut().enumerate().take(12) {
            *s = 1000.0 + 6.0 * k as f64;
        }
        start[12] = 1000.9;
        let noise = |k: usize, lap: u32| ((k as f64 * 12.9898 + f64::from(lap) * 78.233).sin() * 43758.5453).fract() * 0.1;
        for lap in 1..=50u32 {
            let mut before = f64::NAN;
            for k in [0, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] {
                let stop = 15 + (k % 12) as u32;
                let age = if lap <= stop { lap } else { lap - stop };
                let own = 90.0 + if k == 12 { follower } else { 0.1 * k as f64 } + 0.03 * f64::from(age) - 0.02 * f64::from(lap) + noise(k, lap);
                // the follower cannot go faster than the car ahead lets it: never closer than 0.7 s
                let time = if k == 12 { own.max(before + 0.7 + noise(3, lap).abs() - start[12]) } else { own };
                let end = start[k] + time;
                if k == 0 {
                    before = end;
                }
                out.push(Lap {
                    driver: format!("D{k:02}"), team: format!("T{:02}", k / 2), lap_number: lap, lap_time: Some(time), time: Some(end),
                    sector1_time: Some(start[k] + time / 3.0), sector2_time: Some(start[k] + time * 2.0 / 3.0), stint: Some(1 + u32::from(lap > stop)),
                    pit_in: lap == stop, pit_out: lap == stop + 1, compound: Some("HARD".into()), tyre_life: Some(f64::from(age)), fresh_tyre: Some(true),
                    track_status: Some("1".into()), position: Some(k as u32 + 1), deleted: false, accurate: true,
                });
                start[k] = end;
            }
        }
        out
    }

    #[test]
    fn a_car_stuck_behind_another_has_a_pace_of_its_own() {
        let laps = race(0.0);
        let p = crate::pace::race_pace(&laps, &crate::pace::Recipe::race(2024), 0, 1).unwrap();
        let stuck = p.drivers.iter().find(|d| d.driver == "D12").expect("a figure from the laps behind the other car");
        assert!(stuck.clear_laps < 5 && stuck.laps > 30, "{} of {}", stuck.clear_laps, stuck.laps);
        let [lo, hi] = stuck.interval_pct.unwrap();
        assert!(lo < stuck.gap_pct && stuck.gap_pct < hi && stuck.gap_pct.abs() < 0.6, "{stuck:?}");
        assert!(crate::pace::race_pace(&laps, &crate::pace::Recipe::standard(), 0, 1).unwrap().drivers.iter().all(|d| d.driver != "D12"));
    }

    #[test]
    fn a_clear_lap_the_fit_threw_out_is_not_counted() {
        let laps = race(0.0);
        let all: Vec<ClearLap> = mark(&laps).iter().filter(|m| m.kind == Kind::Clear).map(|m| &laps[m.index])
            .map(|l| ClearLap { driver: l.driver.clone(), compound: l.compound.clone().unwrap(), age: l.tyre_life.unwrap(), lap: l.lap_number, time: l.lap_time.unwrap() }).collect();
        let count = |clear: &[ClearLap]| driver_paces(&laps, clear, true, None, usual(2024)).unwrap().iter().find(|p| p.driver == "D05").unwrap().clear.len();
        let gone = all.iter().position(|l| l.driver == "D05").unwrap();
        let kept: Vec<ClearLap> = all.iter().enumerate().filter(|(i, _)| *i != gone).map(|x| x.1.clone()).collect();
        assert_eq!((count(&all), count(&kept)), (all.iter().filter(|l| l.driver == "D05").count(), count(&all) - 1));
    }

    #[test]
    fn the_normal_share_is_right_in_the_middle_and_far_out() {
        for (u, share) in [(0.0, 0.5), (1.2815515655446004, 0.9), (-3.0, 0.0013498980316300946), (-8.0, 6.22096057427178e-16)] {
            assert!((cumulative(u) / share - 1.0).abs() < 1e-6, "{u}");
        }
    }

    #[test]
    fn a_density_gives_its_middle_and_its_ends() {
        let grid: Vec<f64> = (0..=1000).map(|k| k as f64 / 100.0).collect();
        let flat = vec![1.0 / 1001.0; 1001];
        assert!((quantile(&grid, &flat, 0.5) - 5.0).abs() < 0.02 && (quantile(&grid, &flat, 0.1) - 1.0).abs() < 0.02);
    }
}
