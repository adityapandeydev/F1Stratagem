//! Pre-launch research test 2 (docs/analysis-research/prelaunch-tests-2-3.md): old wet (1996-2017) race gaps in the race
//! skill. Kept to reproduce the test.
//! usage: cargo run --release --example wet_old_test [smoke|tune|judge <variant>]

use std::collections::{BTreeMap, BTreeSet, HashMap};

use analysis::archive::Archive;
use analysis::calibration;
use analysis::skills::{self, Experience, GapRow, Obs};

const RESETS: [i64; 5] = [2009, 2014, 2017, 2022, 2026];
const SCORE_EXTRA: f64 = 0.97 * 0.97;

#[derive(Clone)]
struct Row {
    g: GapRow,
    eligible: bool,
    condition: String,
}

#[derive(Clone, Copy, PartialEq)]
enum Use {
    Base,
    Wet(f64),
    WetUncertain(f64),
}

fn variant(name: &str) -> Use {
    match name {
        "base" => Use::Base,
        "W97" => Use::Wet(0.97 * 0.97),
        "W47" => Use::Wet(0.47 * 0.47),
        "WU97" => Use::WetUncertain(0.97 * 0.97),
        "HUGE" => Use::Wet(std::env::var("HUGE_VAR").ok().and_then(|v| v.parse().ok()).unwrap_or(1e6)),
        n => panic!("unknown variant {n}"),
    }
}

