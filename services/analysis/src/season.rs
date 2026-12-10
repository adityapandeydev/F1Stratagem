//! A team race pace recipe run on every race of a season, summarised per team.
//!
//! Every race keeps its own measurement. The season summary gives, per team, the
//! mean and the median of its per-race gaps, in percent and in seconds, both as
//! measured (the season's best car is above zero when it was not the quickest in
//! every race) and rebased so the best car is zero. It is given twice: over every
//! race that counts, and over the common races where every team was measured, so
//! teams missing difficult races are not flattered.

use std::collections::{BTreeMap, BTreeSet};

use anyhow::Result;
use serde::Serialize;

use crate::archive::Archive;
use crate::pace::{self, RacePace, Recipe};

/// Teams entered under two names in one season that are the same team: their races are
/// summarised as one team in that season's tables (`season,team,shown_as,note`).
pub const TEAM_MERGES: &str = include_str!("../../../packages/f1data/src/f1data/config/season-team-merges.csv");

fn merges(season: i64) -> impl Iterator<Item = (&'static str, &'static str, &'static str)> {
    TEAM_MERGES.lines().skip(1).filter_map(move |line| {
        let mut f = line.trim_end_matches('\r').splitn(4, ',');
        let (y, team, shown) = (f.next()?, f.next()?, f.next()?);
        (y.parse::<i64>().ok()? == season).then_some((line.trim_end_matches('\r'), team, shown))
    })
}

/// The name a team's races are summarised under in a season's tables.
pub fn season_team(season: i64, team: &str) -> String {
    merges(season).find(|(_, t, _)| *t == team).map_or_else(|| team.to_string(), |(_, _, shown)| shown.to_string())
}

/// Version of a season's merge rows (independent of line endings).
pub fn merges_version(season: i64) -> String {
    let rows: Vec<&str> = merges(season).map(|(line, _, _)| line).collect();
    crate::pipeline::fingerprint::sha256(rows.join("\n").as_bytes())
}

/// A counted race's team gaps (percent, seconds) under the season's team names; when two
/// entries of one race share a name, the quicker counts, as for a team's two cars.
fn race_teams(season: i64, race: &RaceEntry) -> BTreeMap<String, (f64, f64)> {
    let mut out: BTreeMap<String, (f64, f64)> = BTreeMap::new();
    for t in &race.pace.as_ref().expect("counted races are measured").teams {
        let e = out.entry(season_team(season, &t.team)).or_insert((t.gap_pct, t.gap_s));
        if t.gap_s < e.1 {
            *e = (t.gap_pct, t.gap_s);
        }
    }
    out
}

/// One race of the season and whether it counts.
#[derive(Debug, Clone, Serialize)]
pub struct RaceEntry {
    pub event_key: String,
    pub session_id: String,
    pub counted: bool,
    /// Why the race does not count.
    pub reason: Option<String>,
    pub pace: Option<RacePace>,
}

