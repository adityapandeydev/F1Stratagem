use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};

use analysis::archive::Archive;
use analysis::calibrate;
use analysis::car_pace;
use analysis::pace::{self, Agg, Compounds, LapTrend, RacePace, Recipe};
use analysis::season::{self, SeasonTable};

#[derive(Parser)]
#[command(name = "analysis", about = "F1Stratagem analysis service")]
struct Cli {
    /// Archive root (default: F1_DATA_ROOT, else the repository's data/).
    #[arg(long, global = true)]
    data_root: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Rank team-pace recipes by their agreement with reference tables
    /// (one or more events; recipes are ranked by mean error over all of them).
    Calibrate {
        /// Event key, e.g. 2024-20 (repeat for several events).
        #[arg(long, required = true)]
        event: Vec<String>,
        /// CSV of team,gap for each event, in the same order.
        #[arg(long, required = true)]
        reference: Vec<PathBuf>,
        /// Recipes to list.
        #[arg(long, default_value_t = 25)]
        top: usize,
        /// Recipes to show team by team.
        #[arg(long, default_value_t = 1)]
        detail: usize,
        /// Drivers with fewer kept race laps are left out.
        #[arg(long, default_value_t = 5)]
        min_laps: usize,
        /// Only recipes whose name contains this text.
        #[arg(long)]
        filter: Option<String>,
    },
    /// Team race pace of one race: teams and drivers with intervals and evidence.
    Race {
        /// Event key, e.g. 2024-20.
        #[arg(long)]
        event: String,
        #[command(flatten)]
        recipe: RecipeArgs,
        /// Stint resamples for the intervals (0 = none).
        #[arg(long, default_value_t = 200)]
        resamples: usize,
        /// Also write the full result as JSON to this file.
        #[arg(long)]
        json: Option<PathBuf>,
    },
    /// Team race pace of every race of a season, with the season summaries.
    Season {
        #[arg(long)]
        season: i64,
        #[command(flatten)]
        recipe: RecipeArgs,
        /// Stint resamples per race for the intervals (0 = none).
        #[arg(long, default_value_t = 100)]
        resamples: usize,
        /// Also write the full result as JSON to this file.
        #[arg(long)]
        json: Option<PathBuf>,
    },
    /// Car-only race pace of every race of a season: driver skills removed.
    CarSeason {
        #[arg(long)]
        season: i64,
        /// Also write the full result as JSON to this file.
        #[arg(long)]
        json: Option<PathBuf>,
        /// Also print the internal driver skill table (not published).
        #[arg(long)]
        show_skills: bool,
    },
    /// Qualifying teammate gaps 1996 on, every segment's condition and every driver's time with its validity, written in
    /// the canonical comparison format (sorted, 6 decimals, empty nulls) to a folder.
    TeammatesQualifying {
        #[arg(long)]
        out: PathBuf,
    },
    /// Race teammate gaps 1996-2017 (times-only method) with every race's stop laps, neutral laps and kept laps, written to
    /// a folder for checks.
    TeammatesHistory {
        #[arg(long)]
        out: PathBuf,
    },
    /// Race and qualifying skills (means, variances, covariance of the drivers' terms) for every event of a reference folder,
    /// written beside it for the parity check.
    SkillsCheck {
        #[arg(long)]
        reference: PathBuf,
        #[arg(long)]
        out: PathBuf,
    },
    /// Print the shared standard normals of a key (hex floats), for the cross-language check.
    NormalsSample {
        #[arg(long)]
        key: String,
        #[arg(long)]
        n: usize,
    },
    /// Record a sweep of the source data (after re-downloading and correcting) covering the season's events through
    /// --through: summer -> those events become swept, year_end -> final. Then copies the database to the cloud (status only:
    /// nothing is recomputed).
    RecordSweep {
        #[arg(long, value_parser = ["summer", "year_end"])]
        kind: String,
        #[arg(long)]
        season: i32,
        /// Last event the sweep covered (event key of the season, e.g. 2026-24).
        #[arg(long)]
        through: String,
        #[arg(long, default_value = "")]
        note: String,
        #[arg(long)]
        no_cloud_sync: bool,
    },
    /// Today's data-derived calibration values (shortest exact form), to propose a new pinned calibration version.
    CalibrationValues,
    /// The published measurement tables of every season of the current outputs, for the parity check.
    TablesCheck {
        #[arg(long)]
        out: PathBuf,
    },
    /// Combined weekend indexes of every weekend of the current outputs (car-only qualifying retrospective), for the parity check.
    CombinedCheck {
        #[arg(long)]
        out: PathBuf,
    },
    /// Car-only qualifying pace of every session of the current outputs (retrospective era statistics), for the parity check.
    CarQualiCheck {
        #[arg(long)]
        out: PathBuf,
    },
    /// Team qualifying pace of every season of the current teammate qualifying outputs, for the parity check.
    TeamQualiCheck {
        #[arg(long)]
        out: PathBuf,
    },
    /// Car-only race pace (driver skills removed) of every race of the current outputs, for the parity check.
    CarRaceCheck {
        #[arg(long)]
        out: PathBuf,
    },
    /// Car-only race pace of one race: driver skills removed.
    CarRace {
        /// Event key, e.g. 2024-20.
        #[arg(long)]
        event: String,
    },
    /// Car performance envelope of every qualifying and sprint qualifying session of
    /// the seasons: bins per driver-session and status per session (parquet).
    Envelope {
        #[arg(long, required = true)]
        season: Vec<i64>,
        /// Directory for bins_<season>.parquet and sessions_<season>.parquet.
        #[arg(long)]
        out: PathBuf,
    },
    /// Create or update the output database schema (Postgres at DATABASE_URL).
    DbMigrate,
    /// The output database: applied migrations and counts.
    DbStatus,
    /// Compute every output whose inputs or algorithm changed since it was last made.
    Generate {
        /// Only list what would be computed, and why.
        #[arg(long)]
        preview: bool,
        /// Only output kinds whose name starts with this (repeatable: several kinds in one run).
        #[arg(long)]
        kind: Vec<String>,
        /// Do not copy the database to the cloud after publishing (scratch and test runs).
        #[arg(long)]
        no_cloud_sync: bool,
    },
    /// Copy the whole output database to the cloud database (NEON_DATABASE_URL) now.
    DbSyncCloud,
    /// Compare every season's final standings with the results source's own table.
    StandingsCheck,
    /// Validate envelope tables: the coverage gate and the teammate-transfer check.
    EnvelopeValidate {
        /// Directory holding bins_*.parquet and sessions_*.parquet.
        #[arg(long)]
        bins: PathBuf,
        /// Write the full result as JSON to this file.
        #[arg(long)]
        json: PathBuf,
    },
}

