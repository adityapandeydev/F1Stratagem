//! The chance of winning after a lap, from what was known when that lap ended.
//!
//! A driver's score is a weighted sum of [`FIGURES`]: where they are, how far behind, the same with the stops still to come paid, pace,
//! and what was known before the start. The chances are the softmax of the scores. The weights change over the race (straight lines
//! between [`KNOTS`]), with an addition behind a safety car that fades after the restart, and are fitted by maximum likelihood on who won earlier races.

use std::collections::HashMap;

use rayon::prelude::*;

use super::races::Race;

/// What a stop costs (s) at a circuit with fewer than [`PRICED`] stops measured before.
const STOP_S: f64 = 22.0;
const PRICED: usize = 10;
/// A measured stop outside this is a repair or a mistake in the record.
const STOP_RANGE: std::ops::Range<f64> = 8.0..45.0;
/// Behind a safety car a stop costs this share of it.
const SLOW_STOP: f64 = 0.6;
/// The whole field this much slower than its usual lap: a safety car or a downpour.
const SLOW: f64 = 1.18;
/// After a restart the gaps are still closed up and say little; what the safety car changed fades by half in this many laps. Without it
/// the favourite's chance falls by eight points at every restart, although such favourites win as often as was said before it.
const RESTART: f64 = 2.0;
/// Pace is taken from laps at most this much slower.
const FREE: f64 = 1.12;
/// Laps the pace is the middle of, and the laps' worth of doubt it is drawn towards the field by.
const PACE_LAPS: usize = 10;
const PACE_DOUBT: f64 = 4.0;
/// A race ends after two hours.
const LIMIT_S: f64 = 7200.0;
/// How fast form fades, per race: the driver's, the car's.
const FORM: [f64; 2] = [0.12, 0.08];
const NO_FORM: f64 = 0.05;

pub fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    (v[(n - 1) / 2] + v[n / 2]) / 2.0
}

/// One driver as a lap ended.
#[derive(Debug, Clone, Default)]
pub struct Driver {
    pub car: usize,
    pub place: usize,
    /// Behind the first (s); a car in the pit lane has its stop paid already.
    pub gap: f64,
    /// Laps since the last stop, and the stops made.
    age: f64,
    stops: f64,
    /// A lap slower than the quickest's (s), over the last free laps.
    pace: f64,
    grid: f64,
    /// Behind pole (%).
    qualifying: f64,
    form: [f64; 2],
    /// Stops made after this lap: known only for races that are over, to learn from.
    later: f64,
}

/// A race as one of its laps ended; lap 0 is the start.
#[derive(Debug, Clone)]
pub struct Moment {
    pub race: usize,
    pub lap: usize,
    left: f64,
    pub slow: bool,
    /// How much of a safety car is still felt: 1 behind it, fading after the restart.
    closed: f64,
    pub drivers: Vec<Driver>,
    winner: usize,
    stop_s: f64,
    /// The chance that a car at the front lasts another lap.
    lasts: f64,
}

impl Moment {
    fn done(&self) -> f64 {
        self.lap as f64 / (self.lap as f64 + self.left)
    }
}

/// What earlier races tell about the next one.
struct Before {
    driver: HashMap<String, f64>,
    team: HashMap<String, f64>,
    stops: HashMap<String, Vec<f64>>,
    /// Laps begun by the first three, and those not completed.
    begun: f64,
    ended: f64,
}

/// Every lap but the last of every race with chances, in order. Races must be in order too: each adds to what the next one knows.
pub fn moments(races: &[Race]) -> Vec<Moment> {
    let mut before = Before { driver: HashMap::new(), team: HashMap::new(), stops: HashMap::new(), begun: 1000.0, ended: 3.0 };
    let mut out = vec![];
    for (i, race) in races.iter().enumerate() {
        if race.missing().is_none() {
            of_race(i, race, &mut before, &mut out);
        }
        for car in &race.cars {
            let did = car.finish.map_or(0.0, |f| 1.0 / f as f64);
            for (form, id, fade) in [(&mut before.driver, &car.driver, FORM[0]), (&mut before.team, &car.team, FORM[1])] {
                let f = form.entry(id.clone()).or_insert(NO_FORM);
                *f += fade * (did - *f);
            }
        }
    }
    out
}