/// Mean and median of a team's per-race gaps, as measured and rebased so the best
/// team in the table is zero.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Summary {
    pub mean: f64,
    pub median: f64,
    pub mean_rebased: f64,
    pub median_rebased: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeasonTeam {
    pub team: String,
    /// Races of the table this team was measured in.
    pub races_measured: usize,
    pub pct: Summary,
    pub s: Summary,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeasonTable {
    /// Event keys of the races in this table.
    pub races: Vec<String>,
    /// Lowest mean percentage gap first.
    pub teams: Vec<SeasonTeam>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeasonPace {
    pub season: i64,
    /// Percentiles of the stint resamples behind each race's intervals.
    pub interval: [f64; 2],
    /// Every race that counts; a team's figures use the races it was measured in.
    pub all_races: SeasonTable,
    /// Only races where every team of the season was measured.
    pub common_races: SeasonTable,
    pub races: Vec<RaceEntry>,
}

/// `history`: historical tyre wear for races that cannot measure their own (the adopted
/// method; `None` for comparisons with other recipes).
pub fn season_pace(
    archive: &Archive,
    season: i64,
    recipe: &Recipe,
    resamples: usize,
    history: Option<&crate::tyre_history::WearHistory>,
) -> Result<SeasonPace> {
    let mut races = Vec::new();
    for event_key in archive.season_events(season)? {
        if crate::pipeline::is_sealed(&event_key) {
            continue;
        }
        let Some(race) = archive.session_of_type(&event_key, "R")? else { continue };
        let laps = archive.laps(&race.session_id)?;
        let (pace, _) = crate::tyre_history::race_pace(&laps, recipe, resamples, pace::seed_for(&race.session_id), &event_key, history);
        races.push(race_entry(event_key, race.session_id, pace));
    }
    Ok(summarise(season, races))
}

/// Why a measured race does not count in a season, if it does not.
pub fn not_counted(pace: Option<&RacePace>) -> Option<String> {
    match pace {
        None => Some("no laps could be measured".to_string()),
        Some(p) if !p.tyre_corrected && p.historical_wear.is_none() => {
            Some("cars could only be compared without the tyre-wear term".to_string())
        }
        Some(p) if 2 * p.teams.len() < p.teams_in_race => Some("fewer than half of the teams measured".to_string()),
        Some(_) => None,
    }
}

/// One race of a season with whether it counts.
pub fn race_entry(event_key: String, session_id: String, pace: Option<RacePace>) -> RaceEntry {
    let reason = not_counted(pace.as_ref());
    RaceEntry { event_key, session_id, counted: reason.is_none(), reason, pace }
}

/// The season tables over the given races (in round order).
pub fn summarise(season: i64, races: Vec<RaceEntry>) -> SeasonPace {
    let counted: Vec<&RaceEntry> = races.iter().filter(|r| r.counted).collect();
    let season_teams: BTreeSet<String> = counted.iter().flat_map(|r| race_teams(season, r).into_keys()).collect();
    let common: Vec<&RaceEntry> = counted
        .iter()
        .copied()
        .filter(|r| {
            let measured: BTreeSet<String> = race_teams(season, r).into_keys().collect();
            season_teams.is_subset(&measured)
        })
        .collect();
    let (all_races, common_races) = (table(season, &counted), table(season, &common));
    SeasonPace { season, interval: [pace::INTERVAL.0, pace::INTERVAL.1], all_races, common_races, races }
}

fn table(season: i64, races: &[&RaceEntry]) -> SeasonTable {
    let mut pct: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut secs: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for race in races {
        for (team, (gap_pct, gap_s)) in race_teams(season, race) {
            pct.entry(team.clone()).or_default().push(gap_pct);
            secs.entry(team).or_default().push(gap_s);
        }
    }
    let stats = |values: &[f64]| {
        let mean = values.iter().sum::<f64>() / values.len() as f64;
        (mean, pace::median(&mut values.to_vec()))
    };
    let raw: Vec<(String, usize, (f64, f64), (f64, f64))> =
        pct.iter().map(|(team, p)| (team.clone(), p.len(), stats(p), stats(&secs[team]))).collect();
    let min = |f: &dyn Fn(&(String, usize, (f64, f64), (f64, f64))) -> f64| raw.iter().map(f).fold(f64::INFINITY, f64::min);
    let (pm, pmed, sm, smed) = (min(&|r| r.2 .0), min(&|r| r.2 .1), min(&|r| r.3 .0), min(&|r| r.3 .1));
    let mut teams: Vec<SeasonTeam> = raw
        .into_iter()
        .map(|(team, n, (p_mean, p_med), (s_mean, s_med))| SeasonTeam {
            team,
            races_measured: n,
            pct: Summary { mean: p_mean, median: p_med, mean_rebased: p_mean - pm, median_rebased: p_med - pmed },
            s: Summary { mean: s_mean, median: s_med, mean_rebased: s_mean - sm, median_rebased: s_med - smed },
        })
        .collect();
    teams.sort_by(|a, b| a.pct.mean.total_cmp(&b.pct.mean));
    SeasonTable { races: races.iter().map(|r| r.event_key.clone()).collect(), teams }
}
