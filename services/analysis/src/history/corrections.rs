//! Grand Prix and sprint results the results source has wrong or does not have, from f1data's
//! `config/history/result-corrections.csv` and `missing-results.csv`; every line names
//! where the right result is published. A correction names the place it was reviewed
//! against and applies only while the source still says that, so a result the source
//! puts right itself is never changed again. The place `-` takes a row out: it is another
//! driver's, who then stands in the list of missing results.
//!
//! `W` as the place means the car did not start, as the official records count it: it was
//! not on the grid or at the end of the pit lane for the start. A car that stopped on the
//! formation lap has not started, nor has one that took part only in a first start that
//! did not count for the result.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{bail, ensure, Context, Result};

use super::results::Row;

const CORRECTIONS: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/result-corrections.csv");
const MISSING: &str = include_str!("../../../../packages/f1data/src/f1data/config/history/missing-results.csv");

const DRIVER: usize = 3;
const NUMBER: usize = 9;
const POSITION: usize = 13;
const POSITION_TEXT: usize = 14;
const POINTS: usize = 16;
const LAPS: usize = 17;
const STATUS: usize = 18;

/// The lines of a comma-separated file with fields in double quotes where they hold a comma.
pub(crate) fn lines(text: &str) -> Result<(Vec<String>, Vec<Vec<String>>)> {
    let mut out: Vec<Vec<String>> = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| {
            let (mut fields, mut field, mut quoted) = (vec![], String::new(), false);
            for c in l.chars() {
                match c {
                    '"' => quoted = !quoted,
                    ',' if !quoted => fields.push(std::mem::take(&mut field)),
                    _ => field.push(c),
                }
            }
            fields.push(field);
            fields
        })
        .collect();
    ensure!(!out.is_empty(), "an empty file");
    let header = out.remove(0);
    for l in &out {
        ensure!(l.len() == header.len(), "{l:?} has {} fields, expected {}", l.len(), header.len());
    }
    Ok((header, out))
}

/// Puts the reviewed corrections and the missing cars into the races. `columns` names a row's values in order.
/// `session` is `race` or `sprint`. Returns the corrections the source no longer needs.
pub(crate) fn apply(events: &mut BTreeMap<String, Vec<Row>>, session: &str, columns: &[&str]) -> Result<Vec<String>> {
    apply_from(events, session, columns, CORRECTIONS, MISSING)
}

fn apply_from(events: &mut BTreeMap<String, Vec<Row>>, session: &str, columns: &[&str], corrections: &str, missing: &str) -> Result<Vec<String>> {
    let (header, rows) = lines(corrections).context("result-corrections.csv")?;
    let col = |name: &str| header.iter().position(|h| h == name).with_context(|| format!("result-corrections.csv: no column {name}"));
    let (event, of, driver, number, was) = (col("event_key")?, col("session")?, col("driver_id")?, col("car_number")?, col("was")?);
    let to = [(col("place")?, POSITION_TEXT), (col("points")?, POINTS), (col("laps")?, LAPS), (col("status")?, STATUS)];
    let mut settled = vec![];
    // every correction is matched against the source's rows, before any is applied
    let mut changes: HashMap<(String, usize), &Vec<String>> = HashMap::new();
    for l in rows.iter().filter(|l| l[of] == session) {
        let Some(race) = events.get(&l[event]) else { continue };
        let name = format!("{} {} #{}", l[event], l[driver], l[number]);
        let cars: Vec<usize> =
            (0..race.len()).filter(|&i| race[i][DRIVER].as_deref() == Some(&l[driver]) && race[i][NUMBER].as_deref().unwrap_or("") == l[number]).collect();
        let [car] = cars[..] else { bail!("result-corrections.csv: {name} matches {} cars", cars.len()) };
        if race[car][POSITION_TEXT].as_deref() != Some(&l[was]) {
            settled.push(name);
            continue;
        }
        ensure!(changes.insert((l[event].clone(), car), l).is_none(), "result-corrections.csv: {name} twice");
    }
    let mut touched = BTreeSet::new();
    for ((event, car), l) in changes {
        touched.insert(event.clone());
        let row = &mut events.get_mut(&event).expect("found above")[car];
        for (from, at) in to {
            if !l[from].is_empty() {
                row[at] = Some(l[from].clone());
            }
        }
    }
    for race in events.values_mut() {
        race.retain(|r| r[POSITION_TEXT].as_deref() != Some("-"));
    }
    let (header, rows) = lines(missing).context("missing-results.csv")?;
    let at = |name: &str| header.iter().position(|h| h == name);
    let event = at("event_key").context("missing-results.csv: no column event_key")?;
    for l in rows.iter().filter(|_| session == "race") {
        let Some(race) = events.get_mut(&l[event]) else { continue };
        let first = race.first().context("a race without cars")?.clone();
        // the race's own columns (its name, circuit and date) are the other cars'
        let row: Row = columns
            .iter()
            .enumerate()
            .map(|(i, c)| if i < DRIVER { first[i].clone() } else { at(c).map(|k| l[k].clone()).filter(|v| !v.is_empty()) })
            .collect();
        ensure!(row[DRIVER].is_some() && row[NUMBER].is_some() && row[POSITION_TEXT].is_some(), "missing-results.csv: {l:?} lacks a driver or a place");
        if race.iter().any(|r| r[DRIVER] == row[DRIVER] && r[NUMBER] == row[NUMBER]) {
            settled.push(format!("{} {} #{}", l[event], row[DRIVER].as_deref().unwrap_or(""), row[NUMBER].as_deref().unwrap_or("")));
            continue;
        }
        race.push(row);
        touched.insert(l[event].clone());
    }
    for event in touched {
        renumber(events.get_mut(&event).expect("found above"));
    }
    Ok(settled)
}

