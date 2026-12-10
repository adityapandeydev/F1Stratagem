//! Championship standings after every event, drivers' (from 1950) and constructors'
//! (from 1958), with each season's own scoring rules: results counted (best N, or best
//! N of each half of the season), only each constructor's best-placed car scoring, the
//! constructors' own points scale where it differed from the drivers', shared cars, and
//! races that did not count. A rule applies only to the seasons it is listed for in
//! f1data's `config/championship/scoring-rules.csv`; a season without a row counts every result of every car.
//! Exclusions and deductions come from f1data's `config/championship/championship-penalties.json`, applied
//! from the round after which they were decided. Where our totals differ from the
//! results source's own standings table, `config/standings-notes.json` records the
//! difference and the sources that confirm ours.

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use super::results::{event_key, EventTable, Row};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{is_sealed, DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

pub const RULES: &str = include_str!("../../../../packages/f1data/src/f1data/config/championship/scoring-rules.csv");
pub const PENALTIES: &str = include_str!("../../../../packages/f1data/src/f1data/config/championship/championship-penalties.json");
pub const NOTES: &str = include_str!("../../config/standings-notes.json");

// Row positions (see results::COMMON and RESULT).
const CIRCUIT: usize = 1;
const DRIVER: usize = 3;
const GIVEN: usize = 5;
const FAMILY: usize = 6;
const CONSTRUCTOR: usize = 10;
const CONSTRUCTOR_NAME: usize = 11;
const POSITION_TEXT: usize = 14;
const POINTS: usize = 16;

const EPS: f64 = 1e-9;

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Championship {
    Drivers,
    Constructors,
}

impl Championship {
    pub fn as_str(self) -> &'static str {
        match self {
            Championship::Drivers => "drivers",
            Championship::Constructors => "constructors",
        }
    }

    fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "drivers" => Championship::Drivers,
            "constructors" => Championship::Constructors,
            _ => bail!("unknown championship {s:?}"),
        })
    }

    /// Championships held in a season (the constructors' from 1958).
    pub fn of(season: i64) -> Vec<Championship> {
        if season < 1958 {
            vec![Championship::Drivers]
        } else {
            vec![Championship::Drivers, Championship::Constructors]
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Counted {
    All,
    Best(usize),
    /// Best `a` of rounds 1..=first, best `b` of the rest.
    Halves { first: i64, a: usize, b: usize },
}

#[derive(Clone, Debug)]
pub struct Rule {
    pub counted: Counted,
    pub best_car_only: bool,
    /// Constructors' own points by finishing position, when they differed from the drivers'.
    pub scale: Vec<f64>,
    /// A driver who shared several cars in a race scores only the best of them.
    pub shared_best_finish: bool,
    /// Circuits whose races did not count for this championship.
    pub excluded_circuits: Vec<String>,
    /// The rule's line in the rules file (its version).
    pub line: String,
}

impl Rule {
    pub fn all() -> Self {
        Rule {
            counted: Counted::All,
            best_car_only: false,
            scale: vec![],
            shared_best_finish: false,
            excluded_circuits: vec![],
            line: String::new(),
        }
    }

    /// How the season was scored, for the notes shown with the standings.
    pub fn describe(&self) -> String {
        let mut parts = vec![match &self.counted {
            Counted::All => "Every result counted.".to_string(),
            Counted::Best(n) => format!("Only the best {n} results counted."),
            Counted::Halves { first, a, b } => {
                format!("The best {a} results of rounds 1-{first} and the best {b} of the remaining rounds counted.")
            }
        }];
        if self.best_car_only {
            parts.push("Only each constructor's best-placed car scored in each race.".into());
        }
        if !self.scale.is_empty() {
            let s: Vec<String> = self.scale.iter().map(|p| format!("{p}")).collect();
            parts.push(format!(
                "Constructors' points by finishing position: {}, with no fastest-lap point; cars shared by drivers did not score.",
                s.join("-")
            ));
        }
        if self.shared_best_finish {
            parts.push("A driver who shared more than one car in a race scored only for the highest finish.".into());
        }
        if !self.excluded_circuits.is_empty() {
            parts.push(format!("Races at {} did not count.", self.excluded_circuits.join(", ")));
        }
        parts.join(" ")
    }
}

/// Every row of the rules file, by season and championship.
pub fn rules() -> Result<HashMap<(i64, Championship), Rule>> {
    let mut lines = RULES.lines();
    let header: Vec<&str> = lines.next().context("empty rules file")?.split(',').collect();
    let col = |name: &str| header.iter().position(|h| *h == name).with_context(|| format!("rules file: no column {name}"));
    let (season, champ, counted) = (col("season")?, col("championship")?, col("counted")?);
    let (first, a, b, n) = (col("first_half_rounds")?, col("best_first_half")?, col("best_second_half")?, col("best_overall")?);
    let (best_car, scale, shared, excluded) =
        (col("best_car_only")?, col("constructor_scale")?, col("shared_cars")?, col("excluded_events")?);
    let mut out = HashMap::new();
    for line in lines.filter(|l| !l.trim().is_empty()) {
        let f: Vec<&str> = line.split(',').collect();
        if f.len() != header.len() {
            bail!("rules file: {line:?} has {} fields, expected {}", f.len(), header.len());
        }
        let num = |i: usize| -> Result<usize> { f[i].parse().with_context(|| format!("rules file: {line:?}")) };
        let rule = Rule {
            counted: match f[counted] {
                "best_n" => Counted::Best(num(n)?),
                "halves" => Counted::Halves { first: num(first)? as i64, a: num(a)?, b: num(b)? },
                "all" | "" => Counted::All,
                other => bail!("rules file: unknown counted rule {other:?}"),
            },
            best_car_only: f[best_car] == "true",
            scale: f[scale].split(';').filter(|s| !s.is_empty()).map(|s| s.parse()).collect::<Result<_, _>>()?,
            shared_best_finish: f[shared] == "best_finish",
            excluded_circuits: f[excluded].split(';').filter(|s| !s.is_empty()).map(String::from).collect(),
            line: line.to_string(),
        };
        let key = (f[season].parse().context("rules file: season")?, Championship::parse(f[champ])?);
        if out.insert(key, rule).is_some() {
            bail!("rules file: two rows for {} {}", key.0, key.1.as_str());
        }
    }
    Ok(out)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Penalty {
    pub season: i64,
    pub championship: Championship,
    pub id: String,
    /// `exclude` and `deduct`: applied in the standings after this round and every
    /// later one. `void_round`: this round's points do not count. `new_entry`: from this
    /// round on, the results of `id` belong to a new entry (`new_id`, `new_name`) that
    /// starts from zero.
    pub from_round: i64,
    pub action: String,
    #[serde(default)]
    pub points_removed: bool,
    #[serde(default)]
    pub points: f64,
    #[serde(default)]
    pub new_id: Option<String>,
    #[serde(default)]
    pub new_name: Option<String>,
    pub note: String,
    #[serde(default)]
    pub sources: Vec<String>,
}

pub fn penalties() -> Result<Vec<Penalty>> {
    let p: Vec<Penalty> = serde_json::from_str(PENALTIES).context("championship-penalties.json")?;
    for x in &p {
        if !["exclude", "deduct", "void_round", "new_entry"].contains(&x.action.as_str()) {
            bail!("championship-penalties.json: unknown action {:?}", x.action);
        }
        if x.action == "new_entry" && (x.new_id.is_none() || x.new_name.is_none()) {
            bail!("championship-penalties.json: new_entry for {} needs new_id and new_name", x.id);
        }
    }
    Ok(p)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Difference {
    pub id: String,
    pub ours: f64,
    pub results_source: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Note {
    pub season: i64,
    pub championship: Championship,
    pub note: String,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default)]
    pub differences: Vec<Difference>,
    /// Positions that differ with equal points (`ours`/`results_source` are positions).
    #[serde(default)]
    pub position_differences: Vec<Difference>,
}

pub fn notes() -> Result<Vec<Note>> {
    serde_json::from_str(NOTES).context("standings-notes.json")
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub points: f64,
    pub gross: f64,
    pub wins: i32,
    pub position: Option<i32>,
    pub position_text: String,
    /// Count of finishes in each position (1st, 2nd, ...), for ties.
    countback: Vec<i32>,
}

#[cfg(test)]
impl Entry {
    pub fn test(id: &str, name: &str, points: f64) -> Self {
        Entry { id: id.into(), name: name.into(), points, gross: points, wins: 0, position: None, position_text: String::new(), countback: vec![] }
    }
}

fn finish(row: &Row) -> Option<usize> {
    row[POSITION_TEXT].as_deref().and_then(|s| s.parse().ok()).filter(|&p: &usize| p >= 1)
}

fn points(row: &Row) -> f64 {
    row[POINTS].as_deref().and_then(|s| s.parse().ok()).map(exact).unwrap_or(0.0)
}

/// Shared points (1950-57 shared drives, the 1954 British fastest lap shared by seven
/// drivers) are stored rounded to two decimals; recover the exact fraction (1/3, 1/7, ...).
fn exact(x: f64) -> f64 {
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

fn best(mut v: Vec<f64>, k: usize) -> f64 {
    v.sort_by(|x, y| y.total_cmp(x));
    v.into_iter().take(k).sum()
}

fn counted_total(scores: &BTreeMap<i64, f64>, counted: &Counted) -> f64 {
    match counted {
        Counted::All => best(scores.values().copied().collect(), usize::MAX),
        Counted::Best(n) => best(scores.values().copied().collect(), *n),
        Counted::Halves { first, a, b } => {
            best(scores.range(..=*first).map(|(_, v)| *v).collect(), *a)
                + best(scores.range(first + 1..).map(|(_, v)| *v).collect(), *b)
        }
    }
}

/// One championship's table after `round` of `season`, from the Grand Prix and sprint
/// rows of the season's rounds up to it.
pub fn table(
    championship: Championship,
    season: i64,
    round: i64,
    races: &[(i64, &Vec<Row>)],
    sprints: &[(i64, &Vec<Row>)],
    rule: Option<&Rule>,
    penalties: &[Penalty],
) -> Vec<Entry> {
    let default = Rule::all();
    let rule = rule.unwrap_or(&default);
    let new_entries: Vec<&Penalty> = penalties
        .iter()
        .filter(|p| p.season == season && p.championship == championship && p.action == "new_entry")
        .collect();
    // the entry a row of round `rd` belongs to
    let key = |r: &Row, rd: i64| -> Option<String> {
        let id = match championship {
            Championship::Drivers => r[DRIVER].clone(),
            Championship::Constructors => r[CONSTRUCTOR].clone(),
        }?;
        Some(
            new_entries
                .iter()
                .find(|p| p.id == id && rd >= p.from_round)
                .and_then(|p| p.new_id.clone())
                .unwrap_or(id),
        )
    };
    let name = |id: &str, r: &Row| -> String {
        if let Some(p) = new_entries.iter().find(|p| p.new_id.as_deref() == Some(id)) {
            return p.new_name.clone().unwrap_or_default();
        }
        match championship {
            Championship::Drivers => {
                format!("{} {}", r[GIVEN].as_deref().unwrap_or(""), r[FAMILY].as_deref().unwrap_or("")).trim().to_string()
            }
            Championship::Constructors => r[CONSTRUCTOR_NAME].clone().unwrap_or_default(),
        }
    };
    let mut entries: BTreeMap<String, Entry> = BTreeMap::new();
    let mut add = |id: &str, r: &Row| -> () {
        entries.entry(id.to_string()).or_insert_with(|| Entry {
            id: id.to_string(),
            name: name(id, r),
            points: 0.0,
            gross: 0.0,
            wins: 0,
            position: None,
            position_text: String::new(),
            countback: vec![],
        });
    };
    let mut scores: BTreeMap<String, BTreeMap<i64, f64>> = BTreeMap::new();
    let mut finishes: Vec<(String, usize)> = vec![];
    let mut winners: Vec<String> = vec![];
    for &(rd, rows) in races.iter().filter(|(rd, _)| *rd <= round) {
        if rows.first().and_then(|r| r[CIRCUIT].as_deref()).is_some_and(|c| rule.excluded_circuits.iter().any(|x| x == c)) {
            continue;
        }
        let mut at: HashMap<usize, usize> = HashMap::new();
        for r in rows.iter() {
            if let Some(p) = finish(r) {
                *at.entry(p).or_default() += 1;
            }
        }
        let mut cars: BTreeMap<String, Vec<f64>> = BTreeMap::new();
        for r in rows.iter() {
            let Some(id) = key(r, rd) else { continue };
            add(&id, r);
            let pos = finish(r);
            if let Some(p) = pos {
                finishes.push((id.clone(), p));
            }
            let p = if rule.scale.is_empty() {
                points(r)
            } else {
                match pos {
                    Some(p) if at[&p] == 1 => rule.scale.get(p - 1).copied().unwrap_or(0.0),
                    _ => 0.0,
                }
            };
            cars.entry(id).or_default().push(p);
        }
        // a constructor wins a round once, however many cars it ran
        let won: BTreeSet<String> = rows.iter().filter(|r| finish(r) == Some(1)).filter_map(|r| key(r, rd)).collect();
        winners.extend(won);
        let max_only = rule.best_car_only || rule.shared_best_finish;
        for (id, v) in cars {
            let s = if max_only { v.iter().copied().fold(0.0, f64::max) } else { v.iter().sum() };
            *scores.entry(id).or_default().entry(rd).or_default() += s;
        }
    }
    for &(rd, rows) in sprints.iter().filter(|(rd, _)| *rd <= round) {
        for r in rows.iter() {
            let Some(id) = key(r, rd) else { continue };
            add(&id, r);
            *scores.entry(id).or_default().entry(rd).or_default() += points(r);
        }
    }
    for (id, p) in finishes {
        let e = entries.get_mut(&id).expect("entry");
        if e.countback.len() < p {
            e.countback.resize(p, 0);
        }
        e.countback[p - 1] += 1;
    }
    for id in winners {
        entries.get_mut(&id).expect("entry").wins += 1;
    }
    let applies = |p: &&Penalty| p.season == season && p.championship == championship && p.from_round <= round;
    for p in penalties.iter().filter(applies).filter(|p| p.action == "void_round") {
        if let Some(s) = scores.get_mut(&p.id) {
            s.remove(&p.from_round);
        }
    }
    for e in entries.values_mut() {
        let s = scores.get(&e.id).cloned().unwrap_or_default();
        e.gross = s.values().sum();
        e.points = counted_total(&s, &rule.counted);
    }
    let mut excluded = Vec::new();
    for p in penalties.iter().filter(applies) {
        let Some(e) = entries.get_mut(&p.id) else { continue };
        match p.action.as_str() {
            "deduct" => e.points -= p.points,
            "exclude" => {
                if p.points_removed {
                    e.points = 0.0;
                }
                excluded.push(p.id.clone());
            }
            _ => {}
        }
    }
    let mut ranked: Vec<Entry> = entries.values().filter(|e| !excluded.contains(&e.id)).cloned().collect();
    ranked.sort_by(|x, y| {
        if (x.points - y.points).abs() > EPS {
            return y.points.total_cmp(&x.points);
        }
        for i in 0..x.countback.len().max(y.countback.len()) {
            let (a, b) = (x.countback.get(i).copied().unwrap_or(0), y.countback.get(i).copied().unwrap_or(0));
            if a != b {
                return b.cmp(&a);
            }
        }
        x.id.cmp(&y.id)
    });
    let mut out: Vec<Entry> = Vec::with_capacity(entries.len());
    for (i, mut e) in ranked.into_iter().enumerate() {
        let tied = out.last().filter(|p| (p.points - e.points).abs() <= EPS && p.countback == e.countback).and_then(|p| p.position);
        e.position = Some(tied.unwrap_or(i as i32 + 1));
        e.position_text = e.position.unwrap().to_string();
        out.push(e);
    }
    for id in excluded {
        let mut e = entries[&id].clone();
        e.position_text = "EX".into();
        out.push(e);
    }
    out
}

fn split(key: &str) -> Result<(i64, i64)> {
    let (s, r) = key.split_once('-').context("event key")?;
    Ok((s.parse()?, r.parse()?))
}

type BySeason = BTreeMap<i64, Vec<(i64, Vec<Row>)>>;

fn by_season(t: &EventTable, data: &DataVersions) -> Result<BySeason> {
    let mut out: BySeason = BTreeMap::new();
    for (key, rows) in t.events(data)? {
        let (s, r) = split(key)?;
        out.entry(s).or_default().push((r, rows.clone()));
    }
    Ok(out)
}

/// Race and sprint rows of every season, by round, with each event's version.
pub struct Seasons {
    pub races: BySeason,
    pub sprints: BySeason,
    /// (season, round, input name, version) of every race and sprint event.
    versions: Vec<(i64, i64, String, String)>,
}

impl Seasons {
    pub fn load(data: &DataVersions) -> Result<Self> {
        let (race, sprint) = (EventTable::race(), EventTable::sprint());
        let mut versions = vec![];
        for t in [&race, &sprint] {
            for target in t.targets(data)? {
                let (s, r) = split(&target.scope_key)?;
                for (name, v) in target.inputs {
                    versions.push((s, r, name, v));
                }
            }
        }
        Ok(Seasons { races: by_season(&race, data)?, sprints: by_season(&sprint, data)?, versions })
    }

    /// Versions of the season's race and sprint events up to `round`.
    pub fn event_versions(&self, season: i64, round: i64) -> Inputs {
        self.versions.iter().filter(|(se, r, _, _)| *se == season && *r <= round).map(|(_, _, n, v)| (n.clone(), v.clone())).collect()
    }

    pub fn tables(
        &self,
        season: i64,
        round: i64,
        rules: &HashMap<(i64, Championship), Rule>,
        penalties: &[Penalty],
    ) -> Vec<(Championship, Vec<Entry>)> {
        let none = Vec::new();
        let races: Vec<(i64, &Vec<Row>)> = self.races.get(&season).unwrap_or(&none).iter().map(|(r, v)| (*r, v)).collect();
        let sprints: Vec<(i64, &Vec<Row>)> = self.sprints.get(&season).unwrap_or(&none).iter().map(|(r, v)| (*r, v)).collect();
        Championship::of(season)
            .into_iter()
            .map(|c| (c, table(c, season, round, &races, &sprints, rules.get(&(season, c)), penalties)))
            .collect()
    }
}

/// Version of the rules and penalties that apply to a season.
pub fn season_config(season: i64, rules: &HashMap<(i64, Championship), Rule>, penalties: &[Penalty]) -> Result<String> {
    let mut parts: Vec<String> =
        Championship::of(season).iter().filter_map(|c| rules.get(&(season, *c)).map(|r| r.line.clone())).collect();
    for p in penalties.iter().filter(|p| p.season == season) {
        parts.push(serde_json::to_string(p)?);
    }
    Ok(sha256(parts.join("\n").as_bytes()))
}

pub struct Standings {
    seasons: OnceCell<Seasons>,
}

impl Standings {
    pub fn new() -> Self {
        Standings { seasons: OnceCell::new() }
    }

    fn seasons(&self, data: &DataVersions) -> Result<&Seasons> {
        if let Some(s) = self.seasons.get() {
            return Ok(s);
        }
        let s = Seasons::load(data)?;
        Ok(self.seasons.get_or_init(|| s))
    }
}

impl Default for Standings {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for Standings {
    fn kind(&self) -> &'static str {
        "standings.event"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let s = self.seasons(data)?;
        let (rules, penalties) = (rules()?, penalties()?);
        let mut out = vec![];
        for (&season, races) in &s.races {
            let config = season_config(season, &rules, &penalties)?;
            for &(round, _) in races {
                let key = event_key(season, round);
                if is_sealed(&key) {
                    continue;
                }
                let mut inputs: Inputs = s.event_versions(season, round);
                inputs.insert(format!("config/standings/{season}"), config.clone());
                out.push(Target { scope_key: key, as_of_event: String::new(), inputs });
            }
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let s = self.seasons(data)?;
        let (season, round) = split(&target.scope_key)?;
        let insert = tx.prepare(
            "insert into analysis.standings (output_id, event_key, season, round, championship, entity_id, entity_name,
                 position, position_text, points, gross_points, wins)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        )?;
        for (c, entries) in s.tables(season, round, &rules()?, &penalties()?) {
            for e in entries {
                tx.execute(
                    &insert,
                    &[
                        &output_id,
                        &target.scope_key,
                        &(season as i32),
                        &(round as i32),
                        &c.as_str(),
                        &e.id,
                        &e.name,
                        &e.position,
                        &e.position_text,
                        &e.points,
                        &e.gross,
                        &e.wins,
                    ],
                )?;
            }
        }
        Ok(())
    }
}

/// Per-season notes: how the season was scored, its penalties, and where our totals
/// differ from the results source's standings table (with the sources that confirm ours).
pub struct StandingsNotes {
    seasons: OnceCell<Vec<i64>>,
}

impl StandingsNotes {
    pub fn new() -> Self {
        StandingsNotes { seasons: OnceCell::new() }
    }
}

impl Default for StandingsNotes {
    fn default() -> Self {
        Self::new()
    }
}

impl Product for StandingsNotes {
    fn kind(&self) -> &'static str {
        "standings.notes"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        if self.seasons.get().is_none() {
            let s: Vec<i64> = by_season(&EventTable::race(), data)?.keys().copied().collect();
            let _ = self.seasons.set(s);
        }
        let (rules, penalties, notes) = (rules()?, penalties()?, notes()?);
        let mut out = vec![];
        for &season in self.seasons.get().expect("set above") {
            let n: Vec<String> =
                notes.iter().filter(|n| n.season == season).map(serde_json::to_string).collect::<Result<_, _>>()?;
            out.push(Target {
                scope_key: season.to_string(),
                as_of_event: String::new(),
                inputs: Inputs::from([
                    (format!("config/standings/{season}"), season_config(season, &rules, &penalties)?),
                    (format!("config/standings-notes/{season}"), sha256(n.join("\n").as_bytes())),
                ]),
            });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, _data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let (rules, penalties, notes) = (rules()?, penalties()?, notes()?);
        for c in Championship::of(season) {
            let rules_text = rules.get(&(season, c)).cloned().unwrap_or_else(Rule::all).describe();
            let pens: Vec<&Penalty> = penalties.iter().filter(|p| p.season == season && p.championship == c).collect();
            let note = notes.iter().find(|n| n.season == season && n.championship == c);
            tx.execute(
                "insert into analysis.standings_notes (output_id, season, championship, rules_text, note, sources, differences, penalties)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[
                    &output_id,
                    &(season as i32),
                    &c.as_str(),
                    &rules_text,
                    &note.map(|n| n.note.clone()),
                    &serde_json::to_value(note.map(|n| n.sources.clone()).unwrap_or_default())?,
                    &serde_json::to_value(note.map(|n| n.differences.clone()).unwrap_or_default())?,
                    &serde_json::to_value(&pens)?,
                ],
            )?;
        }
        Ok(())
    }
}

/// Compare every season's final table with the results source's own standings table.
/// Returns one line per difference; a points difference recorded in the notes is marked
/// as documented. Passes when every points difference is documented, every documented
/// difference is found, and no driver or constructor is missing.
pub fn check(data: &DataVersions) -> Result<(Vec<String>, bool)> {
    let s = Seasons::load(data)?;
    let (rules, penalties, notes) = (rules()?, penalties()?, notes()?);
    let mut lines = vec![];
    let mut ok = true;
    let mut found: Vec<(i64, Championship, String)> = vec![];
    for (c, file, id_col) in [
        (Championship::Drivers, "driver_standings", "Driver_driverId"),
        (Championship::Constructors, "constructor_standings", "Constructor_constructorId"),
    ] {
        let t = Table::read(&data.root().join(format!("external/jolpica/tables/{file}.parquet")))?;
        let (season, round, id, pts, pos) =
            (t.i64s("season")?, t.i64s("round")?, t.strings(id_col)?, t.strings("points")?, t.strings("positionText")?);
        let mut official: BTreeMap<i64, (i64, Vec<(String, f64, String)>)> = BTreeMap::new();
        for i in 0..t.len() {
            let (Some(se), Some(r), Some(x)) = (season[i], round[i], id[i].clone()) else { continue };
            if is_sealed(&event_key(se, r)) {
                continue;
            }
            let e = official.entry(se).or_insert((r, vec![]));
            if r > e.0 {
                *e = (r, vec![]);
            }
            if r == e.0 {
                let p = pts[i].as_deref().and_then(|v| v.parse().ok()).unwrap_or(0.0);
                e.1.push((x, p, pos[i].clone().unwrap_or_default()));
            }
        }
        for (se, (r, rows)) in official {
            let ours: HashMap<String, Entry> = s
                .tables(se, r, &rules, &penalties)
                .into_iter()
                .find(|(cc, _)| *cc == c)
                .map(|(_, v)| v.into_iter().map(|e| (e.id.clone(), e)).collect())
                .unwrap_or_default();
            let mut pos_diff = vec![];
            for (x, p, pt) in &rows {
                let Some(e) = ours.get(x) else {
                    lines.push(format!("{se} {} {x}: in the source's table, not in ours", c.as_str()));
                    ok = false;
                    continue;
                };
                if (e.points - p).abs() > 0.0051 * 7.0 {
                    let documented = notes.iter().any(|n| {
                        n.season == se
                            && n.championship == c
                            && n.differences
                                .iter()
                                .any(|d| d.id == *x && (d.ours - e.points).abs() < 1e-3 && (d.results_source - p).abs() < 1e-3)
                    });
                    ok &= documented;
                    found.push((se, c, x.clone()));
                    let tag = if documented { " (documented)" } else { "" };
                    lines.push(format!("{se} {} {x}: ours {:.4}, source {p}{tag}", c.as_str(), e.points));
                } else if pt.parse::<i32>().is_ok() && e.position_text != *pt {
                    // a full tie (equal points and countback) is shown as a shared position
                    let shared = ours.values().filter(|o| o.position == e.position).count() > 1;
                    let documented = notes.iter().any(|n| {
                        n.season == se && n.championship == c && n.position_differences.iter().any(|d| d.id == *x)
                    });
                    if !shared && !documented {
                        ok = false;
                    }
                    let tag = if shared { " (shared)" } else if documented { " (documented)" } else { "" };
                    pos_diff.push(format!("{x} {}/{pt}{tag}", e.position_text));
                }
            }
            let extra = ours.len().saturating_sub(rows.len());
            if !pos_diff.is_empty() || extra > 0 {
                lines.push(format!(
                    "{se} {}: positions differ with equal points: [{}]; {extra} entries only in ours",
                    c.as_str(),
                    pos_diff.join(", ")
                ));
            }
        }
    }
    for n in &notes {
        for d in &n.differences {
            if !found.contains(&(n.season, n.championship, d.id.clone())) {
                lines.push(format!("{} {} {}: documented difference not found", n.season, n.championship.as_str(), d.id));
                ok = false;
            }
        }
    }
    Ok((lines, ok))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(driver: &str, constructor: &str, pos: &str, pts: &str) -> Row {
        let mut r: Row = vec![None; 24];
        r[CIRCUIT] = Some("track".into());
        r[DRIVER] = Some(driver.into());
        r[CONSTRUCTOR] = Some(constructor.into());
        r[POSITION_TEXT] = Some(pos.into());
        r[POINTS] = Some(pts.into());
        r
    }

    #[test]
    fn every_rule_row_parses_and_rules_stay_in_their_seasons() {
        let r = rules().unwrap();
        assert_eq!(r.len(), 62);
        assert!(r.keys().all(|(s, _)| (1950..=1990).contains(s)));
        assert!(!r.contains_key(&(1979, Championship::Constructors)), "best car only ended after 1978");
        assert!(!r.contains_key(&(1991, Championship::Drivers)), "every result counts from 1991");
        assert!(r.iter().filter(|(_, x)| x.best_car_only).all(|((s, c), _)| *c == Championship::Constructors && *s <= 1978));
        assert!(r.iter().filter(|(_, x)| !x.scale.is_empty()).all(|((s, _), _)| (1958..=1961).contains(s)));
        assert_eq!(r[&(1967, Championship::Drivers)].counted, Counted::Halves { first: 6, a: 5, b: 4 });
        assert_eq!(r.values().filter(|x| x.shared_best_finish).count(), 1);
        penalties().unwrap();
        notes().unwrap();
    }

    #[test]
    fn rounded_shares_become_exact_fractions() {
        assert_eq!(exact(1.33), 4.0 / 3.0);
        assert_eq!(exact(0.14), 1.0 / 7.0);
        assert_eq!(exact(2.5), 2.5);
        assert_eq!(exact(4.0), 4.0);
    }

    #[test]
    fn best_of_each_half() {
        let s: BTreeMap<i64, f64> = [(1, 9.0), (2, 6.0), (3, 1.0), (4, 2.0), (5, 9.0), (6, 4.0)].into();
        assert_eq!(counted_total(&s, &Counted::Halves { first: 3, a: 2, b: 1 }), 24.0);
        assert_eq!(counted_total(&s, &Counted::Best(3)), 24.0);
        assert_eq!(counted_total(&s, &Counted::All), 31.0);
    }

    #[test]
    fn best_car_only_and_constructor_scale() {
        let r1 = vec![row("a", "x", "1", "9"), row("b", "x", "2", "6"), row("c", "y", "3", "4"), row("d", "y", "3", "0")];
        let races = vec![(1, &r1)];
        let mut rule = Rule::all();
        rule.best_car_only = true;
        let t = table(Championship::Constructors, 1970, 1, &races, &[], Some(&rule), &[]);
        assert_eq!((t[0].id.as_str(), t[0].points, t[0].wins), ("x", 9.0, 1));
        rule.scale = vec![8.0, 6.0, 4.0];
        let t = table(Championship::Constructors, 1958, 1, &races, &[], Some(&rule), &[]);
        assert_eq!(t[0].points, 8.0);
        assert_eq!(t[1].points, 0.0, "a shared car does not score");
    }

    #[test]
    fn penalties_apply_from_their_round() {
        let r1 = vec![row("a", "x", "1", "25"), row("b", "y", "2", "18")];
        let races = vec![(1, &r1), (2, &r1)];
        let pen = |action: &str| Penalty {
            season: 2020,
            championship: Championship::Constructors,
            id: "x".into(),
            from_round: 2,
            action: action.into(),
            points_removed: true,
            points: 15.0,
            new_id: None,
            new_name: None,
            note: String::new(),
            sources: vec![],
        };
        let t = table(Championship::Constructors, 2020, 1, &races, &[], None, &[pen("exclude")]);
        assert_eq!(t[0].points, 25.0);
        let t = table(Championship::Constructors, 2020, 2, &races, &[], None, &[pen("exclude")]);
        assert_eq!((t[0].id.as_str(), t[1].position_text.as_str(), t[1].points), ("y", "EX", 0.0));
        let t = table(Championship::Constructors, 2020, 2, &races, &[], None, &[pen("deduct")]);
        assert_eq!((t[0].id.as_str(), t[1].id.as_str(), t[1].points), ("y", "x", 35.0));
        let t = table(Championship::Constructors, 2020, 2, &races, &[], None, &[pen("void_round")]);
        assert_eq!((t[0].id.as_str(), t[0].points, t[1].points), ("y", 36.0, 25.0));
    }

    #[test]
    fn a_new_entry_takes_the_results_from_its_round_and_starts_from_zero() {
        let r1 = vec![row("a", "x", "1", "25"), row("b", "y", "2", "18")];
        let races = vec![(1, &r1), (2, &r1), (3, &r1)];
        let mut split = Penalty {
            season: 2020,
            championship: Championship::Constructors,
            id: "x".into(),
            from_round: 2,
            action: "new_entry".into(),
            points_removed: false,
            points: 0.0,
            new_id: Some("x2".into()),
            new_name: Some("X Two".into()),
            note: String::new(),
            sources: vec![],
        };
        let t = table(Championship::Constructors, 2020, 1, &races, &[], None, std::slice::from_ref(&split));
        assert_eq!(t.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["x", "y"]);
        let t = table(Championship::Constructors, 2020, 3, &races, &[], None, std::slice::from_ref(&split));
        let x2 = t.iter().find(|e| e.id == "x2").unwrap();
        assert_eq!((x2.name.as_str(), x2.points, x2.wins), ("X Two", 50.0, 2));
        assert_eq!(t.iter().find(|e| e.id == "x").unwrap().points, 25.0);
        // drivers are untouched
        split.championship = Championship::Drivers;
        let t = table(Championship::Drivers, 2020, 3, &races, &[], None, std::slice::from_ref(&split));
        assert_eq!(t.iter().find(|e| e.id == "a").unwrap().points, 75.0);
    }

    #[test]
    fn force_india_2018_follows_the_official_classification() {
        let archive = crate::archive::Archive::locate(None).unwrap();
        let data = DataVersions::load(&archive).unwrap();
        let s = Seasons::load(&data).unwrap();
        let (rules, penalties) = (rules().unwrap(), penalties().unwrap());
        let get = |round: i64, c: Championship| -> Vec<Entry> {
            s.tables(2018, round, &rules, &penalties).into_iter().find(|(cc, _)| *cc == c).unwrap().1
        };
        let after12 = get(12, Championship::Constructors);
        let fi = after12.iter().find(|e| e.id == "force_india").unwrap();
        assert_eq!((fi.points, fi.position_text.as_str()), (59.0, "6"));
        assert!(after12.iter().all(|e| e.id != "racing_point_force_india"));
        let end = get(21, Championship::Constructors);
        let rpfi = end.iter().find(|e| e.id == "racing_point_force_india").unwrap();
        assert_eq!((rpfi.name.as_str(), rpfi.points, rpfi.position_text.as_str()), ("Racing Point Force India", 52.0, "7"));
        let fi = end.iter().find(|e| e.id == "force_india").unwrap();
        assert_eq!((fi.points, fi.gross, fi.position_text.as_str()), (0.0, 59.0, "EX"));
        let drivers = get(21, Championship::Drivers);
        assert_eq!(drivers.iter().find(|e| e.id == "perez").unwrap().points, 62.0);
        assert_eq!(drivers.iter().find(|e| e.id == "ocon").unwrap().points, 49.0);
    }

    #[test]
    fn sprint_points_count_and_ties_share_nothing_without_countback() {
        let r1 = vec![row("a", "x", "1", "25"), row("b", "y", "2", "18")];
        let s1 = vec![row("b", "y", "1", "8"), row("a", "x", "3", "6")];
        let t = table(Championship::Drivers, 2024, 1, &[(1, &r1)], &[(1, &s1)], None, &[]);
        assert_eq!((t[0].points, t[1].points), (31.0, 26.0));
    }
}