fn of_race(index: usize, race: &Race, before: &mut Before, out: &mut Vec<Moment>) {
    let winner = race.winner().expect("a race with a winner");
    let pole = race.cars.iter().filter_map(|c| c.lap_ms).fold(f64::INFINITY, f64::min);
    let form = |m: &HashMap<String, f64>, id: &str| m.get(id).copied().unwrap_or(NO_FORM);
    let start: Vec<Driver> = race.cars.iter().enumerate().map(|(car, c)| Driver {
        car,
        grid: if c.grid > 0 { c.grid as f64 } else { race.cars.len() as f64 },
        qualifying: c.lap_ms.map_or(3.0, |t| ((t / pole - 1.0) * 100.0).min(5.0)),
        form: [form(&before.driver, &c.driver), form(&before.team, &c.team)],
        ..Default::default()
    }).collect();
    let stop_s = match before.stops.get(&race.circuit) {
        Some(v) if v.len() >= PRICED => median(&mut v.clone()),
        _ => STOP_S,
    };
    let lasts = 1.0 - before.ended / before.begun;
    let mut grid = start.clone();
    grid.sort_by(|a, b| a.grid.total_cmp(&b.grid));
    grid.iter_mut().enumerate().for_each(|(i, d)| d.place = i + 1);
    let moment = |lap, left, slow, closed, drivers| Moment { race: index, lap, left, slow, closed, drivers, winner, stop_s, lasts };
    out.push(moment(0, race.scheduled as f64, false, 0.0, grid));

    // the field's middle lap time, without the laps into and out of the pits
    let stopping = |c: usize, lap: usize| race.cars[c].stops.iter().any(|&s| s == lap || s + 1 == lap);
    let field: Vec<f64> = (1..=race.laps).map(|k| median(&mut (0..race.cars.len()).filter(|&c| !stopping(c, k)).filter_map(|c| race.cars[c].lap(k)).collect::<Vec<_>>())).collect();
    let field = |lap: usize| field[lap - 1];
    let (mut elapsed, mut laps): (f64, Vec<f64>) = (0.0, vec![]);
    let mut free: Option<f64> = None; // laps since the restart
    for k in 1..race.laps {
        let mut on: Vec<(usize, f64)> = race.cars.iter().enumerate().filter_map(|(i, c)| Some((i, c.at(k)?))).collect();
        on.sort_by(|a, b| a.1.total_cmp(&b.1));
        let mid = field(k);
        if mid.is_finite() {
            laps.insert(laps.partition_point(|x| *x < mid), mid);
        }
        // a third of the way up: neither a lap on an empty tank nor one in traffic
        let usual = if laps.is_empty() { 90.0 } else { laps[(laps.len() - 1) / 3] };
        elapsed += if mid.is_finite() { mid.min(usual * 2.0) } else { usual * 1.1 };
        let left = (race.scheduled.saturating_sub(k) as f64).min(((LIMIT_S - elapsed) / usual).ceil()).max(1.0);
        let slow = mid > usual * SLOW;
        // a race halted during the lap: the wait is no gap
        let (mut waited, mut last) = (0.0, on[0].1);
        for x in &mut on {
            let gap = x.1 - last;
            last = x.1;
            if gap > usual * 4.0 {
                waited += gap - 1.0;
            }
            x.1 -= waited;
        }
        // a car crossing the line in the pit lane still has most of its stop to pay
        for x in on.iter_mut().filter(|x| waited == 0.0 && race.cars[x.0].stops.contains(&k)) {
            let paid = race.cars[x.0].lap(k).filter(|_| mid.is_finite()).map_or(0.0, |t| t - mid).max(0.0);
            x.1 += (stop_s - paid).max(0.0) * if slow { SLOW_STOP } else { 1.0 };
        }
        on.sort_by(|a, b| a.1.total_cmp(&b.1));
        let pace: Vec<Option<f64>> = on.iter().map(|&(c, _)| {
            let mut v: Vec<f64> = (2..=k).rev().filter(|&j| !stopping(c, j) && field(j) < usual * FREE).filter_map(|j| Some(race.cars[c].lap(j)? - field(j))).take(PACE_LAPS).collect();
            let n = v.len() as f64;
            (n > 0.0).then(|| median(&mut v) * n / (n + PACE_DOUBT))
        }).collect();
        let quickest = pace.iter().flatten().copied().reduce(f64::min).unwrap_or(0.0);
        let drivers = on.iter().zip(&pace).enumerate().map(|(i, (&(c, t), pace))| {
            let made = race.cars[c].stops.partition_point(|&s| s <= k);
            let last = made.checked_sub(1).map_or(0, |i| race.cars[c].stops[i]);
            Driver { place: i + 1, gap: t - on[0].1, age: (k - last) as f64, stops: made as f64, pace: (pace.unwrap_or(1.0) - quickest).min(4.0), later: (race.cars[c].stops.len() - made) as f64, ..start[c].clone() }
        }).collect();
        free = if slow { Some(0.0) } else { free.map(|f| f + 1.0) };
        let closed = free.map_or(0.0, |f| 0.5f64.powf((f - 1.0).max(0.0) / RESTART));
        out.push(moment(k, left, slow, closed, drivers));
    }

    // for the races to come: the price of a stop here, and how often a car at the front did not last
    let typical = median(&mut laps);
    for car in &race.cars {
        for &s in car.stops.iter().filter(|&&s| s > 1 && s < race.laps && [s, s + 1].iter().all(|&k| field(k) < typical * FREE)) {
            if let Some(cost) = car.lap(s).zip(car.lap(s + 1)).map(|(a, b)| a + b - field(s) - field(s + 1)).filter(|c| STOP_RANGE.contains(c)) {
                before.stops.entry(race.circuit.clone()).or_default().push(cost);
            }
        }
    }
    for k in 1..race.laps {
        let mut on: Vec<(f64, usize)> = race.cars.iter().enumerate().filter_map(|(i, c)| Some((c.at(k)?, i))).collect();
        on.sort_by(|a, b| a.0.total_cmp(&b.0));
        before.begun += on.len().min(3) as f64;
        before.ended += on.iter().take(3).filter(|x| race.cars[x.1].at(k + 1).is_none()).count() as f64;
    }
    // the older, the less it counts
    before.begun *= 0.99;
    before.ended *= 0.99;
}