/// Gives every car of a corrected race its number in the race's order again: a classified car its place, the others the
/// numbers after the last place in the order they had, an added one before the first car with fewer laps.
fn renumber(race: &mut [Row]) {
    let text = |r: &Row| r[POSITION_TEXT].clone().unwrap_or_default();
    let laps = |r: &Row| r[LAPS].as_deref().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    let had = |r: &Row| r[POSITION].as_deref().and_then(|v| v.parse::<i64>().ok());
    let last = race.iter().filter_map(|r| text(r).parse::<i64>().ok()).max().unwrap_or(0);
    let mut unplaced: Vec<usize> = (0..race.len()).filter(|&i| text(&race[i]).parse::<i64>().is_err()).collect();
    unplaced.sort_by_key(|&i| had(&race[i]).unwrap_or(i64::MAX));
    // the cars without a place, each with its drivers
    let mut cars: Vec<Vec<usize>> = vec![];
    for i in unplaced {
        let r = &race[i];
        // drivers of one car had one number in the order; an added driver belongs to the car with the same number and laps
        let same = |c: &Vec<usize>| match had(r) {
            Some(n) => had(&race[c[0]]) == Some(n),
            None => race[c[0]][NUMBER] == r[NUMBER] && laps(&race[c[0]]) == laps(r),
        };
        if let Some(c) = cars.iter_mut().find(|c| same(c)) {
            c.push(i);
        } else if had(r).is_some() {
            cars.push(vec![i]);
        } else {
            let at = cars.iter().position(|c| text(&race[c[0]]) == "W" || laps(&race[c[0]]) < laps(r)).unwrap_or(cars.len());
            cars.insert(at, vec![i]);
        }
    }
    for r in race.iter_mut().filter(|r| r[POSITION_TEXT].as_deref().is_some_and(|t| t.parse::<i64>().is_ok())) {
        r[POSITION] = r[POSITION_TEXT].clone();
    }
    for (n, car) in cars.iter().enumerate() {
        for &i in car {
            race[i][POSITION] = Some((last + 1 + n as i64).to_string());
        }
    }
    race.sort_by_key(|r| had(r).unwrap_or(i64::MAX));
}

#[cfg(test)]
mod tests {
    use super::*;

    const COLUMNS: [&str; 19] = ["race_name", "circuit_id", "date", "Driver_driverId", "a", "b", "c", "d", "e", "number", "Constructor_constructorId", "f", "g", "position",
        "positionText", "grid", "points", "laps", "status"];
    const HEADER: &str = "event_key,session,driver_id,car_number,was,place,points,laps,status,source,note\n";
    const MISSING_HEADER: &str = "event_key,Driver_driverId,number,Constructor_constructorId,positionText,grid,points,laps,status,source\n";

    fn race() -> BTreeMap<String, Vec<Row>> {
        let car = |d: &str, n: &str, p: &str, t: &str| -> Row {
            COLUMNS.iter().map(|c| Some(match *c { "race_name" => "Race", "Driver_driverId" => d, "number" => n, "position" => p, "positionText" => t, "points" => "4", _ => "" }.to_string())).collect()
        };
        BTreeMap::from([("1983-01".to_string(), vec![car("a", "1", "1", "1"), car("b", "8", "2", "2"), car("c", "2", "3", "3")])])
    }

