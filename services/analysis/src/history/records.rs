//! Records: every "most", "youngest", "in a row" and "fewest starts" of the drivers, constructors, engines and nations since
//! 1950, who held each of them when, and who is next.
//!
//! They are counted from the event statistics ([`super::stats`]), so a record and a career figure cannot differ. One record
//! is one line of [`list`]: what is counted ([`Count`]) and how ([`Rule`]). Everybody's figure is followed race by race, and
//! after every race the best one holds the record.
//!
//! - A record is taken by beating it. Whoever only equals it stands behind the one who got there first.
//! - "In a row" means at every race of the championship: a race missed ends a run, as in the official records.
//! - A chassis is one constructor whatever engine it had. The results name the early ones with their engine (Lotus-Climax,
//!   Brabham-Repco); here Lotus is Lotus ([`chassis`]).
//! - A record "without a win" belongs to those who have none so far, so it can go back to an earlier holder.
//! - Ages are taken on the day of the race; that of a title at the season's last race.
//!
//! The drivers' records are counted a second time with the results of the second source, by putting in every settled
//! difference (`result-differences.csv`, which [`super::results_check`] keeps complete). Where the holder or the value is
//! another one, the record says so.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{ensure, Context, Result};
use bytes::{BufMut, BytesMut};
use postgres::types::{to_sql_checked, IsNull, ToSql, Type};
use postgres::Transaction;

use super::corrections::lines;
use super::results::EventTable;
use super::results_check::SETTLED;
use super::stats::Stats;
use crate::fastest_drivers::named;
use crate::pipeline::fingerprint::fingerprint;
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::rows::Rows;

/// Places stored for every record.
const PLACES: usize = 20;
/// The starts over which the pace of the one behind the holder is taken: about one season of today.
const LATEST_STARTS: usize = 24;
/// Places of a career total drawn as a career of their own, beside everyone who ever held the record, and how many others are.
const NAMED: usize = 7;
const OTHERS: usize = 160;
/// Careers stored for "fewest starts" beside those that were the quickest to some number.
const LONGEST: usize = 8;

const KINDS: [&str; 4] = ["driver", "constructor", "engine", "nation"];

/// What is counted at one race.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Count {
    Starts,
    Wins,
    Podiums,
    Poles,
    FastestLaps,
    Points,
    PointsFinishes,
    Finishes,
    Laps,
    SprintWins,
    OneTwos,
    Titles,
    RunnerUps,
    WinsFromPole,
    /// Pole, win and fastest lap of one race.
    HatTricks,
    FrontRows,
}

/// What a figure belongs to besides its holder.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Key {
    Team,
    Circuit,
    Season,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Rule {
    /// Over the whole career.
    Total(Count),
    /// Most with one team, at one circuit or in one season.
    With(Count, Key),
    /// Most in the season of the first start.
    FirstSeason(Count),
    /// At races of the championship in a row.
    InARow(Count),
    /// In seasons in a row.
    SeasonsInARow(Count),
    /// At how many circuits, in how many seasons, for how many teams.
    Different(Count, Key),
    /// The first count of those who have none of the second so far.
    Without(Count, Count),
    /// Age at the first one, the youngest.
    Youngest(Count),
    /// Age at any one, the oldest.
    Oldest(Count),
    /// Starts needed for so many.
    Fewest(Count, u32),
    /// The furthest place on the grid of a win.
    GridOfWin,
    /// Starts between one and the next.
    Wait(Count),
    /// From the first to the last.
    Span(Count),
    /// Different drivers, or different winners.
    People(Count),
}

struct Record {
    id: &'static str,
    group: &'static str,
    title: &'static str,
    rule: Rule,
    /// The one behind the holder is worth naming.
    chased: bool,
}

