//! Every Grand Prix and sprint result compared with a second source (F1DB, f1data's `race_results` table): who started,
//! in how many cars, the place, the points, and the laps where they are more than a few apart. Where the two differ and
//! ours is right, f1data's `config/history/result-differences.csv` says so with the page that settles it; every other
//! difference is reported.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{ensure, Context, Result};

use super::corrections::lines;
use super::results::{EventTable, Row};
use crate::pipeline::DataVersions;
use crate::table::Table;

pub(super) const SETTLED: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/result-differences.csv");
const SECOND: &str = "external/f1db/tables/race_results.parquet";

const CIRCUIT: usize = 1;
const DRIVER: usize = 3;
const NUMBER: usize = 9;
const POSITION: usize = 13;
const POSITION_TEXT: usize = 14;
const POINTS: usize = 16;
const LAPS: usize = 17;
/// The sources count the last lap of a car that stopped differently, so a small difference in laps means nothing.
const FEW_LAPS: i64 = 3;

/// One car's result as either source tells it.
#[derive(Clone, Debug, PartialEq)]
struct Car {
    driver: Option<String>,
    number: String,
    started: bool,
    /// The place in the classification.
    place: Option<i64>,
    /// The place in the source's order, also of a car it calls retired.
    order: Option<i64>,
    points: f64,
    /// Not known for the second driver of a shared car in the second source.
    laps: Option<i64>,
}

impl Car {
    fn text(&self) -> String {
        match (self.started, self.place) {
            (false, _) => "did not start".into(),
            (_, Some(p)) => format!("place {p}"),
            _ => "not classified".into(),
        }
    }
}

fn ours(r: &Row) -> Car {
    let text = |i: usize| r[i].as_deref().unwrap_or("");
    let place = text(POSITION_TEXT);
    Car {
        driver: r[DRIVER].clone(),
        number: text(NUMBER).into(),
        started: place != "W",
        place: place.parse().ok(),
        order: text(POSITION).parse().ok(),
        points: text(POINTS).parse().unwrap_or(0.0),
        laps: text(LAPS).parse().ok(),
    }
}

