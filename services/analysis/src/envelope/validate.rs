//! Validation of the envelope as a car (team) signal: the coverage gate and the
//! teammate-transfer check ("check 1"). One teammate's deviations from the field,
//! scaled by a walk-forward factor k, must predict the other's better than the field
//! (a) and better than an unrelated driver of the same session used the same way (b).
//!
//! k is fitted across seasons, so it exists only inside this validation and is never
//! published. The spread floor here is the registered retrospective one (whole
//! season); published deviations use the at-issuance floor.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use anyhow::Result;
use serde_json::{json, Map, Value};

use super::extract::{Entrant, ACC, BINS, BRK, COR};
use super::numeric::{kahan_mean, mad_spread, mean, median, pairwise_sum, quantile};
use super::rng::Pcg64;
use crate::table::Table;

const MIN_REF_TEAMS: usize = 5;
const MIN_BINS: usize = 8;
const GATE: f64 = 0.60;
const RESAMPLES: usize = 2000;
const SEED: u64 = 20261201;
const Z80: f64 = 1.2816;
const Z90: f64 = 1.6449;
const TEST: std::ops::RangeInclusive<i64> = 2019..=2026;

/// One driver-session of the bins table (NaN = not measured).
#[derive(Clone, Debug)]
pub struct Row {
    pub season: i64,
    pub event_key: String,
    pub session_id: String,
    pub driver: String,
    pub lineage: Option<String>,
    pub v: [f64; 11],
}

#[derive(Clone, Debug)]
pub struct SessionStatus {
    pub season: i64,
    pub session_id: String,
    pub dry: bool,
    pub measured: bool,
    pub reason: String,
    pub sample_hz: f64,
}

fn files(dir: &Path, prefix: &str) -> Result<Vec<std::path::PathBuf>> {
    let mut out: Vec<_> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix) && n.ends_with(".parquet"))
        })
        .collect();
    out.sort();
    Ok(out)
}

/// Every `bins_<season>.parquet` of a directory, in file-name order.
pub fn load_bins(dir: &Path) -> Result<Vec<Row>> {
    let mut rows = Vec::new();
    for path in files(dir, "bins_")? {
        let t = Table::read(&path)?;
        let season = t.i64s("season")?;
        let event = t.strings("event_key")?;
        let session = t.strings("session_id")?;
        let driver = t.strings("driver_number")?;
        let lineage = t.strings("lineage_id")?;
        let cols: Vec<Vec<Option<f64>>> = BINS.iter().map(|c| t.f64s(c)).collect::<Result<_>>()?;
        for i in 0..t.len() {
            let mut v = [f64::NAN; 11];
            for (b, col) in cols.iter().enumerate() {
                v[b] = col[i].unwrap_or(f64::NAN);
            }
            rows.push(Row {
                season: season[i].unwrap_or(0),
                event_key: event[i].clone().unwrap_or_default(),
                session_id: session[i].clone().unwrap_or_default(),
                driver: driver[i].clone().unwrap_or_default(),
                lineage: lineage[i].clone(),
                v,
            });
        }
    }
    Ok(rows)
}

/// Every `sessions_<season>.parquet` of a directory.
pub fn load_sessions(dir: &Path) -> Result<Vec<SessionStatus>> {
    let mut out = Vec::new();
    for path in files(dir, "sessions_")? {
        let t = Table::read(&path)?;
        let season = t.i64s("season")?;
        let id = t.strings("session_id")?;
        let dry = t.bools("dry")?;
        let measured = t.bools("measured")?;
        let reason = t.strings("reason")?;
        let hz = t.f64s("sample_hz")?;
        for i in 0..t.len() {
            out.push(SessionStatus {
                season: season[i].unwrap_or(0),
                session_id: id[i].clone().unwrap_or_default(),
                dry: dry[i].unwrap_or(false),
                measured: measured[i].unwrap_or(false),
                reason: reason[i].clone().unwrap_or_default(),
                sample_hz: hz[i].unwrap_or(f64::NAN),
            });
        }
    }
    Ok(out)
}

/// Rows grouped by session id (sorted), each in table order.
fn by_session(rows: &[Row]) -> BTreeMap<&str, Vec<&Row>> {
    let mut out: BTreeMap<&str, Vec<&Row>> = BTreeMap::new();
    for r in rows {
        out.entry(r.session_id.as_str()).or_default().push(r);
    }
    out
}

