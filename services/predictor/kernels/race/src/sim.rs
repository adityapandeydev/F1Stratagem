//! Native lap-by-lap race simulation for the race model (`predictor.race_sim`).
//!
//! `simulate` runs whole races: for every draw, the start (grid spacing plus start
//! noise), then every lap: order the cars, add each car's lap time, then front to
//! back let a car within `battle_gap` of the car ahead pass with the battle model's
//! probability, else hold it at least `min_follow` behind. At most one place gained
//! per car per lap.
//!
//! Neutralisations (optional): before each green lap a safety car, virtual safety
//! car or red flag starts with that lap's hazard. Its kind and length in laps are
//! drawn from the observed mix and lengths. A safety car or red flag closes the
//! field up to `sc_gap` seconds per car in the running order; a virtual safety car
//! keeps the gaps. Nobody passes and pace does not act while it lasts. A red flag
//! ends the race with probability `red_end`. With every hazard zero no random
//! number is drawn for them, so races are exactly those without neutralisations.
//!
//! Strategy (optional, `pit_loss` > 0): a simulated race has a planned number of
//! stops (the circuit's typical count, rounded at random once per race). With
//! `deviate` (three chances per car: one more stop when the plan is one stop, one
//! fewer and one more when it is two or more) each car may take another count,
//! never fewer than one stop; without it every car keeps the plan. A car's stops
//! fall at learned shares of the race (else at evenly spread laps) moved by noise of its own; its tyres lose `wear`
//! seconds per lap of age, which also counts in the
//! pace difference that decides passes (fresh tyres pass more easily). A stop costs
//! `pit_loss` plus a slow-stop residual drawn from observed ones and resets the
//! tyres. When a safety car or virtual safety car comes out, cars with a stop due
//! within `window` laps stop at once for `sc_ratio` of the loss, before the field
//! closes up; so do cars whose stop comes due within `window` laps on a later lap
//! of the same neutralisation (behind a safety car the field closes up again). A
//! red flag gives everyone new tyres. Without strategy no random
//! number is drawn for it. With team wear, each team's wear deviation from the
//! field is drawn once per simulated race from its mean and spread, shared by
//! teammates, so tyre outcomes differ between simulated races.
//!
//! Random numbers are drawn here: each draw has its own PCG64 generator, its state
//! spread from the forecast's seed and the draw index, so a forecast is
//! reproducible from its seed and does not depend on the number of threads. Draws
//! run in parallel (rayon).

use rand::{Rng, SeedableRng};
use rand_distr::StandardNormal;
use rand_pcg::Pcg64;
use rayon::prelude::*;

/// P(the car behind is ahead after the lap): logistic on [1, gap, ln gap, delta,
/// delta * gap] (gap floored at 0.01 s, delta clipped to +-3 s) plus the circuit
/// term and the two drivers' attack and defence (`offset`).
#[inline]
pub fn probability(gap: f64, delta: f64, coef: &[f64; 6], term: f64, offset: f64) -> f64 {
    let gap = gap.max(0.01);
    let delta = delta.clamp(-3.0, 3.0);
    let z = coef[0] + coef[1] * gap + coef[2] * gap.ln() + coef[3] * delta + coef[4] * (delta * gap)
        + coef[5] * term
        + offset;
    1.0 / (1.0 + (-z).exp())
}

/// Passing just after a stop: within this gap (s) of the car ahead.
const EXIT_GAP: f64 = 1.5;
/// A lap that was neutralised, in `recent` (else the lap's stop event, 0 none).
const NEUTRAL_LAP: i8 = 9;

/// Whether the car behind is on its first flying lap after a green stop (stop, out-lap,
/// now) and neither it nor the car ahead has another stop close by. `recent`: each car's
/// last four laps, oldest first.
fn fresh_from_stop(behind: &[i8; 4], ahead: &[i8; 4]) -> bool {
    let stopped = |event: i8| matches!(event, 1 | 2 | 3);
    behind[2] == 1 && behind[1] == 0 && behind[3] == 0 && !stopped(behind[0]) && ahead[3] == 0 && !stopped(ahead[2])
}

/// Puts `order`, every car once, into the order of `time`; of equal times the lower index first. The
/// running order of the lap before needs few moves.
fn sort(order: &mut [usize], time: &[f64]) {
    for i in 1..order.len() {
        let car = order[i];
        let mut k = i;
        while k > 0 && time[order[k - 1]].partial_cmp(&time[car]).unwrap().then(order[k - 1].cmp(&car)).is_gt() {
            order[k] = order[k - 1];
            k -= 1;
        }
        order[k] = car;
    }
}

/// The uniform numbers of one purpose on one lap, by car or place: drawn before the lap (`Seq`), or
/// worked out from their key when one is asked for (`Keyed`).
#[derive(Clone, Copy)]
enum Chances<'a> {
    Drawn(&'a [f64]),
    Keyed(u64),
}

impl Chances<'_> {
    #[inline]
    fn of(self, i: usize) -> f64 {
        match self {
            Chances::Drawn(u) => u[i],
            Chances::Keyed(lap_key) => Rand::unit(lap_key, i, 0),
        }
    }
}