/// The records of one kind, in the order of the page.
fn list(kind: &str) -> Vec<Record> {
    use Count::*;
    use Key::*;
    use Rule::*;
    let (driver, team, engine) = (kind == "driver", kind == "constructor", kind == "engine");
    let mut out = vec![];
    let mut add = |on: bool, chased: bool, id, group, title, rule| {
        if on {
            out.push(Record { id, group, title, rule, chased });
        }
    };
    let started = if driver { "Most starts" } else { "Most races" };
    let titles = if driver || team { "Most titles" } else { "Most drivers' titles" };
    add(true, true, "wins", "Wins", "Most wins", Total(Wins));
    add(true, false, "wins-row", "Wins", "Most wins in a row", InARow(Wins));
    add(true, false, "wins-season", "One season", "Most wins in one season", With(Wins, Season));
    add(true, true, "poles", "Poles", "Most poles", Total(Poles));
    add(true, true, "podiums", "Podiums", "Most podiums", Total(Podiums));
    add(true, false, "podiums-row", "Streaks", if driver { "Most podiums in a row" } else { "Most races in a row with a podium" }, InARow(Podiums));
    add(true, true, "points", "Points", "Most points", Total(Points));
    add(true, false, "points-row", "Streaks", if driver { "Most starts in a row with points" } else { "Most races in a row with points" }, InARow(PointsFinishes));
    add(true, false, "wins-circuit", "One circuit", "Most wins at one circuit", With(Wins, Circuit));
    add(true, true, "starts", "Starts and laps", started, Total(Starts));
    add(true, false, "starts-no-win", "Starts and laps", if driver { "Most starts without a win" } else { "Most races without a win" }, Without(Starts, Wins));
    add(true, true, "titles", "Titles", titles, Total(Titles));

    add(driver, true, "wins-team", "Wins", "Most wins with one team", With(Wins, Team));
    add(true, true, "wins-pole", "Wins", "Most wins from pole", Total(WinsFromPole));
    add(driver, true, "hat-tricks", "Wins", "Most hat tricks", Total(HatTricks));
    add(!driver, true, "one-twos", "Wins", "Most one-twos", Total(OneTwos));
    add(driver, false, "wins-grid", "Wins", "Furthest back on the grid to win from", GridOfWin);
    add(true, false, "wins-circuits", "Wins", "Most different circuits won at", Different(Wins, Circuit));
    add(true, false, "wins-seasons", "Wins", "Most seasons with a win", Different(Wins, Season));
    add(driver, false, "wins-no-title", "Wins", "Most wins without a title", Without(Wins, Titles));
    add(driver, false, "wins-wait", "Wins", "Most starts between two wins", Wait(Wins));
    add(true, false, "wins-span", "Wins", "Longest from first win to last", Span(Wins));
    add(true, true, "sprint-wins", "Wins", "Most sprint wins", Total(SprintWins));
    add(!driver && !engine, false, "winners", "Wins", "Most drivers who won", People(Wins));

    add(driver, true, "poles-team", "Poles", "Most poles with one team", With(Poles, Team));
    add(driver, true, "front-rows", "Poles", "Most starts from the front row", Total(FrontRows));
    add(true, false, "poles-no-win", "Poles", "Most poles without a win", Without(Poles, Wins));

    add(driver, true, "podiums-team", "Podiums", "Most podiums with one team", With(Podiums, Team));
    add(true, false, "podiums-no-win", "Podiums", "Most podiums without a win", Without(Podiums, Wins));

    add(true, true, "points-finishes", "Points", if driver { "Most finishes in the points" } else { "Most cars in the points" }, Total(PointsFinishes));
    add(true, false, "points-no-win", "Points", "Most points without a win", Without(Points, Wins));
    add(true, false, "points-no-podium", "Points", "Most points without a podium", Without(Points, Podiums));

    add(true, true, "runner-ups", "Titles", if driver || team { "Most often second in the championship" } else { "Most drivers second in the championship" }, Total(RunnerUps));
    add(true, false, "titles-row", "Titles", "Most titles in a row", SeasonsInARow(Titles));
    add(driver || team, false, "titles-span", "Titles", "Longest from first title to last", Span(Titles));

    add(true, false, "poles-row", "Streaks", "Most poles in a row", InARow(Poles));
    add(true, false, "fastest-row", "Streaks", "Most fastest laps in a row", InARow(FastestLaps));
    add(!driver, false, "one-twos-row", "Streaks", "Most one-twos in a row", InARow(OneTwos));
    add(driver, false, "finishes-row", "Streaks", "Most finishes in a row", InARow(Finishes));
    add(driver, false, "starts-row", "Streaks", "Most starts in a row", InARow(Starts));
    add(true, false, "wins-seasons-row", "Streaks", "Most seasons in a row with a win", SeasonsInARow(Wins));

    for (id, title, count) in [("youngest-start", "Youngest to start a race", Starts), ("youngest-points", "Youngest to score points", PointsFinishes), ("youngest-podium", "Youngest on the podium", Podiums),
        ("youngest-pole", "Youngest on pole", Poles), ("youngest-fastest", "Youngest to set the fastest lap", FastestLaps), ("youngest-win", "Youngest winner", Wins), ("youngest-title", "Youngest champion", Titles)] {
        add(driver, false, id, "Ages", title, Youngest(count));
    }
    for (id, title, count) in [("oldest-start", "Oldest to start a race", Starts), ("oldest-points", "Oldest to score points", PointsFinishes), ("oldest-podium", "Oldest on the podium", Podiums),
        ("oldest-pole", "Oldest on pole", Poles), ("oldest-win", "Oldest winner", Wins), ("oldest-title", "Oldest champion", Titles)] {
        add(driver, false, id, "Ages", title, Oldest(count));
    }

    add(true, false, "poles-season", "One season", "Most poles in one season", With(Poles, Season));
    add(true, false, "podiums-season", "One season", "Most podiums in one season", With(Podiums, Season));
    add(true, false, "points-season", "One season", "Most points in one season", With(Points, Season));
    add(true, false, "fastest-season", "One season", "Most fastest laps in one season", With(FastestLaps, Season));
    add(!driver, false, "one-twos-season", "One season", "Most one-twos in one season", With(OneTwos, Season));
    add(driver, false, "wins-first-season", "One season", "Most wins in a first season", FirstSeason(Wins));
    add(driver, false, "podiums-first-season", "One season", "Most podiums in a first season", FirstSeason(Podiums));
    add(driver, false, "points-first-season", "One season", "Most points in a first season", FirstSeason(Points));

    add(true, false, "poles-circuit", "One circuit", "Most poles at one circuit", With(Poles, Circuit));
    add(true, false, "podiums-circuit", "One circuit", "Most podiums at one circuit", With(Podiums, Circuit));

    let few = |d: &'static str, t: &'static str| if driver { d } else { t };
    add(!driver, false, "fewest-1-win", "Fewest starts", "Fewest races to a first win", Fewest(Wins, 1));
    add(true, false, "fewest-10-wins", "Fewest starts", few("Fewest starts to 10 wins", "Fewest races to 10 wins"), Fewest(Wins, 10));
    add(true, false, "fewest-25-wins", "Fewest starts", few("Fewest starts to 25 wins", "Fewest races to 25 wins"), Fewest(Wins, 25));
    add(true, false, "fewest-50-wins", "Fewest starts", few("Fewest starts to 50 wins", "Fewest races to 50 wins"), Fewest(Wins, 50));
    add(true, false, "fewest-100-wins", "Fewest starts", few("Fewest starts to 100 wins", "Fewest races to 100 wins"), Fewest(Wins, 100));
    add(true, false, "fewest-50-podiums", "Fewest starts", few("Fewest starts to 50 podiums", "Fewest races to 50 podiums"), Fewest(Podiums, 50));
    add(true, false, "fewest-100-podiums", "Fewest starts", few("Fewest starts to 100 podiums", "Fewest races to 100 podiums"), Fewest(Podiums, 100));
    add(true, false, "fewest-25-poles", "Fewest starts", few("Fewest starts to 25 poles", "Fewest races to 25 poles"), Fewest(Poles, 25));
    add(true, false, "fewest-50-poles", "Fewest starts", few("Fewest starts to 50 poles", "Fewest races to 50 poles"), Fewest(Poles, 50));
    add(driver || team, false, "fewest-title", "Fewest starts", few("Fewest starts to a first title", "Fewest races to a first title"), Fewest(Titles, 1));

    add(driver, true, "starts-team", "Starts and laps", "Most starts with one team", With(Starts, Team));
    add(driver, false, "starts-no-podium", "Starts and laps", "Most starts without a podium", Without(Starts, Podiums));
    add(true, false, "starts-no-points", "Starts and laps", few("Most starts without a point", "Most races without a point"), Without(Starts, PointsFinishes));
    add(true, true, "laps", "Starts and laps", "Most laps raced", Total(Laps));
    add(true, true, "fastest-laps", "Starts and laps", "Most fastest laps", Total(FastestLaps));
    add(driver, true, "finishes", "Starts and laps", "Most finishes", Total(Finishes));
    add(true, false, "seasons", "Starts and laps", "Most seasons with a start", Different(Starts, Season));
    add(driver, false, "span", "Starts and laps", "Longest from first start to last", Span(Starts));
    add(!driver && !engine, false, "drivers", "Starts and laps", "Most different drivers", People(Starts));
    out
}

impl Rule {
    fn unit(self) -> &'static str {
        match self {
            Rule::Youngest(_) | Rule::Oldest(_) => "age",
            Rule::Span(_) => "span",
            Rule::Total(Count::Points) | Rule::With(Count::Points, _) | Rule::FirstSeason(Count::Points) | Rule::Without(Count::Points, _) => "points",
            _ => "count",
        }
    }

    fn lowest(self) -> bool {
        matches!(self, Rule::Youngest(_) | Rule::Fewest(..))
    }
}

/// A date, in days since 2000 as the database counts them.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Day(i32);

impl ToSql for Day {
    fn to_sql(&self, _: &Type, out: &mut BytesMut) -> Result<IsNull, Box<dyn std::error::Error + Sync + Send>> {
        out.put_i32(self.0);
        Ok(IsNull::No)
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::DATE
    }

    to_sql_checked!();
}

/// One Grand Prix.
#[derive(Clone, Debug)]
struct Race {
    key: String,
    season: i32,
    day: Day,
    circuit: String,
}