/// How many stops a car still makes: the average of earlier races, by the share of the race left and the age of the tyres.
struct Owed(Vec<(f64, f64)>);

const PARTS: usize = 12;

impl Owed {
    fn cell(m: &Moment, d: &Driver) -> usize {
        let all = m.lap as f64 + m.left;
        let part = |x: f64| ((x * PARTS as f64) as usize).min(PARTS - 1);
        (part(m.left / all) * PARTS + part(d.age / all * 2.0)) * 2 + m.slow as usize
    }

    /// From the first eight of every lap.
    fn learn(ms: &[&Moment]) -> Self {
        let mut cells = vec![(0.0, 0.0); PARTS * PARTS * 2];
        for m in ms.iter().filter(|m| m.lap > 0) {
            for d in m.drivers.iter().take(8) {
                let c = &mut cells[Self::cell(m, d)];
                *c = (c.0 + d.later, c.1 + 1.0);
            }
        }
        Owed(cells)
    }

    /// Few cases lean on the same state with or without a safety car.
    fn of(&self, m: &Moment, d: &Driver) -> f64 {
        let i = Self::cell(m, d);
        let ((sum, n), (other, k)) = (self.0[i], self.0[i ^ 1]);
        (sum + 20.0 * if k > 0.0 { other / k } else { 0.5 }) / (n + 20.0)
    }
}

pub const FIGURES: usize = 17;
/// Shares of the race run; the start has weights of its own.
const KNOTS: [f64; 8] = [0.0, 0.08, 0.2, 0.4, 0.6, 0.8, 0.92, 1.0];
const START: usize = KNOTS.len();
const SLOWED: usize = START + 1;
const WEIGHTS: usize = (SLOWED + 1) * FIGURES;
/// How strongly weights are held near zero and near their neighbours in time.
const HOLD: f64 = 0.3;
/// Seasons after which a race counts half.
const HALF: f64 = 8.0;