/// One lap of one draw. `time`: each car's race time so far (updated in place);
/// `seconds`, `noise`: per car (by entrant index); `luck`: per position in the
/// running order.
#[allow(clippy::too_many_arguments)]
fn lap_of_draw(
    time: &mut [f64],
    seconds: &[f64],
    noise: &[f64],
    luck: Chances,
    coef: &[f64; 6],
    term: f64,
    scale: f64,
    battle_gap: f64,
    min_follow: f64,
    order: &mut [usize],
    before: &mut Vec<f64>,
    after: &mut Vec<f64>,
    own: &mut Vec<f64>,
    follow: &[f64],
    follow_u: Chances,
    held_gap: &mut [f64],
    held_ahead: &mut [usize],
    attack_u: Chances,
    release: f64,
    attack: &[f64],
    defence: &[f64],
    exit_shift: f64,
    recent: &[[i8; 4]],
    mut decided: Option<&mut [[f64; 4]]>,
) {
    let n = time.len();
    sort(order, time);
    before.clear();
    after.clear();
    own.clear();
    for &car in order.iter() {
        before.push(time[car]);
        after.push(time[car] + (seconds[car] + scale * noise[car]));
        own.push(seconds[car]);
    }
    let mut ahead_held = true; // the car ahead has not just passed on this lap
    for k in 1..n {
        let gap = before[k] - before[k - 1];
        let delta = own[k] - own[k - 1];
        let chance = if gap >= battle_gap {
            0.0
        } else {
            // the attack of the car behind and the defence of the car ahead, on the battle's log-odds
            let offset = if attack.is_empty() { 0.0 } else { attack[order[k]] - defence[order[k - 1]] };
            probability(gap, delta, coef, term, offset)
        };
        let chance = if exit_shift != 0.0 && ahead_held && gap > 0.0 && gap < EXIT_GAP && gap < battle_gap
            && fresh_from_stop(&recent[order[k]], &recent[order[k - 1]]) {
            let odds = chance * exit_shift.exp();
            odds / (1.0 - chance + odds)
        } else {
            chance
        };
        if let Some(d) = decided.as_deref_mut() {
            d[order[k]] = [order[k - 1] as f64, gap, chance, luck.of(k)];
        }
        let passed = chance > 0.0 && luck.of(k) < chance; // by position in the running order
        ahead_held = !passed;
        let (t_ahead, t_behind) = (after[k - 1], after[k]);
        let behind_car = order[k];
        let (first, second) = if passed {
            let mut first = t_ahead.min(t_behind);
            if k >= 2 {
                first = first.max(after[k - 2] + min_follow); // the passer stays behind the car two ahead
            }
            if !follow.is_empty() {
                held_gap[behind_car] = f64::NAN;
            }
            (first, t_ahead.max(first + min_follow))
        } else if follow.is_empty() {
            (t_ahead, t_behind.max(t_ahead + min_follow))
        } else {
            // held up: the follower settles at a gap of its own, drawn when the hold
            // begins and kept while it would otherwise run closer to the same car;
            // released when it falls back on its own, passes, or another car is ahead
            let ahead_car = order[k - 1];
            let holding = !held_gap[behind_car].is_nan() && held_ahead[behind_car] == ahead_car;
            if holding && attack_u.of(behind_car) < release {
                // commits to an attack: leaves its gap and closes in (the battle model
                // decides the pass from the next lap's gap)
                held_gap[behind_car] = f64::NAN;
                (t_ahead, t_behind.max(t_ahead + min_follow))
            } else if holding && t_behind < t_ahead + held_gap[behind_car] {
                (t_ahead, t_ahead + held_gap[behind_car])
            } else if !holding && t_behind < t_ahead + min_follow {
                held_gap[behind_car] = quantile(follow, follow_u.of(behind_car)).max(min_follow);
                held_ahead[behind_car] = ahead_car;
                (t_ahead, t_ahead + held_gap[behind_car])
            } else {
                held_gap[behind_car] = f64::NAN;
                (t_ahead, t_behind)
            }
        };
        after[k - 1] = first;
        after[k] = second;
        if passed {
            order.swap(k - 1, k);
            before.swap(k - 1, k);
            own.swap(k - 1, k);
        }
    }
    for (position, &car) in order.iter().enumerate() {
        time[car] = after[position];
    }
}

/// The value at `u` (0-1) of a distribution given by equally spaced quantiles.
fn quantile(table: &[f64], u: f64) -> f64 {
    let x = u.clamp(0.0, 1.0) * (table.len() - 1) as f64;
    let i = (x.floor() as usize).min(table.len() - 2);
    table[i] + (x - i as f64) * (table[i + 1] - table[i])
}

/// Neutralisations of one race: per-lap hazard of a new one, the kind mix
/// (safety car, virtual safety car, red flag) and observed lengths of each kind.
pub struct Neutral {
    pub hazard: Vec<f64>,
    pub kinds: [f64; 3],
    pub lengths: [Vec<usize>; 3],
    pub sc_gap: f64,
    pub red_end: f64,
}

