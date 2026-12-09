//! Pre-launch research test 3 (docs/analysis-research/prelaunch-tests-2-3.md): driver-graph extras. Kept to reproduce
//! the test.
//! usage: graph_test [smoke | chain | newteam | wet-tune | wet-judge <theta>]

use std::collections::{BTreeMap, HashMap, HashSet};

use analysis::archive::Archive;
use analysis::calibration;
use analysis::skills::{self, Experience, GapRow, Obs, Settings, Want};

struct Row {
    g: GapRow,
    team: String,
}

struct Scored {
    event: String,
    wet: bool,
    rookie: bool,
    newteam: bool,
    nll: f64,
    inside: bool,
    sd: f64,
}

fn quali_settings(event: &str) -> Settings {
    calibration::QUALI_SKILL.iter().filter(|v| v.effective_from <= event).last().unwrap().value
}

fn nll(gap: f64, m: f64, var: f64) -> (f64, bool) {
    let r = gap - m;
    (0.5 * (2.0 * std::f64::consts::PI * var).ln() + r * r / (2.0 * var), r.abs() <= skills::Z80 * var.sqrt())
}

fn boot(per_event: &[(f64, f64)], n: usize) -> (f64, f64) {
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
    (d[50], d[1949])
}

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = args.first().map(String::as_str).unwrap_or("smoke");
    let archive = Archive::locate(None)?;
    let mut db = analysis::store::connect()?;
    let mut rows: Vec<Row> = vec![];
    for r in db.query(
        &format!(
            "select {}, coalesce(g.team_id, '') from analysis.teammate_gaps g join analysis.outputs o on o.id = g.output_id
             where o.current and o.kind = 'teammates.unified' and {} order by {}",
            skills::GAP_COLUMNS, skills::GAP_FILTER, skills::GAP_ORDER
        ),
        &[],
    )? {
        let g = GapRow::from_row(&r);
        if !analysis::pipeline::is_sealed(&g.event) {
            rows.push(Row { g, team: r.get(11) });
        }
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
    let race_rows: Vec<&Row> = rows.iter().filter(|r| r.g.session == "race").collect();
    let race_g: Vec<GapRow> = race_rows.iter().map(|r| r.g.clone()).collect();
    let race_obs = skills::race_observations_with(&race_g, m2, &rs);
    anyhow::ensure!(race_obs.len() == race_rows.len(), "race rows and observations out of step");
    let quali_g: Vec<GapRow> = rows.iter().filter(|r| r.g.session.starts_with("qualifying")).map(|r| r.g.clone()).collect();
    eprintln!("race obs {}, qualifying rows {}", race_obs.len(), quali_g.len());
    // first season of a driver with a team (driver, team) -> season; a driver's first season overall
    let mut first_with: HashMap<(String, String), i64> = HashMap::new();
    for r in &race_rows {
        for d in [&r.g.driver_a, &r.g.driver_b] {
            let e = first_with.entry((d.clone(), r.team.clone())).or_insert(r.g.season);
            *e = (*e).min(r.g.season);
        }
    }
    let mut first_any: HashMap<String, i64> = HashMap::new();
    for ((d, _), y) in &first_with {
        let e = first_any.entry(d.clone()).or_insert(*y);
        *e = (*e).min(*y);
    }
    let newteam = |r: &Row| -> bool {
        [&r.g.driver_a, &r.g.driver_b].iter().any(|d| {
            first_with[&((*d).clone(), r.team.clone())] == r.g.season && first_any[*d] < r.g.season
        })
    };
    // events of the race rows, in order
    let mut by_event: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, r) in race_rows.iter().enumerate() {
        by_event.entry(r.g.event.clone()).or_default().push(i);
    }
    // the production judge on race gaps, with the wet transfer theta (0 = production)
    let judge = |theta: f64, from: &str, to: &str| -> Vec<Scored> {
        let evs: Vec<(&String, &Vec<usize>)> = by_event.iter().filter(|(e, _)| e.as_str() >= from && e.as_str() < to).collect();
        let threads = 8;
        let mut all: Vec<Scored> = std::thread::scope(|s| {
            let hs: Vec<_> = (0..threads).map(|t| {
                let (evs, weekend, exp, race_obs, race_rows, quali_g, newteam) = (&evs, &weekend, &exp, &race_obs, &race_rows, &quali_g, &newteam);
                s.spawn(move || {
                    let mut out = vec![];
                    for (ev, idx) in evs.iter().skip(t).step_by(threads) {
                        let Some(&cutoff) = weekend.get(*ev) else { continue };
                        let season: i64 = ev[..4].parse().unwrap();
                        let mut prior: HashMap<String, f64> = HashMap::new();
                        if theta != 0.0 {
                            // the qualifying wet adjustments before the weekend, of every driver with wet race gaps or a target
                            let qs = quali_settings(ev);
                            let qobs = skills::quali_observations(quali_g, &qs);
                            let mut ds: Vec<String> = race_obs.iter().filter(|o| o.available_ns < cutoff && o.wet)
                                .flat_map(|o| [o.driver_a.clone(), o.driver_b.clone()]).collect();
                            ds.extend(idx.iter().flat_map(|&i| [race_obs[i].driver_a.clone(), race_obs[i].driver_b.clone()]));
                            ds.sort();
                            ds.dedup();
                            let want: Vec<Want> = ds.iter().map(|d| Want { driver: d.clone(), season, wet_weight: 1.0, exp: exp.bin(d, ev) }).collect();
                            if let Ok(f) = skills::fit(&qobs, cutoff, &want, &qs) {
                                for d in &f.drivers {
                                    if let Some(w) = d.wet_mean {
                                        prior.insert(d.driver.clone(), theta * w);
                                    }
                                }
                            }
                        }
                        let pred = skills::predict_gaps_with_wet_prior(race_obs, cutoff, idx, &rs, &prior).expect("fit");
                        for (k, &i) in idx.iter().enumerate() {
                            let (m, v) = pred[k];
                            let o = &race_obs[i];
                            let (l, inside) = nll(o.gap_pct, m, v + o.var);
                            let st = |d: &str| exp.starts(d, ev);
                            out.push(Scored { event: (*ev).clone(), wet: o.wet, rookie: st(&o.driver_a) < 20 || st(&o.driver_b) < 20,
                                              newteam: newteam(race_rows[i]), nll: l, inside, sd: (v + o.var).sqrt() });
                        }
                    }
                    out
                })
            }).collect();
            hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
        });
        all.sort_by(|a, b| a.event.cmp(&b.event));
        all
    };
    let compare = |label: &str, base: &[Scored], var: &[Scored]| {
        println!("  {label} (variant - baseline, mean NLL per gap, 95 % CI over events):");
        let groups: [(&str, Box<dyn Fn(&Scored) -> bool>); 4] = [
            ("wet race gaps", Box::new(|s: &Scored| s.wet)),
            ("all", Box::new(|_| true)),
            ("dry", Box::new(|s: &Scored| !s.wet)),
            ("rookies (<20 starts)", Box::new(|s: &Scored| s.rookie)),
        ];
        for (g, f) in &groups {
            let mut per: BTreeMap<&str, (f64, f64)> = BTreeMap::new();
            let (mut n, mut cb, mut cv, mut sb, mut sv) = (0usize, 0usize, 0usize, 0.0, 0.0);
            for (x, y) in base.iter().zip(var) {
                assert_eq!(x.event, y.event);
                if !f(x) {
                    continue;
                }
                n += 1;
                let e = per.entry(x.event.as_str()).or_default();
                e.0 += y.nll;
                e.1 += x.nll;
                sb += x.nll;
                sv += y.nll;
                cb += x.inside as usize;
                cv += y.inside as usize;
            }
            if n == 0 {
                continue;
            }
            let (lo, hi) = boot(&per.values().copied().collect::<Vec<_>>(), n);
            let nf = n as f64;
            println!("    {g:<22} n {n:>5}  baseline {:.4}  diff {:+.4} [{lo:+.4}, {hi:+.4}]  cover {:.1} -> {:.1} %",
                     sb / nf, (sv - sb) / nf, 100.0 * cb as f64 / nf, 100.0 * cv as f64 / nf);
        }
    };
    let coverage = |label: &str, sel: &[&Scored]| {
        let n = sel.len() as f64;
        if n == 0.0 {
            println!("    {label:<34} n     0");
            return;
        }
        let sd: Vec<f64> = { let mut v: Vec<f64> = sel.iter().map(|s| s.sd).collect(); v.sort_by(|a, b| a.total_cmp(b)); v };
        println!("    {label:<34} n {:>5}  NLL {:.4}  80 % cover {:.1} %  stated SD median {:.3}",
                 sel.len(), sel.iter().map(|s| s.nll).sum::<f64>() / n, 100.0 * sel.iter().filter(|s| s.inside).count() as f64 / n, sd[sd.len() / 2]);
    };
    match mode {
        "smoke" => {
            let a = judge(0.0, "2024", "2025");
            let preds: Vec<f64> = a.iter().map(|s| s.nll).collect();
            // production predict_gaps directly
            let mut b = vec![];
            for (ev, idx) in by_event.iter().filter(|(e, _)| e.as_str() >= "2024" && e.as_str() < "2025") {
                let Some(&cutoff) = weekend.get(ev) else { continue };
                for (k, (m, v)) in skills::predict_gaps(&race_obs, cutoff, idx, &rs)?.into_iter().enumerate() {
                    let o = &race_obs[idx[k]];
                    b.push((ev.clone(), nll(o.gap_pct, m, v + o.var).0));
                }
            }
            b.sort_by(|x, y| x.0.cmp(&y.0));
            let worst = preds.iter().zip(&b).map(|(x, y)| (x - y.1).abs()).fold(0.0, f64::max);
            println!("smoke: theta 0 vs production on 2024 ({} gaps): largest |NLL difference| {worst:.2e}", b.len());
            anyhow::ensure!(worst < 1e-9, "smoke failed");
        }
        "chain" => {
            // every (pair, season) of dry race gaps from 2000: hidden, predicted from every other gap
            let mut groups: BTreeMap<(i64, String, String), Vec<usize>> = BTreeMap::new();
            for (i, o) in race_obs.iter().enumerate() {
                if o.wet || o.season < 2000 {
                    continue;
                }
                let (a, b) = if o.driver_a < o.driver_b { (&o.driver_a, &o.driver_b) } else { (&o.driver_b, &o.driver_a) };
                groups.entry((o.season, a.clone(), b.clone())).or_default().push(i);
            }
            let jobs: Vec<(&(i64, String, String), &Vec<usize>)> = groups.iter().collect();
            eprintln!("chain: {} pair-seasons", jobs.len());
            let threads = 8;
            let mut scored: Vec<Scored> = std::thread::scope(|s| {
                let hs: Vec<_> = (0..threads).map(|t| {
                    let (jobs, race_obs) = (&jobs, &race_obs);
                    s.spawn(move || {
                        let mut out = vec![];
                        for ((season, a, b), idx) in jobs.iter().skip(t).step_by(threads) {
                            let hide: HashSet<usize> = race_obs.iter().enumerate()
                                .filter(|(_, o)| o.season == *season && ((&o.driver_a == a && &o.driver_b == b) || (&o.driver_a == b && &o.driver_b == a)))
                                .map(|(i, _)| i).collect();
                            let mut obs: Vec<Obs> = race_obs.iter().enumerate().filter(|(i, _)| !hide.contains(i)).map(|(_, o)| o.clone()).collect();
                            let at0 = obs.len();
                            obs.extend(idx.iter().map(|&i| { let mut o = race_obs[i].clone(); o.available_ns = i64::MAX; o }));
                            let at: Vec<usize> = (at0..obs.len()).collect();
                            let Ok(pred) = skills::predict_gaps(&obs, i64::MAX - 1, &at, &rs) else { continue };
                            for (k, &i) in idx.iter().enumerate() {
                                let (m, v) = pred[k];
                                let o = &race_obs[i];
                                let (l, inside) = nll(o.gap_pct, m, v + o.var);
                                out.push(Scored { event: format!("{season}"), wet: false, rookie: false, newteam: false, nll: l, inside, sd: v.sqrt() });
                            }
                        }
                        out
                    })
                }).collect();
                hs.into_iter().flat_map(|h| h.join().unwrap()).collect()
            });
            scored.sort_by(|a, b| a.sd.total_cmp(&b.sd));
            let n = scored.len();
            println!("3a chain check: {n} dry race gaps 2000-2026, each pair-season hidden and predicted from every other gap");
            println!("  (stated SD = SD of the chain's estimate of the pair's skill difference, % of lap time)");
            let r: Vec<&Scored> = scored.iter().collect();
            coverage("strong chains (lowest third of SD)", &r[..n / 3]);
            coverage("middle third", &r[n / 3..2 * n / 3]);
            coverage("weak chains (highest third)", &r[2 * n / 3..]);
            coverage("weakest 10 %", &r[n * 9 / 10..]);
            coverage("all", &r);
            println!("  SD of the skill difference: thirds split at {:.3} and {:.3}; weakest 10 % from {:.3}",
                     scored[n / 3].sd, scored[2 * n / 3].sd, scored[n * 9 / 10].sd);
        }
        "newteam" => {
            let a = judge(0.0, "2000", "2027");
            println!("3b driver in a new car (production judge, race gaps 2000-2026, predicted before the weekend):");
            let nt: Vec<&Scored> = a.iter().filter(|s| s.newteam).collect();
            let ot: Vec<&Scored> = a.iter().filter(|s| !s.newteam).collect();
            coverage("new team (first season, not a rookie)", &nt);
            coverage("everything else", &ot);
            let ntd: Vec<&Scored> = nt.iter().copied().filter(|s| !s.wet).collect();
            coverage("new team, dry only", &ntd);
            let late: Vec<&Scored> = nt.iter().copied().filter(|s| s.event.as_str() >= "2018").collect();
            coverage("new team, 2018-2026", &late);
        }
        "wet-tune" => {
            let b = judge(0.0, "2018", "2022");
            for th in [0.25, 0.5, 1.0] {
                let v = judge(th, "2018", "2022");
                compare(&format!("tuning 2018-2021, theta {th}"), &b, &v);
            }
        }
        "wet-judge" => {
            let th: f64 = args.get(1).expect("theta").parse()?;
            let b = judge(0.0, "2022", "2027");
            let v = judge(th, "2022", "2027");
            compare(&format!("judge 2022-2026, theta {th}"), &b, &v);
        }
        m => anyhow::bail!("unknown mode {m}"),
    }
    Ok(())
}