/// Every season driver skills for `season` come from.
fn window_runs(archive: &Archive, season: i64) -> Result<std::collections::BTreeMap<i64, Vec<car_pace::RaceRun>>> {
    let mut runs = std::collections::BTreeMap::new();
    for s in car_pace::FIRST_SEASON..=season {
        runs.insert(s, car_pace::season_runs(archive, s)?);
    }
    Ok(runs)
}

/// The standard recipe, with optional changes to one of its parts for comparisons.
#[derive(clap::Args)]
struct RecipeArgs {
    /// all (dry, intermediate, wet), slick or inter (intermediate and wet)
    #[arg(long)]
    compounds: Option<String>,
    /// Leave out laps this close or closer to the car ahead at any timing line
    /// (seconds; 0 keeps all laps).
    #[arg(long)]
    min_gap: Option<f64>,
    /// Leave out laps this many or fewer after a neutralisation.
    #[arg(long)]
    skip_after_neutral: Option<u32>,
    /// Tyre-age slope per team.
    #[arg(long)]
    team_wear: bool,
    /// linear, lapxcomp, perlap or timeblocks
    #[arg(long)]
    trend: Option<String>,
    /// Residual trim in robust standard deviations (0 = no trim).
    #[arg(long)]
    trim: Option<f64>,
    /// Gap to the car ahead as a term.
    #[arg(long)]
    traffic_term: bool,
    /// best, mean or lapbest
    #[arg(long)]
    agg: Option<String>,
}