/// Pit stops and tyre wear of one race.
pub struct Strategy {
    pub wear: f64,
    pub pit_loss: f64,
    pub sc_ratio: f64,
    pub stops_mean: f64,
    pub stint_noise: f64,
    pub window: usize,
    pub residuals: Vec<f64>,
    pub deviate: Vec<f64>,
    /// Team wear (optional): each car's team (`team[car]`); per team, the mean and
    /// spread of its wear deviation from the field (s per lap of age), drawn once
    /// per simulated race and shared by teammates. Empty: every car wears at `wear`.
    pub team: Vec<usize>,
    pub team_mean: Vec<f64>,
    pub team_sd: Vec<f64>,
}

/// The random numbers of one draw. `Seq`: drawn in sequence from the draw's
/// generator. `Keyed` (forecasts and settings fits): each number a hash of (seed,
/// purpose, lap, car), so variants of one race (other settings, pit timing) share
/// the same lap noise, battles, neutralisations and starts: moving a
/// stop does not shift which random number later becomes lap noise or a pass.
pub(crate) enum Rand<'a> {
    Seq(&'a mut Pcg64),
    Keyed(u64),
}

const P_START: u64 = 1;
const P_NEUTRAL: u64 = 2;
const P_KIND: u64 = 3;
const P_LENGTH: u64 = 4;
const P_RED: u64 = 5;
const P_COUNT: u64 = 6;
const P_OWN: u64 = 7;
const P_PLAN: u64 = 8;
const P_TEAM: u64 = 9;
const P_COST: u64 = 10;
const P_NOISE: u64 = 12;
const P_LUCK: u64 = 13;
const P_FOLLOW: u64 = 14;
const P_ATTACK: u64 = 15;

fn splitmix(mut z: u64) -> u64 {
    z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

impl Rand<'_> {
    fn lap_key(seed: u64, purpose: u64, lap: usize) -> u64 {
        splitmix(splitmix(seed ^ purpose) ^ lap as u64)
    }

    #[inline]
    fn unit(lap_key: u64, car: usize, part: u64) -> f64 {
        let h = splitmix(splitmix(lap_key ^ car as u64) ^ part);
        ((h >> 11) as f64 + 0.5) / (1u64 << 53) as f64
    }

    fn key(seed: u64, purpose: u64, lap: usize, car: usize, part: u64) -> f64 {
        Self::unit(Self::lap_key(seed, purpose, lap), car, part)
    }

    /// The numbers of a purpose for a whole lap; `drawn` holds them when they are drawn in sequence.
    fn chances<'u>(&mut self, purpose: u64, lap: usize, drawn: &'u mut [f64]) -> Chances<'u> {
        if let Rand::Keyed(seed) = self {
            return Chances::Keyed(Self::lap_key(*seed, purpose, lap));
        }
        drawn.iter_mut().enumerate().for_each(|(i, u)| *u = self.uniform(purpose, lap, i));
        Chances::Drawn(drawn)
    }

    fn uniform(&mut self, purpose: u64, lap: usize, car: usize) -> f64 {
        match self {
            Rand::Seq(rng) => rng.gen::<f64>(),
            Rand::Keyed(seed) => Self::key(*seed, purpose, lap, car, 0),
        }
    }

    fn normal(&mut self, purpose: u64, lap: usize, car: usize) -> f64 {
        match self {
            Rand::Seq(rng) => rng.sample(StandardNormal),
            Rand::Keyed(seed) => {
                let (u, v) = (Self::key(*seed, purpose, lap, car, 0), Self::key(*seed, purpose, lap, car, 1));
                (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
            }
        }
    }

    fn index(&mut self, purpose: u64, lap: usize, car: usize, len: usize) -> usize {
        match self {
            Rand::Seq(rng) => rng.gen_range(0..len),
            Rand::Keyed(seed) => ((Self::key(*seed, purpose, lap, car, 0) * len as f64) as usize).min(len - 1),
        }
    }
}

impl Strategy {
    fn enabled(&self) -> bool {
        self.pit_loss > 0.0
    }

    /// Planned stops of one simulated race: the circuit's typical count rounded at
    /// random, shared by the field (rounding per car would split it far more often
    /// than real strategies do; cars leave the plan through `deviate`).
    pub(crate) fn count(&self, rng: &mut Rand) -> usize {
        let whole = self.stops_mean.floor();
        (whole as usize + usize::from(rng.uniform(P_COUNT, 0, 0) < self.stops_mean - whole)).max(1)
    }

    /// Stops of `car` in a race planned for `count` (no random number without `deviate`).
    pub(crate) fn own(&self, car: usize, count: usize, rng: &mut Rand) -> usize {
        if self.deviate.is_empty() {
            return count;
        }
        let chance = &self.deviate[3 * car..3 * car + 3];
        let u = rng.uniform(P_OWN, 0, car);
        if count == 1 {
            1 + usize::from(u < chance[0])
        } else if u < chance[1] {
            count - 1
        } else if u < chance[1] + chance[2] {
            count + 1
        } else {
            count
        }
    }