/// Spread floor per (season, bin): 0.5 × the median over the season's sessions of the
/// session spread (MAD × 1.4826 of all its drivers).
fn season_floors(rows: &[Row]) -> HashMap<(i64, usize), f64> {
    let mut spreads: HashMap<(i64, usize), Vec<f64>> = HashMap::new();
    for g in by_session(rows).values() {
        let season = g[0].season;
        for b in 0..11 {
            let v: Vec<f64> = g.iter().map(|r| r.v[b]).filter(|x| !x.is_nan()).collect();
            let s = if v.is_empty() { f64::NAN } else { mad_spread(&v) };
            spreads.entry((season, b)).or_default().push(s);
        }
    }
    spreads.into_iter().map(|(k, s)| (k, 0.5 * median(&s))).collect()
}

/// (median, spread) of bin `b` over drivers of teams not in `exclude`; None with fewer
/// than MIN_REF_TEAMS teams.
fn reference(g: &[&Row], exclude: &[&str], b: usize, floor: f64) -> Option<(f64, f64)> {
    let r: Vec<&&Row> =
        g.iter().filter(|r| !r.v[b].is_nan() && !r.lineage.as_deref().is_some_and(|l| exclude.contains(&l))).collect();
    let teams: BTreeSet<&str> = r.iter().filter_map(|r| r.lineage.as_deref()).collect();
    if teams.len() < MIN_REF_TEAMS {
        return None;
    }
    let v: Vec<f64> = r.iter().map(|r| r.v[b]).collect();
    let m = median(&v);
    let dev: Vec<f64> = v.iter().map(|x| (x - m).abs()).collect();
    let s = 1.4826 * median(&dev);
    Some((m, if floor > s { floor } else { s }))
}

fn teams_of<'a>(g: &[&'a Row]) -> BTreeMap<&'a str, Vec<&'a Row>> {
    let mut out: BTreeMap<&str, Vec<&Row>> = BTreeMap::new();
    for r in g {
        if let Some(l) = r.lineage.as_deref() {
            out.entry(l).or_default().push(r);
        }
    }
    out
}

/// A teammate unit in one direction for one bin, leave-team-out deviations.
#[derive(Clone, Debug)]
struct Pair {
    session: String,
    event: String,
    season: i64,
    team: String,
    direction: usize,
    bin: usize,
    da: f64,
    db: f64,
}

fn pairs(b: &[Row], floors: &HashMap<(i64, usize), f64>, audit: &mut Vec<bool>) -> Vec<Pair> {
    let mut out = Vec::new();
    for (sid, g) in by_session(b) {
        let season = g[0].season;
        for (team, t) in teams_of(&g) {
            if t.len() != 2 {
                continue;
            }
            for c in 0..11 {
                let reference = reference(&g, &[team], c, floors[&(season, c)]);
                if reference.is_some() {
                    let used: BTreeSet<&str> =
                        g.iter().filter(|r| !r.v[c].is_nan()).filter_map(|r| r.lineage.as_deref()).filter(|l| *l != team).collect();
                    audit.push(!used.contains(team));
                }
                let Some((m, s)) = reference else { continue };
                if t.iter().any(|r| r.v[c].is_nan()) {
                    continue;
                }
                let d = [(t[0].v[c] - m) / s, (t[1].v[c] - m) / s];
                for (i, j) in [(0, 1), (1, 0)] {
                    out.push(Pair {
                        session: sid.to_string(),
                        event: g[0].event_key.clone(),
                        season,
                        team: team.to_string(),
                        direction: i,
                        bin: c,
                        da: d[i],
                        db: d[j],
                    });
                }
            }
        }
    }
    out
}

fn eligible(season: i64, bin: usize) -> bool {
    !(season >= 2026 && ACC.contains(&bin))
}

struct KFit {
    k: BTreeMap<(usize, i64), f64>,
    s_res: BTreeMap<(usize, i64), f64>,
    used: BTreeMap<(usize, i64), Vec<i64>>,
}