/// What a driver, constructor, engine or nation did at one race.
#[derive(Clone, Debug, Default)]
struct Did {
    race: usize,
    starts: bool,
    wins: i32,
    podiums: i32,
    poles: i32,
    fastest_laps: i32,
    points: f64,
    points_finishes: i32,
    finishes: i32,
    laps: i64,
    sprint_wins: i32,
    one_twos: i32,
    titles: i32,
    runner_ups: i32,
    grid: Option<i32>,
    finish: Option<i32>,
    /// A driver's team.
    team: String,
    /// The drivers who started for a constructor or nation, and whether each won.
    drivers: Vec<(String, bool)>,
}

impl Did {
    fn of(&self, c: Count) -> f64 {
        let yes = |b: bool| b as i32 as f64;
        match c {
            Count::Starts => yes(self.starts),
            Count::Wins => self.wins as f64,
            Count::Podiums => self.podiums as f64,
            Count::Poles => self.poles as f64,
            Count::FastestLaps => self.fastest_laps as f64,
            Count::Points => self.points,
            Count::PointsFinishes => self.points_finishes as f64,
            Count::Finishes => self.finishes as f64,
            Count::Laps => self.laps as f64,
            Count::SprintWins => self.sprint_wins as f64,
            Count::OneTwos => self.one_twos as f64,
            Count::Titles => self.titles as f64,
            Count::RunnerUps => self.runner_ups as f64,
            Count::WinsFromPole => yes(self.wins > 0 && self.poles > 0),
            Count::HatTricks => yes(self.wins > 0 && self.poles > 0 && self.fastest_laps > 0),
            Count::FrontRows => yes(self.starts && (self.poles > 0 || self.grid == Some(2))),
        }
    }

    fn key(&self, k: Key, races: &[Race]) -> String {
        match k {
            Key::Team => self.team.clone(),
            Key::Circuit => races[self.race].circuit.clone(),
            Key::Season => races[self.race].season.to_string(),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Figure {
    value: f64,
    /// The race that brought it, and the first race of a run or span.
    race: usize,
    from: Option<usize>,
    key: Option<(Key, String)>,
}

impl Figure {
    fn new(value: f64, race: usize) -> Self {
        Figure { value, race, from: None, key: None }
    }
}

/// How one career's figure of a record moves, race by race; none: it has none any more.
fn follow(rule: Rule, career: &[Did], born: Option<Day>, races: &[Race]) -> Vec<(usize, Option<Figure>)> {
    let mut out: Vec<(usize, Option<Figure>)> = vec![];
    let mut best: Option<f64> = None;
    // keeps a figure when it beats the career's own best
    let mut keep = |out: &mut Vec<(usize, Option<Figure>)>, f: Figure| {
        if best.is_none_or(|b| if rule.lowest() { f.value < b } else { f.value > b }) {
            best = Some(f.value);
            out.push((f.race, Some(f)));
        }
    };
    let round = |x: f64| (x * 100.0).round() / 100.0;
    match rule {
        Rule::Total(c) => {
            let mut n = 0.0;
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                n += d.of(c);
                keep(&mut out, Figure::new(round(n), d.race));
            }
        }
        Rule::With(c, k) => {
            let mut n: HashMap<String, f64> = HashMap::new();
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                let key = d.key(k, races);
                let x = n.entry(key.clone()).or_default();
                *x += d.of(c);
                keep(&mut out, Figure { key: Some((k, key)), ..Figure::new(round(*x), d.race) });
            }
        }
        Rule::FirstSeason(c) => {
            let Some(first) = career.iter().find(|d| d.starts).map(|d| races[d.race].season) else { return out };
            let mut n = 0.0;
            for d in career.iter().filter(|d| races[d.race].season == first && d.of(c) > 0.0) {
                n += d.of(c);
                keep(&mut out, Figure { key: Some((Key::Season, first.to_string())), ..Figure::new(round(n), d.race) });
            }
        }
        Rule::InARow(c) => {
            let (mut n, mut from, mut last) = (0, 0, None);
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                if last.is_none_or(|l: usize| l + 1 != d.race) {
                    (n, from) = (0, d.race);
                }
                n += 1;
                last = Some(d.race);
                keep(&mut out, Figure { from: Some(from), ..Figure::new(n as f64, d.race) });
            }
        }
        Rule::SeasonsInARow(c) => {
            let (mut n, mut from, mut last) = (0, 0, None);
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                let season = races[d.race].season;
                if last == Some(season) {
                    continue;
                }
                if last != Some(season - 1) {
                    (n, from) = (0, d.race);
                }
                n += 1;
                last = Some(season);
                keep(&mut out, Figure { from: Some(from), ..Figure::new(n as f64, d.race) });
            }
        }
        Rule::Different(c, k) => {
            let mut seen = BTreeSet::new();
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                if seen.insert(d.key(k, races)) {
                    keep(&mut out, Figure::new(seen.len() as f64, d.race));
                }
            }
        }
        Rule::Without(c, until) => {
            let mut n = 0.0;
            for d in career {
                if d.of(until) > 0.0 {
                    out.push((d.race, None));
                    break;
                }
                if d.of(c) > 0.0 {
                    n += d.of(c);
                    out.push((d.race, Some(Figure::new(round(n), d.race))));
                }
            }
        }
        Rule::Youngest(c) | Rule::Oldest(c) => {
            let Some(born) = born else { return out };
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                keep(&mut out, Figure::new((races[d.race].day.0 - born.0) as f64, d.race));
            }
        }
        Rule::Fewest(c, n) => {
            let (mut starts, mut have) = (0, 0.0);
            for d in career {
                starts += d.starts as i32;
                have += d.of(c);
                if have >= n as f64 {
                    keep(&mut out, Figure::new(starts as f64, d.race));
                    break;
                }
            }
        }
        Rule::GridOfWin => {
            for d in career.iter().filter(|d| d.wins > 0) {
                if let Some(g) = d.grid {
                    keep(&mut out, Figure::new(g as f64, d.race));
                }
            }
        }
        Rule::Wait(c) => {
            let (mut starts, mut last): (i32, Option<(i32, usize)>) = (0, None);
            for d in career {
                starts += d.starts as i32;
                if d.of(c) > 0.0 {
                    if let Some((at, race)) = last.filter(|(at, _)| starts > at + 1) {
                        keep(&mut out, Figure { from: Some(race), ..Figure::new((starts - at - 1) as f64, d.race) });
                    }
                    last = Some((starts, d.race));
                }
            }
        }
        Rule::Span(c) => {
            let mut first = None;
            for d in career.iter().filter(|d| d.of(c) > 0.0) {
                let from = *first.get_or_insert(d.race);
                if from != d.race {
                    keep(&mut out, Figure { from: Some(from), ..Figure::new((races[d.race].day.0 - races[from].day.0) as f64, d.race) });
                }
            }
        }
        Rule::People(c) => {
            let mut seen = BTreeSet::new();
            for d in career {
                let before = seen.len();
                seen.extend(d.drivers.iter().filter(|(_, won)| c == Count::Starts || *won).map(|(x, _)| x.clone()));
                if seen.len() > before {
                    keep(&mut out, Figure::new(seen.len() as f64, d.race));
                }
            }
        }
    }
    out
}

