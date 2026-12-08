//! Tables by engine and by driver nationality after every event, from 1950.
//!
//! - Engines: every point awarded for a car in a Grand Prix or a sprint, added to the
//!   engine that car used in that race (shared drives as split in the results; in seasons
//!   where a driver who shared several cars scored only for the best of them, only that
//!   car's points were awarded). No results are dropped and every car counts; there is no official engine championship, so this is a
//!   plain sum. Two groupings: the engine as entered (`engine`, e.g. TAG Heuer) and the
//!   company that built it (`engine_builder`, e.g. Renault).
//! - Nations: the drivers' championship points of each nationality's drivers, as in the
//!   drivers' table after the event (that season's scoring rules and penalties applied).
//!
//! The engine of each car comes from f1data's `config/engines/engines.csv`: one row per team and season,
//! with round ranges where a team changed engine and driver rows where its cars differed.
//! `config/engines/engine-builders.csv` lists engines entered under another company's name.

use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap};

use anyhow::{bail, Context, Result};
use serde::Serialize;

use super::results::{event_key, Row};
use super::standings::{penalties, rules, season_config, Championship, Seasons};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};

pub const ENGINES: &str = include_str!("../../../../packages/f1data/src/f1data/config/engines/engines.csv");
pub const BUILDERS: &str = include_str!("../../../../packages/f1data/src/f1data/config/engines/engine-builders.csv");

// Row positions (see results::COMMON and RESULT).
const DRIVER: usize = 3;
const NATIONALITY: usize = 7;
const CONSTRUCTOR: usize = 10;
const CONSTRUCTOR_NAME: usize = 11;
const POSITION_TEXT: usize = 14;
const POINTS: usize = 16;
const EPS: f64 = 1e-9;

/// Splits one CSV line, honouring double quotes.
fn fields(line: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted) = (vec![], String::new(), false);
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' if !quoted => out.push(std::mem::take(&mut cur)),
            _ => cur.push(c),
        }
    }
    out.push(cur);
    out
}

#[derive(Clone, Debug)]
struct EngineRow {
    driver: Option<String>,
    rounds: Option<(i64, i64)>,
    engine: String,
}

/// Which engine every car used.
pub struct Engines {
    rows: HashMap<(i64, String), Vec<EngineRow>>,
    builders: HashMap<String, String>,
    lines: BTreeMap<i64, Vec<String>>,
}

impl Engines {
    pub fn load() -> Result<Self> {
        let mut rows: HashMap<(i64, String), Vec<EngineRow>> = HashMap::new();
        let mut lines: BTreeMap<i64, Vec<String>> = BTreeMap::new();
        let mut it = ENGINES.lines();
        if it.next() != Some("season,constructor,driver,from_round,to_round,engine") {
            bail!("engines file: unexpected header");
        }
        for (n, line) in it.enumerate().filter(|(_, l)| !l.trim().is_empty()) {
            let f = fields(line);
            if f.len() != 6 || f[5].is_empty() {
                bail!("engines file line {}: {line:?}", n + 2);
            }
            let season: i64 = f[0].parse().with_context(|| format!("engines file line {}", n + 2))?;
            let rounds = match (f[3].as_str(), f[4].as_str()) {
                ("", "") => None,
                (a, b) => Some((a.parse()?, b.parse()?)),
            };
            let driver = (!f[2].is_empty()).then(|| f[2].clone());
            if driver.is_some() && rounds.is_none() {
                bail!("engines file line {}: a driver row needs its rounds", n + 2);
            }
            rows.entry((season, f[1].clone())).or_default().push(EngineRow { driver, rounds, engine: f[5].clone() });
            lines.entry(season).or_default().push(line.to_string());
        }
        let mut builders = HashMap::new();
        let mut it = BUILDERS.lines();
        if it.next() != Some("engine,builder,note") {
            bail!("engine builders file: unexpected header");
        }
        for line in it.filter(|l| !l.trim().is_empty()) {
            let f = fields(line);
            if f.len() != 3 || f[0].is_empty() || f[1].is_empty() {
                bail!("engine builders file: {line:?}");
            }
            builders.insert(f[0].clone(), f[1].clone());
        }
        Ok(Engines { rows, builders, lines })
    }

