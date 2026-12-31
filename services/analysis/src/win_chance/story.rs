//! What the chances of one race tell: who was the favourite when, the lap it turned on and why, the laps that moved it most.

use super::races::Race;

/// Chances per car after lap 0, 1, ...; nothing once a car is out. The last entry is the result.
pub type Lines = Vec<Vec<Option<f64>>>;

/// Laps this far from the biggest of their run still belong to it (points of chance), and the most laps in a run.
const PART: f64 = 0.03;
const LONGEST: usize = 10;
/// A run is worth what is left of it over the next laps, against the laps before it: neither a stop the others still have to make nor
/// the way back from a lap's flicker is a story. Below this it is not told.
const LASTS: usize = 3;
const SMALLEST: f64 = 0.05;
const MOST: usize = 4;
/// A driver with this much chance is missed when they stop.
const CONTENDER: f64 = 0.08;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Cause {
    /// The winner was the favourite from the start.
    Never,
    /// The favourite before went out, was in the pits, or was passed by the winner.
    Out,
    Stop,
    Pass,
    /// The field slowed down behind a safety car or in the rain.
    Slow,
    /// The winner had just stopped.
    OwnStop,
    /// The stewards decided after the flag.
    Stewards,
    /// The chances crossed without any of these.
    Pace,
}

impl Cause {
    pub fn as_str(self) -> &'static str {
        match self {
            Cause::Never => "never",
            Cause::Out => "out",
            Cause::Stop => "stop",
            Cause::Pass => "pass",
            Cause::Slow => "slow",
            Cause::OwnStop => "own_stop",
            Cause::Stewards => "stewards",
            Cause::Pace => "pace",
        }
    }
}

/// A chance counts once it held for this many laps: while the stops are made the order says little. Being the favourite at the
/// start and at the flag always counts.
pub const SPELL: usize = 3;

/// The lap from which the winner stayed the favourite.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub lap: usize,
    /// The favourite before.
    pub from: Option<usize>,
    pub cause: Cause,
}

/// Neighbouring laps that moved one driver's chance the same way.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    /// The chance before lap `from` against the one after lap `to`.
    pub from: usize,
    pub to: usize,
    pub car: usize,
    pub before: f64,
    pub after: f64,
    pub place_before: Option<usize>,
    pub place_after: Option<usize>,
    pub stops: usize,
    pub slow: bool,
    /// Who else moved most, the other way, and their stops.
    pub other: Option<usize>,
    pub other_stops: usize,
    /// Drivers with a real chance who went out.
    pub out: Vec<usize>,
}

/// The highest chance (`best`) or the lowest that held for [`SPELL`] laps, with the lap it stood at that figure. A car that went
/// fewer laps has the last it had.
pub fn held(line: &[Option<f64>], best: bool) -> Option<(usize, f64)> {
    let known: Vec<(usize, f64)> = line.iter().enumerate().filter_map(|(k, p)| Some((k, (*p)?))).collect();
    let better = |a: &(usize, f64), b: &(usize, f64)| if best { a.1 > b.1 } else { a.1 < b.1 };
    known.windows(SPELL).map(|w| w.iter().copied().reduce(|a, b| if better(&a, &b) { b } else { a }).expect("a window")).reduce(|a, b| if better(&b, &a) { b } else { a }).or(known.last().copied())
}

pub struct Told {
    /// The favourites in turn, with the lap each took over.
    pub favourites: Vec<(usize, usize)>,
    pub turn: Turn,
    pub runs: Vec<Run>,
}

