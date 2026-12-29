//! A season race by race with everything up to its end and nothing after it: the skill of every driver at every Grand Prix, its average over
//! the season, and how sure the averages are. The steps of one season from the last to the first, each corrected by what came after
//! it in the season (Rauch, Tung and Striebel), exactly and without draws.
//!
//! Two seasons are compared with what was known at the end of each. The errors of the earlier and the later one hang together by what the
//! later one still tells about the earlier: [`Later`] carries that back from season to season.

use std::collections::HashMap;

use anyhow::{Context, Result};

use super::{Id, State, Step, FIGURES, LAP, M, SCALE};

/// One Grand Prix: per driver of its field the place among the season's drivers and the four figures ([`super::Carry::figures`]), in points.
pub struct Race {
    pub contest: usize,
    pub who: Vec<usize>,
    pub figures: Vec<[f64; 4]>,
}

/// Per driver of the season the averages of the four figures over the driver's own races, against the average driver of the season's
/// races, in points.
pub struct Course {
    pub races: Vec<Race>,
    pub starts: Vec<f64>,
    pub mean: Vec<[f64; 4]>,
    /// What was taken off every race of a season to get there.
    pub middle: [f64; 4],
    /// The four figures of the first driver, then the next.
    pub cov: M,
    /// Against every column of the seasons after: race and one lap of every driver, the next season first.
    pub later: M,
}

/// How the state at the start of a season hangs together with the averages of it and of the seasons after it.
pub struct Later {
    cov: M,
    then: State,
    same: HashMap<Id, f64>,
}

/// Places in the state afterwards of what is still the same thing, and what a surprise about them says of the state before.
fn gain(before: &State, then: &State, same: &HashMap<Id, f64>) -> Result<(Vec<usize>, M)> {
    let both: Vec<(usize, usize, f64)> = then.ids.iter().enumerate().filter_map(|(j, x)| Some((*before.at.get(x)?, j, *same.get(x)?))).collect();
    let v = M::from_fn(both.len(), both.len(), |i, j| then.var[(both[i].1, both[j].1)] + if i == j { 1e-12 } else { 0.0 });
    let c = M::from_fn(both.len(), before.ids.len(), |i, j| before.var[(both[i].0, j)] * both[i].2);
    Ok((both.iter().map(|b| b.1).collect(), v.cholesky().context("look back in a season")?.solve(&c).transpose()))
}