/// Behind by this many times what can be made up is hopeless, and further behind no more so.
const HOPELESS: f64 = 4.0;

fn figures(m: &Moment, owed: &Owed) -> Vec<[f64; FIGURES]> {
    let stop = m.stop_s * if m.slow { SLOW_STOP } else { 1.0 };
    // behind once the stops to come are paid, the next one at today's price
    let paid: Vec<f64> = m.drivers.iter().map(|d| {
        let o = if m.lap == 0 { 0.0 } else { owed.of(m, d) };
        d.gap + stop * o.min(1.0) + m.stop_s * (o - 1.0).max(0.0)
    }).collect();
    let first = paid.iter().copied().fold(f64::INFINITY, f64::min);
    // and once half of the pace of the last laps has worked for up to thirty more
    let run: Vec<f64> = m.drivers.iter().zip(&paid).map(|(d, p)| p - first + d.pace * m.left.min(30.0) * 0.5).collect();
    let ahead = run.iter().copied().fold(f64::INFINITY, f64::min);
    // what can be made up in the laps left (s)
    let reach = 5.0 * m.left.sqrt();
    let far = |gap: f64| (gap / reach).min(HOPELESS);
    m.drivers.iter().enumerate().map(|(i, d)| {
        let (gap, paid, run) = (d.gap.min(120.0), (paid[i] - first).min(120.0), (run[i] - ahead).min(150.0));
        [(d.place as f64).ln(), (d.place == 1) as i32 as f64, gap.ln_1p(), far(gap), paid.ln_1p(), far(paid), run.ln_1p(), far(run), d.pace, d.pace * m.left / 20.0, d.grid.ln(), d.qualifying,
            (d.form[0] + 0.01).ln(), (d.form[1] + 0.01).ln(), d.stops, d.age / (m.lap as f64 + m.left) * 3.0, (gap > 100.0) as i32 as f64]
    }).collect()
}

/// A moment ready for the weights.
struct Row {
    figures: Vec<[f64; FIGURES]>,
    /// The two knots around it, with their shares.
    knots: [(usize, f64); 2],
    closed: f64,
    winner: usize,
    counts: f64,
}

impl Row {
    fn new(m: &Moment, owed: &Owed, counts: f64) -> Option<Row> {
        let knots = if m.lap == 0 {
            [(START, 1.0), (0, 0.0)]
        } else {
            let k = (0..KNOTS.len() - 1).rfind(|&k| m.done() >= KNOTS[k]).unwrap_or(0).min(KNOTS.len() - 2);
            let share = ((m.done() - KNOTS[k]) / (KNOTS[k + 1] - KNOTS[k])).clamp(0.0, 1.0);
            [(k, 1.0 - share), (k + 1, share)]
        };
        Some(Row { figures: figures(m, owed), knots, closed: m.closed, winner: m.drivers.iter().position(|d| d.car == m.winner)?, counts })
    }

    fn chances(&self, w: &[f64]) -> Vec<f64> {
        let now: Vec<f64> = (0..FIGURES).map(|f| self.knots.iter().map(|(k, share)| w[k * FIGURES + f] * share).sum::<f64>() + self.closed * w[SLOWED * FIGURES + f]).collect();
        let score: Vec<f64> = self.figures.iter().map(|x| x.iter().zip(&now).map(|(a, b)| a * b).sum()).collect();
        let top = score.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let e: Vec<f64> = score.iter().map(|s| (s - top).exp()).collect();
        let sum: f64 = e.iter().sum();
        e.into_iter().map(|e| e / sum).collect()
    }
}

