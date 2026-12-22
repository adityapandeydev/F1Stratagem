//! How quick each driver's car was at a weekend, without the drive that is rated: the car's earlier races, the teammate that
//! day and, for the race, the teammate's qualifying. Nothing from after the weekend is used.

use std::collections::{BTreeMap, HashMap};

use super::math::{least_squares, mean, median, spread};
use super::{era, season_of, LEARNED_THROUGH};

/// One driver's measured pace at a weekend: his gap (% of a lap, + slower) and his own skill going into it (% of a lap,
/// - quicker than the average driver).
#[derive(Debug, Clone)]
pub struct Pace {
    pub event: String,
    pub driver: String,
    pub team: String,
    pub gap: f64,
    pub skill: f64,
}

/// A driver's pace on the common scale: the middle car of the weekend = 0, every weekend with the same spread (in the wet all
/// gaps stretch). `own` = his car as his own laps show it.
#[derive(Debug, Clone)]
pub struct Scaled {
    pub p: Pace,
    /// % of a lap per unit of the scale
    pub unit: f64,
    pub gap: f64,
    pub own: f64,
}

/// The car for one driver: the estimate and how far such an estimate is usually off (one SD).
#[derive(Debug, Clone, Copy)]
pub struct Car {
    pub level: f64,
    pub sd: f64,
}

/// A car's earlier races count half as much every 3.5 races back; last season's last five count a quarter, only under the same rules.
const FADE_RACES: f64 = 5.0;
const PREVIOUS_RACES: usize = 5;
const PREVIOUS_WEIGHT: f64 = 0.25;
/// How much is known of the car (the summed weights): nothing, little, some, enough.
const KNOWN: [f64; 3] = [0.01, 1.5, 3.5];
const RIDGE: f64 = 2.0;
const CLIP: f64 = 3.0;
/// Without a usable teammate or enough cases to learn from: the trend pulled towards the middle of the field.
const ALONE: (f64, f64) = (0.7, 0.6);

/// What a team's earlier races say going into a weekend, the last ones most, and how much is known (the summed weights).
/// `history`: (event, value) in order.
pub fn fade(history: &[(String, f64)], event: &str) -> (f64, f64) {
    let season = season_of(event);
    let now: Vec<f64> = history.iter().filter(|(e, _)| e.as_str() < event && season_of(e) == season).map(|x| x.1).collect();
    let before: Vec<f64> = if era(season - 1) == era(season) { history.iter().filter(|(e, _)| season_of(e) == season - 1).map(|x| x.1).collect() } else { vec![] };
    let (mut s, mut w) = (0.0, 0.0);
    for (k, v) in now.iter().rev().enumerate() {
        let f = (-(k as f64) / FADE_RACES).exp();
        s += f * v;
        w += f;
    }
    for v in &before[before.len().saturating_sub(PREVIOUS_RACES)..] {
        s += PREVIOUS_WEIGHT * v;
        w += PREVIOUS_WEIGHT;
    }
    if w > 0.0 { (s / w, w) } else { (0.0, 0.0) }
}

pub struct Field {
    pub drivers: Vec<Scaled>,
    /// team -> (event, the car that weekend by its own drivers' laps), in order
    teams: BTreeMap<String, Vec<(String, f64)>>,
}

impl Field {
    /// `paces` in event order.
    pub fn new(paces: Vec<Pace>) -> Field {
        let mut by_event: BTreeMap<String, Vec<Pace>> = BTreeMap::new();
        for p in paces {
            by_event.entry(p.event.clone()).or_default().push(p);
        }
        // the middle car and the spread of each weekend
        let mut events: Vec<(Vec<Pace>, BTreeMap<String, f64>, f64, f64)> = vec![];
        for (_, ps) in by_event {
            let mut cars: BTreeMap<String, Vec<f64>> = BTreeMap::new();
            for p in &ps {
                cars.entry(p.team.clone()).or_default().push(p.gap - p.skill);
            }
            let cars: BTreeMap<String, f64> = cars.into_iter().map(|(t, v)| (t, mean(&v))).collect();
            let v: Vec<f64> = cars.values().copied().collect();
            let (mid, sp) = (median(&v).unwrap_or(0.0), spread(&v).unwrap_or(0.0));
            events.push((ps, cars, mid, sp));
        }
        let usual = median(&events.iter().filter(|e| season_of(&e.0[0].event) <= LEARNED_THROUGH).map(|e| e.3).collect::<Vec<_>>()).filter(|s| *s > 0.0).unwrap_or(1.0);
        let (mut drivers, mut teams): (Vec<Scaled>, BTreeMap<String, Vec<(String, f64)>>) = Default::default();
        for (ps, cars, mid, sp) in events {
            // half way between the weekend's spread and the usual one
            let unit = ((sp + usual) / 2.0 / usual).max(0.6);
            for (t, c) in cars {
                teams.entry(t).or_default().push((ps[0].event.clone(), (c - mid) / unit));
            }
            drivers.extend(ps.into_iter().map(|p| Scaled { unit, gap: (p.gap - mid) / unit, own: (p.gap - p.skill - mid) / unit, p }));
        }
        Field { drivers, teams }
    }

    /// The car going into a weekend, from its earlier races, and how much is known (the summed weights).
    pub fn trend(&self, event: &str, team: &str) -> (f64, f64) {
        self.teams.get(team).map_or((0.0, 0.0), |h| fade(h, event))
    }

