//! The best finding of every kind in every race, each with one size: the larger, the rarer.

use serde_json::{json, Value};

use super::load::{Driver, Modern, Race};

/// A race's best of a kind. Nothing found still counts among the races it is compared with.
pub struct Best {
    pub size: f64,
    pub found: Option<Finding>,
}

pub struct Finding {
    pub driver: Option<String>,
    pub other: Option<String>,
    pub lap: Option<i32>,
    pub figures: Value,
}

/// Laps within which a driver's chances fall for a slump: long enough to lose places one by one, too short for the race to change around them.
const SLUMP: usize = 3;
/// Places lost at least: one is lost and won back whenever two cars fight.
const PLACES: i32 = 2;

const NOTHING: Option<Best> = Some(Best { size: 0.0, found: None });

fn found(size: f64, driver: &str, other: Option<&str>, lap: Option<i32>, figures: Value) -> Option<Best> {
    Some(Best { size, found: Some(Finding { driver: Some(driver.into()), other: other.map(Into::into), lap, figures }) })
}

fn cents(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    v.sort_by(f64::total_cmp);
    let n = v.len();
    (n > 0).then(|| if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 })
}

/// The largest by `size`; of two as large the first.
fn largest<T>(list: impl Iterator<Item = T>, size: impl Fn(&T) -> f64) -> Option<T> {
    list.fold(None, |best: Option<T>, x| match best {
        Some(b) if size(&b) >= size(&x) => Some(b),
        _ => Some(x),
    })
}

fn driver<'a>(r: &'a Race, id: &str) -> Option<&'a Driver> {
    r.drivers.iter().find(|d| d.id == id)
}

/// Every kind, the better known first, with every race's best; none: the race cannot be compared.
pub fn kinds(races: &[Race]) -> Vec<(&'static str, Vec<Option<Best>>)> {
    let each = |f: fn(&Race) -> Option<Best>| races.iter().map(f).collect::<Vec<_>>();
    let modern = |f: fn(&Race, &Modern) -> Option<Best>| races.iter().map(|r| f(r, r.modern.as_ref()?)).collect::<Vec<_>>();
    vec![("turn", each(turn)), ("slump", each(slump)), ("pole", each(pole)), ("climb", each(climb)), ("held_off", modern(held_off)), ("undercut", modern(undercut)),
        ("neutral", modern(neutral)), ("start", each(start)), ("pace", each(pace)), ("traffic", modern(traffic)), ("stint", modern(stint)), ("stop", modern(stop)),
        ("out", each(out)), ("passes", passes(races))]
}

/// The fewest laps left when the winner became the favourite for good.
fn turn(r: &Race) -> Option<Best> {
    let t = r.turn.as_ref()?;
    let size = -((r.laps - t.lap) as f64);
    let Some(from) = t.from.as_deref().filter(|_| t.cause != "never") else { return Some(Best { size, found: None }) };
    let (w, o) = (driver(r, &r.winner)?, driver(r, from)?);
    let pass = r.modern.as_ref().and_then(|m| m.passes.iter().find(|p| p.lap == t.lap && p.passer == w.code && p.passed == o.code));
    let peak = o.chances.iter().flatten().fold(0f32, |x, y| x.max(*y));
    found(size, &w.id, Some(&o.id), Some(t.lap), json!({ "cause": t.cause, "left": r.laps - t.lap, "peak": (peak as f64 * 1e4).round() / 1e4,
        "passed": pass.is_some(), "turn": pass.and_then(|p| p.turn.clone()) }))
}

/// How many places the driver on pole lost by the flag.
fn pole(r: &Race) -> Option<Best> {
    let d = r.drivers.iter().find(|d| d.grid == 1)?;
    let Some(finish) = d.finish.filter(|&f| d.home && f > 1) else { return NOTHING };
    let lap = (1..d.places.len()).find(|&l| d.place(l).is_some_and(|p| p > 1)).map(|l| l as i32);
    let made = r.modern.as_ref().and_then(|m| m.made.get(&d.id));
    found((finish - 1) as f64, &d.id, None, lap, json!({ "passes": made }))
}

/// The most time won by stopping first: from behind a car to ahead of it.
fn undercut(_: &Race, m: &Modern) -> Option<Best> {
    let Some(u) = largest(m.undercuts.iter().filter(|u| u.before > 0.0 && u.after < 0.0), |u| u.before - u.after) else { return NOTHING };
    found(u.before - u.after, &u.first, Some(&u.second), Some(u.lap), json!({ "before": cents(u.before), "after": cents(u.after), "earlier": u.second_lap - u.lap }))
}