/// None for a season without a race so far.
pub fn course(steps: &[Step], later: Option<&Later>) -> Result<Option<(Course, Later)>> {
    let mut place: HashMap<usize, usize> = HashMap::new();
    for d in steps.iter().filter(|s| s.race).flat_map(|s| &s.who) {
        let n = place.len();
        place.entry(*d).or_insert(n);
    }
    let (Some(last), false) = (steps.last(), place.is_empty()) else { return Ok(None) };
    let (n, q, extra) = (last.after.ids.len(), 4 * place.len(), later.map_or(0, |l| l.cov.ncols()));
    let (mut level, mut var) = (last.after.level.clone(), last.after.var.clone());
    // the state against the sums over the races after it, and against the seasons after
    let (mut with, mut beyond) = (M::zeros(n, q), M::zeros(n, extra));
    if let Some(l) = later {
        let (at, j) = gain(&last.after, &l.then, &l.same)?;
        beyond = j * l.cov.select_rows(&at);
    }
    let (mut races, mut starts, mut sum) = (vec![], vec![0.0; place.len()], vec![0.0; q]);
    let (mut cov, mut across) = (M::zeros(q, q), M::zeros(q, extra));
    for (k, step) in steps.iter().enumerate().rev() {
        if step.race {
            let (at, who) = (&step.after.at, step.who.iter().map(|d| place[d]).collect::<Vec<_>>());
            // (figure, the levels it is made of)
            let rows: Vec<(usize, [(usize, f64); 4])> = step.who.iter().zip(&who).flat_map(|(&d, &p)| {
                let ids = [Id::Driver(d), Id::Form(d), Id::Lap(d), Id::Rain(d)].map(|x| at[&x]);
                FIGURES.iter().enumerate().map(move |(f, w)| (4 * p + f, std::array::from_fn(|z| (ids[z], [w[0], w[0], w[1], w[2]][z] / SCALE))))
            }).collect();
            let mut figures = vec![[0.0; 4]; who.len()];
            for (i, (c, row)) in rows.iter().enumerate() {
                let lack = [step.lack[i / 4], LAP * step.lack[i / 4], 0.0, 0.0][i % 4];
                figures[i / 4][i % 4] = row.iter().map(|(a, w)| w * level[*a]).sum::<f64>() - lack;
                sum[*c] += figures[i / 4][i % 4];
            }
            who.iter().for_each(|p| starts[*p] += 1.0);
            let mut own = M::zeros(level.len(), rows.len());
            for (i, (_, row)) in rows.iter().enumerate() {
                for (a, w) in row {
                    own.column_mut(i).axpy(*w, &var.column(*a), 1.0);
                }
            }
            for (c, row) in &rows {
                for (a, w) in row {
                    for j in 0..q {
                        let v = w * with[(*a, j)];
                        cov[(*c, j)] += v;
                        cov[(j, *c)] += v;
                    }
                    for j in 0..extra {
                        across[(*c, j)] += w * beyond[(*a, j)];
                    }
                    for (j, (b, _)) in rows.iter().enumerate() {
                        cov[(*c, *b)] += w * own[(*a, j)];
                    }
                }
            }
            for (i, (c, _)) in rows.iter().enumerate() {
                with.column_mut(*c).axpy(1.0, &own.column(i), 1.0);
            }
            races.push(Race { contest: step.contest, who, figures });
        }
        if k > 0 {
            let before = &steps[k - 1].after;
            let (at, j) = gain(before, &step.before, &step.same)?;
            let off = at.iter().map(|&a| level[a] - step.before.level[a]).collect::<Vec<_>>();
            level = &before.level + &j * nalgebra::DVector::from_vec(off);
            let grown = M::from_fn(at.len(), at.len(), |a, b| var[(at[a], at[b])] - step.before.var[(at[a], at[b])]);
            var = &before.var + &j * grown * j.transpose();
            with = &j * with.select_rows(&at);
            beyond = &j * beyond.select_rows(&at);
        }
    }
    races.reverse();
    // each driver's average less the average of all starts
    let all: f64 = starts.iter().sum();
    let middle = std::array::from_fn(|f| (0..starts.len()).map(|d| sum[4 * d + f]).sum::<f64>() / all);
    let mean = (0..starts.len()).map(|d| std::array::from_fn(|f| sum[4 * d + f] / starts[d] - middle[f])).collect();
    let average = M::from_fn(q, q, |i, j| if i % 4 != j % 4 { 0.0 } else { f64::from(u8::from(i == j)) / starts[i / 4] - 1.0 / all });
    let kept: Vec<usize> = (0..q).filter(|i| i % 4 < 2).collect();
    let own = (with * average.transpose()).select_columns(&kept);
    let together = M::from_fn(own.nrows(), own.ncols() + extra, |i, j| if j < own.ncols() { own[(i, j)] } else { beyond[(i, j - own.ncols())] });
    let first = &steps[0];
    Ok(Some((Course { races, starts, mean, middle, cov: &average * cov * average.transpose(), later: average * across },
        Later { cov: together, then: first.before.clone(), same: first.same.clone() })))
}

#[cfg(test)]
mod tests {
    use nalgebra::DVector;

    use super::*;