    #[test]
    fn a_correction_changes_only_what_it_names() {
        let mut e = race();
        let left = apply_from(&mut e, "race", &COLUMNS, &format!("{HEADER}1983-01,race,b,8,2,4,,,,\"https://x, y\",vacant second\n1983-01,sprint,b,8,2,9,,,,x,\n"), MISSING_HEADER).unwrap();
        let b = &e["1983-01"][2];
        assert_eq!((b[POSITION].as_deref(), b[POSITION_TEXT].as_deref(), b[POINTS].as_deref()), (Some("4"), Some("4"), Some("4")));
        assert_eq!(e["1983-01"][1], race()["1983-01"][2]);
        assert!(left.is_empty());
    }

    #[test]
    fn a_result_the_source_put_right_stays() {
        let mut e = race();
        let left = apply_from(&mut e, "race", &COLUMNS, &format!("{HEADER}1983-01,race,b,8,4,3,,,,x,\n"), MISSING_HEADER).unwrap();
        assert_eq!(e, race());
        assert_eq!(left, ["1983-01 b #8"]);
    }

    #[test]
    fn a_correction_of_no_car_stops() {
        assert!(apply_from(&mut race(), "race", &COLUMNS, &format!("{HEADER}1983-01,race,z,8,2,3,,,,x,\n"), MISSING_HEADER).is_err());
    }

    #[test]
    fn a_missing_car_is_added_once() {
        let mut e = race();
        let file = format!("{MISSING_HEADER}1983-01,d,34,matra,4,20,0,14,+1 Lap,x\n1983-01,a,1,matra,1,1,9,14,,x\n");
        let left = apply_from(&mut e, "race", &COLUMNS, HEADER, &file).unwrap();
        let d = &e["1983-01"][3];
        assert_eq!((e["1983-01"].len(), d[0].as_deref(), d[DRIVER].as_deref(), d[STATUS].as_deref()), (4, Some("Race"), Some("d"), Some("+1 Lap")));
        assert_eq!(left, ["1983-01 a #1"]);
    }

    #[test]
    fn a_row_of_another_driver_goes_to_that_driver() {
        let mut e = race();
        let file = format!("{MISSING_HEADER}1983-01,d,8,matra,2,5,6,14,,x\n");
        apply_from(&mut e, "race", &COLUMNS, &format!("{HEADER}1983-01,race,b,8,2,-,,,,x,\n"), &file).unwrap();
        assert_eq!(e["1983-01"].iter().map(|r| r[DRIVER].as_deref().unwrap()).collect::<Vec<_>>(), ["a", "d", "c"]);
    }

    #[test]
    fn cars_without_a_place_keep_their_order_after_the_last_one() {
        let car = |d: &str, n: &str, p: &str, t: &str, laps: &str| -> Row {
            COLUMNS.iter().map(|c| Some(match *c { "Driver_driverId" => d, "number" => n, "position" => p, "positionText" => t, "laps" => laps, _ => "" }.to_string())).collect()
        };
        let mut e = BTreeMap::from([("1966-06".to_string(), vec![car("a", "1", "1", "1", "15"), car("b", "2", "2", "R", "12"), car("c", "3", "3", "R", "3"), car("w", "4", "4", "W", "0")])]);
        // a second-placed car, a retired one, and a driver who shared car 2
        let file = format!("{MISSING_HEADER}1966-06,x,30,m,2,9,0,14,,x\n1966-06,y,31,m,R,9,0,7,,x\n1966-06,z,2,m,R,9,0,12,,x\n");
        apply_from(&mut e, "race", &COLUMNS, HEADER, &file).unwrap();
        let order: Vec<_> = e["1966-06"].iter().map(|r| (r[DRIVER].as_deref().unwrap(), r[POSITION].as_deref().unwrap())).collect();
        assert_eq!(order, [("a", "1"), ("x", "2"), ("b", "3"), ("z", "3"), ("y", "4"), ("c", "5"), ("w", "6")]);
    }

    #[test]
    fn the_lists_can_be_read() {
        for (text, needs) in [(CORRECTIONS, "source"), (MISSING, "source")] {
            let (header, rows) = lines(text).unwrap();
            let at = header.iter().position(|h| h == needs).unwrap();
            assert!(rows.iter().all(|r| r[at].starts_with("http")), "every line names where the result is published");
        }
    }
}
