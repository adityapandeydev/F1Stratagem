//! Job `calendar.race_laps`: what a Grand Prix would be today at every circuit that has held one: how many laps, and how long a typical
//! dry race lap takes. For the simulation of calendars made on the site.
//!
//! - The layout is the one last raced on. A layout raced since 2018 has the laps of its last race; any other gets the fewest laps
//!   that pass 305 km, the rule for every Grand Prix but Monaco's.
//! - Measured: the middle of the clean laps of a race (`pace.race`'s base lap), dry races since 2018. The logarithm of the time per
//!   km is the layout plus the season, each the median of what the other leaves, in turns; the season part carries a lap to the
//!   latest cars. Its error is that of a race predicted from the other races on its layout.
//! - Estimated, for layouts without such a race: the same fit on the quickest qualifying lap of every Grand Prix since 1950, plus the
//!   usual step from that lap to a race lap. Qualifying is less often spoilt by rain, a stop or a safety car than a race. One slower
//!   than the winner's average race lap does not count: it was wet, or the time of two laps together (early 2005).
//! - The estimate is checked on every layout with measured race laps: its last years are hidden, and the rest predicts those laps. The
//!   longer ago the last race, the worse it gets, so a circuit has the error found with as many years hidden, up to the longest that
//!   enough layouts can be checked for.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{Context, Result};
use postgres::Transaction;

use crate::all_time::contests::{median, TIMES};
use crate::champion_pace::EARLY;
use crate::history::circuits::CircuitFacts;
use crate::history::results::EventTable;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;
use crate::timing::race_pace::RacePaceRace;

/// First season with measured race laps.
const MEASURED_FROM: i64 = 2018;
/// A race distance is the fewest laps that pass this many km.
const DISTANCE_KM: f64 = 305.0;
/// A race is dry when fewer than this share of its measured laps were on wet tyres.
const WET_SHARE: f64 = 0.2;
const TURNS: usize = 200;
/// The years hidden in the check of the estimates, and how many layouts such a check needs.
const HIDDEN: [i64; 4] = [5, 10, 15, 20];
const CHECKED_ON: usize = 8;

/// One Grand Prix: where, when, and the logarithm of a lap time per km.
#[derive(Debug, Clone)]
struct Obs {
    layout: String,
    season: i64,
    v: f64,
}

struct Fit {
    layout: BTreeMap<String, f64>,
    season: BTreeMap<i64, f64>,
}

/// v = layout + season, by medians in turns: one wet or stopped race does not pull the rest.
fn fit(obs: &[Obs]) -> Fit {
    let mut f = Fit { layout: BTreeMap::new(), season: obs.iter().map(|o| (o.season, 0.0)).collect() };
    for _ in 0..TURNS {
        let mut by: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
        for o in obs {
            by.entry(&o.layout).or_default().push(o.v - f.season[&o.season]);
        }
        f.layout = by.into_iter().map(|(k, v)| (k.to_string(), median(v))).collect();
        let mut by: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
        for o in obs {
            by.entry(o.season).or_default().push(o.v - f.layout[&o.layout]);
        }
        f.season = by.into_iter().map(|(k, v)| (k, median(v))).collect();
    }
    f
}

/// The usual step from a qualifying lap to a race lap, over the races `fit` knows.
fn step(race: &[Obs], fit: &Fit, but: Option<&str>) -> f64 {
    median(race.iter().filter(|o| Some(o.layout.as_str()) != but).filter_map(|o| Some(o.v - fit.layout.get(&o.layout)? - fit.season.get(&o.season)?)).collect())
}

/// How far off the estimate is (%) on every layout with race laps, when nothing is known of the layout after `until`.
fn checked(race: &[Obs], qualifying: &[Obs], until: i64) -> BTreeMap<String, f64> {
    let layouts: BTreeSet<&str> = race.iter().map(|o| o.layout.as_str()).collect();
    layouts.into_iter().filter_map(|l| {
        let known: Vec<Obs> = qualifying.iter().filter(|o| o.layout != l || o.season <= until).cloned().collect();
        if !known.iter().any(|o| o.layout == l) {
            return None;
        }
        let f = fit(&known);
        let by = step(race, &f, Some(l));
        let off = race.iter().filter(|o| o.layout == l).filter_map(|o| Some(o.v - f.layout[l] - f.season.get(&o.season)? - by)).collect::<Vec<_>>();
        (!off.is_empty()).then(|| (l.to_string(), 100.0 * median(off)))
    }).collect()
}