    /// Planned stop laps (1-based, ascending) of one car making `count` stops: at the
    /// learned share of the race of each stop (`windows`, see `Race::windows`), else at
    /// evenly spread stints, with the stint noise.
    fn plan(&self, car: usize, laps: usize, count: usize, windows: &[f64], rng: &mut Rand) -> Vec<usize> {
        let last = laps.saturating_sub(1).max(2);
        let offset = count * count.saturating_sub(1) / 2; // counts 1, 2, 3: offsets 0, 1, 3
        let learned = count >= 1 && offset + count <= windows.len();
        let mut plan: Vec<usize> = (1..=count)
            .map(|j| {
                let share = if learned { windows[offset + j - 1] } else { j as f64 / (count + 1) as f64 };
                let at = laps as f64 * share + self.stint_noise * rng.normal(P_PLAN, j, car);
                (at.round().max(2.0) as usize).min(last)
            })
            .collect();
        plan.sort_unstable();
        plan
    }

    /// Each car's wear in one simulated race (no random number without team wear).
    fn car_wear(&self, n: usize, rng: &mut Rand) -> Vec<f64> {
        if self.team.is_empty() {
            return vec![self.wear; n];
        }
        let draws: Vec<f64> = self
            .team_mean
            .iter()
            .zip(&self.team_sd)
            .enumerate()
            .map(|(t, (&mean, &sd))| mean + sd * rng.normal(P_TEAM, 0, t))
            .collect();
        self.team.iter().map(|&t| (self.wear + draws[t]).max(0.0)).collect()
    }

    fn cost(&self, lap: usize, car: usize, rng: &mut Rand) -> f64 {
        let extra = if self.residuals.is_empty() {
            0.0
        } else {
            self.residuals[rng.index(P_COST, lap, car, self.residuals.len())]
        };
        (self.pit_loss + extra).max(0.0)
    }
}

const SC: usize = 0;
const VSC: usize = 1;
const RED: usize = 2;

/// Settings of one simulated race, shared by all its draws.
pub struct Race {
    pub coef: [f64; 6],
    pub term: f64,
    pub laps: usize,
    pub start_noise: f64,
    pub start_spacing: f64,
    pub scale: f64,
    pub battle_gap: f64,
    pub min_follow: f64,
    /// following gaps of a held-up car (equally spaced quantiles, s); empty: held at min_follow
    pub follow: Vec<f64>,
    /// per-lap chance that a held car leaves its gap to attack
    pub follow_release: f64,
    /// learned pit windows: the share of the race at which each stop of a car making
    /// 1, 2, 3 stops is planned, flat ([1-stop], [2-stop: 1st, 2nd], [3-stop: ...]);
    /// empty (or a count beyond it): evenly spread stints
    pub windows: Vec<f64>,
    /// driver battles: per entrant, added to the log-odds of its passes as the car behind
    /// (attack) and subtracted from those of the car behind it (defence); empty: none
    pub attack: Vec<f64>,
    pub defence: Vec<f64>,
    /// added to the log-odds of a pass on a car's first flying lap after a green stop (0: none)
    pub exit_shift: f64,
    pub neutral: Neutral,
    pub strategy: Strategy,
}

/// Closes the field up behind the leader, `gap` seconds per place, order kept.
fn close_up(time: &mut [f64], order: &mut [usize], gap: f64) {
    sort(order, time);
    let leader = time[order[0]];
    for (place, &car) in order.iter().enumerate() {
        time[car] = leader + gap * place as f64;
    }
}

fn rank(time: &[f64], positions: &mut [i64]) {
    let mut order: Vec<usize> = (0..time.len()).collect();
    order.sort_by(|&a, &b| time[a].partial_cmp(&time[b]).unwrap());
    for (position, &car) in order.iter().enumerate() {
        positions[car] = position as i64 + 1;
    }
}

/// What happened in one draw, lap by lap (`lap * n + car`): race time at the lap's
/// end, the stop made at its end (0 none, 1 green, 2 under a neutralisation) and the
/// tyre age the wear used on the lap (its start; neutralised laps do not count; NaN on
/// neutralised laps and in races without pit stops). `pass`: of the decision whether a car passes on
/// the lap, four numbers: the car ahead, the gap, the chance and the luck drawn (NaN: none). `run`: laps run (a red flag can
/// end the race early).
pub struct Trace {
    pub n: usize,
    pub time: Vec<f64>,
    pub event: Vec<i64>,
    pub wear_age: Vec<f64>,
    pub pass: Vec<f64>,
    pub run: usize,
}

impl Trace {
    pub fn new(laps: usize, n: usize) -> Self {
        Trace {
            n,
            time: vec![0.0; laps * n],
            event: vec![0; laps * n],
            wear_age: vec![f64::NAN; laps * n],
            pass: vec![f64::NAN; laps * n * 4],
            run: 0,
        }
    }

    fn record(&mut self, lap: usize, time: &[f64], event: &[i64], wear_age: Option<&[f64]>) {
        let at = lap * self.n;
        self.time[at..at + self.n].copy_from_slice(time);
        self.event[at..at + self.n].copy_from_slice(event);
        if let Some(used) = wear_age {
            self.wear_age[at..at + self.n].copy_from_slice(used);
        }
        self.run = lap + 1;
    }
}