/// A race after which the record had a new holder or value.
#[derive(Clone, Debug, PartialEq)]
struct Step {
    race: usize,
    holder: String,
    value: f64,
    taken: bool,
}

/// The careers of one kind, by id, each in race order.
type Careers = BTreeMap<String, Vec<Did>>;

/// Follows one record from the first race to the last: everybody's place now, and every step on the way.
fn run(rule: Rule, careers: &Careers, born: &HashMap<String, Day>, races: &[Race]) -> (Vec<(String, Figure)>, Vec<Step>) {
    let mut moves: BTreeMap<usize, Vec<(i32, &str, Option<Figure>)>> = BTreeMap::new();
    for (id, career) in careers {
        let at: HashMap<usize, i32> = career.iter().map(|d| (d.race, d.finish.unwrap_or(i32::MAX))).collect();
        for (race, f) in follow(rule, career, born.get(id).copied(), races) {
            moves.entry(race).or_default().push((at.get(&race).copied().unwrap_or(i32::MAX), id, f));
        }
    }
    let better = |a: f64, b: f64| if rule.lowest() { a < b } else { a > b };
    // everybody's figure, with when they got there: the race, then the place in it
    let mut now: BTreeMap<&str, (Figure, (usize, i32))> = BTreeMap::new();
    let order = |a: &(&str, &(Figure, (usize, i32))), b: &(&str, &(Figure, (usize, i32)))| {
        let (x, y) = (a.1 .0.value, b.1 .0.value);
        if better(x, y) { Ordering::Less } else if better(y, x) { Ordering::Greater } else { a.1 .1.cmp(&b.1 .1).then_with(|| a.0.cmp(b.0)) }
    };
    let mut holder: Option<&str> = None;
    let mut steps: Vec<Step> = vec![];
    for (race, list) in moves {
        for (finish, id, f) in list {
            match f {
                Some(f) => now.insert(id, (f, (race, finish))),
                None => now.remove(id),
            };
        }
        let Some((first, (figure, _))) = now.iter().map(|(k, v)| (*k, v)).min_by(order).map(|(k, v)| (k, v.clone())) else {
            holder = None;
            continue;
        };
        // the holder stays the holder until somebody is better
        let kept = holder.filter(|h| now.get(h).is_some_and(|x| x.0.value == figure.value));
        let id = kept.unwrap_or(first);
        let taken = holder != Some(id);
        if taken || steps.last().is_some_and(|s| s.value != figure.value) {
            steps.push(Step { race, holder: id.to_string(), value: figure.value, taken });
        }
        holder = Some(id);
    }
    let mut places: Vec<_> = now.iter().map(|(k, v)| (*k, v)).collect();
    places.sort_by(|a, b| (Some(b.0) == holder).cmp(&(Some(a.0) == holder)).then_with(|| order(a, b)));
    (places.into_iter().map(|(k, (f, _))| (k.to_string(), f.clone())).collect(), steps)
}

/// The nearest one behind the holder who still races: what is missing to take the record, and the races that takes at the
/// pace of the latest starts.
fn chaser(rule: Rule, places: &[(String, Figure)], careers: &Careers, racing: &BTreeSet<&str>) -> Option<(String, f64, f64)> {
    let (count, key) = match rule {
        Rule::Total(c) => (c, None),
        Rule::With(c, k) => (c, Some(k)),
        _ => return None,
    };
    let top = places.first()?.1.value;
    places.iter().skip(1).filter(|(id, _)| racing.contains(id.as_str())).filter_map(|(id, f)| {
        let missing = top - f.value + 1.0;
        let latest: Vec<&Did> = careers[id].iter().rev().filter(|d| d.starts).take(LATEST_STARTS).collect();
        // a figure with one team only grows with that team
        if key == Some(Key::Team) && f.key.as_ref().is_some_and(|(_, t)| latest.first().is_none_or(|d| d.team != *t)) {
            return None;
        }
        let pace = latest.iter().map(|d| d.of(count)).sum::<f64>() / latest.len() as f64;
        (pace > 0.0).then(|| (id.clone(), missing, missing / pace))
    }).min_by(|a, b| a.2.total_cmp(&b.2))
}

/// What is counted, by the name the API reads; none: not decided by a single race, or its size not known before it.
fn counted(c: Count) -> Option<&'static str> {
    Some(match c {
        Count::Starts => "starts",
        Count::Wins => "wins",
        Count::Podiums => "podiums",
        Count::Poles => "poles",
        Count::FastestLaps => "fastest_laps",
        Count::Points => "points",
        Count::PointsFinishes => "points_finishes",
        Count::Finishes => "finishes",
        Count::SprintWins => "sprint_wins",
        Count::WinsFromPole => "wins_from_pole",
        Count::HatTricks => "hat_tricks",
        Count::FrontRows => "front_rows",
        Count::Titles | Count::RunnerUps | Count::Laps | Count::OneTwos => return None,
    })
}

/// A figure a career can still add to with its next race.
#[derive(Debug, PartialEq)]
struct Chance {
    way: &'static str,
    counted: &'static str,
    key: Option<String>,
    value: f64,
    pace: f64,
}

/// What a career still adds to for a record: its total, that with the present team, in the latest season, or its run if the
/// latest race belongs to it. At circuits only a figure that equals the record (`top`): one race a year cannot bring more.
fn chances(rule: Rule, career: &[Did], top: f64, races: &[Race]) -> Vec<Chance> {
    let (c, way) = match rule {
        Rule::Total(c) => (c, "total"),
        Rule::With(c, Key::Team) => (c, "team"),
        Rule::With(c, Key::Circuit) => (c, "circuit"),
        Rule::With(c, Key::Season) => (c, "season"),
        Rule::FirstSeason(c) => (c, "first_season"),
        Rule::InARow(c) => (c, "row"),
        _ => return vec![],
    };
    let latest: Vec<&Did> = career.iter().rev().filter(|d| d.starts).take(LATEST_STARTS).collect();
    let (Some(name), Some(last), Some(now)) = (counted(c), latest.first(), races.last()) else { return vec![] };
    let pace = latest.iter().map(|d| d.of(c)).sum::<f64>() / latest.len() as f64;
    let of = |key: Option<String>, on: &dyn Fn(&Did) -> bool| {
        let n: f64 = career.iter().filter(|d| on(d)).map(|d| d.of(c)).sum();
        Chance { way, counted: name, key, value: (n * 100.0).round() / 100.0, pace }
    };
    let season = || of(Some(now.season.to_string()), &|d| races[d.race].season == now.season);
    match rule {
        Rule::Total(_) => vec![of(None, &|_| true)],
        Rule::With(_, Key::Team) => vec![of(Some(last.team.clone()), &|d| d.team == last.team)],
        Rule::With(_, Key::Season) => vec![season()],
        Rule::FirstSeason(_) => career.iter().find(|d| d.starts).filter(|d| races[d.race].season == now.season).map(|_| season()).into_iter().collect(),
        Rule::With(_, Key::Circuit) => {
            let circuits: BTreeSet<&str> = career.iter().filter(|d| d.of(c) > 0.0).map(|d| races[d.race].circuit.as_str()).collect();
            circuits.into_iter().map(|k| of(Some(k.to_string()), &|d| races[d.race].circuit == k)).filter(|x| x.value >= top).collect()
        }
        _ => {
            let run = career.iter().rev().zip((0..races.len()).rev()).take_while(|(d, race)| d.race == *race && d.of(c) > 0.0).count();
            (run > 0).then_some(Chance { way, counted: name, key: None, value: run as f64, pace }).into_iter().collect()
        }
    }
}