/// How far off (%) every race is that is predicted from the other races on its layout.
fn left_out(race: &[Obs]) -> Vec<f64> {
    (0..race.len()).filter_map(|i| {
        let rest: Vec<Obs> = race.iter().enumerate().filter(|x| x.0 != i).map(|x| x.1.clone()).collect();
        let (o, f) = (&race[i], fit(&rest));
        Some(100.0 * (o.v - f.layout.get(&o.layout)? - f.season.get(&o.season)?))
    }).collect()
}

/// The value 90 % of the errors stay within.
fn within(errors: impl IntoIterator<Item = f64>) -> f64 {
    let mut e: Vec<f64> = errors.into_iter().map(f64::abs).collect();
    e.sort_by(f64::total_cmp);
    if e.is_empty() { f64::NAN } else { e[((e.len() as f64 * 0.9).ceil() as usize).clamp(1, e.len()) - 1] }
}

/// The fewest laps that pass the race distance.
fn laps_by_rule(length_km: f64) -> i32 {
    (DISTANCE_KM / length_km).floor() as i32 + 1
}

/// The quickest qualifying lap of every Grand Prix, in seconds.
fn quickest(root: &std::path::Path) -> Result<HashMap<String, f64>> {
    let mut out: HashMap<String, f64> = HashMap::new();
    for (file, main_only) in [(TIMES, true), (EARLY, false)] {
        let t = Table::read(&root.join(file))?;
        let (event, ms) = (t.strings("event_key")?, t.f64s("time_ms")?);
        let session = if main_only { t.strings("session")? } else { vec![] };
        for i in 0..t.len() {
            let (Some(e), Some(ms)) = (&event[i], ms[i]) else { continue };
            if ms > 0.0 && !is_sealed(e) && (!main_only || session[i].as_deref() == Some("qualifying")) {
                let x = out.entry(e.clone()).or_insert(f64::INFINITY);
                *x = x.min(ms / 1000.0);
            }
        }
    }
    Ok(out)
}

pub struct CircuitRaceLaps;