/// Each car's race time of one draw (s against the start).
fn race_times(race: &Race, seconds: &[f64], grid: &[f64], rng: &mut Rand, mut trace: Option<&mut Trace>) -> Vec<f64> {
    let n = seconds.len();
    let mut time: Vec<f64> = grid
        .iter()
        .enumerate()
        .map(|(car, &slot)| race.start_spacing * (slot - 1.0) + race.start_noise * rng.normal(P_START, 0, car))
        .collect();
    let (mut noise, mut luck) = (vec![0.0; n], vec![0.0; n]);
    let mut order: Vec<usize> = (0..n).collect();
    let (mut before, mut after, mut own) = (Vec::with_capacity(n), Vec::with_capacity(n), Vec::with_capacity(n));
    let strategy = &race.strategy;
    let pits = strategy.enabled();
    let mut event = vec![0i64; n];
    let plans: Vec<Vec<usize>> = if pits {
        let count = strategy.count(rng);
        (0..n)
            .map(|car| {
                let own = strategy.own(car, count, rng);
                strategy.plan(car, race.laps, own, &race.windows, rng)
            })
            .collect()
    } else {
        vec![]
    };
    let mut next = vec![0usize; n]; // stops made
    let mut age = vec![0.0f64; n];
    let wear = if pits { strategy.car_wear(n, rng) } else { vec![] };
    let mut effective = seconds.to_vec();
    let mut recent = vec![[1i8; 4]; n]; // the start counts as a stop: no shift on the first laps
    let mut neutral_left = 0usize;
    let mut neutral_kind = SC;
    let mut held_gap = vec![f64::NAN; n];
    let mut held_ahead = vec![usize::MAX; n];
    let mut follow_u = vec![0.0f64; if race.follow.is_empty() { 0 } else { n }];
    let mut attack_u = vec![0.0f64; if race.follow.is_empty() { 0 } else { n }];
    for lap in 0..race.laps {
        let lap1 = lap + 1;
        event.iter_mut().for_each(|e| *e = 0);
        if neutral_left == 0 && race.neutral.hazard[lap] > 0.0 && rng.uniform(P_NEUTRAL, lap, 0) < race.neutral.hazard[lap] {
            let pick = rng.uniform(P_KIND, lap, 0);
            neutral_kind = if pick < race.neutral.kinds[0] {
                SC
            } else if pick < race.neutral.kinds[0] + race.neutral.kinds[1] {
                VSC
            } else {
                RED
            };
            let lengths = &race.neutral.lengths[neutral_kind];
            neutral_left = if lengths.is_empty() { 1 } else { lengths[rng.index(P_LENGTH, lap, 0, lengths.len())].max(1) };
            if neutral_kind == RED {
                if rng.uniform(P_RED, lap, 0) < race.neutral.red_end {
                    break; // the race is not restarted: classified as it stands
                }
                for car in 0..plans.len() {
                    age[car] = 0.0; // tyres may be changed under the red flag
                    event[car] = 4;
                    if next[car] < plans[car].len() && plans[car][next[car]] <= lap1 + strategy.window {
                        next[car] += 1;
                    }
                }
            }
            if neutral_kind != RED && pits {
                neutral_stops(strategy, &plans, lap1, &mut time, &mut age, &mut next, &mut event, rng);
            }
            if neutral_kind != VSC {
                close_up(&mut time, &mut order, race.neutral.sc_gap);
            }
        } else if neutral_left > 0 && pits && neutral_kind != RED {
            // a stop coming due later in a long safety car or virtual safety car is
            // taken then, still at the neutralised loss; behind a safety car the car
            // rejoins the queue
            let stopped = neutral_stops(strategy, &plans, lap1, &mut time, &mut age, &mut next, &mut event, rng);
            if stopped && neutral_kind == SC {
                close_up(&mut time, &mut order, race.neutral.sc_gap);
            }
        }
        if neutral_left > 0 {
            for car in 0..n {
                recent[car].rotate_left(1);
                recent[car][3] = if event[car] != 0 { event[car] as i8 } else { NEUTRAL_LAP };
            }
            neutral_left -= 1; // neutralised: nobody passes, pace does not act
            if let Some(t) = trace.as_deref_mut() {
                t.record(lap, &time, &event, None);
            }
            continue;
        }
        let mut decided = trace.is_some().then(|| vec![[f64::NAN; 4]; n]);
        for (car, value) in noise.iter_mut().enumerate() {
            *value = rng.normal(P_NOISE, lap, car);
        }
        let luck = rng.chances(P_LUCK, lap, &mut luck);
        let follow_u = rng.chances(P_FOLLOW, lap, &mut follow_u);
        let attack_u = rng.chances(P_ATTACK, lap, &mut attack_u);
        if pits {
            for car in 0..n {
                effective[car] = seconds[car] + wear[car] * age[car];
            }
        }
        lap_of_draw(
            &mut time,
            &effective,
            &noise,
            luck,
            &race.coef,
            race.term,
            race.scale,
            race.battle_gap,
            race.min_follow,
            &mut order,
            &mut before,
            &mut after,
            &mut own,
            &race.follow,
            follow_u,
            &mut held_gap,
            &mut held_ahead,
            attack_u,
            race.follow_release,
            &race.attack,
            &race.defence,
            race.exit_shift,
            &recent,
            decided.as_deref_mut(),
        );
        // the age the wear used on this lap, before the stops and the age update below (traced only)
        let used_age: Option<Vec<f64>> = if trace.is_some() && pits { Some(age.clone()) } else { None };
        if pits {
            for car in 0..n {
                if next[car] < plans[car].len() && plans[car][next[car]] <= lap1 {
                    time[car] += strategy.cost(lap1, car, rng); // in and out of the pits: the field goes by
                    age[car] = 0.0;
                    next[car] += 1;
                    event[car] = 1;
                } else {
                    age[car] += 1.0;
                }
            }
        }
        if let Some(t) = trace.as_deref_mut() {
            t.record(lap, &time, &event, used_age.as_deref());
            for (car, row) in decided.iter().flatten().enumerate() {
                t.pass[(lap * n + car) * 4..(lap * n + car + 1) * 4].copy_from_slice(row);
            }
        }
        for car in 0..n {
            recent[car].rotate_left(1);
            recent[car][3] = event[car] as i8;
        }
    }
    time
}