/// A career total to draw: the races, the starts and the total after each, where the line bends; for the others the ends of
/// their seasons.
struct Line {
    id: String,
    named: bool,
    points: Vec<(usize, i32, f64)>,
}

fn lines_of(c: Count, places: &[(String, Figure)], steps: &[Step], careers: &Careers, races: &[Race]) -> Vec<Line> {
    let mut named: BTreeSet<&str> = steps.iter().map(|s| s.holder.as_str()).collect();
    named.extend(places.iter().take(NAMED).map(|(id, _)| id.as_str()));
    let mut out = vec![];
    let mut others = 0;
    for (id, _) in places {
        let own = named.contains(id.as_str());
        others += !own as usize;
        if !own && others > OTHERS {
            continue;
        }
        let (mut starts, mut n) = (0, 0.0);
        let mut points: Vec<(usize, i32, f64)> = vec![];
        for d in &careers[id] {
            starts += d.starts as i32;
            n += d.of(c);
            let now = (d.race, starts, (n * 100.0).round() / 100.0);
            let k = points.len();
            // a flat stretch needs only its two ends, another's season only its last race
            let flat = own && k >= 2 && points[k - 1].2 == now.2 && points[k - 2].2 == now.2;
            let same = !own && k > 1 && races[points[k - 1].0].season == races[d.race].season;
            if flat || same {
                points.pop();
            }
            points.push(now);
        }
        out.push(Line { id: id.clone(), named: own, points });
    }
    out
}

/// The starts at which a career had its 1st, 2nd, 3rd ...
fn reached(career: &[Did], c: Count) -> Vec<i32> {
    let (mut starts, mut out) = (0, vec![]);
    for d in career {
        starts += d.starts as i32;
        out.extend(std::iter::repeat_n(starts, d.of(c) as usize));
    }
    out
}

/// The careers drawn for "fewest starts": the first to be the quickest to some number, and those with most.
fn quickest(careers: &Careers, c: Count) -> Vec<(String, Vec<i32>)> {
    let all: Vec<(&String, Vec<i32>)> = careers.iter().map(|(id, v)| (id, reached(v, c))).filter(|(_, r)| !r.is_empty()).collect();
    let longest = all.iter().map(|(_, r)| r.len()).max().unwrap_or(0);
    let mut chosen: BTreeSet<&String> = BTreeSet::new();
    for n in 0..longest {
        let few = all.iter().filter_map(|(_, r)| r.get(n)).min();
        // of several equally quick ones the longer career, so the line does not jump for nothing
        chosen.extend(all.iter().filter(|(_, r)| r.get(n) == few).max_by_key(|(_, r)| r.len()).map(|(id, _)| *id));
    }
    let mut by_count: Vec<_> = all.iter().collect();
    by_count.sort_by_key(|(_, r)| std::cmp::Reverse(r.len()));
    chosen.extend(by_count.iter().take(LONGEST).map(|(id, _)| *id));
    all.iter().filter(|(id, _)| chosen.contains(id)).map(|(id, r)| (id.to_string(), r.clone())).collect()
}

/// The drivers' careers with the second source's results: every settled difference put in.
fn second_source(ours: &Careers, races: &[Race]) -> Result<Careers> {
    let at: HashMap<&str, usize> = races.iter().enumerate().map(|(i, r)| (r.key.as_str(), i)).collect();
    let mut out = ours.clone();
    let (_, settled) = lines(SETTLED).context("result-differences.csv")?;
    for l in settled.iter().filter(|l| l[1] == "race") {
        let Some(&race) = at.get(l[0].as_str()) else { continue };
        let Some(d) = out.get_mut(&l[2]).and_then(|c| c.iter_mut().find(|d| d.race == race)) else { continue };
        match (l[3].as_str(), l[5].as_str()) {
            ("start", "did not start") => *d = Did { race, team: d.team.clone(), ..Default::default() },
            ("start" | "place", text) => {
                d.starts = true;
                d.finish = text.strip_prefix("place ").map(str::parse).transpose()?;
                (d.finishes, d.podiums, d.wins) = (d.finish.is_some() as i32, d.finish.is_some_and(|p| p <= 3) as i32, (d.finish == Some(1)) as i32);
            }
            ("points", text) => {
                d.points = text.parse()?;
                d.points_finishes = (d.points > 0.0) as i32;
            }
            ("laps", text) => d.laps = text.parse()?,
            ("cars", _) => {}
            (what, text) => anyhow::bail!("{} {}: a difference of an unknown kind: {what} {text}", l[0], l[2]),
        }
    }
    Ok(out)
}

/// The constructor a car counts for: its chassis, without the engine the results name some with.
fn chassis(id: &str) -> &str {
    match id.split_once('-') {
        // names of their own, not a chassis and its engine
        Some(("arzani" | "behra" | "tec", _)) | None => id,
        Some(("lotus", _)) => "team_lotus",
        Some((name, _)) => name,
    }
}

/// Its name, likewise without the engine.
fn chassis_name(id: &str, name: &str) -> String {
    match chassis(id) {
        same if same == id => name.to_string(),
        "team_lotus" => "Team Lotus".to_string(),
        _ => name.split_once('-').map_or(name, |x| x.0).to_string(),
    }
}

/// Puts what two entries of one constructor did at a race together.
fn together(a: &mut Did, b: Did) {
    a.starts |= b.starts;
    a.wins += b.wins;
    a.podiums += b.podiums;
    a.poles += b.poles;
    a.fastest_laps = a.fastest_laps.max(b.fastest_laps);
    a.points += b.points;
    a.points_finishes += b.points_finishes;
    a.finishes += b.finishes;
    a.laps += b.laps;
    a.sprint_wins += b.sprint_wins;
    // first with one engine and second with another
    a.one_twos += b.one_twos + (a.finish.min(b.finish) == Some(1) && a.finish.max(b.finish) == Some(2)) as i32;
    a.titles += b.titles;
    a.runner_ups = if a.titles > 0 { 0 } else { (a.runner_ups + b.runner_ups).min(1) };
    let least = |x: Option<i32>, y: Option<i32>| x.into_iter().chain(y).min();
    (a.grid, a.finish) = (least(a.grid, b.grid), least(a.finish, b.finish));
    a.drivers.extend(b.drivers);
}

/// Who a figure belongs to.
struct Person {
    name: String,
    born: Option<Day>,
    team_names: HashMap<String, String>,
}