/// The most places won by stopping while the field was slowed.
fn neutral(_: &Race, m: &Modern) -> Option<Best> {
    let Some(x) = largest(m.luck.iter().filter(|x| x.before > x.after), |x| (x.before - x.after) as f64 - x.after as f64 / 100.0) else {
        return if m.luck_unknown { None } else { NOTHING };
    };
    found((x.before - x.after) as f64, &x.driver, None, Some(x.lap), json!({ "neutralisation": x.kind, "before": x.before, "after": x.after, "usual": cents(x.usual), "cost": cents(x.cost) }))
}

/// The most of the chance of winning lost on the track within [`SLUMP`] laps, by a driver who also lost [`PLACES`].
fn slump(r: &Race) -> Option<Best> {
    let mut best: Option<(f64, &Driver, usize)> = None;
    for d in r.drivers.iter().filter(|d| d.home) {
        for a in 1..(r.laps as usize).saturating_sub(SLUMP) {
            let b = a + SLUMP;
            let (Some(p), Some(q)) = (d.place(a), d.place(b)) else { continue };
            let apart = |l: &i32| (*l as usize) < a || *l as usize > b;
            if q >= p + PLACES && d.stops.iter().all(apart) && r.slow.iter().all(apart) {
                let lost = d.chance(a) - d.chance(b);
                if lost > 0.0 && best.is_none_or(|x| lost > x.0) {
                    best = Some((lost, d, a));
                }
            }
        }
    }
    let Some((lost, d, a)) = best else { return NOTHING };
    let b = a + SLUMP;
    // who was ahead of them afterwards, out of those who were behind before
    let other = r.drivers.iter().filter(|o| o.place(a) > d.place(a) && o.place(b).is_some() && o.place(b) < d.place(b)).min_by_key(|o| o.place(b));
    let laps = r.modern.as_ref().and_then(|m| m.laps.get(&d.code));
    let mean = |x: &Driver| {
        let own = r.modern.as_ref()?.laps.get(&x.code)?;
        let t: Vec<f64> = own.iter().filter(|l| l.lap as usize > a && l.lap as usize <= b && !l.pit).filter_map(|l| l.time).collect();
        (t.len() == SLUMP).then(|| t.iter().sum::<f64>() / SLUMP as f64)
    };
    let slower = other.and_then(|o| Some(cents(mean(d)? - mean(o)?)));
    let tyre = laps.and_then(|l| l.iter().find(|l| l.lap as usize == a + 1));
    found(lost, &d.id, other.map(|o| o.id.as_str()), Some(a as i32 + 1), json!({ "before": d.place(a), "after": d.place(b), "laps": SLUMP, "lost": (lost * 1e4).round() / 1e4, "slower": slower,
        "age": tyre.and_then(|t| t.age), "compound": tyre.and_then(|t| t.compound.clone()) }))
}

/// The attack most likely to get past that did not.
fn held_off(_: &Race, m: &Modern) -> Option<Best> {
    let Some(f) = largest(m.fights.iter().filter(|f| !f.lost), |f| f.likely) else { return NOTHING };
    found(f.likely, &f.defender, Some(&f.attacker), f.laps.first().map(|&l| l as i32), json!({ "on_laps": f.laps, "gaps": f.gaps.iter().map(|&g| cents(g as f64)).collect::<Vec<_>>(), "likely": (f.likely * 1e4).round() / 1e4 }))
}

/// The most time lost behind slower cars.
fn traffic(_: &Race, m: &Modern) -> Option<Best> {
    let t = largest(m.traffic.iter(), |t| t.1)?;
    found(t.1, &t.0, None, None, json!({ "lost": cents(t.1), "behind": t.2, "racing": t.3 }))
}

/// The most places won on the first lap.
fn start(r: &Race) -> Option<Best> {
    let won = |d: &Driver| d.place(1).filter(|_| d.grid > 0).map_or(0, |p| d.grid - p);
    let Some(d) = largest(r.drivers.iter().filter(|d| won(d) > 0), |d| won(d) as f64 - d.grid as f64 / 100.0) else { return NOTHING };
    found(won(d) as f64, &d.id, None, Some(1), json!({ "before": d.grid, "after": d.place(1) }))
}

/// The most cars a driver had ahead of them and still beat.
fn climb(r: &Race) -> Option<Best> {
    let Some((climb, id, from)) = &r.climb else { return NOTHING };
    let d = driver(r, id)?;
    let lap = (0..d.places.len()).rev().find(|&l| d.place(l) == Some(*from)).map(|l| l as i32);
    found(*climb as f64, id, None, lap.filter(|&l| l > 0), json!({ "from": from, "at": lap }))
}