/// A difference: driver, what (`start`, `cars`, `place`, `laps` or `points`), ours, the second source's.
type Difference = (String, &'static str, String, String);

/// Compares one race. A driver of several cars is compared by the best place, the start in any of them and all points.
/// With `every_car_placed` (Indianapolis) the second source gives retired cars a place too: ours is then the car's order.
fn compare(ours: &[Car], second: &[Car], every_car_placed: bool) -> Vec<Difference> {
    // the second source's drivers without our id: by the car's number, where one driver of ours had it
    let mut by_number: HashMap<&str, BTreeSet<&str>> = HashMap::new();
    for c in ours.iter().filter(|c| !c.number.is_empty()) {
        by_number.entry(&c.number).or_default().insert(c.driver.as_deref().unwrap_or(""));
    }
    let known: BTreeSet<&str> = second.iter().filter_map(|c| c.driver.as_deref()).collect();
    let of = |c: &Car| -> String {
        c.driver.clone().unwrap_or_else(|| {
            let left: Vec<&&str> = by_number.get(c.number.as_str()).into_iter().flatten().filter(|d| !known.contains(**d)).collect();
            if let [one] = left[..] { one.to_string() } else { format!("car {}", c.number) }
        })
    };
    let group = |cars: &[Car]| -> BTreeMap<String, Vec<Car>> {
        let mut out: BTreeMap<String, Vec<Car>> = BTreeMap::new();
        for c in cars {
            out.entry(of(c)).or_default().push(c.clone());
        }
        out
    };
    let (a, b) = (group(ours), group(second));
    let mut out = vec![];
    for d in a.keys().chain(b.keys()).collect::<BTreeSet<_>>() {
        let (x, y) = (a.get(d).map(Vec::as_slice).unwrap_or(&[]), b.get(d).map(Vec::as_slice).unwrap_or(&[]));
        let started = |c: &[Car]| c.iter().any(|c| c.started);
        let best = |c: &[Car]| c.iter().filter(|c| c.started).min_by_key(|c| c.place.unwrap_or(i64::MAX)).cloned();
        let text = |c: &[Car]| best(c).map_or("did not start".to_string(), |c| c.text());
        if started(x) != started(y) {
            out.push((d.clone(), "start", text(x), text(y)));
        } else if let (Some(p), Some(q)) = (best(x), best(y)) {
            if p.place != q.place && !(every_car_placed && p.place.is_none() && p.order == q.order) {
                out.push((d.clone(), "place", p.text(), q.text()));
            }
            if let (true, Some(m), Some(n)) = (p.number == q.number, p.laps, q.laps) {
                if (m - n).abs() > FEW_LAPS {
                    out.push((d.clone(), "laps", m.to_string(), n.to_string()));
                }
            }
        }
        let cars = |c: &[Car]| c.iter().filter(|c| c.started).count();
        if cars(x) != cars(y) && cars(x) > 0 && cars(y) > 0 {
            out.push((d.clone(), "cars", cars(x).to_string(), cars(y).to_string()));
        }
        let points = |c: &[Car]| c.iter().map(|c| c.points).sum::<f64>();
        if (points(x) - points(y)).abs() > 0.011 {
            out.push((d.clone(), "points", format!("{:.2}", points(x)), format!("{:.2}", points(y))));
        }
    }
    out
}

/// Compares every race and sprint both sources have. Returns the lines to show, how many races were compared, and whether
/// every difference is settled and every settled one is still there.
pub fn check(data: &DataVersions) -> Result<(Vec<String>, usize, bool)> {
    let t = Table::read(&data.root().join(SECOND)).context("F1DB's race results are missing: `f1data f1db tables` makes them")?;
    let (event, session, driver, number) = (t.strings("event_key")?, t.strings("session")?, t.strings("driver_id")?, t.strings("car_number")?);
    let (position, text, points, laps) = (t.i64s("position")?, t.strings("position_text")?, t.f64s("points")?, t.i64s("laps")?);
    let mut second: BTreeMap<(String, String), Vec<Car>> = BTreeMap::new();
    for i in 0..t.len() {
        let (Some(e), Some(s)) = (event[i].clone(), session[i].clone()) else { continue };
        second.entry((e, s)).or_default().push(Car {
            driver: driver[i].clone(),
            number: number[i].clone().unwrap_or_default(),
            started: !["DNS", "DNQ", "DNPQ", "DNP", "WD", "EX"].contains(&text[i].as_deref().unwrap_or("")),
            place: position[i],
            order: position[i],
            points: points[i].unwrap_or(0.0),
            laps: laps[i],
        });
    }
    let (header, settled) = lines(SETTLED).context("result-differences.csv")?;
    ensure!(header[..6] == ["event_key", "session", "driver_id", "what", "ours", "second_source"], "result-differences.csv: unexpected header");
    let mut left: BTreeSet<Vec<String>> = settled.into_iter().map(|l| l[..6].to_vec()).collect();
    let (mut out, mut races, mut ok) = (vec![], 0, true);
    for (name, table) in [("race", EventTable::race()), ("sprint", EventTable::sprint())] {
        for (key, rows) in table.events(data)? {
            let Some(other) = second.get(&(key.clone(), name.to_string())) else {
                out.push(format!("{key} {name}: not in the second source yet"));
                continue;
            };
            races += 1;
            for (d, what, a, b) in compare(&rows.iter().map(ours).collect::<Vec<_>>(), other, rows[0][CIRCUIT].as_deref() == Some("indianapolis") && key.as_str() < "1961") {
                if !left.remove(&vec![key.clone(), name.into(), d.clone(), what.into(), a.clone(), b.clone()]) {
                    out.push(format!("{key} {name} {d}, {what}: ours {a}, second source {b}"));
                    ok = false;
                }
            }
        }
    }
    for l in left {
        out.push(format!("{}: a settled difference that is no longer there", l.join(" ")));
        ok = false;
    }
    Ok((out, races, ok))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn car(driver: &str, number: &str, place: Option<i64>, order: i64, points: f64) -> Car {
        Car { driver: (!driver.is_empty()).then(|| driver.into()), number: number.into(), started: true, place, order: Some(order), points, laps: Some(50) }
    }

    #[test]
    fn equal_races_have_no_difference() {
        let a = [car("a", "1", Some(1), 1, 9.0), car("bira", "50", None, 2, 0.0)];
        // the second source has no id of ours for car 50, and at Indianapolis calls it second, as our order does
        let b = [car("a", "1", Some(1), 1, 9.0), car("", "50", Some(2), 2, 0.0)];
        assert!(compare(&a, &b, true).is_empty());
        assert_eq!(compare(&a, &b, false).len(), 1);
    }

    #[test]
    fn places_starts_and_points_are_told_apart() {
        let mut gone = car("c", "3", None, 3, 0.0);
        gone.started = false;
        let a = [car("a", "1", Some(3), 3, 4.0), car("c", "3", None, 20, 0.0)];
        let b = [car("a", "1", Some(4), 4, 3.0), gone];
        assert_eq!(compare(&a, &b, false), [("a".to_string(), "place", "place 3".to_string(), "place 4".to_string()), ("a".into(), "points", "4.00".into(), "3.00".into()),
            ("c".into(), "start", "not classified".into(), "did not start".into())]);
    }

    #[test]
    fn laps_far_apart_are_a_difference() {
        let far = |laps: i64| Car { laps: Some(laps), ..car("a", "1", None, 9, 0.0) };
        assert!(compare(&[far(50)], &[far(47)], false).is_empty());
        assert_eq!(compare(&[far(50)], &[far(0)], false), [("a".to_string(), "laps", "50".to_string(), "0".to_string())]);
    }

    #[test]
    fn a_driver_of_two_cars_counts_once() {
        let a = [car("a", "1", Some(2), 2, 3.0), car("a", "2", None, 9, 0.0)];
        assert!(compare(&a, &[car("a", "2", None, 12, 0.0), car("a", "1", Some(2), 2, 3.0)], false).is_empty());
        assert_eq!(compare(&a, &[car("a", "1", Some(2), 2, 3.0)], false), [("a".to_string(), "cars", "2".to_string(), "1".to_string())]);
    }
}