/// Stops taken on a lap behind a safety car or virtual safety car: every car with a stop due
/// within the window, at the neutralised loss; whether any car stopped.
#[allow(clippy::too_many_arguments)]
fn neutral_stops(strategy: &Strategy, plans: &[Vec<usize>], lap: usize, time: &mut [f64], age: &mut [f64],
                 next: &mut [usize], event: &mut [i64], rng: &mut Rand) -> bool {
    let mut stopped = false;
    for car in 0..time.len() {
        if next[car] < plans[car].len() && plans[car][next[car]] <= lap + strategy.window {
            time[car] += strategy.sc_ratio * strategy.cost(lap, car, rng);
            age[car] = 0.0;
            next[car] += 1;
            event[car] = 2;
            stopped = true;
        }
    }
    stopped
}

/// The generator state of draw `d` of a forecast with `seed`.
pub(crate) fn draw_seed(seed: u64, d: usize) -> u64 {
    seed ^ (d as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

/// What the lists of a race must satisfy for `n` cars; the simulation indexes them unchecked.
pub fn check(race: &Race, n: usize) -> Result<(), &'static str> {
    let s = &race.strategy;
    if race.neutral.hazard.len() != race.laps {
        return Err("one hazard per lap");
    }
    if !s.deviate.is_empty() && s.deviate.len() != 3 * n {
        return Err("three deviation chances per entrant");
    }
    if !s.team.is_empty()
        && (s.team.len() != n || s.team_mean.len() != s.team_sd.len() || s.team.iter().any(|&t| t >= s.team_mean.len()))
    {
        return Err("one team per entrant, a mean and spread per team");
    }
    if race.attack.len() != race.defence.len() || !(race.attack.is_empty() || race.attack.len() == n) {
        return Err("one attack and one defence per entrant, or none");
    }
    if race.follow.len() == 1 {
        return Err("following gaps: at least two quantiles");
    }
    Ok(())
}

/// Finishing positions (draws x `n` cars, row by row, 1 = first). `seconds`: each draw's race pace in s per
/// lap against the field's reference; `grid`: grid slots per draw; `keyed`: see `Rand`. One stream per draw,
/// spread from (seed, draw). `records`: one `Trace` per draw to fill, or none.
pub fn simulate(race: &Race, seconds: &[f64], grid: &[f64], n: usize, seed: u64, keyed: bool,
                records: Option<&mut [Trace]>) -> Result<Vec<i64>, &'static str> {
    if n == 0 || seconds.len() % n != 0 || grid.len() != seconds.len() {
        return Err("seconds and grid must have one shape");
    }
    check(race, n)?;
    let run = |d: usize, out: &mut [i64], record: Option<&mut Trace>| {
        // keyed: each number fixed by (draw, purpose, lap, car), so settings that move a stop leave
        // every other random event of the draw as it was
        let draw_seed = draw_seed(seed, d);
        let mut generator = Pcg64::seed_from_u64(draw_seed);
        let mut rng = if keyed { Rand::Keyed(draw_seed) } else { Rand::Seq(&mut generator) };
        let cars = d * n..(d + 1) * n;
        rank(&race_times(race, &seconds[cars.clone()], &grid[cars], &mut rng, record), out);
    };
    let mut positions = vec![0i64; seconds.len()];
    let races = positions.par_chunks_mut(n).enumerate();
    match records {
        Some(records) if records.len() * n != seconds.len() => return Err("one record per draw"),
        Some(records) => races.zip(records.par_iter_mut()).for_each(|((d, out), record)| run(d, out, Some(record))),
        None => races.for_each(|(d, out)| run(d, out, None)),
    }
    Ok(positions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_from_a_stop_needs_one_clean_green_stop_two_laps_ago() {
        let clear = [0, 0, 0, 0];
        assert!(fresh_from_stop(&[0, 0, 1, 0], &clear));
        assert!(fresh_from_stop(&[NEUTRAL_LAP, 0, 1, 0], &[0, 1, 0, 0]));
        assert!(!fresh_from_stop(&clear, &clear)); // no stop
        assert!(!fresh_from_stop(&[0, 0, 0, 1], &clear)); // on the out-lap
        assert!(!fresh_from_stop(&[0, 1, 0, 0], &clear)); // a lap later
        assert!(!fresh_from_stop(&[0, 0, 2, 0], &clear)); // stopped under a neutralisation
        assert!(!fresh_from_stop(&[1, 0, 1, 0], &clear)); // stopped just before too
        assert!(!fresh_from_stop(&[0, 0, 1, NEUTRAL_LAP], &clear)); // neutralised since
        assert!(!fresh_from_stop(&[0, 0, 1, 0], &[0, 0, 1, 0])); // the car ahead stopped on the same lap
    }

    /// A race of `laps` laps without passes, noise, neutralisations or stops, to change per test.
    fn quiet(laps: usize) -> Race {
        Race {
            coef: [-50.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            term: 0.0, laps, start_noise: 0.0, start_spacing: 0.25, scale: 0.0, battle_gap: 2.5, min_follow: 0.35,
            follow: vec![], follow_release: 0.0, windows: vec![], attack: vec![], defence: vec![], exit_shift: 0.0,
            neutral: Neutral { hazard: vec![0.0; laps], kinds: [1.0, 0.0, 0.0], lengths: [vec![1], vec![1], vec![1]],
                               sc_gap: 0.52, red_end: 0.0 },
            strategy: Strategy { wear: 0.0, pit_loss: 0.0, sc_ratio: 1.0, stops_mean: 1.0, stint_noise: 0.0, window: 6,
                                 residuals: vec![], deviate: vec![], team: vec![], team_mean: vec![], team_sd: vec![] },
        }
    }

    /// The race of `seconds` from `grid`: finishing times and the lap-by-lap record.
    fn run(race: &Race, seconds: &[f64], grid: &[f64], seed: u64) -> (Vec<f64>, Trace) {
        let mut trace = Trace::new(race.laps, seconds.len());
        let time = race_times(race, seconds, grid, &mut Rand::Seq(&mut Pcg64::seed_from_u64(seed)), Some(&mut trace));
        (time, trace)
    }

    fn places(time: &[f64]) -> Vec<i64> {
        let mut positions = vec![0i64; time.len()];
        rank(time, &mut positions);
        positions
    }

    #[test]
    fn learned_windows_place_the_stops() {
        let strategy = quiet(50).strategy;
        let mut g = Pcg64::seed_from_u64(1);
        let windows = [0.42, 0.26, 0.63];
        assert_eq!(strategy.plan(0, 50, 1, &windows, &mut Rand::Seq(&mut g)), vec![21]);
        assert_eq!(strategy.plan(0, 50, 2, &windows, &mut Rand::Seq(&mut g)), vec![13, 32]);
        // three stops: not learned here, evenly spread
        assert_eq!(strategy.plan(0, 50, 3, &windows, &mut Rand::Seq(&mut g)), vec![13, 25, 38]);
        assert_eq!(strategy.plan(0, 50, 1, &[], &mut Rand::Seq(&mut g)), vec![25]);
    }

    /// One car, no lap time or noise: its race time is what its stops cost.
    fn lone_car(hazard_lap: usize, length: usize, laps: usize) -> f64 {
        let mut race = quiet(laps);
        race.neutral.hazard[hazard_lap - 1] = 1.0;
        race.neutral.lengths[SC] = vec![length];
        race.strategy.pit_loss = 22.0;
        race.strategy.sc_ratio = 0.5;
        run(&race, &[0.0], &[1.0], 7).0[0]
    }

    #[test]
    fn a_stop_coming_due_late_in_a_long_safety_car_is_taken_under_it() {
        // 20 laps, one stop planned on lap 10; safety car from lap 3 through lap 12:
        // the stop is outside the 6-lap window when the safety car comes out but
        // comes due on lap 4, so it costs the neutralised share, not a green stop
        assert!((lone_car(3, 10, 20) - 0.5 * 22.0).abs() < 1e-9);
        // a one-lap safety car (lap 3) ends before the stop is due: a green stop
        assert!((lone_car(3, 1, 20) - 22.0).abs() < 1e-9);
        // two laps (3-4): on lap 4 the stop is within the window, so it is taken then
        assert!((lone_car(3, 2, 20) - 0.5 * 22.0).abs() < 1e-9);
    }

    #[test]
    fn a_stop_as_the_safety_car_comes_out_is_charged_before_the_field_closes_up() {
        // the leader, 50 s ahead, makes one stop (lap 14); the other car makes two, not due yet
        // (laps 21 and 27 of 30): 50 - 17.6 s ahead the leader keeps the lead
        let mut race = quiet(30);
        race.neutral.hazard[8] = 1.0;
        race.neutral.lengths[SC] = vec![3];
        race.strategy.pit_loss = 22.0;
        race.strategy.sc_ratio = 0.8;
        race.strategy.deviate = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        race.windows = vec![0.45, 0.7, 0.9];
        let (_, trace) = run(&race, &[0.0, 0.0], &[1.0, 1.0 + 50.0 / 0.25], 1);
        assert!(trace.event[8 * 2] == 2 && trace.event[8 * 2 + 1] == 0, "only the leader stops, on lap 9");
        assert_eq!(places(&trace.time[8 * 2..8 * 2 + 2]), vec![1, 2]);
    }

    #[test]
    fn a_held_up_car_keeps_its_gap_lap_after_lap() {
        // a faster follower that cannot pass, no lap noise, a 2 s following gap
        let mut race = quiet(20);
        race.follow = vec![2.0, 2.0];
        let (_, trace) = run(&race, &[0.0, -0.5], &[1.0, 2.0], 1);
        let gaps: Vec<f64> = (0..20).map(|lap| trace.time[lap * 2 + 1] - trace.time[lap * 2]).collect();
        // it starts 0.25 s behind, is held from lap 1 at 2 s and stays there
        assert!(gaps.iter().all(|g| (g - 2.0).abs() < 1e-9), "{gaps:?}");
    }

    /// A follower 3 s a lap faster, passing certain inside the battle range, a 3 s
    /// following gap (beyond the battle range), starting 3 s behind: the finishing order.
    fn attacker(release: f64) -> Vec<i64> {
        let mut race = quiet(10);
        race.coef[0] = 50.0;
        race.follow = vec![3.0, 3.0];
        race.follow_release = release;
        places(&run(&race, &[0.0, -3.0], &[1.0, 13.0], 1).0)
    }

    #[test]
    fn a_held_car_can_leave_its_gap_and_attack() {
        // a target beyond the battle range locks the follower out unless it can attack
        assert_eq!(attacker(0.0), vec![1, 2]);
        assert_eq!(attacker(0.5), vec![2, 1]);
    }

    #[test]
    fn team_wear_is_shared_by_teammates_and_absent_without_teams() {
        let mut strategy = quiet(50).strategy;
        strategy.wear = 0.05;
        let mut rng = Pcg64::seed_from_u64(1);
        assert_eq!(strategy.car_wear(3, &mut Rand::Seq(&mut rng)), vec![0.05; 3]);
        strategy.team = vec![0, 1, 0];
        strategy.team_mean = vec![0.01, -0.02];
        strategy.team_sd = vec![0.0, 0.0];
        let wear = strategy.car_wear(3, &mut Rand::Seq(&mut rng));
        assert!((wear[0] - 0.06).abs() < 1e-12 && (wear[1] - 0.03).abs() < 1e-12 && wear[0] == wear[2]);
        strategy.team_sd = vec![0.01, 0.01];
        let drawn = strategy.car_wear(3, &mut Rand::Seq(&mut rng));
        assert_eq!(drawn[0], drawn[2]);
    }

    fn battle(attack: &[f64], defence: &[f64], luck1: f64) -> Vec<f64> {
        // two cars 0.5 s apart, equal pace, coefficients 0: chance 0.5 before the offsets
        let mut time = vec![0.0, 0.5];
        let (mut order, mut before, mut after, mut own) = (vec![0, 1], Vec::new(), Vec::new(), Vec::new());
        let (mut held_gap, mut held_ahead) = (vec![f64::NAN; 2], vec![usize::MAX; 2]);
        lap_of_draw(&mut time, &[0.0, 0.0], &[0.0, 0.0], Chances::Drawn(&[0.0, luck1]), &[0.0; 6], 0.0, 1.0, 2.0, 0.2,
                    &mut order, &mut before, &mut after, &mut own, &[], Chances::Drawn(&[]), &mut held_gap, &mut held_ahead, Chances::Drawn(&[]), 0.0,
                    attack, defence, 0.0, &[], None);
        time
    }

    #[test]
    fn zero_driver_offsets_equal_none() {
        for luck in [0.1, 0.49, 0.5, 0.9] {
            assert_eq!(battle(&[], &[], luck), battle(&[0.0, 0.0], &[0.0, 0.0], luck));
        }
    }

    #[test]
    fn attack_of_the_car_behind_and_defence_of_the_car_ahead_steer_the_battle() {
        // chance 0.5 without offsets: luck 0.55 holds, luck 0.45 passes
        assert!(battle(&[], &[], 0.55)[1] > battle(&[], &[], 0.55)[0], "no pass at luck 0.55");
        assert!(battle(&[], &[], 0.45)[1] < battle(&[], &[], 0.45)[0], "pass at luck 0.45");
        // attack of the car behind (car 1) +0.6: chance 0.646, passes at 0.55
        let t = battle(&[0.0, 0.6], &[0.0, 0.0], 0.55);
        assert!(t[1] < t[0]);
        // the attack of the car ahead does nothing
        let t = battle(&[0.6, 0.0], &[0.0, 0.0], 0.55);
        assert!(t[1] > t[0]);
        // defence of the car ahead (car 0) +0.6: chance 0.354, holds at 0.45
        let t = battle(&[0.0, 0.0], &[0.6, 0.0], 0.45);
        assert!(t[1] > t[0]);
        // the defence of the car behind does nothing
        let t = battle(&[0.0, 0.0], &[0.0, 0.6], 0.45);
        assert!(t[1] < t[0]);
    }
}