/// Minus the log likelihood with the hold on the weights, and its slope.
fn loss(rows: &[Row], w: &[f64]) -> (f64, Vec<f64>) {
    let parts: Vec<(f64, Vec<f64>)> = rows.par_chunks(1000).map(|rows| {
        let (mut l, mut g) = (0.0, vec![0.0; WEIGHTS]);
        for r in rows {
            let p = r.chances(w);
            l -= r.counts * p[r.winner].max(1e-300).ln();
            let mut d = [0.0; FIGURES];
            for (i, x) in r.figures.iter().enumerate() {
                let off = r.counts * (p[i] - (i == r.winner) as i32 as f64);
                d.iter_mut().zip(x).for_each(|(d, x)| *d += off * x);
            }
            for (k, share) in r.knots.into_iter().chain([(SLOWED, r.closed)]) {
                g[k * FIGURES..][..FIGURES].iter_mut().zip(&d).for_each(|(g, d)| *g += share * d);
            }
        }
        (l, g)
    }).collect();
    let (mut l, mut g) = (0.0, vec![0.0; WEIGHTS]);
    // added in order, so that the same data give the same last digit
    for (a, b) in parts {
        l += a;
        g.iter_mut().zip(b).for_each(|(g, b)| *g += b);
    }
    for i in 0..WEIGHTS {
        l += HOLD * 0.1 * w[i] * w[i];
        g[i] += HOLD * 0.2 * w[i];
    }
    for i in 0..(KNOTS.len() - 1) * FIGURES {
        let d = w[i + FIGURES] - w[i];
        l += HOLD * d * d;
        g[i + FIGURES] += 2.0 * HOLD * d;
        g[i] -= 2.0 * HOLD * d;
    }
    (l, g)
}

/// The weights of the smallest loss. It has one lowest point; found by L-BFGS.
fn fit(rows: &[Row]) -> Vec<f64> {
    let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    let mut w = vec![0.0; WEIGHTS];
    let (mut l, mut g) = loss(rows, &w);
    let mut past: Vec<(Vec<f64>, Vec<f64>, f64)> = vec![];
    for _ in 0..400 {
        let mut way = g.clone();
        let mut shares = vec![];
        for (s, y, r) in past.iter().rev() {
            let a = r * dot(s, &way);
            way.iter_mut().zip(y).for_each(|(x, y)| *x -= a * y);
            shares.push(a);
        }
        let scale = past.last().map_or(1.0 / dot(&g, &g).sqrt().max(1.0), |(_, y, r)| 1.0 / (r * dot(y, y)));
        way.iter_mut().for_each(|x| *x *= scale);
        for ((s, y, r), a) in past.iter().zip(shares.iter().rev()) {
            let c = a - r * dot(y, &way);
            way.iter_mut().zip(s).for_each(|(x, s)| *x += c * s);
        }
        let down = dot(&way, &g);
        let step = (0..27).map(|i| 0.5f64.powi(i)).find_map(|t| {
            let to: Vec<f64> = w.iter().zip(&way).map(|(w, x)| w - t * x).collect();
            let (nl, ng) = loss(rows, &to);
            (nl <= l - 1e-4 * t * down).then_some((to, nl, ng))
        });
        let Some((to, nl, ng)) = step else { break };
        let (s, y): (Vec<f64>, Vec<f64>) = (to.iter().zip(&w).map(|(a, b)| a - b).collect(), ng.iter().zip(&g).map(|(a, b)| a - b).collect());
        let bend = dot(&s, &y);
        if bend > 1e-12 {
            past.push((s, y, 1.0 / bend));
            if past.len() > 12 {
                past.remove(0);
            }
        }
        let done = l - nl < 1e-8 * l.abs();
        (w, l, g) = (to, nl, ng);
        if done {
            break;
        }
    }
    w
}

/// The favourite may still not finish: never more than the chance to last the laps left; the rest goes to the others as they stand.
fn may_stop(p: &mut [f64], lasts: f64) {
    let Some((top, best)) = p.iter().copied().enumerate().max_by(|a, b| a.1.total_cmp(&b.1)) else { return };
    if p.len() < 2 || best <= lasts {
        return;
    }
    let (rest, others) = (1.0 - best, (p.len() - 1) as f64);
    for (i, x) in p.iter_mut().enumerate() {
        *x = if i == top { lasts } else { (1.0 - lasts) * if rest > 1e-12 { *x / rest } else { 1.0 / others } };
    }
}