    /// % of a lap per unit of the scale at a weekend.
    pub fn unit(&self, event: &str) -> f64 {
        self.drivers.iter().find(|d| d.p.event == event).map_or(1.0, |d| d.unit)
    }

    /// Each driver's teammates' mean of the car as their own laps show it.
    pub fn teammates(&self) -> HashMap<(String, String), f64> {
        let mut by: HashMap<(&str, &str), Vec<(&str, f64)>> = HashMap::new();
        for d in &self.drivers {
            by.entry((&d.p.event, &d.p.team)).or_default().push((&d.p.driver, d.own));
        }
        let mut out = HashMap::new();
        for d in &self.drivers {
            let v: Vec<f64> = by[&(d.p.event.as_str(), d.p.team.as_str())].iter().filter(|x| x.0 != d.p.driver).map(|x| x.1).collect();
            if !v.is_empty() {
                out.insert((d.p.event.clone(), d.p.driver.clone()), mean(&v));
            }
        }
        out
    }

    /// The car for every driver. What each source is worth is learned by how much is known of the car and which sources there
    /// are: what best gave the car shown by the rated driver's own laps in 2018 to [`LEARNED_THROUGH`].
    pub fn cars(&self, other: Option<&HashMap<(String, String), f64>>) -> HashMap<(String, String), Car> {
        struct Case<'a> {
            d: &'a Scaled,
            trend: f64,
            x: Vec<f64>,
        }
        let mates = self.teammates();
        let mut groups: BTreeMap<(usize, bool, bool), Vec<Case>> = BTreeMap::new();
        for d in &self.drivers {
            let key = (d.p.event.clone(), d.p.driver.clone());
            let (trend, known) = self.trend(&d.p.event, &d.p.team);
            let bin = KNOWN.iter().filter(|b| known >= **b).count();
            let (mate, q) = (mates.get(&key).copied(), other.and_then(|o| o.get(&key)).copied());
            let mut x = vec![];
            if bin > 0 {
                x.push(trend);
            }
            x.extend(mate);
            x.extend(q);
            groups.entry((bin, mate.is_some(), q.is_some())).or_default().push(Case { d, trend, x: x.into_iter().map(|v| v.clamp(-CLIP, CLIP)).collect() });
        }
        let mut out = HashMap::new();
        for cases in groups.into_values() {
            let learn: Vec<&Case> = cases.iter().filter(|c| season_of(&c.d.p.event) <= LEARNED_THROUGH).collect();
            let fit = (!cases[0].x.is_empty() && learn.len() >= 12)
                .then(|| least_squares(&learn.iter().map(|c| c.x.clone()).collect::<Vec<_>>(), &learn.iter().map(|c| c.d.own.clamp(-CLIP, CLIP)).collect::<Vec<_>>(), RIDGE))
                .flatten();
            let say = |c: &Case, b: &[f64]| c.x.iter().zip(b).map(|(x, w)| x * w).sum::<f64>();
            let sd = fit.as_ref().and_then(|b| median(&learn.iter().map(|c| (c.d.own - say(c, b)).abs()).collect::<Vec<_>>())).map_or(ALONE.1, |m| 1.4826 * m);
            for c in &cases {
                let level = fit.as_ref().map_or(ALONE.0 * c.trend, |b| say(c, b));
                out.insert((c.d.p.event.clone(), c.d.p.driver.clone()), Car { level, sd });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(event: &str, driver: &str, team: &str, gap: f64) -> Pace {
        Pace { event: event.into(), driver: driver.into(), team: team.into(), gap, skill: 0.0 }
    }

    #[test]
    fn a_brilliant_drive_does_not_make_his_car_look_quick() {
        // team a is in the middle of the field for nine races; at the tenth its first driver is 3 % quicker than usual
        let mut v = vec![];
        for r in 1..=10 {
            let e = format!("2019-{r:02}");
            for (k, t) in ["a", "b", "c", "d", "e"].iter().enumerate() {
                let g = [0.0, -1.0, -0.5, 0.5, 1.0][k] + 0.01 * (r * (k + 1) % 5) as f64;
                let first = if r == 10 && *t == "a" { g - 3.0 } else { g };
                v.push(p(&e, &format!("{t}1"), t, first));
                v.push(p(&e, &format!("{t}2"), t, g));
            }
        }
        let f = Field::new(v);
        let cars = f.cars(None);
        let at = |e: &str| cars[&(e.to_string(), "a1".to_string())].level;
        assert!((at("2019-10") - at("2019-09")).abs() < 0.25, "{} {}", at("2019-10"), at("2019-09"));
    }

    #[test]
    fn the_trend_uses_earlier_races_and_never_crosses_the_rules() {
        let mut v = vec![];
        for e in ["2021-01", "2021-02", "2022-01", "2022-02", "2023-01"] {
            for (k, t) in ["a", "b", "c"].iter().enumerate() {
                v.push(p(e, t, t, k as f64));
            }
        }
        let f = Field::new(v);
        assert_eq!(f.trend("2021-01", "a"), (0.0, 0.0));
        assert_eq!(f.trend("2022-01", "a"), (0.0, 0.0));
        assert!(f.trend("2022-02", "a").0 < 0.0);
        // 2023 starts with the last races of 2022, at a quarter each
        assert!((f.trend("2023-01", "a").1 - 0.5).abs() < 1e-12);
        assert_eq!(f.trend("2023-01", "nobody"), (0.0, 0.0));
    }
}