/// k per (bin, season S): slope without intercept of dB on dA over seasons before S
/// (walk-forward; 2026 acceleration excluded), with its residual spread.
fn fit_k(p: &[Pair]) -> KFit {
    let mut fit = KFit { k: BTreeMap::new(), s_res: BTreeMap::new(), used: BTreeMap::new() };
    for s in TEST {
        for c in 0..11 {
            if s >= 2026 && ACC.contains(&c) {
                continue;
            }
            let tr: Vec<&Pair> = p
                .iter()
                .filter(|x| x.season < s && x.bin == c && (!ACC.contains(&c) || x.season < 2026))
                .collect();
            if tr.is_empty() {
                continue;
            }
            let num = pairwise_sum(&tr.iter().map(|x| x.da * x.db).collect::<Vec<_>>());
            let den = pairwise_sum(&tr.iter().map(|x| x.da * x.da).collect::<Vec<_>>());
            let k = num / den;
            let res: Vec<f64> = tr.iter().map(|x| (x.db - k * x.da) * (x.db - k * x.da)).collect();
            fit.k.insert((c, s), k);
            fit.s_res.insert((c, s), mean(&res).sqrt());
            fit.used.insert((c, s), tr.iter().map(|x| x.season).collect::<BTreeSet<_>>().into_iter().collect());
        }
    }
    fit
}

/// A scored unit row: keys and value.
#[derive(Clone, Debug)]
struct Scored {
    session: String,
    event: String,
    season: i64,
    team: String,
    direction: usize,
    bin: usize,
    v: f64,
}

fn score_a(p: &[Pair], k: &BTreeMap<(usize, i64), f64>, unit: bool) -> Vec<(Scored, f64, f64, f64)> {
    p.iter()
        .filter(|x| TEST.contains(&x.season) && eligible(x.season, x.bin))
        .filter_map(|x| {
            let kk = *k.get(&(x.bin, x.season))?;
            let kv = if unit { 1.0 } else { kk };
            let e = x.db - kv * x.da;
            let v = e * e - x.db * x.db;
            Some((
                Scored {
                    session: x.session.clone(),
                    event: x.event.clone(),
                    season: x.season,
                    team: x.team.clone(),
                    direction: x.direction,
                    bin: x.bin,
                    v,
                },
                kk,
                x.da,
                x.db,
            ))
        })
        .collect()
}

/// Unit-direction means -> session means -> weekend means, each a grouped mean in key
/// order. Returns weekends as ((event, season), value) in key order.
fn weekly(rows: &[&Scored]) -> Vec<((String, i64), f64)> {
    let mut units: BTreeMap<(&str, &str, i64, &str, usize), Vec<f64>> = BTreeMap::new();
    for r in rows {
        units.entry((&r.session, &r.event, r.season, &r.team, r.direction)).or_default().push(r.v);
    }
    let mut sessions: BTreeMap<(&str, &str, i64), Vec<f64>> = BTreeMap::new();
    for ((s, e, y, _, _), v) in &units {
        sessions.entry((s, e, *y)).or_default().push(kahan_mean(v.iter().copied()));
    }
    weekends_from_sessions(sessions)
}

fn weekends_from_sessions(sessions: BTreeMap<(&str, &str, i64), Vec<f64>>) -> Vec<((String, i64), f64)> {
    let mut weekends: BTreeMap<(String, i64), Vec<f64>> = BTreeMap::new();
    for ((_, e, y), v) in sessions {
        weekends.entry((e.to_string(), y)).or_default().push(kahan_mean(v));
    }
    weekends.into_iter().map(|(k, v)| (k, kahan_mean(v))).collect()
}

fn summarise(w: &[((String, i64), f64)], rng: &mut Pcg64) -> Value {
    let vals: Vec<f64> = w.iter().map(|(_, v)| *v).collect();
    let n = vals.len();
    let boots: Vec<f64> = (0..RESAMPLES)
        .map(|_| {
            let idx = rng.integers(n, n);
            mean(&idx.iter().map(|&i| vals[i]).collect::<Vec<_>>())
        })
        .collect();
    let mut by: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for ((_, s), v) in w {
        by.entry(*s).or_default().push(*v);
    }
    let means: BTreeMap<i64, f64> = by.into_iter().map(|(s, v)| (s, kahan_mean(v))).collect();
    json!({
        "weekends": n,
        "mean": mean(&vals),
        "interval_90": [quantile(&boots, 0.05), quantile(&boots, 0.95)],
        "season_means": means.iter().map(|(s, v)| (s.to_string(), json!(v))).collect::<Map<_, _>>(),
        "seasons_better": means.values().filter(|v| **v < 0.0).count(),
        "seasons_present": means.keys().collect::<Vec<_>>(),
    })
}