impl RecipeArgs {
    /// No part of the standard recipe changed: the adopted method, with historical tyre wear.
    fn is_standard(&self) -> bool {
        self.compounds.is_none()
            && self.min_gap.is_none()
            && self.skip_after_neutral.is_none()
            && !self.team_wear
            && self.trend.is_none()
            && self.trim.is_none()
            && !self.traffic_term
            && self.agg.is_none()
    }

    /// Historical tyre wear for the adopted method; none for comparison recipes.
    fn history(&self, archive: &Archive) -> Result<Option<analysis::tyre_history::WearHistory>> {
        Ok(if self.is_standard() { Some(analysis::tyre_history::WearHistory::build(archive, &Recipe::standard())?) } else { None })
    }

    fn recipe(&self) -> Result<Recipe> {
        let mut r = Recipe::standard();
        if let Some(c) = &self.compounds {
            r.filter.compounds = match c.as_str() {
                "all" => Compounds::All,
                "slick" => Compounds::Slicks,
                "inter" => Compounds::Inters,
                other => anyhow::bail!("unknown compounds {other}"),
            };
        }
        if let Some(g) = self.min_gap {
            r.filter.min_gap_s = (g > 0.0).then_some(g);
        }
        if let Some(n) = self.skip_after_neutral {
            r.filter.skip_after_neutral = n;
        }
        if let Some(t) = &self.trend {
            r.model.lap_trend = match t.as_str() {
                "linear" => LapTrend::Linear,
                "lapxcomp" => LapTrend::LinearPerCompound,
                "perlap" => LapTrend::PerLap,
                "timeblocks" => LapTrend::TimeBlocks,
                other => anyhow::bail!("unknown trend {other}"),
            };
        }
        if let Some(k) = self.trim {
            r.model.trim_sigma = (k > 0.0).then_some(k);
        }
        r.model.team_wear |= self.team_wear;
        r.model.traffic_term |= self.traffic_term;
        if let Some(a) = &self.agg {
            r.agg = match a.as_str() {
                "best" => Agg::Best,
                "mean" => Agg::Mean,
                "lapbest" => Agg::LapBest,
                other => anyhow::bail!("unknown agg {other}"),
            };
        }
        Ok(r)
    }
}

fn write_json<T: serde::Serialize>(path: &PathBuf, value: &T) -> Result<()> {
    std::fs::write(path, serde_json::to_vec_pretty(value)?)?;
    Ok(())
}

fn interval(i: Option<[f64; 2]>) -> String {
    i.map_or("-".to_string(), |[lo, hi]| format!("{lo:.3}..{hi:.3}"))
}

fn print_race(p: &RacePace) {
    println!(
        "tyre-corrected {}  base lap {:.3} s  laps: {} candidates, {} unknown traffic, {} kept  resamples {} ({} used)",
        p.tyre_corrected,
        p.base_lap_s,
        p.laps.candidates,
        p.laps.unknown_traffic,
        p.laps.kept,
        p.resamples,
        p.resamples_used
    );
    for w in p.historical_wear.iter().flatten() {
        let source = match (&w.from_event, &w.related_to) {
            (Some(e), _) => format!("from {e}"),
            (None, Some(o)) => format!("related to {} (typical difference over {}+ earlier races)", o.join(", "), w.related_races.unwrap_or(0)),
            _ => String::new(),
        };
        println!("historical tyre wear: {} = {} {source}: {:.4} s per lap of tyre age", w.compound, w.spec, w.rate);
    }
    println!("{:<18} {:<5} {:>8} {:>15} {:>8} {:>15} {:>7}", "team", "drv", "gap %", "80% %", "gap s", "80% s", "P(best)");
    for t in &p.teams {
        println!(
            "{:<18} {:<5} {:>8.3} {:>15} {:>8.3} {:>15} {:>7}",
            t.team,
            t.driver,
            t.gap_pct,
            interval(t.interval_pct),
            t.gap_s,
            interval(t.interval_s),
            t.p_quickest.map_or("-".to_string(), |p| format!("{:.0}%", p * 100.0))
        );
    }
    println!("{:<5} {:<18} {:>8} {:>15} {:>5} {:>6} {:>7}", "drv", "team", "gap %", "80% %", "laps", "stints", "overlap");
    for d in &p.drivers {
        println!(
            "{:<5} {:<18} {:>8.3} {:>15} {:>5} {:>6} {:>7}",
            d.driver,
            d.team,
            d.gap_pct,
            interval(d.interval_pct),
            d.laps,
            d.stints,
            d.overlap_laps
        );
    }
}