struct Scored {
    event: String,
    season: i64,
    old_wet: bool,
    modern_wet: bool,
    rookie: bool,
    veteran: bool,
    nll: f64,
    inside: bool,
    mean: f64,
}

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = args.first().map(String::as_str).unwrap_or("smoke");
    let archive = Archive::locate(None)?;
    let mut db = analysis::store::connect()?;
    let mut rows: Vec<Row> = vec![];
    for r in db.query(
        &format!(
            "select {}, g.skill_training_eligible, g.fit_condition from analysis.teammate_gaps g join analysis.outputs o on o.id = g.output_id
             where o.current and o.kind = 'teammates.unified' and g.available_utc is not null and g.session = 'race' order by {}",
            skills::GAP_COLUMNS, skills::GAP_ORDER
        ),
        &[],
    )? {
        let g = GapRow::from_row(&r);
        if analysis::pipeline::is_sealed(&g.event) {
            continue;
        }
        rows.push(Row { g, eligible: r.get(11), condition: r.get(12) });
    }
    let exp = Experience::from_pairs(
        db.query(
            &format!(
                "select e.event_key, e.driver_id from analysis.event_results e join analysis.outputs o on o.id = e.output_id
                 where o.current and o.kind = 'results.race' and e.session = 'race' and {}",
                skills::STARTED
            ),
            &[],
        )?
        .iter()
        .map(|r| (r.get(0), r.get(1))),
    );
    for r in rows.iter_mut() {
        r.g.exp_a = exp.bin(&r.g.driver_a, &r.g.event);
        r.g.exp_b = exp.bin(&r.g.driver_b, &r.g.event);
    }
    let weekend = skills::weekend_starts(&archive)?;
    let rs = calibration::RACE_SKILL[0].value;
    let m2 = calibration::RACE_HISTORY_M2[0].value;
    let base_var = rs.c * m2 + rs.tau * rs.tau + rs.history_extra_var;
    // production race observations: the training-eligible rows through the production function
    // (race-skill/v1: since v2 the old wet and undecided rows are eligible too, so they are left out here to keep the baseline)
    let eligible: Vec<GapRow> = rows.iter().filter(|r| r.eligible && (r.g.modern || r.condition == "dry")).map(|r| r.g.clone()).collect();
    let prod = skills::race_observations_with(&eligible, m2, &rs);
    let old_wet = |r: &Row| !r.g.modern && r.condition == "wet or mixed";
    let old_unc = |r: &Row| !r.g.modern && r.condition == "uncertain";
    let old_obs = |r: &Row, extra: f64| -> Obs {
        Obs { season: r.g.season, driver_a: r.g.driver_a.clone(), driver_b: r.g.driver_b.clone(), gap_pct: r.g.gap_pct, wet: std::env::var("SMOKE_DRY").is_err(),
              available_ns: r.g.available_ns, var: base_var - rs.history_extra_var + extra, exp_a: r.g.exp_a, exp_b: r.g.exp_b }
    };
    eprintln!("rows {}: production race obs {}, old wet {}, old uncertain {}", rows.len(), prod.len(),
              rows.iter().filter(|r| old_wet(r)).count(), rows.iter().filter(|r| old_unc(r)).count());
    // training set of a variant
    let training = |u: Use| -> Vec<Obs> {
        let mut v = prod.clone();
        match u {
            Use::Base => {}
            Use::Wet(x) => v.extend(rows.iter().filter(|r| old_wet(r)).map(|r| old_obs(r, x))),
            Use::WetUncertain(x) => v.extend(rows.iter().filter(|r| old_wet(r) || old_unc(r)).map(|r| old_obs(r, x))),
        }
        v
    };
    // targets per event: the production observations of the event and the event's old wet rows (scored at SCORE_EXTRA)
    let mut targets: BTreeMap<String, Vec<(Obs, bool)>> = BTreeMap::new();
    for o in &prod {
        let ev = eligible.iter().find(|g| g.available_ns == o.available_ns && g.driver_a == o.driver_a && g.driver_b == o.driver_b).map(|g| g.event.clone());
        if let Some(ev) = ev {
            targets.entry(ev).or_default().push((o.clone(), false));
        }
    }
    for r in rows.iter().filter(|r| old_wet(r)) {
        targets.entry(r.g.event.clone()).or_default().push((old_obs(r, SCORE_EXTRA), true));
    }
    let score = |u: Use, from: &str, to: &str| -> Vec<Scored> {
        let train = training(u);
        let evs: Vec<(&String, &Vec<(Obs, bool)>)> = targets.iter().filter(|(e, _)| e.as_str() >= from && e.as_str() < to).collect();
        let threads = 8;
        std::thread::scope(|s| {
            let hs: Vec<_> = (0..threads).map(|t| {
                let (evs, train, weekend, exp) = (&evs, &train, &weekend, &exp);
                s.spawn(move || {
                    let mut out = vec![];
                    for (ev, tg) in evs.iter().skip(t).step_by(threads) {
                        let Some(&cutoff) = weekend.get(*ev) else { continue };
                        // the training rows before the weekend plus this event's targets (after the cutoff: not fitted)
                        let mut obs: Vec<Obs> = train.iter().filter(|o| o.available_ns < cutoff).cloned().collect();
                        let at0 = obs.len();
                        obs.extend(tg.iter().map(|(o, _)| o.clone()));
                        let at: Vec<usize> = (at0..obs.len()).collect();
                        let pred = skills::predict_gaps(&obs, cutoff, &at, &rs).expect("fit");
                        for (k, (o, ow)) in tg.iter().enumerate() {
                            let (m, v) = pred[k];
                            let var = v + o.var;
                            let r = o.gap_pct - m;
                            let starts = |d: &str| exp.starts(d, ev);
                            out.push(Scored {
                                event: (*ev).clone(),
                                season: o.season,
                                old_wet: *ow,
                                modern_wet: !*ow && o.wet,
                                rookie: starts(&o.driver_a) < 20 || starts(&o.driver_b) < 20,
                                veteran: starts(&o.driver_a) >= 60 && starts(&o.driver_b) >= 60,
                                nll: 0.5 * (2.0 * std::f64::consts::PI * var).ln() + r * r / (2.0 * var),
                                inside: r.abs() <= skills::Z80 * var.sqrt(),
                                mean: m,
                            });
                        }
                    }
                    out
                })
            }).collect();
            let mut all: Vec<Scored> = hs.into_iter().flat_map(|h| h.join().unwrap()).collect();
            all.sort_by(|a, b| a.event.cmp(&b.event));
            all
        })
    };
    let report = |label: &str, base: &[Scored], var: &[Scored]| {
        let groups: [(&str, Box<dyn Fn(&Scored) -> bool>); 8] = [
            ("all", Box::new(|_| true)),
            ("dry", Box::new(|s: &Scored| !s.old_wet && !s.modern_wet)),
            ("wet (old + modern)", Box::new(|s: &Scored| s.old_wet || s.modern_wet)),
            ("old wet targets", Box::new(|s: &Scored| s.old_wet)),
            ("modern wet (2018+)", Box::new(|s: &Scored| s.modern_wet)),
            ("resets", Box::new(|s: &Scored| RESETS.contains(&s.season))),
            ("rookies (<20 starts)", Box::new(|s: &Scored| s.rookie)),
            ("veterans (60+)", Box::new(|s: &Scored| s.veteran)),
        ];
        println!("  {label} (variant - baseline, mean NLL per gap, 95 % CI over events):");
        // pair base and variant by (event, index within event): both scored the same targets in the same order per event
        let key = |s: &[Scored]| -> BTreeMap<String, Vec<usize>> {
            let mut m: BTreeMap<String, Vec<usize>> = BTreeMap::new();
            for (i, x) in s.iter().enumerate() {
                m.entry(x.event.clone()).or_default().push(i);
            }
            m
        };
        let (kb, kv) = (key(base), key(var));
        for (g, f) in &groups {
            let mut per_event: Vec<(f64, f64)> = vec![];
            let (mut n, mut sb, mut sv, mut cb, mut cv) = (0usize, 0.0, 0.0, 0usize, 0usize);
            for (ev, ib) in &kb {
                let Some(iv) = kv.get(ev) else { continue };
                assert_eq!(ib.len(), iv.len(), "{ev}: target counts differ");
                let (mut eb, mut evv) = (0.0, 0.0);
                for (&a, &b) in ib.iter().zip(iv) {
                    let (x, y) = (&base[a], &var[b]);
                    assert_eq!((x.old_wet, x.modern_wet, x.rookie), (y.old_wet, y.modern_wet, y.rookie));
                    if !f(x) {
                        continue;
                    }
                    n += 1;
                    eb += x.nll;
                    evv += y.nll;
                    cb += x.inside as usize;
                    cv += y.inside as usize;
                }
                if eb != 0.0 || evv != 0.0 {
                    per_event.push((evv, eb));
                }
                sb += eb;
                sv += evv;
            }
            if n == 0 {
                println!("    {g:<22} n     0");
                continue;
            }
            let mut seed = 99u64;
            let mut d = vec![];
            for _ in 0..2000 {
                let (mut a, mut b) = (0.0, 0.0);
                for _ in 0..per_event.len() {
                    seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                    let i = (seed >> 33) as usize % per_event.len();
                    a += per_event[i].0;
                    b += per_event[i].1;
                }
                d.push((a - b) / n as f64);
            }
            d.sort_by(|a, b| a.total_cmp(b));
            let nf = n as f64;
            println!("    {g:<22} n {n:>5}  baseline {:.4}  diff {:+.4} [{:+.4}, {:+.4}]  cover {:.1} -> {:.1} %",
                     sb / nf, (sv - sb) / nf, d[50], d[1949], 100.0 * cb as f64 / nf, 100.0 * cv as f64 / nf);
        }
    };
    match mode {
        "smoke" => {
            // 1) the harness baseline is production's training set
            let again = skills::race_observations_with(&eligible, m2, &rs);
            assert_eq!(again.len(), prod.len());
            println!("smoke: production race observations {} (the harness baseline uses exactly these)", prod.len());
            // 2) old rows at a huge variance reproduce the baseline on 2024
            let (b, h) = (score(Use::Base, "2024", "2025"), score(variant("HUGE"), "2024", "2025"));
            let worst = b.iter().zip(&h).map(|(x, y)| (x.mean - y.mean).abs()).fold(0.0, f64::max);
            println!("smoke: 2024 targets {}, largest |prediction difference| with old rows at variance 1e6: {worst:.2e}", b.len());
            anyhow::ensure!(worst < 1e-6, "smoke failed");
            // 3) a short real run, 2005
            let (b, v) = (score(Use::Base, "2005", "2006"), score(variant("W97"), "2005", "2006"));
            report("smoke 2005, W97", &b, &v);
        }
        "tune" => {
            let b = score(Use::Base, "2000", "2013");
            for name in ["W97", "W47", "WU97"] {
                let v = score(variant(name), "2000", "2013");
                report(&format!("tuning 2000-2012, {name}"), &b, &v);
            }
        }
        "judge" => {
            let name = args.get(1).expect("judge <variant>");
            let b = score(Use::Base, "2013", "2027");
            let v = score(variant(name), "2013", "2027");
            report(&format!("judge 2013-2026, {name}"), &b, &v);
        }
        m => anyhow::bail!("unknown mode {m}"),
    }
    let _ = BTreeSet::<u8>::new();
    let _: HashMap<u8, u8> = HashMap::new();
    Ok(())
}