/// (b): per (session, team T, direction, other team U, driver C) the mean over shared
/// bins of (dB − k dA)² − (dB − k dC)², with references excluding T and U, identical
/// for teammate and control. Returns the unit rows and the per-bin rows.
fn control(b: &[Row], floors: &HashMap<(i64, usize), f64>, k: &BTreeMap<(usize, i64), f64>, audit: &mut Vec<bool>) -> (Vec<Scored>, Vec<Scored>) {
    let (mut rows, mut bin_rows) = (Vec::new(), Vec::new());
    for (sid, g) in by_session(b) {
        let season = g[0].season;
        if !TEST.contains(&season) {
            continue;
        }
        let bins: Vec<usize> = (0..11).filter(|&c| eligible(season, c) && k.contains_key(&(c, season))).collect();
        let teams = teams_of(&g);
        for (tname, t) in &teams {
            if t.len() != 2 {
                continue;
            }
            for (uname, u) in &teams {
                if uname == tname {
                    continue;
                }
                let refs: Vec<Option<(f64, f64)>> =
                    (0..11).map(|c| if bins.contains(&c) { reference(&g, &[tname, uname], c, floors[&(season, c)]) } else { None }).collect();
                for &c in &bins {
                    if refs[c].is_some() {
                        let used: BTreeSet<&str> = g
                            .iter()
                            .filter(|r| !r.v[c].is_nan())
                            .filter_map(|r| r.lineage.as_deref())
                            .filter(|l| l != tname && l != uname)
                            .collect();
                        audit.push(!used.contains(tname) && !used.contains(uname));
                    }
                }
                for (i, j) in [(0usize, 1usize), (1, 0)] {
                    for crow in u.iter() {
                        let (mut vals, mut per_bin) = (Vec::new(), Vec::new());
                        for &c in &bins {
                            let Some((m, s)) = refs[c] else { continue };
                            let (a, bb, cc) = (t[i].v[c], t[j].v[c], crow.v[c]);
                            if a.is_nan() || bb.is_nan() || cc.is_nan() {
                                continue;
                            }
                            let (da, db, dc) = ((a - m) / s, (bb - m) / s, (cc - m) / s);
                            let kk = k[&(c, season)];
                            let (e1, e2) = (db - kk * da, db - kk * dc);
                            let v = e1 * e1 - e2 * e2;
                            vals.push(v);
                            per_bin.push((c, v));
                        }
                        if !vals.is_empty() {
                            rows.push(Scored {
                                session: sid.to_string(),
                                event: g[0].event_key.clone(),
                                season,
                                team: tname.to_string(),
                                direction: i,
                                bin: usize::MAX,
                                v: mean(&vals),
                            });
                            for (c, v) in per_bin {
                                bin_rows.push(Scored {
                                    session: sid.to_string(),
                                    event: g[0].event_key.clone(),
                                    season,
                                    team: String::new(),
                                    direction: 0,
                                    bin: c,
                                    v,
                                });
                            }
                        }
                    }
                }
            }
        }
    }
    (rows, bin_rows)
}

fn corr(x: &[f64], y: &[f64]) -> f64 {
    let (mx, my) = (mean(x), mean(y));
    let dx: Vec<f64> = x.iter().map(|v| v - mx).collect();
    let dy: Vec<f64> = y.iter().map(|v| v - my).collect();
    let sxy = pairwise_sum(&dx.iter().zip(&dy).map(|(a, b)| a * b).collect::<Vec<_>>());
    let sxx = pairwise_sum(&dx.iter().map(|a| a * a).collect::<Vec<_>>());
    let syy = pairwise_sum(&dy.iter().map(|a| a * a).collect::<Vec<_>>());
    (sxy / (sxx.sqrt() * syy.sqrt())).clamp(-1.0, 1.0)
}