/// How far ahead of everyone the winner's lap times were.
fn pace(r: &Race) -> Option<Best> {
    let (ahead, quickest, compared) = r.pace?;
    if ahead <= 0.0 {
        return Some(Best { size: ahead, found: None });
    }
    found(ahead, &r.winner, None, None, json!({ "ahead": (ahead * 1e3).round() / 1e3, "quickest": quickest, "compared": compared }))
}

/// The most passes on the track; `usual`: the middle race so far.
fn passes(races: &[Race]) -> Vec<Option<Best>> {
    let count = |r: &Race| r.modern.as_ref().map(|m| m.passes.len() as f64);
    races.iter().enumerate().map(|(i, r)| {
        let n = count(r)?;
        let usual = median(races[..=i].iter().filter_map(count).collect())?;
        Some(Best { size: n, found: (n > usual).then(|| Finding { driver: None, other: None, lap: None, figures: json!({ "passes": n as i64, "usual": usual.round() as i64 }) }) })
    }).collect()
}

/// The stop that cost the most more than the usual stop of the race, no penalty in it.
fn stop(r: &Race, m: &Modern) -> Option<Best> {
    let fair = || m.stops.iter().filter(|s| s.green && !s.penalty);
    let Some(usual) = median(fair().map(|s| s.loss).collect()) else { return NOTHING };
    let Some(s) = largest(fair().filter(|s| s.loss > usual && driver(r, &s.driver).is_some_and(|d| d.home)), |s| s.loss) else { return NOTHING };
    found(s.loss - usual, &s.driver, None, Some(s.lap), json!({ "cost": cents(s.loss), "usual": cents(usual) }))
}

/// The longest run on one set of tyres, as a share of the race.
fn stint(r: &Race, m: &Modern) -> Option<Best> {
    let runs = r.drivers.iter().filter(|d| d.home).filter_map(|d| {
        let own = m.laps.get(&d.code)?;
        let mut of: std::collections::BTreeMap<i32, (i32, i32, Option<&str>)> = Default::default();
        for l in own {
            let Some(s) = l.stint else { continue };
            let x = of.entry(s).or_insert((l.lap, l.lap, l.compound.as_deref()));
            x.1 = l.lap;
        }
        largest(of.into_values(), |x| (x.1 - x.0) as f64).map(|x| (d, x))
    });
    let (d, (from, to, compound)) = largest(runs, |(_, x)| (x.1 - x.0) as f64)?;
    found((to - from + 1) as f64 / r.laps as f64, &d.id, None, Some(from), json!({ "from": from, "to": to, "compound": compound }))
}

/// How much of the field did not get to the flag.
fn out(r: &Race) -> Option<Best> {
    let n = r.drivers.iter().filter(|d| d.out).count();
    Some(Best { size: n as f64 / r.drivers.len().max(1) as f64, found: (n > 0).then(|| Finding { driver: None, other: None, lap: None, figures: json!({ "out": n, "started": r.drivers.len() }) }) })
}

#[cfg(test)]
mod tests {
    use super::super::load::{Fight, Lap, Luck, Stop, Turn, Undercut};
    use super::*;

    fn car(id: &str, grid: i32, places: &[i16], chances: &[f32]) -> Driver {
        Driver { id: id.into(), code: id.to_uppercase(), grid, finish: places.last().map(|&p| p as i32), home: true, places: places.iter().map(|&p| Some(p)).collect(),
            chances: chances.iter().map(|&c| Some(c)).collect(), ..Default::default() }
    }

    fn of(b: Option<Best>) -> (f64, Option<String>, Option<i32>, Value) {
        let b = b.unwrap();
        b.found.map_or((b.size, None, None, Value::Null), |f| (b.size, f.driver, f.lap, f.figures))
    }

    #[test]
    fn a_race_decided_late() {
        let mut r = Race { laps: 4, winner: "a".into(), drivers: vec![car("a", 2, &[2, 2, 2, 2, 1], &[0.1, 0.1, 0.1, 0.1, 1.0]), car("b", 1, &[1, 1, 1, 1, 2], &[0.5, 0.6, 0.9, 0.98, 0.0])],
            turn: Some(Turn { lap: 3, from: Some("b".into()), cause: "pass".into() }), ..Default::default() };
        let (size, who, lap, f) = of(turn(&r));
        assert_eq!((size, who.as_deref(), lap, f["left"].as_i64(), f["peak"].as_f64()), (-1.0, Some("a"), Some(3), Some(1), Some(0.98)));
        // the favourite from start to flag: compared, not shown
        r.turn = Some(Turn { lap: 0, from: None, cause: "never".into() });
        assert_eq!((of(turn(&r)).0, of(turn(&r)).1), (-4.0, None));
    }