impl Product for CircuitRaceLaps {
    fn kind(&self) -> &'static str {
        "calendar.race_laps"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut inputs = Inputs::new();
        for p in [Box::new(CircuitFacts::new()) as Box<dyn Product>, Box::new(EventTable::race()), Box::new(RacePaceRace::new())] {
            for t in p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)) {
                inputs.insert(format!("{}/{}", p.kind(), t.scope_key), fingerprint(p.kind(), &t.inputs));
            }
        }
        for t in [EARLY, TIMES] {
            inputs.insert(format!("table/{t}"), data.table(t)?);
        }
        Ok(vec![Target { scope_key: "all".into(), as_of_event: String::new(), inputs }])
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let ids = |tx: &mut Transaction, kind: &str| -> Result<Vec<i64>> {
            let fps = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
            Ok(crate::champions::output_ids(tx, kind, &fps)?.into_values().collect())
        };
        struct Race {
            circuit: String,
            layout: String,
            season: i64,
            km: f64,
            laps: Option<i32>,
        }
        let mut races: BTreeMap<String, Race> = BTreeMap::new();
        let facts = ids(tx, "circuits.facts")?;
        for r in tx.query("select event_key, circuit_id, coalesce(nullif(f1db_layout, ''), layout_id), length_km, laps from analysis.event_circuits
                           where output_id = any($1) and length_km > 0", &[&facts])? {
            let event: String = r.get(0);
            if !is_sealed(&event) {
                let season = event[..4].parse()?;
                races.insert(event, Race { circuit: r.get(1), layout: r.get(2), season, km: r.get(3), laps: r.get(4) });
            }
        }
        let obs = |event: &str, seconds: f64| races.get(event).map(|r| Obs { layout: r.layout.clone(), season: r.season, v: (seconds / r.km).ln() });
        let pace = ids(tx, "pace.race")?;
        let race: Vec<Obs> = tx.query(
            "select p.event_key, p.base_lap_s from analysis.race_pace p
             where p.output_id = any($1) and p.base_lap_s is not null
               and (select coalesce(sum(d.wet_laps)::float8 / nullif(sum(d.laps), 0), 0) from analysis.race_pace_drivers d where d.output_id = p.output_id) < $2
             order by 1", &[&pace, &WET_SHARE])?
            .iter().filter_map(|r| obs(r.get(0), r.get(1))).collect();
        let results = ids(tx, "results.race")?;
        let average: HashMap<String, f64> = tx.query("select event_key, min(time_ms::float8 / laps) / 1000 from analysis.event_results
             where output_id = any($1) and position = 1 and time_ms > 0 and laps > 0 group by 1", &[&results])?.iter().map(|r| (r.get(0), r.get(1))).collect();
        let mut poles: Vec<(String, f64)> = quickest(data.root())?.into_iter().filter(|(e, s)| average.get(e).is_none_or(|a| s < a)).collect();
        poles.sort_by(|a, b| a.0.cmp(&b.0));
        let qualifying: Vec<Obs> = poles.iter().filter_map(|(e, s)| obs(e, *s)).collect();

        let (by_race, by_quali) = (fit(&race), fit(&qualifying));
        let now = *by_race.season.keys().last().context("no measured race laps")?;
        let to_race = step(&race, &by_quali, None);
        // years hidden -> error; more years never make it better
        let mut errors: Vec<(i64, f64)> = vec![];
        for years in HIDDEN {
            let e = checked(&race, &qualifying, now - years);
            if e.len() >= CHECKED_ON {
                errors.push((years, within(e.into_values()).max(errors.last().map_or(0.0, |x| x.1))));
            }
        }
        eprintln!("calendar.race_laps: years hidden, 90 % of the estimates within (%): {errors:.1?}");

        let raced = within(left_out(&race));
        eprintln!("calendar.race_laps: 90 % of the measured races within {raced:.1} % of the others on their layout");

        let mut last: BTreeMap<&str, &Race> = BTreeMap::new();
        for r in races.values() {
            last.insert(&r.circuit, r);
        }
        let mut rows = crate::rows::Rows::of(tx, "analysis.circuit_race_laps",
            "output_id, circuit_id, layout, last_season, length_km, laps, laps_basis, lap_s, lap_basis, lap_error_pct, lap_error_years, races, cars_of")?;
        for (circuit, r) in last {
            let (laps, laps_basis) = match r.laps {
                Some(n) if r.season >= MEASURED_FROM => (n, "raced"),
                _ => (laps_by_rule(r.km), "rule"),
            };
            let of = |o: &[Obs]| o.iter().filter(|o| o.layout == r.layout).count() as i32;
            let (v, basis, error, n) = match by_race.layout.get(&r.layout) {
                Some(a) => (a + by_race.season[&now], "measured", Some((None, raced)), of(&race)),
                None => {
                    let a = by_quali.layout.get(&r.layout).with_context(|| format!("{circuit}: no qualifying time on {}", r.layout))?;
                    let y = by_quali.season.get(&now).with_context(|| format!("no qualifying times in {now}"))?;
                    let error = errors.iter().rev().find(|x| x.0 <= now - r.season).or(errors.first()).copied();
                    (a + y + to_race, "estimated", error.map(|x| (Some(x.0 as i32), x.1)), of(&qualifying))
                }
            };
            rows.add(&[&out_id, &circuit, &r.layout, &(r.season as i32), &r.km, &laps, &laps_basis, &(v.exp() * r.km), &basis, &error.map(|x| x.1),
                &error.and_then(|x| x.0), &n, &(now as i32)])?;
        }
        rows.save(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Six layouts over 2000 to 2025, every season 0.5 % quicker; the last layout is left in 2010. `wet`: one race far too slow.
    fn world(step: f64) -> Vec<Obs> {
        let mut out = vec![];
        for y in 2000..=2025i64 {
            for l in 0..6 {
                if l < 5 || y <= 2010 {
                    let wet = if y == 2005 && l == 2 { 0.2 } else { 0.0 };
                    out.push(Obs { layout: format!("l{l}"), season: y, v: 3.0 + 0.05 * l as f64 - 0.005 * (y - 2000) as f64 + step + wet });
                }
            }
        }
        out
    }

    #[test]
    fn a_layout_left_long_ago_is_carried_to_todays_cars() {
        let q = world(0.0);
        let race: Vec<Obs> = world(0.04).into_iter().filter(|o| o.season >= 2018).collect();
        let f = fit(&q);
        assert!((step(&race, &f, None) - 0.04).abs() < 1e-9);
        assert!((f.layout["l5"] + f.season[&2025] - (3.0 + 0.25 - 0.125)).abs() < 1e-9, "one wet race does not matter");
        let e = checked(&race, &q, 2015);
        assert_eq!(e.len(), 5, "only layouts with race laps can be checked");
        assert!(within(e.into_values()) < 1e-6);
        assert!(left_out(&race).iter().all(|x| x.abs() < 1e-6));
    }

    #[test]
    fn the_distance_rule() {
        assert_eq!(laps_by_rule(5.793), 53, "Monza");
        assert_eq!(laps_by_rule(7.004), 44, "Spa");
        assert_eq!(laps_by_rule(4.411), 70, "Magny-Cours");
    }
}