/// Check 1 on a bins table: the smoke's structural checks, then the scores.
pub fn check1(rows: &[Row]) -> Value {
    let b: Vec<Row> = rows.iter().filter(|r| r.lineage.is_some()).cloned().collect();
    let floors = season_floors(&b);
    let mut smoke_fail: Vec<&str> = Vec::new();
    let mut audit = Vec::new();
    let p = pairs(&b, &floors, &mut audit);
    let fit = fit_k(&p);
    // structural checks: k walk-forward, 2019 on 2018 only
    if fit.used.iter().any(|((_, s), used)| used.iter().any(|y| y >= s)) {
        smoke_fail.push("k is not walk-forward");
    }
    if (0..11).any(|c| fit.used.get(&(c, 2019)).is_some_and(|u| u != &vec![2018])) {
        smoke_fail.push("k for 2019 is not fitted on 2018 only");
    }
    let mut rng = Pcg64::new(SEED);
    let a = score_a(&p, &fit.k, false);
    let a_rows: Vec<&Scored> = a.iter().map(|x| &x.0).collect();
    let mut res = Map::new();
    res.insert(
        "k".into(),
        fit.k.iter().map(|((c, s), v)| (format!("{}/{}", BINS[*c], s), json!(v))).collect::<Map<_, _>>().into(),
    );
    res.insert("a_field".into(), summarise(&weekly(&a_rows), &mut rng));
    let mut audit2 = Vec::new();
    let (ctrl, ctrl_bins) = control(&b, &floors, &fit.k, &mut audit2);
    if audit2.iter().any(|ok| !ok) {
        smoke_fail.push("a control reference included T or U");
    }
    let ctrl_rows: Vec<&Scored> = ctrl.iter().collect();
    res.insert("b_control".into(), summarise(&weekly(&ctrl_rows), &mut rng));
    let mut contributing: BTreeMap<i64, BTreeSet<&str>> = BTreeMap::new();
    for r in &a_rows {
        contributing.entry(r.season).or_default().insert(BINS[r.bin]);
    }
    res.insert(
        "bins_contributing_by_season".into(),
        contributing.iter().map(|(s, v)| (s.to_string(), json!(v))).collect::<Map<_, _>>().into(),
    );
    for (name, cols) in [("acceleration", ACC), ("braking", BRK), ("cornering", COR)] {
        let sub: Vec<&Scored> = a_rows.iter().copied().filter(|r| cols.contains(&r.bin)).collect();
        res.insert(format!("a_field_{name}"), summarise(&weekly(&sub), &mut rng));
        let cb: Vec<&Scored> = ctrl_bins.iter().filter(|r| cols.contains(&r.bin)).collect();
        if !cb.is_empty() {
            let mut sessions: BTreeMap<(&str, &str, i64), Vec<f64>> = BTreeMap::new();
            for r in cb {
                sessions.entry((&r.session, &r.event, r.season)).or_default().push(r.v);
            }
            res.insert(format!("b_control_{name}"), summarise(&weekends_from_sessions(sessions), &mut rng));
        }
    }
    let mut per_bin = Map::new();
    for (c, name) in BINS.iter().enumerate() {
        let sub: Vec<&Scored> = a_rows.iter().copied().filter(|r| r.bin == c).collect();
        if !sub.is_empty() {
            per_bin.insert(name.to_string(), json!(mean(&weekly(&sub).iter().map(|x| x.1).collect::<Vec<_>>())));
        }
    }
    res.insert("a_field_per_bin".into(), per_bin.into());
    let k1 = score_a(&p, &fit.k, true);
    let k1_rows: Vec<&Scored> = k1.iter().map(|x| &x.0).collect();
    res.insert("a_field_k1_descriptive".into(), summarise(&weekly(&k1_rows), &mut rng));
    // coverage of dB by k dA ± z s (s the earlier-season residual spread)
    let z: Vec<f64> = a.iter().map(|(r, k, da, db)| (db - k * da).abs() / fit.s_res[&(r.bin, r.season)]).collect();
    let share = |lim: f64| z.iter().filter(|v| **v <= lim).count() as f64 / z.len() as f64;
    res.insert("coverage".into(), json!({"80": share(Z80), "90": share(Z90)}));
    // 2026 acceleration, descriptive: k = 1 and k fitted within 2026
    let acc26: Vec<&Pair> = p.iter().filter(|x| x.season == 2026 && ACC.contains(&x.bin)).collect();
    if !acc26.is_empty() {
        let mut groups: BTreeMap<&str, Vec<&Pair>> = BTreeMap::new();
        for x in &acc26 {
            groups.entry(BINS[x.bin]).or_default().push(x);
        }
        let k26: BTreeMap<&str, f64> = groups
            .iter()
            .map(|(c, g)| {
                let num = pairwise_sum(&g.iter().map(|x| x.da * x.db).collect::<Vec<_>>());
                let den = pairwise_sum(&g.iter().map(|x| x.da * x.da).collect::<Vec<_>>());
                (*c, num / den)
            })
            .collect();
        let k1_mean = mean(&acc26.iter().map(|x| (x.db - x.da) * (x.db - x.da) - x.db * x.db).collect::<Vec<_>>());
        let kw_mean = mean(
            &acc26
                .iter()
                .map(|x| {
                    let e = x.db - k26[BINS[x.bin]] * x.da;
                    e * e - x.db * x.db
                })
                .collect::<Vec<_>>(),
        );
        let corrs: Map<String, Value> = groups
            .iter()
            .map(|(c, g)| {
                let (xa, xb): (Vec<f64>, Vec<f64>) = g.iter().map(|x| (x.da, x.db)).unzip();
                (c.to_string(), json!(corr(&xa, &xb)))
            })
            .collect();
        res.insert(
            "acceleration_2026_descriptive".into(),
            json!({"k_within_2026": k26, "k1_mean": k1_mean, "k_within_mean": kw_mean, "corr": corrs}),
        );
    }
    let fa = &res["a_field"];
    let fb = &res["b_control"];
    let a_below = fa["interval_90"][1].as_f64().unwrap() < 0.0;
    let a_better = fa["seasons_better"].as_u64().unwrap();
    let a_present = fa["seasons_present"].as_array().unwrap().len();
    let b_below = fb["interval_90"][1].as_f64().unwrap() < 0.0;
    let six = a_better >= 6 && a_present == 8;
    res.insert(
        "verdict".into(),
        json!({
            "a_interval_below_zero": a_below,
            "a_seasons_better": format!("{a_better} of {a_present}"),
            "a_6_of_8": six,
            "b_interval_below_zero": b_below,
            "pass": a_below && six && b_below,
        }),
    );
    res.insert(
        "smoke".into(),
        json!({
            "pass": smoke_fail.is_empty(),
            "failures": smoke_fail,
            "leave_team_out_references": audit.len(),
            "control_references": audit2.len(),
            "k_2019_training_seasons": (0..11).map(|c| (BINS[c].to_string(), json!(fit.used.get(&(c, 2019))))).collect::<Map<_, _>>(),
        }),
    );
    Value::Object(res)
}