/// The chances at every moment of a season, from the races `learns` names. In the order of each moment's drivers.
pub fn chances(races: &[Race], ms: &[Moment], season: i64, learns: impl Fn(i64) -> bool) -> Vec<Vec<f64>> {
    let from: Vec<&Moment> = ms.iter().filter(|m| learns(races[m.race].season)).collect();
    let owed = Owed::learn(&from);
    // every race counts the same however many laps it has; every other lap is enough, neighbours are alike
    let rows: Vec<Row> = from.iter().filter(|m| m.lap % 2 == 0).filter_map(|m| {
        let race = &races[m.race];
        Row::new(m, &owed, 10.0 / race.laps as f64 * 0.5f64.powf((season - race.season).abs() as f64 / HALF))
    }).collect();
    let w = fit(&rows);
    ms.iter().filter(|m| races[m.race].season == season).map(|m| {
        let mut p = Row::new(m, &owed, 1.0).map_or(vec![], |r| r.chances(&w));
        may_stop(&mut p, m.lasts.powf(m.left));
        p
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win_chance::races::Car;

    /// Two cars over ten laps; the second loses `behind` s a lap and stops on `stop`.
    fn race(season: i64, behind: f64, stop: Option<usize>, winner: usize) -> Race {
        let car = |i: usize| {
            let mut t = 0.0;
            let crossed = (1..=10).map(|k| {
                t += 90.0 + i as f64 * behind + if i == 1 && stop.map(|s| s + 1) == Some(k) { 20.0 } else { 0.0 };
                Some(t)
            }).collect();
            Car { driver: ["a", "b"][i].into(), team: ["x", "y"][i].into(), grid: i as i32 + 1, finish: Some(if i == winner { 1 } else { 2 }), crossed, stops: stop.filter(|_| i == 1).into_iter().collect(), ..Default::default() }
        };
        Race { event: format!("{season}-01"), season, circuit: "c".into(), scheduled: 10, laps: 10, cars: vec![car(0), car(1)], ..Default::default() }
    }

    #[test]
    fn a_car_in_the_pit_lane_has_its_stop_to_pay() {
        let ms = moments(&[race(2000, 0.1, Some(4), 0)]);
        assert_eq!(ms.len(), 10);
        assert!((ms[3].drivers[1].gap - 0.3).abs() < 1e-9);
        // crossing the line on lap 4 with nothing lost yet
        assert!((ms[4].drivers[1].gap - 0.4 - (STOP_S - 0.0)).abs() < 0.2, "{}", ms[4].drivers[1].gap);
        assert_eq!((ms[4].drivers[1].stops, ms[4].drivers[1].age, ms[3].drivers[1].later), (1.0, 0.0, 1.0));
    }

    #[test]
    fn the_wait_of_a_halted_race_is_no_gap() {
        let mut r = race(2000, 0.1, None, 0);
        r.cars[1].crossed.iter_mut().skip(4).flatten().for_each(|t| *t += 1500.0);
        assert!((moments(&[r])[5].drivers[1].gap - 1.0).abs() < 1e-9);
    }

    #[test]
    fn chances_add_up_and_follow_who_won() {
        let races: Vec<Race> = (0..30).map(|i| race(1996 + i / 10, 0.5, None, (i % 5 == 0) as usize)).collect();
        let ms = moments(&races);
        let p = chances(&races, &ms, 1998, |s| s < 1998);
        assert_eq!(p.len(), 100);
        assert!(p.iter().all(|p| (p.iter().sum::<f64>() - 1.0).abs() < 1e-9));
        // four of five were won by the first car; twenty races are too few to say so in full
        assert!(p.iter().all(|p| (0.6..0.8).contains(&p[0])), "{p:?}");
    }

    #[test]
    fn the_favourite_may_still_stop() {
        let mut p = vec![0.999, 0.0009, 0.0001];
        may_stop(&mut p, 0.98);
        assert!((p[0] - 0.98).abs() < 1e-12 && (p[1] - 0.018).abs() < 1e-9 && (p.iter().sum::<f64>() - 1.0).abs() < 1e-12);
        let mut q = vec![0.6, 0.4];
        may_stop(&mut q, 0.98);
        assert_eq!(q, [0.6, 0.4]);
    }
}
