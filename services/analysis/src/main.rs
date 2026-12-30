use std::path::PathBuf;

/// The system's allocator makes threads wait for each other when several of them ask for memory; this one does not.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};

use analysis::archive::Archive;
use analysis::pace::{self, RacePace, Recipe};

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
    /// Team race pace of one race: teams and drivers with intervals and evidence.
    Race {
        /// Event key, e.g. 2024-20.
        #[arg(long)]
        event: String,
        /// Stint resamples for the intervals (0 = none).
        #[arg(long, default_value_t = 200)]
        resamples: usize,
        /// Also write the full result as JSON to this file.
        #[arg(long)]
        json: Option<PathBuf>,
    },
    /// Record a sweep of the source data (after re-downloading and correcting) covering the season's events through
    /// --through: summer -> those events become swept, year_end -> final. Then copies the database to the cloud (status only:
    /// nothing is recomputed).
    RecordSweep {
        #[arg(long, value_parser = ["summer", "year_end"])]
        kind: String,
        #[arg(long)]
        season: i32,
        /// Last event the sweep covered (event key of the season, e.g. 2026-24). Default: what `f1data race sweep` last finished.
        #[arg(long)]
        through: Option<String>,
        #[arg(long, default_value = "")]
        note: String,
        #[arg(long)]
        no_cloud_sync: bool,
    },
    /// Today's data-derived calibration values (shortest exact form), to propose the settings to pin next.
    CalibrationValues {
        /// The qualifying noise for every season after the first (reproduces every pinned setting), not only the last two.
        #[arg(long)]
        all_seasons: bool,
    },
    /// Create or update the output database schema (Postgres at DATABASE_URL).
    DbMigrate,
    /// The output database: applied migrations and counts.
    DbStatus,
    /// Simulate a driver swap that is not part of the seasons' tables, for the site: another driver replaced, or a driver of another
    /// season. Without --car and --replacing: in every car, in the place of its lead driver.
    DriverSwap {
        #[arg(long)]
        season: i64,
        #[arg(long, requires = "replacing")]
        car: Option<String>,
        #[arg(long, requires = "car")]
        replacing: Option<String>,
        #[arg(long)]
        driver: String,
        /// The season the driver is as good as.
        #[arg(long)]
        from: i64,
    },
    /// Compute every output whose inputs changed since it was last made.
    Generate {
        /// Only list what would be computed, and why.
        #[arg(long)]
        preview: bool,
        /// Only output kinds whose name starts with this (repeatable: several kinds in one run).
        #[arg(long)]
        kind: Vec<String>,
        /// Compute everything again, also what has the same inputs: after a change of a method. Without --kind, so that what is
        /// built on it follows.
        #[arg(long)]
        again: bool,
        /// Do not copy the database to the cloud after publishing (scratch and test runs).
        #[arg(long)]
        no_cloud_sync: bool,
    },
    /// Copy the whole output database to the cloud database (NEON_DATABASE_URL) now.
    DbSyncCloud,
    /// Compare every season's final standings with the results source's own table.
    StandingsCheck,
    /// Compare every race and sprint result with a second source (F1DB).
    ResultsCheck,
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

fn main() -> Result<()> {
    let cli = Cli::parse();
    let archive = Archive::locate(cli.data_root.as_deref())?;
    match cli.command {
        Command::Race { event, resamples, json } => {
            let recipe = Recipe::race(event.get(..4).unwrap_or_default().parse()?);
            let Some(race) = archive.session_of_type(&event, "R")? else {
                anyhow::bail!("{event} has no archived race")
            };
            let laps = archive.laps(&race.session_id)?;
            let history = analysis::tyre_history::WearHistory::build(&archive, &Recipe::standard())?;
            let seed = pace::seed_for(&race.session_id);
            let (p, why) = analysis::tyre_history::race_pace(&laps, &recipe, resamples, seed, &event, Some(&history));
            if let Some(why) = why {
                println!("no historical tyre wear: {why}");
            }
            match p {
                Some(p) => {
                    print_race(&p);
                    if let Some(path) = json {
                        std::fs::write(path, serde_json::to_vec_pretty(&p)?)?;
                    }
                }
                None => println!("no laps could be measured"),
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
            println!("outputs {}, jobs {}", s.outputs, s.jobs);
        }
        Command::DriverSwap { season, car, replacing, driver, from } => {
            let ask = analysis::swap::job::Asked { season, car: car.as_deref(), replacing: replacing.as_deref(), driver: &driver, from };
            let made = analysis::swap::job::ask(&mut analysis::store::connect()?, archive.root(), &ask)?;
            println!("{made} swaps simulated");
        }
        Command::Generate { preview, kind, again, no_cloud_sync } => {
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
            let items = pipeline::plan(&products, &data, &current, again)?;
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
                // the simulations read what the others make and take longest: everything else is published before them
                let (simulated, measured): (Vec<_>, Vec<_>) = items.into_iter().partition(|i| i.kind == analysis::swap::job::KIND);
                for items in [measured, simulated].into_iter().filter(|part| part.iter().any(|i| i.status != Status::UpToDate)) {
                    let args = serde_json::json!({"kind": kind, "again": again});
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
                }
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
        Command::ResultsCheck => {
            let data = analysis::pipeline::DataVersions::load(&archive)?;
            let (lines, races, ok) = analysis::history::results_check::check(&data)?;
            for l in &lines {
                println!("{l}");
            }
            if !ok {
                anyhow::bail!("results check failed: the differences above are not settled");
            }
            println!("PASS: {races} races and sprints agree with the second source, or the difference is settled");
        }
        Command::RecordSweep { kind, season, through, note, no_cloud_sync } => {
            let through = match through {
                Some(t) => t,
                None => analysis::sweeps::finished(Archive::locate(cli.data_root.as_deref())?.root(), season)?,
            };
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
        Command::CalibrationValues { all_seasons } => {
            let mut client = analysis::store::connect()?;
            // the qualifying noise for the season after each of the last two seasons in the data (set at a season's end)
            let data = analysis::pipeline::DataVersions::load(&Archive::locate(cli.data_root.as_deref())?)?;
            let seasons = data.skills.seasons(&data)?;
            let last = *seasons.last().context("no measured speeds")?;
            let mut tx = client.transaction()?;
            for through in if all_seasons { analysis::level::speeds::LAP_TIMES..=last } else { last - 1..=last } {
                let n = analysis::calibration::qualifying(&data, &mut tx, through)?;
                println!("qualifying noise for {}: dry {:?} wet {:?}", through + 1, n.dry, n.wet);
            }
        }
    }
    Ok(())
}