/// `places`: per car as `lines`. `slow`: the laps the whole field was slow on.
pub fn tell(race: &Race, lines: &Lines, places: &[Vec<Option<usize>>], slow: &[usize]) -> Told {
    let n = race.laps;
    let winner = race.winner().expect("a race with a winner");
    let at = |c: usize, k: usize| lines[c][k].unwrap_or(0.0);
    let mut every: Vec<(usize, usize)> = vec![];
    for k in 0..=n {
        // the first of equals keeps it
        let top = (0..lines.len()).reduce(|a, b| if at(b, k) > at(a, k) { b } else { a }).expect("cars");
        if every.last().map(|f| f.1) != Some(top) {
            every.push((k, top));
        }
    }
    // each spell by its own length: several short ones after each other are no long one
    let last = every.len() - 1;
    let mut favourites: Vec<(usize, usize)> = every.iter().enumerate().filter(|&(i, f)| i == 0 || i == last || every[i + 1].0 - f.0 >= SPELL).map(|(_, f)| *f).collect();
    favourites.dedup_by_key(|f| f.1);
    let stopped = |c: usize, from: usize, to: usize| race.cars[c].stops.iter().filter(|s| (from..=to).contains(s)).count();
    let lap = favourites.last().expect("a favourite").0;
    let from = favourites.len().checked_sub(2).map(|i| favourites[i].1);
    let cause = match from {
        None => Cause::Never,
        Some(old) => {
            // from the lap the old favourite lost it, and the one before
            let lost = every.iter().rposition(|f| f.1 == old).map_or(lap, |i| every[i + 1].0);
            let before = lost - 1;
            let ahead = |k: usize| Some(places[winner][k]? < places[old][k]?);
            // on the last lap the road decides, unless the result says otherwise
            let road = |c: usize| race.cars[c].at(lap);
            if lap == n && road(winner).zip(road(old)).is_some_and(|(w, o)| o < w) {
                Cause::Stewards
            } else if road(old).is_none() {
                Cause::Out
            } else if stopped(old, before.max(1), lap) > 0 {
                Cause::Stop
            } else if ahead(before) == Some(false) && (lap == n || ahead(lap) == Some(true)) && stopped(winner, before, lap) == 0 {
                Cause::Pass
            } else if slow.contains(&lost) && !slow.contains(&before) {
                Cause::Slow
            } else if stopped(winner, before.max(1), lap) > 0 {
                Cause::OwnStop
            } else {
                Cause::Pace
            }
        }
    };
    let turn = Turn { lap, from, cause };

    let moved = |c: usize, k: usize| at(c, k) - at(c, k - 1);
    let mover = |k: usize| (0..lines.len()).max_by(|&a, &b| moved(a, k).abs().total_cmp(&moved(b, k).abs())).expect("cars");
    // the run around a lap, without laps already told
    let run = |seed: usize, told: &[bool]| {
        let car = mover(seed);
        let up = moved(car, seed) > 0.0;
        let (mut a, mut b) = (seed, seed);
        let goes_on = |k: usize| !told[k] && (moved(car, k) > 0.0) == up && moved(car, k).abs() >= PART;
        while b - a + 1 < LONGEST && b < n && goes_on(b + 1) {
            b += 1;
        }
        while b - a + 1 < LONGEST && a > 1 && goes_on(a - 1) {
            a -= 1;
        }
        let way = if up { 1.0 } else { -1.0 };
        let level = |laps: std::ops::RangeInclusive<usize>, side: f64| laps.map(|k| side * way * at(car, k)).fold(f64::INFINITY, f64::min);
        // from where it had stood before to where it stayed after
        let worth = level(b..=n.min(b + LASTS), 1.0) + level((a - 1).saturating_sub(LASTS)..=a - 1, -1.0);
        (worth, a, b, car)
    };
    let mut told = vec![false; n + 1];
    told[0] = true;
    let mut picked = vec![];
    // the turn is always told
    if !matches!(turn.cause, Cause::Never | Cause::Stewards) {
        picked.push(run(turn.lap, &told));
    }
    loop {
        if let Some(&(_, a, b, _)) = picked.last() {
            told[a..=b].fill(true);
        }
        if picked.len() == MOST {
            break;
        }
        let next = (1..=n).filter(|&k| !told[k]).map(|k| run(k, &told)).reduce(|x, y| if y.0 > x.0 { y } else { x });
        match next {
            Some(r) if r.0 >= SMALLEST => picked.push(r),
            _ => break,
        }
    }
    let mut runs: Vec<Run> = picked.into_iter().map(|(_, a, b, car)| {
        let change = |c: usize| at(c, b) - at(c, a - 1);
        let up = change(car) > 0.0;
        let other = (0..lines.len()).filter(|&c| c != car && (change(c) > 0.0) != up && change(c).abs() >= PART).max_by(|&x, &y| change(x).abs().total_cmp(&change(y).abs()));
        let made = |c: usize| stopped(c, (a - 1).max(1), b);
        Run {
            from: a, to: b, car,
            before: at(car, a - 1),
            after: at(car, b),
            place_before: places[car][a - 1],
            place_after: places[car][b],
            stops: made(car),
            slow: (a..=b).any(|k| slow.contains(&k)),
            other,
            other_stops: other.map_or(0, made),
            out: (0..lines.len()).filter(|&c| at(c, a - 1) >= CONTENDER && race.cars[c].at(b).is_none()).collect(),
        }
    }).collect();
    runs.sort_by_key(|r| r.from);
    Told { favourites, turn, runs }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win_chance::races::Car;

    fn race(finish: [i32; 2], out: Option<usize>, stops: [Vec<usize>; 2]) -> Race {
        let [a, b] = stops;
        let car = |i: usize, stops: Vec<usize>| Car { finish: Some(finish[i]), crossed: (1..=4).map(|k| (i == 1 || out.is_none_or(|o| k < o)).then_some(k as f64 * 90.0 + i as f64)).collect(), stops, ..Default::default() };
        Race { laps: 4, scheduled: 4, cars: vec![car(0, a), car(1, b)], ..Default::default() }
    }

    fn told(r: &Race, first: [f64; 4]) -> Told {
        let w = r.winner().unwrap() == 0;
        let line = |i: usize| (0..=4).map(|k| Some(if k == 4 { (w == (i == 0)) as i32 as f64 } else if i == 0 { first[k] } else { 1.0 - first[k] })).collect();
        let places = |i: usize| (0..=4).map(|k| (k == 0 || r.cars[i].at(k).is_some()).then_some(i + 1)).collect();
        tell(r, &vec![line(0), line(1)], &[places(0), places(1)], &[])
    }

    #[test]
    fn a_favourite_from_start_to_flag_is_never_in_doubt() {
        let t = told(&race([1, 2], None, [vec![], vec![]]), [0.6, 0.7, 0.55, 0.9]);
        assert_eq!((t.turn, t.favourites), (Turn { lap: 0, from: None, cause: Cause::Never }, vec![(0, 0)]));
    }

    #[test]
    fn the_turn_is_the_last_change_of_the_favourite() {
        let t = told(&race([2, 1], None, [vec![3], vec![]]), [0.6, 0.4, 0.7, 0.2]);
        // one lap as the favourite does not count
        assert_eq!((t.turn, t.favourites), (Turn { lap: 3, from: Some(0), cause: Cause::Stop }, vec![(0, 0), (3, 1)]));
        assert!(t.runs.iter().any(|r| (r.from..=r.to).contains(&3)));
        let t = told(&race([2, 1], Some(3), [vec![], vec![]]), [0.6, 0.6, 0.7, 0.0]);
        assert_eq!((t.turn.lap, t.turn.cause), (3, Cause::Out));
        assert_eq!(t.runs.iter().find(|r| r.from == 3).unwrap().out, [0]);
    }

    #[test]
    fn short_spells_after_each_other_are_no_turn() {
        let car = |finish: i32| Car { finish: Some(finish), crossed: (1..=12).map(|k| Some(k as f64 * 90.0 + finish as f64)).collect(), ..Default::default() };
        let r = Race { laps: 12, scheduled: 12, cars: vec![car(1), car(2), car(3)], ..Default::default() };
        // the winner leads the chances for one lap on lap 5, two others follow, and only from lap 8 on it is the winner's
        let tops = [1, 1, 1, 1, 1, 0, 2, 1, 0, 0, 0, 0, 0];
        let lines: Lines = (0..3).map(|c| tops.iter().map(|t| Some(if *t == c { 0.6 } else { 0.2 })).collect()).collect();
        let places: Vec<Vec<Option<usize>>> = (0..3).map(|c| vec![Some(c + 1); 13]).collect();
        assert_eq!(tell(&r, &lines, &places, &[]).favourites, vec![(0, 1), (8, 0)]);
    }

    #[test]
    fn a_chance_counts_once_it_held() {
        let line = |v: &[f64]| v.iter().map(|x| Some(*x)).collect::<Vec<_>>();
        assert_eq!(held(&line(&[0.1, 0.9, 0.95, 0.2, 0.5, 0.6, 0.55]), true), Some((4, 0.5)));
        assert_eq!(held(&line(&[0.5, 0.1, 0.2, 0.3, 0.9, 0.01, 0.9]), false), Some((3, 0.3)));
        assert_eq!(held(&[Some(0.2), Some(0.4), None], true), Some((1, 0.4)));
    }

    #[test]
    fn first_on_the_road_but_not_in_the_result() {
        let t = told(&race([2, 1], None, [vec![], vec![]]), [0.6, 0.6, 0.7, 0.8]);
        assert_eq!((t.turn.lap, t.turn.cause), (4, Cause::Stewards));
    }

    #[test]
    fn neighbouring_laps_are_one_run() {
        let t = told(&race([1, 2], None, [vec![], vec![]]), [0.3, 0.4, 0.5, 0.6]);
        assert_eq!(t.runs.len(), 1);
        assert_eq!((t.runs[0].from, t.runs[0].to, t.runs[0].before), (1, 4, if t.runs[0].car == 0 { 0.3 } else { 0.7 }));
    }
}