/// Everything the records are counted from.
struct Facts {
    races: Vec<Race>,
    /// Per kind, in the order of [`KINDS`].
    careers: [Careers; 4],
    people: [HashMap<String, Person>; 4],
}

fn load(tx: &mut Transaction, results: &[i64], stats: &[i64]) -> Result<Facts> {
    let mut races: Vec<Race> = vec![];
    for r in tx.query("select event_key, min(season), min(race_date) - date '2000-01-01', min(circuit_id) from analysis.event_results where output_id = any($1) and session = 'race' group by 1 order by 1", &[&results])? {
        let key: String = r.get(0);
        if !is_sealed(&key) {
            races.push(Race { day: Day(r.get::<_, Option<i32>>(2).with_context(|| format!("{key} has no date"))?), circuit: r.get::<_, Option<String>>(3).with_context(|| format!("{key} has no circuit"))?, season: r.get(1), key });
        }
    }
    let at: HashMap<String, usize> = races.iter().enumerate().map(|(i, r)| (r.key.clone(), i)).collect();
    // a driver's car of the race: the best placed one, then the one that went furthest
    struct Car {
        team: String,
        team_name: String,
        nation: String,
        started: bool,
        won: bool,
    }
    let mut cars: HashMap<(usize, String), Car> = HashMap::new();
    let mut born: HashMap<String, Day> = HashMap::new();
    let mut fielded: HashMap<(usize, usize, String), Vec<(String, bool)>> = HashMap::new();
    for r in tx.query("select event_key, driver_id, coalesce(constructor_id, ''), coalesce(constructor_name, ''), coalesce(driver_nationality, ''), position_text, driver_date_of_birth - date '2000-01-01'
                       from analysis.event_results where output_id = any($1) and session = 'race' order by event_key, position nulls last, laps desc nulls last, car_number", &[&results])? {
        let Some(&race) = at.get(r.get::<_, &str>(0)) else { continue };
        let (driver, text): (String, Option<String>) = (r.get(1), r.get(5));
        let car = Car { team: chassis(r.get(2)).to_string(), team_name: chassis_name(r.get(2), r.get(3)), nation: r.get(4), started: text.as_deref() != Some("W"), won: text.as_deref() == Some("1") };
        if car.started {
            for (kind, id) in [(1, car.team.clone()), (3, super::groups::slug(&car.nation))] {
                fielded.entry((kind, race, id)).or_default().push((driver.clone(), car.won));
            }
        }
        if let Some(b) = r.get(6) {
            born.insert(driver.clone(), Day(b));
        }
        cars.entry((race, driver)).or_insert(car);
    }
    let mut out = Facts { races, careers: Default::default(), people: Default::default() };
    for r in tx.query("select event_key, entity_type, entity_id, entity_name, starts, wins, podiums, poles, coalesce(fastest_laps, 0), points, points_finishes, classified, laps, sprint_wins, one_twos,
                              titles, runner_ups, best_grid, best_finish
                       from analysis.stats where output_id = any($1) and scope = 'event' order by event_key", &[&stats])? {
        let Some(&race) = at.get(r.get::<_, &str>(0)) else { continue };
        let kind = KINDS.iter().position(|k| *k == r.get::<_, &str>(1)).context("an unknown kind of statistics")?;
        let (full, mut id): (String, String) = (r.get(2), r.get(2));
        if kind == 1 {
            id = chassis(&full).to_string();
        }
        let car = if kind == 0 { cars.get(&(race, id.clone())) } else { None };
        let did = Did {
            race,
            starts: r.get::<_, i32>(4) > 0,
            wins: r.get(5),
            podiums: r.get(6),
            poles: r.get(7),
            fastest_laps: r.get(8),
            points: r.get(9),
            points_finishes: r.get(10),
            finishes: r.get(11),
            laps: r.get(12),
            sprint_wins: r.get(13),
            one_twos: r.get(14),
            titles: r.get(15),
            runner_ups: r.get(16),
            grid: r.get(17),
            finish: r.get(18),
            team: car.map(|c| c.team.clone()).unwrap_or_default(),
            drivers: fielded.remove(&(kind, race, id.clone())).unwrap_or_default(),
        };
        let career = out.careers[kind].entry(id.clone()).or_default();
        match career.last_mut() {
            Some(before) if before.race == race => together(before, did),
            _ => career.push(did),
        }
        let p = out.people[kind].entry(id.clone()).or_insert_with(|| Person { name: String::new(), born: born.get(&id).copied(), team_names: HashMap::new() });
        // the newest name
        p.name = if kind == 1 { chassis_name(&full, r.get(3)) } else { r.get(3) };
        if let Some(c) = car {
            p.team_names.insert(c.team.clone(), c.team_name.clone());
        }
    }
    // only those who started a race
    for (careers, people) in out.careers.iter_mut().zip(&mut out.people) {
        careers.retain(|_, c| c.iter().any(|d| d.starts));
        people.retain(|id, _| careers.contains_key(id));
    }
    Ok(out)
}

#[derive(Default)]
pub struct Records;