/// The coverage gate over every scheduled dry Q/SQ team-session 2019-2026.
pub fn gate(rows: &[Row], sessions: &[SessionStatus], entrants: &HashMap<String, Vec<Entrant>>) -> Value {
    let sess: Vec<&SessionStatus> = sessions.iter().filter(|s| s.season >= 2019).collect();
    let dry: Vec<&SessionStatus> = sess.iter().copied().filter(|s| s.dry).collect();
    let bins = by_session(rows);
    let empty = Vec::new();
    let mut units: Vec<(i64, usize, bool)> = Vec::new(); // (season, bins both, covered)
    let mut fewer = 0;
    let dry_ids: BTreeSet<&str> = dry.iter().map(|s| s.session_id.as_str()).collect();
    for sid in &dry_ids {
        let Some(ent) = entrants.get(*sid) else { continue };
        let season: i64 = sid[..4].parse().unwrap_or(0);
        let b = bins.get(sid).unwrap_or(&empty);
        let mut teams: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for (number, _, lineage) in ent {
            if let Some(l) = lineage.as_deref() {
                teams.entry(l).or_default().push(number.as_str());
            }
        }
        for (team, drivers) in &teams {
            let measured: Vec<BTreeSet<usize>> = drivers
                .iter()
                .take(2)
                .map(|x| {
                    let mut ok = BTreeSet::new();
                    if let Some(row) = b.iter().find(|r| r.driver == *x) {
                        for c in 0..11 {
                            if row.v[c].is_nan() {
                                continue;
                            }
                            let teams_ref: BTreeSet<&str> = b
                                .iter()
                                .filter(|r| r.lineage.as_deref() != Some(team) && !r.v[c].is_nan())
                                .filter_map(|r| r.lineage.as_deref())
                                .collect();
                            if teams_ref.len() >= MIN_REF_TEAMS {
                                ok.insert(c);
                            }
                        }
                    }
                    ok
                })
                .collect();
            let both = if measured.len() == 2 { measured[0].intersection(&measured[1]).count() } else { 0 };
            if drivers.len() < 2 {
                fewer += 1;
            }
            units.push((season, both, both >= MIN_BINS));
        }
    }
    let covered = units.iter().filter(|u| u.2).count();
    let mut by_season: BTreeMap<i64, (usize, usize)> = BTreeMap::new();
    let mut dist: BTreeMap<usize, usize> = BTreeMap::new();
    for (s, both, ok) in &units {
        let e = by_season.entry(*s).or_default();
        e.0 += *ok as usize;
        e.1 += 1;
        *dist.entry(*both).or_default() += 1;
    }
    // spread floor frequency: leave-team-out spreads below 0.5 × the median session spread
    let (mut hits, mut total) = (0usize, 0usize);
    let recent: Vec<Row> = rows.iter().filter(|r| r.season >= 2019).cloned().collect();
    let floors = season_floors(&recent);
    for g in by_session(&recent).values() {
        let season = g[0].season;
        for c in 0..11 {
            let floor = floors[&(season, c)];
            let mut seen = BTreeSet::new();
            for team in g.iter().filter_map(|r| r.lineage.as_deref()) {
                if !seen.insert(team) {
                    continue;
                }
                let others: Vec<&&Row> =
                    g.iter().filter(|r| r.lineage.as_deref() != Some(team) && !r.v[c].is_nan()).collect();
                let n_teams = others.iter().filter_map(|r| r.lineage.as_deref()).collect::<BTreeSet<_>>().len();
                if n_teams < MIN_REF_TEAMS {
                    continue;
                }
                total += 1;
                let v: Vec<f64> = others.iter().map(|r| r.v[c]).collect();
                if mad_spread(&v) < floor {
                    hits += 1;
                }
            }
        }
    }
    let mut hz: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for s in dry.iter().filter(|s| s.measured) {
        hz.entry(s.season).or_default().push(s.sample_hz);
    }
    let mut share: BTreeMap<i64, Map<String, Value>> = BTreeMap::new();
    let mut per_season: BTreeMap<i64, Vec<&Row>> = BTreeMap::new();
    for r in &recent {
        per_season.entry(r.season).or_default().push(r);
    }
    for (s, g) in &per_season {
        let m = share.entry(*s).or_default();
        for (c, name) in BINS.iter().enumerate() {
            m.insert(name.to_string(), json!(g.iter().filter(|r| !r.v[c].is_nan()).count() as f64 / g.len() as f64));
        }
    }
    json!({
        "denominator_team_sessions": units.len(),
        "covered": covered,
        "share_covered": covered as f64 / units.len() as f64,
        "gate": GATE,
        "pass": covered as f64 / units.len() as f64 >= GATE,
        "by_season": by_season.iter().map(|(s, (c, n))| (s.to_string(), json!(*c as f64 / *n as f64))).collect::<Map<_, _>>(),
        "bins_both_distribution": dist.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<_, _>>(),
        "team_sessions_with_fewer_than_2_drivers": fewer,
        "dry_sessions": dry.len(),
        "dry_sessions_unmeasured": dry.iter().filter(|s| !s.measured).map(|s| json!({"session_id": s.session_id, "reason": s.reason})).collect::<Vec<_>>(),
        "wet_sessions_out": sess.iter().filter(|s| !s.dry).count(),
        "sample_hz_by_season": hz.iter().map(|(s, v)| (s.to_string(), json!(median(v)))).collect::<Map<_, _>>(),
        "share_measured_by_season_bin": share.into_iter().map(|(s, m)| (s.to_string(), Value::Object(m))).collect::<Map<_, _>>(),
        "spread_floor_applied": {"times": hits, "of": total},
    })
}