    #[test]
    fn a_fall_from_pole_counts_only_at_the_flag() {
        let mut r = Race { laps: 3, drivers: vec![car("a", 1, &[1, 3, 5, 8], &[])], ..Default::default() };
        let (size, _, lap, _) = of(pole(&r));
        assert_eq!((size, lap), (7.0, Some(1)));
        r.drivers[0].home = false;
        assert_eq!(of(pole(&r)).1, None);
    }

    #[test]
    fn a_slump_is_on_the_track() {
        let a = car("a", 1, &[1, 1, 1, 2, 3, 4, 4], &[0.5, 0.6, 0.6, 0.4, 0.2, 0.05, 0.0]);
        let mut r = Race { laps: 6, drivers: vec![a, car("b", 2, &[2, 2, 2, 1, 1, 1, 1], &[0.0; 7])], ..Default::default() };
        let (size, who, lap, f) = of(slump(&r));
        assert!((size - 0.55).abs() < 1e-6);
        assert_eq!((who.as_deref(), lap, f["before"].as_i64(), f["after"].as_i64()), (Some("a"), Some(3), Some(1), Some(4)));
        // one place alone is a fight lost, no slump
        let one = Race { laps: 6, drivers: vec![car("a", 1, &[1, 1, 1, 2, 2, 2, 2], &[0.6, 0.6, 0.6, 0.1, 0.1, 0.1, 0.0])], ..Default::default() };
        assert_eq!(of(slump(&one)).1, None);
        // with a stop, behind a safety car or in a car that gave up, it is something else
        r.drivers[0].stops = vec![3];
        assert_eq!(of(slump(&r)).1, None);
        r.drivers[0].stops.clear();
        r.slow = vec![3];
        assert_eq!(of(slump(&r)).1, None);
        r.slow.clear();
        r.drivers[0].home = false;
        assert_eq!(of(slump(&r)).1, None);
    }

    #[test]
    fn what_is_known_from_2018() {
        let lap = |lap, stint| Lap { lap, time: Some(90.0), compound: Some("HARD".into()), age: None, stint: Some(stint), pit: false };
        let r = Race { laps: 10, drivers: vec![car("a", 1, &[1], &[]), car("b", 2, &[2], &[])], ..Default::default() };
        let cut = |first: &str, before, after| Undercut { first: first.into(), second: "x".into(), lap: 5, second_lap: 6, before, after };
        let pit = |driver: &str, loss, penalty| Stop { driver: driver.into(), lap: 4, loss, green: true, penalty };
        let luck = |driver: &str, before, after| Luck { driver: driver.into(), kind: "sc".into(), lap: 3, before, after, usual: 22.0, cost: 12.0 };
        let fight = |likely, lost| Fight { defender: "a".into(), attacker: "b".into(), laps: vec![2, 3], gaps: vec![0.5, 0.4], likely, lost };
        let m = Modern { undercuts: vec![cut("a", 1.0, -1.0), cut("b", 2.0, -2.0), cut("c", 9.0, 1.0)], stops: vec![pit("a", 20.0, false), pit("b", 21.0, false), pit("a", 26.0, false), pit("b", 60.0, true)],
            luck: vec![luck("a", 8, 6), luck("b", 5, 3)], fights: vec![fight(0.4, false), fight(0.9, true)], laps: [("A".to_string(), (1..=10).map(|l| lap(l, if l < 4 { 1 } else { 2 })).collect())].into(), ..Default::default() };
        // the undercut that did not work and the stop with a penalty are not counted
        assert_eq!((of(undercut(&r, &m)).0, of(undercut(&r, &m)).1.as_deref()), (4.0, Some("b")));
        assert_eq!((of(stop(&r, &m)).0, of(stop(&r, &m)).1.as_deref()), (5.0, Some("a")));
        // of two who won as many places, the one further up
        assert_eq!((of(neutral(&r, &m)).0, of(neutral(&r, &m)).1.as_deref()), (2.0, Some("b")));
        assert_eq!(of(held_off(&r, &m)).0, 0.4);
        assert_eq!((of(stint(&r, &m)).0, of(stint(&r, &m)).2), (0.7, Some(4)));
        // a neutralisation that could not be measured says nothing
        assert!(neutral(&r, &Modern { luck_unknown: true, ..Default::default() }).is_none());
    }
}
