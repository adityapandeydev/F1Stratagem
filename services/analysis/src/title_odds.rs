//! How hard was it to win: each title since race pace exists, with an average driver in the champion's place and every rival, their
//! cars and the champion's teammate as they were.
//!
//! A driver's pace in a season = the mean of qualifying and race, each the car's gap (driver taken out, % behind the quickest car)
//! plus the driver's skill that season. Drivers with at least half as many starts as the busiest one, in a car measured in both
//! sessions. The chance of the title is the softmax of slope x pace. One slope for every season, fitted by maximum likelihood on
//! which driver won (with a weak pull to 0), and for each season fitted on the other seasons only, so no title helps to predict
//! itself. The average driver has the season's mean skill, weighted by starts.
//!
//! Figures. Seat: the chance that the average driver wins. Car: that chance plus the teammate's. Favourite: whether the real champion
//! had the highest chance, from which the page states how often the model is right.

/// One driver of a season.
#[derive(Debug, Clone, PartialEq)]
pub struct Entrant {
    pub driver: String,
    pub team: String,
    pub starts: i32,
    /// The car's gap, % behind the quickest, in qualifying and in the race.
    pub car: [f64; 2],
    /// The driver's skill, % of lap time (lower = quicker), in qualifying and in the race.
    pub skill: [f64; 2],
}

/// One season's drivers and the champion's place among them.
#[derive(Debug, Clone)]
pub struct Season {
    pub season: i64,
    pub drivers: Vec<Entrant>,
    pub champion: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Odds {
    pub season: i64,
    /// Chance that the champion's car still wins the title, and that the average driver in it does.
    pub car: f64,
    pub seat: f64,
    /// Chance the model gives the real champion, and whether it was the highest.
    pub own: f64,
    pub favourite: bool,
}

const PULL: f64 = 0.01;

/// Every driver's pace, with the average driver in one of the seats.
fn pace(s: &Season, average_at: Option<usize>) -> Vec<f64> {
    let n: f64 = s.drivers.iter().map(|d| d.starts as f64).sum();
    let mean = |k: usize| s.drivers.iter().map(|d| d.skill[k] * d.starts as f64).sum::<f64>() / n;
    let average = [mean(0), mean(1)];
    s.drivers
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let skill = if average_at == Some(i) { average } else { d.skill };
            (d.car[0] + skill[0] + d.car[1] + skill[1]) / 2.0
        })
        .collect()
}

pub(crate) fn chances(pace: &[f64], slope: f64) -> Vec<f64> {
    let top = pace.iter().map(|x| slope * x).fold(f64::NEG_INFINITY, f64::max);
    let e: Vec<f64> = pace.iter().map(|x| (slope * x - top).exp()).collect();
    let sum: f64 = e.iter().sum();
    e.into_iter().map(|x| x / sum).collect()
}

/// The slope that makes the real champions most likely (Newton's method; the likelihood has one maximum).
pub(crate) fn slope(seasons: &[(Vec<f64>, usize)]) -> f64 {
    let loss = |b: f64| -> f64 { seasons.iter().map(|(x, y)| -chances(x, b)[*y].max(1e-300).ln()).sum::<f64>() + PULL * b * b };
    let mut b = -1.0;
    for _ in 0..100 {
        let (mut g, mut h) = (2.0 * PULL * b, 2.0 * PULL);
        for (x, y) in seasons {
            let p = chances(x, b);
            let m: f64 = p.iter().zip(x).map(|(p, x)| p * x).sum();
            g += m - x[*y];
            h += p.iter().zip(x).map(|(p, x)| p * (x - m).powi(2)).sum::<f64>();
        }
        let mut step = -g / h;
        while loss(b + step) > loss(b) + 1e-12 && step.abs() > 1e-12 {
            step /= 2.0;
        }
        b += step;
        if step.abs() < 1e-12 {
            break;
        }
    }
    b
}

/// Every season's odds, each from a slope fitted on the others.
pub fn odds(seasons: &[Season]) -> Vec<Odds> {
    let rows: Vec<(Vec<f64>, usize)> = seasons.iter().map(|s| (pace(s, None), s.champion)).collect();
    seasons
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let others: Vec<(Vec<f64>, usize)> = rows.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, r)| r.clone()).collect();
            let b = slope(&others);
            let real = chances(&rows[i].0, b);
            let with = chances(&pace(s, Some(s.champion)), b);
            let team = &s.drivers[s.champion].team;
            Odds {
                season: s.season,
                car: s.drivers.iter().zip(&with).filter(|(d, _)| d.team == *team).map(|x| x.1).sum(),
                seat: with[s.champion],
                own: real[s.champion],
                favourite: real.iter().all(|p| *p <= real[s.champion]),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(name: &str, team: &str, car: f64, skill: f64) -> Entrant {
        Entrant { driver: name.into(), team: team.into(), starts: 20, car: [car; 2], skill: [skill; 2] }
    }

    fn seasons() -> Vec<Season> {
        let field = |car: f64, rival: f64| {
            vec![d("star", "x", car, -0.4), d("mate", "x", car, 0.0), d("rival", "y", rival, -0.2), d("other", "y", rival, 0.1), d("last", "z", 1.5, 0.5)]
        };
        let s = |season, car, rival, champion| Season { season, drivers: field(car, rival), champion };
        vec![s(2001, 0.0, 0.8, 0), s(2002, 0.3, 0.0, 0), s(2003, 0.0, 0.1, 0), s(2004, 0.6, 0.0, 2), s(2005, 0.1, 0.0, 2)]
    }

    #[test]
    fn a_title_in_a_dominant_car_is_easier_than_one_in_a_slower_car() {
        let o = odds(&seasons());
        assert!(o[0].car > o[2].car && o[2].car > o[1].car, "{o:?}");
        assert!(o.iter().all(|x| x.seat <= x.car && x.car <= 1.0 + 1e-12));
        assert!(o[0].own > o[0].seat, "the champion is better than the average driver");
        assert!(o[0].favourite && !o[4].favourite);
    }

    #[test]
    fn a_season_does_not_learn_from_its_own_champion() {
        let s = seasons();
        let others: Vec<_> = s.iter().filter(|x| x.season != 2004).map(|x| (pace(x, None), x.champion)).collect();
        let mut changed = s.clone();
        changed[3].champion = 3;
        let p = chances(&pace(&s[3], None), slope(&others));
        assert!((p[2] - odds(&s)[3].own).abs() < 1e-12);
        assert!((p[3] - odds(&changed)[3].own).abs() < 1e-12, "another winner of 2004 leaves the slope behind 2004 as it was");
    }
}