    /// The engine of `driver`'s car for `constructor` in `round`: a driver row for that
    /// round first, then a team row for that round, then the team's season row.
    pub fn resolve(&self, season: i64, round: i64, constructor: &str, driver: &str) -> Option<&str> {
        let rows = self.rows.get(&(season, constructor.to_string()))?;
        let within = |r: &EngineRow| r.rounds.is_some_and(|(a, b)| a <= round && round <= b);
        rows.iter()
            .find(|r| r.driver.as_deref() == Some(driver) && within(r))
            .or_else(|| rows.iter().find(|r| r.driver.is_none() && within(r)))
            .or_else(|| rows.iter().find(|r| r.driver.is_none() && r.rounds.is_none()))
            .map(|r| r.engine.as_str())
    }

    /// The company that built an engine (itself unless it was entered under another name).
    pub fn builder<'a>(&'a self, engine: &'a str) -> &'a str {
        self.builders.get(engine).map(String::as_str).unwrap_or(engine)
    }

    /// Version of the engine rows of a season and of the builders file.
    pub fn season_version(&self, season: i64) -> String {
        let mut s = self.lines.get(&season).cloned().unwrap_or_default().join("\n");
        // line by line, so a checkout that rewrites line endings keeps the same version
        for l in BUILDERS.lines() {
            s.push('\n');
            s.push_str(l);
        }
        sha256(s.as_bytes())
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Grouping {
    Engine,
    EngineBuilder,
    Nation,
}

impl Grouping {
    pub fn as_str(self) -> &'static str {
        match self {
            Grouping::Engine => "engine",
            Grouping::EngineBuilder => "engine_builder",
            Grouping::Nation => "nation",
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Member {
    pub id: String,
    pub name: String,
    pub points: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub points: f64,
    pub wins: i32,
    pub position: i32,
    /// Teams (engines) or drivers (nations) that scored for the group, most points first.
    pub members: Vec<Member>,
}

fn points(row: &Row) -> f64 {
    let x: f64 = row[POINTS].as_deref().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    // shared drives are stored rounded to two decimals; recover the exact fraction
    if (x * 2.0).fract() == 0.0 {
        return x;
    }
    for d in 3..=9 {
        let k = (x * d as f64).round();
        if (k / d as f64 - x).abs() <= 0.0051 {
            return k / d as f64;
        }
    }
    x
}

pub(crate) fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_string()
}

/// Ranks groups by points, then wins, then name; equal points and wins share a position.
fn rank(mut groups: Vec<Group>) -> Vec<Group> {
    groups.sort_by(|a, b| {
        if (a.points - b.points).abs() > EPS {
            return b.points.total_cmp(&a.points);
        }
        b.wins.cmp(&a.wins).then_with(|| a.name.cmp(&b.name))
    });
    for i in 0..groups.len() {
        groups[i].position = if i > 0 && (groups[i - 1].points - groups[i].points).abs() <= EPS && groups[i - 1].wins == groups[i].wins {
            groups[i - 1].position
        } else {
            i as i32 + 1
        };
        groups[i].members.sort_by(|a, b| b.points.total_cmp(&a.points).then_with(|| a.name.cmp(&b.name)));
    }
    groups
}

/// Engine tables after `round`: every car's Grand Prix and sprint points, by engine.
pub fn engine_tables(
    engines: &Engines,
    season: i64,
    round: i64,
    races: &[(i64, &Vec<Row>)],
    sprints: &[(i64, &Vec<Row>)],
    shared_best_finish: bool,
) -> Result<Vec<(Grouping, Vec<Group>)>> {
    let mut out = vec![];
    for grouping in [Grouping::Engine, Grouping::EngineBuilder] {
        let mut groups: BTreeMap<String, Group> = BTreeMap::new();
        let mut members: BTreeMap<(String, String), Member> = BTreeMap::new();
        let mut add = |rd: i64, r: &Row, win: bool, awarded: bool| -> Result<()> {
            let (c, d) = (r[CONSTRUCTOR].as_deref().unwrap_or(""), r[DRIVER].as_deref().unwrap_or(""));
            let engine = engines
                .resolve(season, rd, c, d)
                .with_context(|| format!("no engine for {c} / {d} in {}", event_key(season, rd)))?;
            let name = match grouping {
                Grouping::EngineBuilder => engines.builder(engine),
                _ => engine,
            };
            let id = slug(name);
            let g = groups.entry(id.clone()).or_insert_with(|| Group {
                id: id.clone(),
                name: name.to_string(),
                points: 0.0,
                wins: 0,
                position: 0,
                members: vec![],
            });
            let p = if awarded { points(r) } else { 0.0 };
            g.points += p;
            g.wins += win as i32;
            let m = members.entry((id, c.to_string())).or_insert_with(|| Member {
                id: c.to_string(),
                name: r[CONSTRUCTOR_NAME].clone().unwrap_or_default(),
                points: 0.0,
            });
            m.points += p;
            Ok(())
        };
        for &(rd, rows) in races.iter().filter(|(rd, _)| *rd <= round) {
            // where a driver who shared cars scored only for the best of them, the other cars' points were not awarded
            let mut best: HashMap<&str, usize> = HashMap::new();
            if shared_best_finish {
                for (i, r) in rows.iter().enumerate() {
                    let d = r[DRIVER].as_deref().unwrap_or("");
                    let e = best.entry(d).or_insert(i);
                    if points(r) > points(&rows[*e]) {
                        *e = i;
                    }
                }
            }
            for (i, r) in rows.iter().enumerate() {
                let awarded = !shared_best_finish || best.get(r[DRIVER].as_deref().unwrap_or("")) == Some(&i);
                add(rd, r, r[POSITION_TEXT].as_deref() == Some("1"), awarded)?;
            }
        }
        for &(rd, rows) in sprints.iter().filter(|(rd, _)| *rd <= round) {
            for r in rows.iter() {
                add(rd, r, false, true)?;
            }
        }
        for ((gid, _), m) in members {
            groups.get_mut(&gid).expect("group").members.push(m);
        }
        out.push((grouping, rank(groups.into_values().collect())));
    }
    Ok(out)
}

/// Nation table after `round`: the drivers' championship points of each nationality.
pub fn nation_table(
    round: i64,
    races: &[(i64, &Vec<Row>)],
    sprints: &[(i64, &Vec<Row>)],
    drivers: &[super::standings::Entry],
) -> Vec<Group> {
    let mut nationality: HashMap<String, String> = HashMap::new();
    let mut wins: HashMap<String, i32> = HashMap::new();
    for &(_, rows) in races.iter().chain(sprints.iter()).filter(|(rd, _)| *rd <= round) {
        for r in rows.iter() {
            if let (Some(d), Some(n)) = (r[DRIVER].as_deref(), r[NATIONALITY].as_deref()) {
                nationality.insert(d.to_string(), n.to_string());
            }
        }
    }
    for &(_, rows) in races.iter().filter(|(rd, _)| *rd <= round) {
        for r in rows.iter().filter(|r| r[POSITION_TEXT].as_deref() == Some("1")) {
            if let Some(n) = r[DRIVER].as_deref().and_then(|d| nationality.get(d)) {
                *wins.entry(n.clone()).or_default() += 1;
            }
        }
    }
    let mut groups: BTreeMap<String, Group> = BTreeMap::new();
    for e in drivers.iter().filter(|e| e.position_text != "EX") {
        let n = nationality.get(&e.id).cloned().unwrap_or_else(|| "Unknown".into());
        let g = groups.entry(n.clone()).or_insert_with(|| Group {
            id: slug(&n),
            name: n.clone(),
            points: 0.0,
            wins: wins.get(&n).copied().unwrap_or(0),
            position: 0,
            members: vec![],
        });
        g.points += e.points;
        g.members.push(Member { id: e.id.clone(), name: e.name.clone(), points: e.points });
    }
    rank(groups.into_values().collect())
}

pub struct GroupStandings {
    seasons: OnceCell<Seasons>,
    engines: OnceCell<Engines>,
}

impl GroupStandings {
    pub fn new() -> Self {
        GroupStandings { seasons: OnceCell::new(), engines: OnceCell::new() }
    }

    fn load(&self, data: &DataVersions) -> Result<(&Seasons, &Engines)> {
        if self.seasons.get().is_none() {
            let s = Seasons::load(data)?;
            let _ = self.seasons.set(s);
        }
        if self.engines.get().is_none() {
            let e = Engines::load()?;
            let _ = self.engines.set(e);
        }
        Ok((self.seasons.get().expect("seasons"), self.engines.get().expect("engines")))
    }

    /// Every car of every counted event has an engine.
    pub fn check_coverage(&self, data: &DataVersions) -> Result<()> {
        let (s, e) = self.load(data)?;
        let mut missing = vec![];
        for by in [&s.races, &s.sprints] {
            for (&season, events) in by {
                for (round, rows) in events {
                    if is_sealed(&event_key(season, *round)) {
                        continue;
                    }
                    for r in rows {
                        let (c, d) = (r[CONSTRUCTOR].as_deref().unwrap_or(""), r[DRIVER].as_deref().unwrap_or(""));
                        if e.resolve(season, *round, c, d).is_none() {
                            missing.push(format!("{} {c} {d}", event_key(season, *round)));
                        }
                    }
                }
            }
        }
        if !missing.is_empty() {
            bail!("{} cars have no engine in f1data config/engines/engines.csv, first: {}", missing.len(), missing[..missing.len().min(5)].join("; "));
        }
        Ok(())
    }
}

impl Default for GroupStandings {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for GroupStandings {
    fn kind(&self) -> &'static str {
        "standings.groups"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        2
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        self.check_coverage(data)?;
        let (s, engines) = self.load(data)?;
        let (rules, penalties) = (rules()?, penalties()?);
        let mut out = vec![];
        for (&season, races) in &s.races {
            let config = season_config(season, &rules, &penalties)?;
            let ev = engines.season_version(season);
            for &(round, _) in races {
                let key = event_key(season, round);
                if is_sealed(&key) {
                    continue;
                }
                let mut inputs: Inputs = s.event_versions(season, round);
                inputs.insert(format!("config/standings/{season}"), config.clone());
                inputs.insert(format!("config/engines/{season}"), ev.clone());
                out.push(Target { scope_key: key, as_of_event: String::new(), inputs });
            }
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let (s, engines) = self.load(data)?;
        let (season, round) = target.scope_key.split_once('-').context("event key")?;
        let (season, round): (i64, i64) = (season.parse()?, round.parse()?);
        let none = Vec::new();
        let races: Vec<(i64, &Vec<Row>)> = s.races.get(&season).unwrap_or(&none).iter().map(|(r, v)| (*r, v)).collect();
        let sprints: Vec<(i64, &Vec<Row>)> = s.sprints.get(&season).unwrap_or(&none).iter().map(|(r, v)| (*r, v)).collect();
        let rules = rules()?;
        let shared = rules.get(&(season, Championship::Drivers)).is_some_and(|r| r.shared_best_finish);
        let mut tables = engine_tables(engines, season, round, &races, &sprints, shared)?;
        let drivers = s
            .tables(season, round, &rules, &penalties()?)
            .into_iter()
            .find(|(c, _)| *c == Championship::Drivers)
            .map(|(_, t)| t)
            .unwrap_or_default();
        tables.push((Grouping::Nation, nation_table(round, &races, &sprints, &drivers)));
        let insert = tx.prepare(
            "insert into analysis.group_standings (output_id, event_key, season, round, grouping, group_id, group_name,
                 position, points, wins, members)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
        )?;
        for (grouping, groups) in tables {
            for g in groups {
                tx.execute(
                    &insert,
                    &[
                        &output_id,
                        &target.scope_key,
                        &(season as i32),
                        &(round as i32),
                        &grouping.as_str(),
                        &g.id,
                        &g.name,
                        &g.position,
                        &g.points,
                        &g.wins,
                        &serde_json::to_value(&g.members)?,
                    ],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(driver: &str, constructor: &str, nat: &str, pos: &str, pts: &str) -> Row {
        let mut r: Row = vec![None; 24];
        r[DRIVER] = Some(driver.into());
        r[NATIONALITY] = Some(nat.into());
        r[CONSTRUCTOR] = Some(constructor.into());
        r[CONSTRUCTOR_NAME] = Some(constructor.to_uppercase());
        r[POSITION_TEXT] = Some(pos.into());
        r[POINTS] = Some(pts.into());
        r
    }

    #[test]
    fn engines_file_parses_and_resolves_the_most_specific_row() {
        let e = Engines::load().unwrap();
        // 1983: McLaren ran Ford engines, Lauda switched to the TAG from round 12, Watson from 13
        assert_eq!(e.resolve(1983, 11, "mclaren", "lauda"), Some("Ford"));
        assert_eq!(e.resolve(1983, 12, "mclaren", "lauda"), Some("TAG"));
        assert_eq!(e.resolve(1983, 12, "mclaren", "watson"), Some("Ford"));
        assert_eq!(e.resolve(1983, 13, "mclaren", "watson"), Some("TAG"));
        assert_eq!(e.builder("TAG"), "Porsche");
        assert_eq!(e.builder("TAG Heuer"), "Renault");
        assert_eq!(e.builder("Ferrari"), "Ferrari");
        assert_eq!(e.resolve(2025, 1, "red_bull", "max_verstappen"), Some("Honda RBPT"));
        assert_eq!(e.resolve(1983, 1, "no_such_team", "x"), None);
        // every builder named is an engine that appears in the engines file
        let engines: std::collections::HashSet<&str> = ENGINES.lines().skip(1).filter_map(|l| l.rsplit(',').next()).collect();
        for b in e.builders.keys() {
            assert!(engines.contains(b.as_str()), "builder row for unknown engine {b}");
        }
    }

    #[test]
    fn quoted_fields_keep_their_commas() {
        assert_eq!(fields(r#"a,"b, c",d"#), vec!["a", "b, c", "d"]);
        assert_eq!(fields(r#""say ""hi""",x"#), vec![r#"say "hi""#, "x"]);
    }

    #[test]
    fn engine_and_nation_tables_add_up() {
        let e = Engines::load().unwrap();
        // 1983 round 12: Lauda (TAG) and Watson (Ford) for McLaren, Piquet (BMW) for Brabham
        let r12 = vec![row("piquet", "brabham", "Brazilian", "1", "9"), row("watson", "mclaren", "British", "3", "4"), row("lauda", "mclaren", "Austrian", "R", "0")];
        let r13 = vec![row("lauda", "mclaren", "Austrian", "2", "6"), row("watson", "mclaren", "British", "5", "2")];
        let races = vec![(12, &r12), (13, &r13)];
        let t = engine_tables(&e, 1983, 13, &races, &[], false).unwrap();
        let eng = &t[0].1;
        let get = |n: &str| eng.iter().find(|g| g.name == n).unwrap().clone();
        assert_eq!(get("BMW").points, 9.0);
        assert_eq!(get("BMW").wins, 1);
        assert_eq!(get("Ford").points, 4.0);
        assert_eq!(get("TAG").points, 8.0);
        assert_eq!(eng[0].name, "BMW");
        assert_eq!((eng[1].name.as_str(), eng[1].position), ("TAG", 2));
        let builders = &t[1].1;
        assert!(builders.iter().any(|g| g.name == "Porsche" && g.points == 8.0));
        assert!(!builders.iter().any(|g| g.name == "TAG"));
        // after round 12 only
        let t12 = engine_tables(&e, 1983, 12, &races, &[], false).unwrap();
        // a driver who shared two cars scores only for the better one when the season says so
        let shared = vec![row("lauda", "mclaren", "Austrian", "2", "3"), row("lauda", "mclaren", "Austrian", "4", "1.5")];
        let s = engine_tables(&e, 1983, 13, &[(13, &shared)], &[], true).unwrap();
        assert_eq!(s[0].1.iter().find(|g| g.name == "TAG").unwrap().points, 3.0);
        let s = engine_tables(&e, 1983, 13, &[(13, &shared)], &[], false).unwrap();
        assert_eq!(s[0].1.iter().find(|g| g.name == "TAG").unwrap().points, 4.5);
        assert_eq!(t12[0].1.iter().find(|g| g.name == "TAG").unwrap().points, 0.0);
        // nations take the drivers' table as given
        let drivers = vec![
            super::super::standings::Entry::test("piquet", "Nelson Piquet", 9.0),
            super::super::standings::Entry::test("lauda", "Niki Lauda", 6.0),
            super::super::standings::Entry::test("watson", "John Watson", 6.0),
        ];
        let n = nation_table(13, &races, &[], &drivers);
        assert_eq!(n[0].name, "Brazilian");
        assert_eq!(n[0].wins, 1);
        assert_eq!(n[1].position, 2);
        assert_eq!(n[2].position, 2, "equal points and wins share a position");
        assert_eq!(n.iter().map(|g| g.points).sum::<f64>(), 21.0);
    }

    #[test]
    fn ties_share_positions_and_shares_are_exact() {
        let g = |n: &str, p: f64, w: i32| Group { id: n.into(), name: n.into(), points: p, wins: w, position: 0, members: vec![] };
        let r = rank(vec![g("b", 5.0, 0), g("a", 5.0, 0), g("c", 5.0, 1), g("d", 1.0, 0)]);
        assert_eq!(r.iter().map(|x| (x.name.as_str(), x.position)).collect::<Vec<_>>(), vec![("c", 1), ("a", 2), ("b", 2), ("d", 4)]);
        let mut x = row("d", "c", "n", "1", "1.33");
        assert_eq!(points(&x), 4.0 / 3.0);
        x[POINTS] = Some("0.14".into());
        assert_eq!(points(&x), 1.0 / 7.0);
        assert_eq!(slug("Pratt & Whitney"), "pratt-whitney");
        assert_eq!(slug("Honda RBPT"), "honda-rbpt");
    }
}