    /// Two drivers over three Grands Prix, the last one in the next season: form fades, and the first driver's lasting level moves by a known
    /// step after the first race. Looking back is the same as solving all three races at once, with everything the seasons in it tell.
    #[test]
    fn looking_back_is_the_same_as_solving_all_races_at_once() {
        let ids: Vec<Id> = (0..2).flat_map(|d| [Id::Driver(d), Id::Form(d), Id::Lap(d), Id::Rain(d)]).collect();
        let state = |level: &DVector<f64>, var: &M| State { ids: ids.clone(), at: ids.iter().copied().zip(0..).collect(), level: level.clone(), var: var.clone() };
        let stays = M::from_diagonal(&DVector::from_fn(8, |i, _| if i % 4 == 1 { 0.8 } else { 1.0 }));
        let grown = M::from_diagonal(&DVector::from_fn(8, |i, _| if i % 4 == 1 { 0.2 } else { 0.0 }));
        let start = M::from_fn(8, 8, |i, j| if i == j { [1.0, 0.5, 0.3, 0.2][i % 4] } else if i % 4 == j % 4 { 0.1 } else { 0.0 });
        // only the gap between the two is seen, in the race and on one lap
        let seen = M::from_fn(2, 8, |r, i| [1.0, -1.0][i / 4] * [[1.0, 1.0, 0.0, 0.0], [1.4, 1.4, 1.0, 0.3]][r][i % 4]);
        let (told, noise) = ([[1.0, 1.9], [0.2, 0.1], [0.7, -0.4]].map(|v| DVector::from_row_slice(&v)), M::identity(2, 2) * 0.4);
        let (mut level, mut var, mut steps) = (DVector::zeros(8), start.clone(), vec![]);
        for (k, y) in told.iter().enumerate() {
            let before = state(&level, &var);
            let g = &var * seen.transpose() * (&seen * &var * seen.transpose() + &noise).try_inverse().unwrap();
            level += &g * (y - &seen * &level);
            var -= &g * &seen * &var;
            let same = ids.iter().enumerate().map(|(i, x)| (*x, stays[(i, i)])).collect();
            steps.push(Step { before, after: state(&level, &var), same, contest: k, race: true, who: vec![0, 1], lack: vec![0.0, 0.0] });
            level[0] += if k == 0 { 0.3 } else { 0.0 };
            level = &stays * level;
            var = &stays * var * &stays + &grown;
        }
        // the levels before the three races, tied together by what stays; `known`: with the first races of them told
        let mut own = vec![start];
        for k in 0..2 {
            own.push(&stays * &own[k] * &stays + &grown);
        }
        let prior = M::from_fn(24, 24, |i, j| {
            let (a, b) = (i.min(j), i.max(j));
            (a / 8..b / 8).fold(own[a / 8].clone(), |v, _| v * &stays)[(a % 8, b % 8)]
        });
        let moved = DVector::from_fn(24, |i, _| if i % 8 == 0 && i > 0 { 0.3 } else { 0.0 });
        let known = |n: usize| {
            let h = M::from_fn(2 * n, 24, |r, i| if i / 8 == r / 2 { seen[(r % 2, i % 8)] } else { 0.0 });
            let y = DVector::from_fn(2 * n, |r, _| told[r / 2][r % 2]);
            let g = &prior * h.transpose() * (&h * &prior * h.transpose() + M::identity(2 * n, 2 * n) * 0.4).try_inverse().unwrap();
            (&moved + &g * (y - &h * &moved), &prior - &g * &h * &prior)
        };
        // a driver's figure at a race
        let figure = |race: usize, d: usize, f: usize| DVector::from_fn(24, |i, _| if i / 4 == 2 * race + d { [FIGURES[f][0], FIGURES[f][0], FIGURES[f][1], FIGURES[f][2]][i % 4] / SCALE } else { 0.0 });
        // half the gap to the other driver, on average over the races: the distance to the average of the two
        let average = |races: &[usize], d: usize, f: usize| races.iter().map(|&r| (figure(r, d, f) - figure(r, 1 - d, f)) / 2.0).sum::<DVector<f64>>() / races.len() as f64;

        let (second, later) = course(&steps[2..], None).unwrap().unwrap();
        let (first, _) = course(&steps[..2], Some(&later)).unwrap().unwrap();
        let ((then, sure), (all, surer)) = (known(2), known(3));
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-5 * (1.0 + b.abs()), "{a} {b}");
        for d in 0..2 {
            for f in 0..4 {
                for r in 0..2 {
                    close(first.races[r].figures[d][f], figure(r, d, f).dot(&then));
                }
                close(first.mean[d][f], average(&[0, 1], d, f).dot(&then));
                close(second.mean[d][f], average(&[2], d, f).dot(&all));
                for (e, g) in (0..2).flat_map(|e| (0..4).map(move |g| (e, g))) {
                    close(first.cov[(4 * d + f, 4 * e + g)], average(&[0, 1], d, f).dot(&(&sure * average(&[0, 1], e, g))));
                    if g < 2 {
                        close(first.later[(4 * d + f, 2 * e + g)], average(&[0, 1], d, f).dot(&(&surer * average(&[2], e, g))));
                    }
                }
            }
        }
    }
}