fn print_table(title: &str, t: &SeasonTable) {
    println!("\n{title}: {} races", t.races.len());
    println!(
        "{:<18} {:>3} {:>8} {:>8} {:>8} {:>8} {:>8} {:>8} {:>8} {:>8}",
        "team", "n", "mean%", "med%", "mean%0", "med%0", "mean s", "med s", "mean s0", "med s0"
    );
    for team in &t.teams {
        let (p, s) = (&team.pct, &team.s);
        println!(
            "{:<18} {:>3} {:>8.3} {:>8.3} {:>8.3} {:>8.3} {:>8.3} {:>8.3} {:>8.3} {:>8.3}",
            team.team,
            team.races_measured,
            p.mean,
            p.median,
            p.mean_rebased,
            p.median_rebased,
            s.mean,
            s.median,
            s.mean_rebased,
            s.median_rebased
        );
    }
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let archive = Archive::locate(cli.data_root.as_deref())?;
    match cli.command {
        Command::Calibrate { event, reference, top, detail, min_laps, filter } => {
            anyhow::ensure!(event.len() == reference.len(), "one --reference per --event");
            let mut per_event = Vec::new();
            for (e, r) in event.iter().zip(&reference) {
                let table = calibrate::read_reference(r)?;
                let candidates = calibrate::candidates(&archive, e, min_laps)?;
                per_event.push((e.clone(), table, candidates));
            }
            // Recipe names are the same for every event; keep those complete everywhere.
            let names: Vec<String> = per_event[0].2.iter().map(|c| c.name.clone()).collect();
            let mut rows = Vec::new();
            for (i, name) in names.iter().enumerate() {
                if filter.as_deref().is_some_and(|f| !name.contains(f)) {
                    continue;
                }
                let scores: Vec<_> =
                    per_event.iter().map(|(_, table, cands)| calibrate::score(&cands[i], table)).collect();
                if scores.iter().any(|s| s.missing > 0) {
                    continue;
                }
                let mean = scores.iter().map(|s| s.mae).sum::<f64>() / scores.len() as f64;
                rows.push((i, mean, scores));
            }
            rows.sort_by(|a, b| a.1.total_cmp(&b.1));
            println!("{} recipes complete for every event", rows.len());
            print!("{:>4} {:>7}", "rank", "meanMAE");
            for e in &event {
                print!(" {:>9} {:>6} {:>6}", format!("{e} MAE"), "rho", "scale");
            }
            println!("  recipe");
            for (rank, (i, mean, scores)) in rows.iter().take(top).enumerate() {
                print!("{:>4} {:>7.3}", rank + 1, mean);
                for s in scores {
                    print!(" {:>9.3} {:>6.3} {:>6.3}", s.mae, s.spearman, s.scale);
                }
                println!("  {}", names[*i]);
            }
            for (i, _, _) in rows.iter().take(detail) {
                for (e, table, cands) in &per_event {
                    let unit = if table.unit == calibrate::Unit::Seconds { "s" } else { "%" };
                    println!("\n{e}  {}  (gaps in {unit})", names[*i]);
                    println!("{:<18} {:>8} {:>8} {:>8}", "team", "ours", "theirs", "diff");
                    let gaps = cands[*i].gaps(table.unit);
                    let mut teams: Vec<_> = table.gaps.iter().collect();
                    teams.sort_by(|a, b| a.1.total_cmp(b.1));
                    for (team, theirs) in teams {
                        let ours = gaps[team];
                        println!("{:<18} {:>8.3} {:>8.3} {:>+8.3}", team, ours, theirs, ours - theirs);
                    }
                }
            }
        }
        Command::Race { event, recipe: args, resamples, json } => {
            let recipe = args.recipe()?;
            let Some(race) = archive.session_of_type(&event, "R")? else {
                anyhow::bail!("{event} has no archived race")
            };
            let laps = archive.laps(&race.session_id)?;
            let history = args.history(&archive)?;
            let seed = pace::seed_for(&race.session_id);
            let (p, why) = analysis::tyre_history::race_pace(&laps, &recipe, resamples, seed, &event, history.as_ref());
            if let Some(why) = why {
                println!("no historical tyre wear: {why}");
            }
            match p {
                Some(p) => {
                    print_race(&p);
                    if let Some(path) = json {
                        write_json(&path, &p)?;
                    }
                }
                None => println!("no laps could be measured"),
            }
        }
        Command::Season { season, recipe: args, resamples, json } => {
            let recipe = args.recipe()?;
            let history = args.history(&archive)?;
            let s = season::season_pace(&archive, season, &recipe, resamples, history.as_ref())?;
            let teams: Vec<String> = s.all_races.teams.iter().map(|t| t.team.clone()).collect();
            print!("{:<18}", "race gap %");
            for r in &s.races {
                print!(" {:>6}", r.event_key.rsplit('-').next().unwrap_or(""));
            }
            println!();
            for team in &teams {
                print!("{team:<18}");
                for r in &s.races {
                    let g = r.pace.as_ref().filter(|_| r.counted).and_then(|p| p.teams.iter().find(|t| &season::season_team(season, &t.team) == team));
                    match g {
                        Some(t) => print!(" {:>6.2}", t.gap_pct),
                        None => print!(" {:>6}", "-"),
                    }
                }
                println!();
            }
            for r in s.races.iter().filter(|r| !r.counted) {
                println!("not counted {}: {}", r.event_key, r.reason.as_deref().unwrap_or(""));
            }
            print_table("All counted races", &s.all_races);
            print_table("Common races only", &s.common_races);
            if let Some(path) = json {
                write_json(&path, &s)?;
            }
        }
        Command::CarSeason { season, json, show_skills } => {
            let runs = window_runs(&archive, season)?;
            let s = car_pace::car_season(season, &runs);
            println!("car-only race pace {season}: each race measured with earlier races only (skills from {}-{}, Grands Prix and sprints), shrunk skills, skill drift {} %/season, established = {}+ teammate races", s.window[0], s.window[1], s.skill_drift, s.min_teammate_races);
            let teams: Vec<String> = s.all_races.teams.iter().map(|t| t.team.clone()).collect();
            print!("{:<18}", "race gap %");
            for r in &s.races {
                print!(" {:>6}", r.event_key.rsplit('-').next().unwrap_or(""));
            }
            println!();
            for team in &teams {
                print!("{team:<18}");
                for r in &s.races {
                    let run = r.runs.iter().find(|c| Some(c.condition) == r.headline).filter(|_| r.counted);
                    match run.and_then(|c| c.teams.iter().find(|t| &t.team == team)) {
                        Some(t) => print!(" {:>6}", format!("{:.2}{}", t.gap_pct, if t.note.is_some() { "*" } else { "" })),
                        None => print!(" {:>6}", "-"),
                    }
                }
                println!();
            }
            println!("* rookie in the car: measured from the established teammate only");
            for r in &s.races {
                if let Some(reason) = &r.reason {
                    println!("not counted {}: {reason}", r.event_key);
                }
                for c in &r.runs {
                    if !c.not_measured.is_empty() {
                        println!("{} {:?}: no established driver for {}", r.event_key, c.condition, c.not_measured.join(", "));
                    }
                }
            }
            print_table("All counted races", &s.all_races);
            print_table("Common races only", &s.common_races);
            if show_skills {
                let (drift, rows) = car_pace::skills_table(season, &runs);
                println!();
                println!(
                    "INTERNAL driver race-pace skill, end of {season} (% vs the season's average driver; negative = faster); skill drift {drift} %/season"
                );
                println!("{:<5} {:>8} {:>8} {:>7} {:>7} {:>8} {:>6}", "drv", "measured", "shrunk", "kept", "80% +-", "wet adj", "races");
                for r in rows {
                    let wet = r.wet_adjustment.map_or("-".to_string(), |w| format!("{w:.3}"));
                    println!(
                        "{:<5} {:>8.3} {:>8.3} {:>6.0}% {:>7.3} {wet:>8} {:>6}",
                        r.driver,
                        r.raw,
                        r.shrunk,
                        r.factor * 100.0,
                        r.range80,
                        r.teammate_races
                    );
                }
            }
            if let Some(path) = json {
                write_json(&path, &s)?;
            }
        }
        Command::DbMigrate => {
            let mut client = analysis::store::connect()?;
            let applied = analysis::store::migrate(&mut client)?;
            if applied.is_empty() {
                println!("schema up to date");
            }
            for name in applied {
                println!("applied {name}");
            }
        }
        Command::DbStatus => {
            let mut client = analysis::store::connect()?;
            let s = analysis::store::status(&mut client)?;
            println!("database {}", s.database);
            for (name, _) in &s.migrations {
                println!("migration {name}");
            }
            println!("outputs {}, cards {}, jobs {}", s.outputs, s.cards, s.jobs);
        }
        Command::Generate { preview, kind, no_cloud_sync } => {
            use analysis::pipeline::{self, Status};
            let mut client = analysis::store::connect()?;
            if !preview {
                // held from before the data versions are read until the job has published
                pipeline::run::lock(&mut client)?;
                let abandoned = pipeline::run::reconcile_abandoned(&mut client)?;
                if abandoned > 0 {
                    println!("marked {abandoned} abandoned job(s) failed and deleted their unpublished outputs");
                }
            }
            let data = pipeline::DataVersions::load(&archive)?;
            let current = pipeline::plan::current_outputs(&mut client)?;
            let products: Vec<_> = pipeline::products()
                .into_iter()
                .filter(|p| kind.is_empty() || kind.iter().any(|k| p.kind().starts_with(k.as_str())))
                .collect();
            let mut by_season: std::collections::BTreeMap<i64, (usize, usize)> = Default::default();
            for s in data.sessions.values() {
                let e = by_season.entry(s.season).or_default();
                e.0 += 1;
                e.1 += data.session_versions.contains_key(&s.session_id) as usize;
            }
            println!("archive: {} sessions (sealed rounds excluded), {} with a data version", data.sessions.len(), data.session_versions.len());
            for (season, (n, v)) in &by_season {
                println!("  {season}: {n} sessions, {v} versioned");
            }
            let items = pipeline::plan(&products, &data, &current)?;
            println!("output kinds: {}", products.len());
            let mut summary: std::collections::BTreeMap<(&str, &str), [usize; 4]> = Default::default();
            for i in &items {
                let slot = match i.status {
                    Status::New => 0,
                    Status::Changed => 1,
                    Status::UpToDate => 2,
                    Status::Removed => 3,
                };
                summary.entry((i.stage, i.kind)).or_default()[slot] += 1;
            }
            for ((stage, kind), [new, changed, same, removed]) in &summary {
                println!("  {stage:<11} {kind:<32} new {new:>5}  changed {changed:>5}  up to date {same:>5}  removed {removed:>4}");
            }
            let todo = items.iter().filter(|i| i.status != Status::UpToDate).count();
            println!("to compute: {todo}");
            if !preview && todo > 0 {
                let args = serde_json::json!({"kind": kind});
                let mut last = std::time::Instant::now();
                let report = pipeline::run::run(&mut client, &products, &data, &items, args, &mut |done, total| {
                    if done == total || last.elapsed().as_secs() >= 5 {
                        println!("  computed {done} of {total}");
                        last = std::time::Instant::now();
                    }
                })?;
                println!(
                    "job {}: computed {}, removed {}, up to date {}; published",
                    report.job_id, report.computed, report.removed, report.up_to_date
                );
                // every finalised run of the main database is copied to the cloud database (owner 2026-12-05)
                if !no_cloud_sync {
                    match analysis::cloud::sync(&mut client) {
                        Ok(Some(secs)) => println!("cloud copy updated ({secs:.0} s)"),
                        Ok(None) => println!("cloud copy: NEON_DATABASE_URL not set, skipped"),
                        Err(e) => eprintln!("WARNING: cloud copy NOT updated: {e:#}"),
                    }
                }
            }
        }
        Command::DbSyncCloud => {
            let mut client = analysis::store::connect()?;
            match analysis::cloud::sync(&mut client)? {
                Some(secs) => println!("cloud copy updated ({secs:.0} s)"),
                None => println!("NEON_DATABASE_URL is not set"),
            }
        }
        Command::StandingsCheck => {
            let data = analysis::pipeline::DataVersions::load(&archive)?;
            let (lines, ok) = analysis::history::standings::check(&data)?;
            analysis::history::groups::GroupStandings::new().check_coverage(&data)?;
            println!("engines: every car of every event has an engine");
            for l in &lines {
                println!("{l}");
            }
            if !ok {
                anyhow::bail!("standings check failed: differences above are not documented");
            }
            println!("PASS: every difference is documented");
        }
        Command::Envelope { season, out } => {
            for s in season {
                let (sessions, measured, rows) = analysis::envelope::extract_season(&archive, s, &out)?;
                println!("{s} {sessions} sessions, {measured} measured, {rows} rows");
            }
        }
        Command::EnvelopeValidate { bins, json } => {
            use analysis::envelope::{extract, validate};
            let rows = validate::load_bins(&bins)?;
            let sessions = validate::load_sessions(&bins)?;
            let gate = validate::gate(&rows, &sessions, &extract::entrants(&archive)?);
            println!(
                "gate: {} of {} team-sessions covered, pass {}",
                gate["covered"], gate["denominator_team_sessions"], gate["pass"]
            );
            let check = validate::check1(&rows);
            for key in ["a_field", "b_control"] {
                let r = &check[key];
                println!(
                    "{key}: mean {:.4} [{:.3}, {:.3}] over {} weekends, {} of {} seasons better",
                    r["mean"].as_f64().unwrap_or(f64::NAN),
                    r["interval_90"][0].as_f64().unwrap_or(f64::NAN),
                    r["interval_90"][1].as_f64().unwrap_or(f64::NAN),
                    r["weekends"],
                    r["seasons_better"],
                    r["seasons_present"].as_array().map_or(0, |a| a.len())
                );
            }
            println!("verdict: {}", check["verdict"]);
            println!("structural checks: {}", check["smoke"]["pass"]);
            write_json(&json, &serde_json::json!({"gate": gate, "check1": check}))?;
        }
        Command::TeammatesQualifying { out } => {
            let o = analysis::teammates::qualifying::compute(&archive)?;
            analysis::teammates::qualifying::write_canonical(&o, &out)?;
            println!("{} gaps, {} segment conditions, {} driver times -> {}", o.gaps.len(), o.conditions.len(), o.valid.len(), out.display());
        }
        Command::TeammatesHistory { out } => {
            let (results, gaps) = analysis::teammates::race_history::compute(&archive)?;
            analysis::teammates::race_history::write_check(&results, &gaps, &out)?;
            println!("{} races, {} teammate gaps -> {}", results.len(), gaps.len(), out.display());
        }
        Command::SkillsCheck { reference, out } => {
            let mut client = analysis::store::connect()?;
            let (r, q) = analysis::skills::check::run(&archive, &mut client, &reference, &out)?;
            println!("{r} races, {q} qualifying sessions -> {}", out.display());
        }
        Command::NormalsSample { key, n } => {
            let mut g = analysis::normals::Normals::new(&key);
            for _ in 0..n {
                println!("{}", hexf(g.normal()));
            }
        }
        Command::RecordSweep { kind, season, through, note, no_cloud_sync } => {
            anyhow::ensure!(through.starts_with(&format!("{season}-")) && through.len() == 7, "--through must be an event key of {season} (e.g. {season}-24)");
            let mut client = analysis::store::connect()?;
            client.execute("insert into analysis.data_sweeps (kind, season, through_event, note) values ($1, $2, $3, $4)",
                           &[&kind, &season, &through, &note])?;
            println!("recorded {kind} sweep of {season} through {through}");
            if !no_cloud_sync {
                let t = std::time::Instant::now();
                if analysis::cloud::sync(&mut client)?.is_some() {
                    println!("cloud copy updated ({} s)", t.elapsed().as_secs());
                }
            }
        }
        Command::CalibrationValues => {
            let mut client = analysis::store::connect()?;
            let rows: Vec<analysis::skills::GapRow> = client
                .query(&format!("select {} from analysis.teammate_gaps_current where {} order by {}", analysis::skills::GAP_COLUMNS,
                                analysis::skills::GAP_FILTER, analysis::skills::GAP_ORDER), &[])?
                .iter()
                .map(analysis::skills::GapRow::from_row)
                .collect();
            println!("race-history variance median (modern Grand Prix rows through 2025): {:?}", analysis::skills::history_m2(&rows));
        }
        Command::TablesCheck { out } => {
            let mut client = analysis::store::connect()?;
            let n = analysis::tables::check(&archive, &mut client, &out)?;
            println!("{n} seasons -> {}", out.display());
        }
        Command::CombinedCheck { out } => {
            let mut client = analysis::store::connect()?;
            let n = analysis::combined::check(&archive, &mut client, &out)?;
            println!("{n} weekends -> {}", out.display());
        }
        Command::CarQualiCheck { out } => {
            let mut client = analysis::store::connect()?;
            let n = analysis::car_quali::check(&archive, &mut client, &out)?;
            println!("{n} sessions -> {}", out.display());
        }
        Command::TeamQualiCheck { out } => {
            let mut client = analysis::store::connect()?;
            let n = analysis::team_quali::check(&archive, &mut client, &out)?;
            println!("{n} seasons -> {}", out.display());
        }
        Command::CarRaceCheck { out } => {
            let mut client = analysis::store::connect()?;
            let n = analysis::car_race::check(&archive, &mut client, &out)?;
            println!("{n} races -> {}", out.display());
        }
        Command::CarRace { event } => {
            let season: i64 = event.split('-').next().unwrap_or("").parse()?;
            let runs = window_runs(&archive, season)?;
            let s = car_pace::car_season(season, &runs);
            let Some(race) = s.races.iter().find(|r| r.event_key == event) else {
                anyhow::bail!("{event} has no measured race")
            };
            for run in &race.runs {
                let headline = if Some(run.condition) == race.headline { " (headline)" } else { "" };
                println!("{event} {:?} laps{headline}", run.condition);
                println!("{:<18} {:>8} {:>8} {:>15}  drivers", "team", "gap %", "gap s", "80% %");
                for t in &run.teams {
                    println!(
                        "{:<18} {:>8.3} {:>8.3} {:>15}  {}{}",
                        t.team,
                        t.gap_pct,
                        t.gap_s,
                        interval(t.interval_pct),
                        t.drivers.join(", "),
                        if t.note.is_some() { "  *rookie: teammate only" } else { "" }
                    );
                }
                if !run.not_measured.is_empty() {
                    println!("no established driver: {}", run.not_measured.join(", "));
                }
            }
        }
    }
    Ok(())
}

/// A float as Python's float.hex() writes it.
fn hexf(v: f64) -> String {
    if v == 0.0 {
        return if v.is_sign_negative() { "-0x0.0p+0".into() } else { "0x0.0p+0".into() };
    }
    let bits = v.to_bits();
    let sign = if bits >> 63 == 1 { "-" } else { "" };
    let exp = ((bits >> 52) & 0x7ff) as i64;
    let mant = bits & ((1u64 << 52) - 1);
    let (lead, e) = if exp == 0 { (0, -1022) } else { (1, exp - 1023) };
    let mut m = format!("{mant:013x}");
    while m.len() > 1 && m.ends_with('0') {
        m.pop();
    }
    format!("{sign}0x{lead}.{m}p{}{}", if e >= 0 { "+" } else { "" }, e)
}