impl Product for Records {
    fn kind(&self) -> &'static str {
        "records.all"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let mut inputs = crate::pipeline::Inputs::new();
        let mut latest = None;
        for (kind, targets) in [("results.race", EventTable::race().targets(data)?), ("stats.event", Stats::new().targets(data)?)] {
            for t in targets.into_iter().filter(|t| !is_sealed(&t.scope_key)) {
                inputs.insert(format!("{kind}/{}", t.scope_key), fingerprint(kind, &t.inputs));
                latest = latest.max(Some(t.scope_key));
            }
        }
        let Some(latest) = latest else { return Ok(vec![]) };
        inputs.insert("result-differences".into(), crate::pipeline::fingerprint::sha256(SETTLED.as_bytes()));
        Ok(vec![Target { scope_key: "all".into(), as_of_event: latest, inputs }])
    }

    fn compute(&self, target: &Target, _: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let (results, stats) = (named(tx, target, "results.race")?, named(tx, target, "stats.event")?);
        let facts = load(tx, &results, &stats)?;
        let races = &facts.races;
        ensure!(!races.is_empty(), "no races to count records from");
        let season = races[races.len() - 1].season;
        let of_season = |y: &str| y.parse::<i32>().ok().map(|y| races.iter().filter(|r| r.season == y).count() as i32);
        let mut records = Rows::of(tx, "analysis.records", "output_id, entity_type, record_id, place, group_name, title, unit, lowest, second_holder, second_value, chaser, missing, races_needed")?;
        let mut places_rows = Rows::of(tx, "analysis.record_places", "output_id, entity_type, record_id, place, entity_id, value, event_key, from_event, key_kind, key, races")?;
        let mut steps_rows = Rows::of(tx, "analysis.record_steps", "output_id, entity_type, record_id, event_key, entity_id, value, taken")?;
        let mut lines_rows = Rows::of(tx, "analysis.record_lines", "output_id, entity_type, record_id, entity_id, named, events, starts, totals")?;
        let mut people_rows = Rows::of(tx, "analysis.record_people", "output_id, entity_type, entity_id, name, born, team_id, team_name, team_season, racing, first_start, first_points, first_podium, first_pole, first_win, first_title")?;
        let mut chances_rows = Rows::of(tx, "analysis.record_chances", "output_id, entity_type, record_id, entity_id, way, counted, key, value, pace")?;
        let mut quickest_rows = Rows::of(tx, "analysis.record_quickest", "output_id, entity_type, counted, entity_id, starts, total, all_starts")?;
        for (k, kind) in KINDS.iter().enumerate() {
            let (careers, people) = (&facts.careers[k], &facts.people[k]);
            let born: HashMap<String, Day> = people.iter().filter_map(|(id, p)| Some((id.clone(), p.born?))).collect();
            let racing: BTreeSet<&str> = careers.iter().filter(|(_, c)| c.iter().any(|d| d.starts && races[d.race].season == season)).map(|(id, _)| id.as_str()).collect();
            let second = if *kind == "driver" { Some(second_source(careers, races)?) } else { None };
            for (i, r) in list(kind).into_iter().enumerate() {
                let (places, steps) = run(r.rule, careers, &born, races);
                let Some((holder, figure)) = places.first() else { continue };
                // the same record from the second source's results
                let other = second.as_ref().and_then(|s| run(r.rule, s, &born, races).0.into_iter().next()).filter(|(id, f)| id != holder || f.value != figure.value);
                let next = if r.chased { chaser(r.rule, &places, careers, &racing) } else { None };
                records.add(&[&out_id, kind, &r.id, &(i as i32 + 1), &r.group, &r.title, &r.rule.unit(), &r.rule.lowest(), &other.as_ref().map(|x| x.0.as_str()), &other.as_ref().map(|x| x.1.value),
                    &next.as_ref().map(|n| n.0.as_str()), &next.as_ref().map(|n| n.1), &next.as_ref().map(|n| n.2)])?;
                for (place, (id, f)) in places.iter().take(PLACES).enumerate() {
                    let key = f.key.as_ref().map(|(k, x)| (match k { Key::Team => "team", Key::Circuit => "circuit", Key::Season => "season" }, x.as_str()));
                    places_rows.add(&[&out_id, kind, &r.id, &(place as i32 + 1), id, &f.value, &races[f.race].key, &f.from.map(|x| races[x].key.as_str()), &key.map(|x| x.0), &key.map(|x| x.1),
                        &key.filter(|x| x.0 == "season").and_then(|x| of_season(x.1))])?;
                }
                // the coming races are looked at for drivers only
                for id in racing.iter().filter(|_| *kind == "driver") {
                    for c in chances(r.rule, &careers[*id], figure.value, races) {
                        chances_rows.add(&[&out_id, kind, &r.id, id, &c.way, &c.counted, &c.key, &c.value, &c.pace])?;
                    }
                }
                if let Rule::Total(c) = r.rule {
                    for l in lines_of(c, &places, &steps, careers, races) {
                        let events: Vec<&str> = l.points.iter().map(|p| races[p.0].key.as_str()).collect();
                        let (starts, totals): (Vec<i32>, Vec<f64>) = l.points.iter().map(|p| (p.1, p.2)).unzip();
                        lines_rows.add(&[&out_id, kind, &r.id, &l.id, &l.named, &events, &starts, &totals])?;
                    }
                }
                for s in &steps {
                    steps_rows.add(&[&out_id, kind, &r.id, &races[s.race].key, &s.holder, &s.value, &s.taken])?;
                }
            }
            for (id, career) in careers {
                let p = &people[id];
                let first = |c: Count| career.iter().find(|d| d.of(c) > 0.0).map(|d| races[d.race].key.as_str());
                // the team of most wins, then of most starts, then the latest
                let mut teams: BTreeMap<&str, (i32, i32, i32)> = BTreeMap::new();
                for d in career.iter().filter(|d| d.starts) {
                    let t = teams.entry(&d.team).or_default();
                    *t = (t.0 + d.wins, t.1 + 1, races[d.race].season);
                }
                let team = teams.iter().max_by_key(|(_, t)| **t).context("a career without a start")?;
                let named = (*kind == "driver").then_some(*team.0);
                // a team has one colour, that of its latest season
                let latest = named.and_then(|t| facts.careers[1].get(t)).and_then(|c| c.iter().rfind(|d| d.starts)).map_or(team.1 .2, |d| races[d.race].season);
                people_rows.add(&[&out_id, kind, id, &p.name, &p.born, &named, &named.and_then(|t| p.team_names.get(t)), &latest, &racing.contains(id.as_str()), &first(Count::Starts),
                    &first(Count::PointsFinishes), &first(Count::Podiums), &first(Count::Poles), &first(Count::Wins), &first(Count::Titles)])?;
            }
            for (name, c) in [("wins", Count::Wins), ("podiums", Count::Podiums), ("poles", Count::Poles), ("points", Count::PointsFinishes)] {
                for (id, starts) in quickest(careers, c) {
                    let all = careers[&id].iter().filter(|d| d.starts).count() as i32;
                    quickest_rows.add(&[&out_id, kind, &name, &id, &starts, &(starts.len() as i32), &all])?;
                }
            }
        }
        for rows in [records, places_rows, steps_rows, lines_rows, people_rows, chances_rows, quickest_rows] {
            rows.save(tx)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Six races, two seasons of three, at circuits a, b, a, b, a, b.
    fn races() -> Vec<Race> {
        (0..6).map(|i| Race { key: format!("200{}-0{}", i / 3, i % 3 + 1), season: 2000 + i / 3, day: Day(i / 3 * 366 + 60 + 30 * (i % 3)), circuit: ["a", "b"][i as usize % 2].into() }).collect()
    }

    /// One career from its finishing places; 0: did not start, 99: stopped.
    fn career(places: &[i32]) -> Vec<Did> {
        places.iter().enumerate().map(|(race, &p)| Did { race, starts: p > 0, wins: (p == 1) as i32, podiums: (1..=3).contains(&p) as i32, finishes: (1..99).contains(&p) as i32,
            points: if (1..=3).contains(&p) { 10.0 / p as f64 } else { 0.0 }, points_finishes: (1..=3).contains(&p) as i32, finish: (1..99).contains(&p).then_some(p), team: if race < 3 { "x" } else { "y" }.into(), ..Default::default() }).collect()
    }

    fn all(list: &[(&str, &[i32])]) -> Careers {
        list.iter().map(|(id, p)| (id.to_string(), career(p))).collect()
    }

    fn record(rule: Rule, c: &Careers) -> (Vec<(String, f64)>, Vec<(usize, String, f64, bool)>) {
        let born: HashMap<String, Day> = c.keys().map(|k| (k.clone(), Day(if k == "a" { -10957 } else { -7305 }))).collect();
        let (p, s) = run(rule, c, &born, &races());
        (p.into_iter().map(|(id, f)| (id, f.value)).collect(), s.into_iter().map(|s| (s.race, s.holder, s.value, s.taken)).collect())
    }

    #[test]
    fn a_record_is_taken_by_beating_it_not_by_equalling_it() {
        let c = all(&[("a", &[1, 1, 2, 2, 2, 2]), ("b", &[2, 2, 1, 1, 1, 3])]);
        let (places, steps) = record(Rule::Total(Count::Wins), &c);
        assert_eq!(places, [("b".to_string(), 3.0), ("a".into(), 2.0)]);
        // b equals a at the fourth race and takes the record at the fifth
        assert_eq!(steps, [(0, "a".to_string(), 1.0, true), (1, "a".into(), 2.0, false), (4, "b".into(), 3.0, true)]);
        // equal ones: who got there first
        assert_eq!(record(Rule::Total(Count::Starts), &c).0[0].0, "a");
    }

    #[test]
    fn a_missed_race_ends_a_run() {
        let c = all(&[("a", &[1, 1, 0, 1, 5, 1])]);
        assert_eq!(record(Rule::InARow(Count::Wins), &c).0[0].1, 2.0);
        assert_eq!(record(Rule::InARow(Count::Starts), &c).0[0].1, 3.0);
        assert_eq!(follow(Rule::InARow(Count::Wins), &c["a"], None, &races()).last().unwrap().1.as_ref().unwrap().from, Some(0));
        assert_eq!(record(Rule::SeasonsInARow(Count::Wins), &c).0[0].1, 2.0);
    }

    #[test]
    fn without_a_win_goes_back_to_who_has_none() {
        let c = all(&[("a", &[4, 4, 4, 4, 1, 2]), ("b", &[0, 5, 5, 5, 5, 5])]);
        let (places, steps) = record(Rule::Without(Count::Starts, Count::Wins), &c);
        assert_eq!(places, [("b".to_string(), 5.0)]);
        assert_eq!(steps[3..], [(3, "a".to_string(), 4.0, false), (4, "b".into(), 4.0, true), (5, "b".into(), 5.0, false)]);
    }

    #[test]
    fn ages_and_fewest_starts_are_the_smallest() {
        let c = all(&[("a", &[1, 1, 2, 2, 1, 2]), ("b", &[0, 0, 1, 1, 2, 1])]);
        assert_eq!(record(Rule::Youngest(Count::Wins), &c).0[0].0, "b");
        assert_eq!(record(Rule::Oldest(Count::Wins), &c).0[0].0, "a");
        assert_eq!(record(Rule::Fewest(Count::Wins, 3), &c).0, [("b".to_string(), 4.0), ("a".into(), 5.0)]);
        assert_eq!(record(Rule::Wait(Count::Wins), &c).0, [("a".to_string(), 2.0), ("b".into(), 1.0)]);
    }

    #[test]
    fn with_one_team_at_one_circuit_in_one_season() {
        let c = all(&[("a", &[1, 2, 1, 1, 1, 1])]);
        assert_eq!(record(Rule::With(Count::Wins, Key::Team), &c).0[0].1, 3.0);
        assert_eq!(record(Rule::With(Count::Wins, Key::Circuit), &c).0[0].1, 3.0);
        assert_eq!(record(Rule::With(Count::Wins, Key::Season), &c).0[0].1, 3.0);
        assert_eq!(record(Rule::FirstSeason(Count::Wins), &c).0[0].1, 2.0);
        assert_eq!(record(Rule::Different(Count::Wins, Key::Circuit), &c).0[0].1, 2.0);
    }

    #[test]
    fn a_chance_is_what_the_next_race_adds_to() {
        let c = all(&[("a", &[1, 1, 2, 2, 1, 1]), ("b", &[2, 2, 1, 1, 99, 2]), ("c", &[3, 3, 3, 3, 3, 0])]);
        let now = |rule, id: &str, top| chances(rule, &c[id], top, &races()).into_iter().map(|x| (x.key, x.value)).collect::<Vec<_>>();
        // two of the four wins came with the present team; a run counts only while it lasts
        assert_eq!(now(Rule::Total(Count::Wins), "a", 9.0), [(None, 4.0)]);
        assert_eq!(now(Rule::With(Count::Wins, Key::Team), "a", 9.0), [(Some("y".into()), 2.0)]);
        assert_eq!(now(Rule::With(Count::Wins, Key::Season), "a", 9.0), [(Some("2001".into()), 2.0)]);
        assert_eq!(now(Rule::InARow(Count::Wins), "a", 9.0), [(None, 2.0)]);
        assert_eq!(now(Rule::InARow(Count::Finishes), "b", 9.0), [(None, 1.0)]);
        assert!(now(Rule::InARow(Count::Podiums), "c", 9.0).is_empty());
        // the first season is over, and a title is not won in one race
        assert!(now(Rule::FirstSeason(Count::Wins), "a", 9.0).is_empty());
        assert!(now(Rule::Total(Count::Titles), "a", 9.0).is_empty());
        // won at a, b, a and b: only where the record is reached
        assert_eq!(now(Rule::With(Count::Wins, Key::Circuit), "a", 2.0), [(Some("a".into()), 2.0), (Some("b".into()), 2.0)]);
        assert!(now(Rule::With(Count::Wins, Key::Circuit), "a", 3.0).is_empty());
        assert_eq!(chances(Rule::Total(Count::Podiums), &c["b"], 9.0, &races())[0].pace, 5.0 / 6.0);
    }

    #[test]
    fn the_quickest_to_every_number_are_kept() {
        let c = all(&[("a", &[1, 2, 2, 2, 2, 2]), ("b", &[2, 1, 1, 1, 2, 2])]);
        let q = quickest(&c, Count::Wins);
        assert_eq!(q, [("a".to_string(), vec![1]), ("b".into(), vec![2, 3, 4])]);
    }

    #[test]
    fn a_chassis_is_one_constructor() {
        assert_eq!(["lotus-climax", "team_lotus", "brabham-repco", "mclaren-ford", "ferrari", "tec-mec", "lotus_f1"].map(chassis), ["team_lotus", "team_lotus", "brabham", "mclaren", "ferrari", "tec-mec", "lotus_f1"]);
        assert_eq!([("lotus-climax", "Lotus-Climax"), ("brabham-repco", "Brabham-Repco"), ("red_bull", "Red Bull")].map(|(i, n)| chassis_name(i, n)), ["Team Lotus", "Brabham", "Red Bull"]);
        let mut a = Did { starts: true, wins: 1, podiums: 1, finish: Some(1), titles: 1, ..Default::default() };
        together(&mut a, Did { starts: true, podiums: 1, finish: Some(2), runner_ups: 1, ..Default::default() });
        assert_eq!((a.wins, a.podiums, a.one_twos, a.titles, a.runner_ups, a.finish), (1, 2, 1, 1, 0, Some(1)));
    }

    #[test]
    fn every_record_has_its_own_name() {
        for kind in KINDS {
            let l = list(kind);
            assert_eq!(l.iter().map(|r| r.id).collect::<BTreeSet<_>>().len(), l.len(), "{kind}");
            assert_eq!(l.iter().map(|r| r.title).collect::<BTreeSet<_>>().len(), l.len(), "{kind}");
        }
    }
}
