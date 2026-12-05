//! Car-only qualifying pace (measurement 4, adopted E17b "all segments" + publication rule C), 1996 on. Per qualifying session:
//! - knockout sessions (dry or uncertain, two or more segments): each driver's best lap of the latest segment he ran, projected
//!   to the final segment by the session's own segment improvement - the median gain of the "bubble" drivers (the slowest 5 that
//!   went from Q1 to Q2, the slowest 3 from Q2 to Q3, plus any driver tied with the last of them; from 2018 only those on the
//!   same tyre in both segments). With fewer than
//!   two bubble drivers the era's typical improvement is used. Its uncertainty: the era's scatter of single drivers around their
//!   session's improvement, over the square root of the bubble size (fallback: the scatter of the session medians);
//! - other sessions: one segment for the whole field (mixed: E15's window; otherwise Q1, else the single segment).
//! Car estimate from driver d = projected gap_d - (qualifying skill q[d,s] (+ wet adjustment in a wet segment)), skills from the
//! teammate table before the weekend; teams combined by GLS (skill covariance + single-lap noise + the shared covariance of the
//! segment adjustments both drivers were projected through); quickest car = 0; ranges, P(quickest) and rank ranges from 4,000
//! joint draws (shared normals keyed by the archive session id, before 2018 "<event>/<session>").
//!
//! Era statistics (`Calibration`) pool sessions; how they are versioned for production is decided separately (forward-only
//! recalibration). The parity check uses the retrospective form of the research reference: every session of the era except
//! the session itself.

use crate::car_race::{cholesky_lower, graph, percentile};
use crate::normals::Normals;
use crate::skills::{self, Obs, Settings, Want, QUALI};
use crate::team_quali::{segment_order, Conditions, SessionInfo, ValidTime};
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const DRAWS: usize = 4000;
pub const STRONG_SD: f64 = 0.25;
pub const MIN_WET: usize = 3;

pub type SessKey = (String, String);
pub type Transition = (String, String);

fn bubble_size(tr: &Transition) -> usize {
    if tr.0 == "Q1" && tr.1 == "Q2" { 5 } else { 3 }
}

pub fn era(event: &str) -> &'static str {
    let y: i32 = event[..4].parse().unwrap_or(0);
    if y < 2010 {
        "2006-2009"
    } else if y < 2018 {
        "2010-2017"
    } else {
        "2018+"
    }
}

fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    crate::pace::median(&mut s)
}

fn sd1(v: &[f64]) -> f64 {
    let m = v.iter().sum::<f64>() / v.len() as f64;
    (v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (v.len() as f64 - 1.0)).sqrt()
}

/// One transition of a knockout session: the advancing drivers' gains and the bubble.
#[derive(Debug, Clone)]
pub struct Trans {
    pub gains: HashMap<String, f64>,
    pub bubble: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Knockout {
    pub era: &'static str,
    pub trans: Vec<(Transition, Trans)>,
}

impl Knockout {
    fn bubble_gains(&self, tr: &Transition) -> Vec<f64> {
        let t = &self.trans.iter().find(|(k, _)| k == tr).unwrap().1;
        t.bubble.iter().map(|d| t.gains[d]).collect()
    }
}

/// The knockout data of a session (dry or uncertain, two or more segments with valid laps), else None.
pub fn knockout(v: &[&ValidTime], class: &str) -> Option<Knockout> {
    let ok: Vec<&&ValidTime> = v.iter().filter(|r| r.time_ms.is_some()).collect();
    let mut segs: Vec<String> = ok.iter().map(|r| r.segment.clone()).collect::<BTreeSet<_>>().into_iter().collect();
    segs.sort_by_key(|s| segment_order(s));
    if segs.len() < 2 || !(class == "dry" || class == "uncertain") {
        return None;
    }
    let event = &v[0].event;
    // best lap (and its tyre) per driver and segment
    let mut best: BTreeMap<(String, String), (f64, Option<String>)> = BTreeMap::new();
    for r in &ok {
        let t = r.time_ms.unwrap();
        let e = best.entry((r.driver.clone(), r.segment.clone())).or_insert((t, r.compound.clone()));
        if t < e.0 {
            *e = (t, r.compound.clone());
        }
    }
    let modern = event[..4].parse::<i32>().unwrap_or(0) >= 2018;
    let mut trans = Vec::new();
    for p in segs.windows(2) {
        let (s1, s2) = (&p[0], &p[1]);
        let mut adv: Vec<(f64, String, f64)> = best
            .iter()
            .filter(|((_, s), _)| s == s1)
            .filter_map(|((d, _), (t1, _))| best.get(&(d.clone(), s2.clone())).map(|(t2, _)| (*t1, d.clone(), *t2)))
            .collect();
        adv.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        let gains: HashMap<String, f64> = adv.iter().map(|(t1, d, t2)| (d.clone(), 100.0 * (t1 - t2) / t1)).collect();
        let tr = (s1.clone(), s2.clone());
        // the slowest k advancing drivers; a driver tied with the k-th slowest time is in the bubble too
        let k = bubble_size(&tr).min(adv.len());
        let mut bubble: Vec<String> =
            if k == 0 { Vec::new() } else { adv.iter().filter(|a| a.0 >= adv[adv.len() - k].0).map(|a| a.1.clone()).collect() };
        if modern {
            bubble.retain(|d| {
                let c1 = &best[&(d.clone(), s1.clone())].1;
                c1.is_some() && *c1 == best[&(d.clone(), s2.clone())].1
            });
        }
        trans.push((tr, Trans { gains, bubble }));
    }
    Some(Knockout { era: era(event), trans })
}

/// Era statistics per (era, transition): each session's bubble median (sessions with two or more bubble drivers) and every
/// bubble driver's deviation from his session's median.
#[derive(Debug, Default, Clone)]
pub struct Calibration {
    meds: BTreeMap<(&'static str, Transition), Vec<(SessKey, f64)>>,
    devs: BTreeMap<(&'static str, Transition), Vec<(SessKey, f64)>>,
}

impl Calibration {
    pub fn add(&mut self, key: &SessKey, k: &Knockout) {
        for (tr, _) in &k.trans {
            let g = k.bubble_gains(tr);
            if g.is_empty() {
                continue;
            }
            let m = median(&g);
            if g.len() >= 2 {
                self.meds.entry((k.era, tr.clone())).or_default().push((key.clone(), m));
            }
            self.devs.entry((k.era, tr.clone())).or_default().extend(g.iter().map(|x| (key.clone(), x - m)));
        }
    }

    /// (fallback improvement, its SD, single-driver SD) for a session, leaving the session itself out.
    pub fn era_stats(&self, key: &SessKey, era: &'static str, tr: &Transition) -> (f64, f64, f64) {
        let k = (era, tr.clone());
        let meds: Vec<f64> = self.meds.get(&k).map(|v| v.iter().filter(|(s, _)| s != key).map(|x| x.1).collect()).unwrap_or_default();
        let devs: Vec<f64> = self.devs.get(&k).map(|v| v.iter().filter(|(s, _)| s != key).map(|x| x.1).collect()).unwrap_or_default();
        (
            if meds.is_empty() { 0.0 } else { median(&meds) },
            if meds.len() > 1 { sd1(&meds) } else { 0.3 },
            if devs.len() > 1 { sd1(&devs) } else { 0.2 },
        )
    }

    /// The adopted adjustment (improvement %, SE) of every transition of a session.
    pub fn adjustments(&self, key: &SessKey, k: &Knockout) -> Vec<(Transition, (f64, f64))> {
        k.trans
            .iter()
            .map(|(tr, _)| {
                let g = k.bubble_gains(tr);
                let (fb, fb_sd, ind) = self.era_stats(key, k.era, tr);
                let a = if g.len() >= 2 { (median(&g), ind / (g.len() as f64).sqrt()) } else { (fb, fb_sd) };
                (tr.clone(), a)
            })
            .collect()
    }
}

#[derive(Debug, Clone, Default)]
pub struct CarRow {
    pub team: String,
    pub unmeasured: Option<String>,
    pub car_raw: Option<f64>,
    pub car_gap_pct: Option<f64>,
    pub car_gap_s: Option<f64>,
    pub lo80: Option<f64>,
    pub hi80: Option<f64>,
    pub p_quickest: Option<f64>,
    pub rank_lo80: Option<i32>,
    pub rank_hi80: Option<i32>,
    pub drivers: String,
    pub flags: String,
    pub strong: bool,
}

#[derive(Debug, Clone)]
pub struct DriverRow {
    pub team: String,
    pub driver: String,
    pub segment: String,
    pub actual_ms: f64,
    pub projected_ms: f64,
    pub gap: f64,
    pub skill: f64,
    pub est: f64,
    pub projected: bool,
    pub strong: bool,
}

#[derive(Debug, Clone)]
pub struct SessionResult {
    pub event: String,
    pub session: String,
    pub class: String,
    /// "all segments" / "common segment Q1"; None when the session has no common segment.
    pub basis: Option<String>,
    pub entered_teams: usize,
    pub cars: Vec<CarRow>,
    pub drivers: Vec<DriverRow>,
}

struct Lap {
    driver: String,
    team: String,
    segment: String,
    time: f64,
    proj: f64,
}

/// One session. `v`: all its valid-time rows; `info`: its E15 session; `adj`: its knockout adjustments (None: one segment);
/// `obs`: qualifying-skill observations (all); `cutoff`: weekend start (ns); `draw_key`: archive session id or "<event>/<session>".
#[allow(clippy::too_many_arguments)]
pub fn session(
    v: &[&ValidTime],
    info: &SessionInfo,
    knock: Option<(&Knockout, Vec<(Transition, (f64, f64))>)>,
    cond: &Conditions,
    obs: &[Obs],
    cutoff: i64,
    draw_key: &str,
) -> Result<SessionResult> {
    let (ev, ses) = (info.event.clone(), info.session.clone());
    let entered: BTreeSet<String> = v.iter().map(|r| r.team.clone()).collect();
    let mut res = SessionResult { event: ev.clone(), session: ses.clone(), class: info.class.clone(), basis: None, entered_teams: entered.len(),
                                  cars: Vec::new(), drivers: Vec::new() };
    let ok: Vec<&&ValidTime> = v.iter().filter(|r| r.time_ms.is_some()).collect();
    let (mut laps, miss, adj): (Vec<Lap>, HashMap<String, Vec<Transition>>, Vec<(Transition, (f64, f64))>) = if let Some((k, adj)) = knock {
        // each driver's best lap of the latest segment he ran, projected through the transitions after it
        let mut by: BTreeMap<&str, (u8, f64, &ValidTime)> = BTreeMap::new();
        for r in &ok {
            let (o, t) = (segment_order(&r.segment), r.time_ms.unwrap());
            let e = by.entry(&r.driver).or_insert((o, t, r));
            if (o, -t) > (e.0, -e.1) {
                *e = (o, t, r);
            }
        }
        let mut laps: Vec<Lap> = Vec::new();
        let mut miss = HashMap::new();
        for (d, (o, t, r)) in by {
            let m: Vec<Transition> = k.trans.iter().map(|(tr, _)| tr.clone()).filter(|tr| segment_order(&tr.0) >= o).collect();
            let mut tot = 0.0;
            for tr in &m {
                tot += adj.iter().find(|(x, _)| x == tr).unwrap().1 .0;
            }
            laps.push(Lap { driver: d.to_string(), team: r.team.clone(), segment: r.segment.clone(), time: t, proj: t * (1.0 - tot / 100.0) });
            miss.insert(d.to_string(), m);
        }
        laps.sort_by(|a, b| segment_order(&b.segment).cmp(&segment_order(&a.segment)).then(a.time.total_cmp(&b.time)).then(a.driver.cmp(&b.driver)));
        res.basis = Some("all segments".into());
        (laps, miss, adj)
    } else {
        let segs: BTreeSet<&str> = ok.iter().map(|r| r.segment.as_str()).collect();
        let seg = if info.class == "mixed" {
            info.window.as_ref().filter(|w| w.len() == 1).map(|w| w[0].clone())
        } else if segs.contains("Q1") {
            Some("Q1".to_string())
        } else if segs.contains("Q") {
            Some("Q".to_string())
        } else {
            None
        };
        let Some(seg) = seg else {
            for t in &entered {
                res.cars.push(CarRow { team: t.clone(), unmeasured: Some("no common segment (E15 window)".into()), ..Default::default() });
            }
            return Ok(res);
        };
        let mut by: BTreeMap<&str, &ValidTime> = BTreeMap::new();
        for r in ok.iter().filter(|r| r.segment == seg) {
            let e = by.entry(&r.driver).or_insert(r);
            if r.time_ms < e.time_ms {
                *e = r;
            }
        }
        let mut laps: Vec<Lap> = by
            .into_iter()
            .map(|(d, r)| Lap { driver: d.to_string(), team: r.team.clone(), segment: r.segment.clone(), time: r.time_ms.unwrap(), proj: r.time_ms.unwrap() })
            .collect();
        laps.sort_by(|a, b| a.time.total_cmp(&b.time).then(a.driver.cmp(&b.driver)));
        let miss = laps.iter().map(|l| (l.driver.clone(), Vec::new())).collect();
        res.basis = Some(format!("common segment {seg}"));
        (laps, miss, Vec::new())
    };
    let tref = laps.iter().map(|l| l.proj).fold(f64::INFINITY, f64::min);
    let season: i64 = ev[..4].parse()?;
    let before: Vec<&Obs> = obs.iter().filter(|o| o.available_ns < cutoff).collect();
    let seen: BTreeSet<&str> = before.iter().flat_map(|o| [o.driver_a.as_str(), o.driver_b.as_str()]).collect();
    let measured_by_team: BTreeMap<String, BTreeSet<String>> = laps.iter().fold(BTreeMap::new(), |mut m, l| {
        m.entry(l.team.clone()).or_default().insert(l.driver.clone());
        m
    });
    laps.retain(|l| seen.contains(l.driver.as_str()));
    let used = laps;
    if used.is_empty() {
        return Ok(res);
    }
    let n = used.len();
    let wseg = (info.class == "wet" || info.class == "mixed")
        && cond.get(&(ev.clone(), ses.clone(), used[0].segment.clone())).is_some_and(|c| c.0 == "wet or mixed");
    let want: Vec<Want> = used.iter().map(|l| Want { driver: l.driver.clone(), season, wet_weight: if wseg { 1.0 } else { 0.0 } }).collect();
    let fit = skills::fit(obs, cutoff, &want, &QUALI)?;
    let m: Vec<f64> = fit.drivers.iter().map(|d| d.term_mean).collect();
    let q_sd: Vec<f64> = fit.drivers.iter().map(|d| d.skill_var.sqrt()).collect();
    let gap: Vec<f64> = used.iter().map(|l| 100.0 * (l.proj / tref - 1.0)).collect();
    let est: Vec<f64> = (0..n).map(|i| gap[i] - m[i]).collect();
    let tq = if wseg { QUALI.tau_q_wet } else { QUALI.tau_q_dry };
    let noise = tq * tq / 2.0;
    let se: HashMap<&Transition, f64> = adj.iter().map(|(tr, (_, s))| (tr, *s)).collect();
    let fct: Vec<f64> = used.iter().map(|l| l.time / tref).collect();
    let adj_cov = DMatrix::from_fn(n, n, |i, j| {
        let (mi, mj) = (&miss[&used[i].driver], &miss[&used[j].driver]);
        let shared: BTreeSet<&Transition> = mi.iter().filter(|t| mj.contains(t)).collect();
        fct[i] * fct[j] * shared.iter().map(|t| se[*t] * se[*t]).sum::<f64>()
    });
    let (main, weak) = graph(&before);
    let in_main = |d: &str| main.contains(d);
    let on_bridge = |d: &str| weak.contains(d);
    let refs: Vec<usize> = (0..n).filter(|&i| in_main(&used[i].driver) && !on_bridge(&used[i].driver)).collect();
    let bridged: Vec<usize> = (0..n).filter(|&i| on_bridge(&used[i].driver) && in_main(&used[i].driver)).collect();
    let mut rel: HashMap<usize, f64> = HashMap::new();
    if !bridged.is_empty() && !refs.is_empty() {
        let w: Vec<Want> = used.iter().map(|l| Want { driver: l.driver.clone(), season, wet_weight: 0.0 }).collect();
        let f = skills::fit(obs, cutoff, &w, &Settings { shrink_l: 100.0, ..QUALI })?;
        for &b in &bridged {
            let mut g = DVector::<f64>::zeros(n);
            g[b] += 1.0;
            for &r in &refs {
                g[r] -= 1.0 / refs.len() as f64;
            }
            rel.insert(b, (g.transpose() * &f.cov * &g)[(0, 0)].sqrt());
        }
    }
    let strong: Vec<bool> = (0..n)
        .map(|i| in_main(&used[i].driver) && q_sd[i] <= STRONG_SD && (!on_bridge(&used[i].driver) || rel.get(&i).is_some_and(|&r| r <= STRONG_SD)))
        .collect();
    let mut wet_n: HashMap<&str, usize> = HashMap::new();
    for o in before.iter().filter(|o| o.wet) {
        *wet_n.entry(&o.driver_a).or_default() += 1;
        *wet_n.entry(&o.driver_b).or_default() += 1;
    }
    let sparse_wet: Vec<bool> = used.iter().map(|l| wseg && wet_n.get(l.driver.as_str()).copied().unwrap_or(0) < MIN_WET).collect();
    for (i, l) in used.iter().enumerate() {
        res.drivers.push(DriverRow { team: l.team.clone(), driver: l.driver.clone(), segment: l.segment.clone(), actual_ms: l.time,
                                     projected_ms: l.proj, gap: gap[i], skill: m[i], est: est[i], projected: !miss[&l.driver].is_empty(),
                                     strong: strong[i] });
    }
    let drivers_in_v: BTreeMap<&str, BTreeSet<&str>> = v.iter().fold(BTreeMap::new(), |mut m, r| {
        m.entry(r.team.as_str()).or_default().insert(r.driver.as_str());
        m
    });
    let mut teams: Vec<(usize, Vec<(usize, f64)>, f64)> = Vec::new();
    for t in &entered {
        let ii: Vec<usize> = (0..n).filter(|&i| &used[i].team == t).collect();
        if ii.is_empty() {
            let why = if measured_by_team.contains_key(t) { "no driver with qualifying data before the weekend" } else { "no valid lap" };
            res.cars.push(CarRow { team: t.clone(), unmeasured: Some(why.into()), ..Default::default() });
            continue;
        }
        let k = ii.len();
        let sig = DMatrix::from_fn(k, k, |a, b| fit.cov[(ii[a], ii[b])] + adj_cov[(ii[a], ii[b])] + if a == b { noise } else { 0.0 });
        let wv = sig.lu().solve(&DVector::from_element(k, 1.0)).context("team weights")?;
        let total: f64 = wv.iter().sum();
        let pairs: Vec<(usize, f64)> = ii.iter().copied().zip(wv.iter().map(|w| w / total)).collect();
        let raw: f64 = pairs.iter().map(|&(i, w)| w * est[i]).sum();
        let measured = measured_by_team.get(t).map(|s| s.len()).unwrap_or(0);
        let mut flags = Vec::new();
        if measured < drivers_in_v.get(t.as_str()).map(|s| s.len()).unwrap_or(0) {
            flags.push("one driver measured");
        }
        if measured > k {
            flags.push("rookie in the car");
        }
        if ii.iter().any(|&i| on_bridge(&used[i].driver)) {
            flags.push("weakly linked");
        }
        if ii.iter().any(|&i| sparse_wet[i]) {
            flags.push("sparse wet data");
        }
        if ii.iter().any(|&i| !miss[&used[i].driver].is_empty()) {
            flags.push("projected lap");
        }
        res.cars.push(CarRow {
            team: t.clone(),
            car_raw: Some(raw),
            drivers: ii.iter().map(|&i| format!("{}:{}", used[i].driver, used[i].segment)).collect::<Vec<_>>().join(","),
            flags: flags.join("; "),
            strong: ii.iter().all(|&i| strong[i]),
            ..Default::default()
        });
        let mut sorted = pairs;
        sorted.sort_by(|a, b| used[a.0].driver.cmp(&used[b.0].driver));
        teams.push((res.cars.len() - 1, sorted, raw));
    }
    // joint draws: drivers in id order, Cholesky of the skill terms, shared normals (skills, noise, transitions in label order)
    let mut all: Vec<usize> = teams.iter().flat_map(|t| t.1.iter().map(|p| p.0)).collect::<BTreeSet<_>>().into_iter().collect();
    all.sort_by(|&a, &b| used[a].driver.cmp(&used[b].driver));
    let na = all.len();
    let l = cholesky_lower(&DMatrix::from_fn(na, na, |a, b| fit.cov[(all[a], all[b])]))?;
    let mut gen = Normals::new(&format!("e17b:{draw_key}"));
    let a_mat = gen.matrix(DRAWS, na);
    let b_mat = gen.matrix(DRAWS, na);
    let mut tr_order: Vec<&(Transition, (f64, f64))> = adj.iter().collect();
    tr_order.sort_by_key(|(t, _)| format!("{}-{}", t.0, t.1));
    let c_mat = gen.matrix(DRAWS, tr_order.len());
    let adj_draw: HashMap<&Transition, Vec<f64>> = tr_order
        .iter()
        .enumerate()
        .map(|(c, (tr, (a, s)))| (tr, (0..DRAWS).map(|d| a + s * c_mat[(d, c)]).collect()))
        .collect();
    let pos: HashMap<usize, usize> = all.iter().enumerate().map(|(p, &i)| (i, p)).collect();
    let mut z = DMatrix::<f64>::zeros(DRAWS, na);
    let sn = noise.sqrt();
    for i in 0..na {
        for d in 0..DRAWS {
            let mut acc = 0.0;
            for k in 0..=i {
                acc += a_mat[(d, k)] * l[(i, k)];
            }
            z[(d, i)] = acc + b_mat[(d, i)] * sn;
        }
    }
    let gapd: HashMap<usize, Vec<f64>> = all
        .iter()
        .map(|&i| {
            let ms = &miss[&used[i].driver];
            let v: Vec<f64> = (0..DRAWS)
                .map(|d| {
                    let mut tot = 0.0;
                    for tr in ms {
                        tot += adj_draw[tr][d];
                    }
                    100.0 * (used[i].time * (1.0 - tot / 100.0) / tref - 1.0)
                })
                .collect();
            (i, v)
        })
        .collect();
    let cars: Vec<Vec<f64>> = teams
        .iter()
        .map(|(_, pairs, _)| {
            (0..DRAWS)
                .map(|d| {
                    let mut acc = 0.0;
                    for &(i, w) in pairs {
                        acc += (gapd[&i][d] - m[i] - z[(d, pos[&i])]) * w;
                    }
                    acc
                })
                .collect()
        })
        .collect();
    let nt = teams.len();
    let mut reb = vec![vec![0.0; DRAWS]; nt];
    let mut ranks = vec![vec![0.0; DRAWS]; nt];
    for d in 0..DRAWS {
        let lo = (0..nt).map(|t| cars[t][d]).fold(f64::INFINITY, f64::min);
        for t in 0..nt {
            reb[t][d] = cars[t][d] - lo;
        }
        for t in 0..nt {
            let r = (0..nt).filter(|&u| reb[u][d] < reb[t][d] || (reb[u][d] == reb[t][d] && u < t)).count();
            ranks[t][d] = (r + 1) as f64;
        }
    }
    let min_raw = teams.iter().map(|t| t.2).fold(f64::INFINITY, f64::min);
    for (t, (row, _, raw)) in teams.iter().enumerate() {
        let point = raw - min_raw;
        let c = &mut res.cars[*row];
        c.car_gap_pct = Some(point);
        c.car_gap_s = Some(point * tref / 100000.0);
        c.p_quickest = Some(reb[t].iter().filter(|x| **x == 0.0).count() as f64 / DRAWS as f64);
        c.lo80 = Some(percentile(&mut reb[t].clone(), 10.0));
        c.hi80 = Some(percentile(&mut reb[t].clone(), 90.0));
        c.rank_lo80 = Some(percentile(&mut ranks[t].clone(), 10.0) as i32);
        c.rank_hi80 = Some(percentile(&mut ranks[t].clone(), 90.0) as i32);
    }
    Ok(res)
}

/// Publication coverage of a season (rule C): strongly linked team-sessions of its dry sessions over their entered teams.
pub fn publication(results: &[SessionResult]) -> (usize, usize) {
    let dry: Vec<&SessionResult> = results.iter().filter(|r| r.class == "dry" && r.basis.is_some()).collect();
    (dry.iter().map(|r| r.entered_teams).sum(), dry.iter().map(|r| r.cars.iter().filter(|c| c.strong && c.car_raw.is_some()).count()).sum())
}

#[derive(Debug, Clone)]
pub struct SeasonRow {
    pub as_of: String,
    pub view: &'static str,
    pub team: String,
    pub sessions: usize,
    pub mean_pct: f64,
    pub median_pct: f64,
    pub mean_s: f64,
    pub median_s: f64,
}

/// Season tables as of every event that has a session result: dry sessions with a figure, all sessions and the sessions
/// every team was measured in; the caller rebases.
pub fn season_tables(results: &[SessionResult]) -> Vec<SeasonRow> {
    let counted: Vec<(&str, &str, f64, f64)> = results
        .iter()
        .filter(|r| r.class == "dry")
        .flat_map(|r| r.cars.iter().filter_map(move |c| c.car_gap_pct.map(|g| (r.event.as_str(), c.team.as_str(), g, c.car_gap_s.unwrap()))))
        .collect();
    let events: BTreeSet<&str> = results.iter().filter(|r| r.basis.is_some()).map(|r| r.event.as_str()).collect();
    let mut out = Vec::new();
    for as_of in events {
        let d: Vec<&(&str, &str, f64, f64)> = counted.iter().filter(|c| c.0 <= as_of).collect();
        if d.is_empty() {
            continue;
        }
        let teams: BTreeSet<&str> = d.iter().map(|c| c.1).collect();
        let evs: BTreeSet<&str> = d.iter().map(|c| c.0).collect();
        let common: BTreeSet<&str> =
            evs.into_iter().filter(|e| d.iter().filter(|c| c.0 == *e).map(|c| c.1).collect::<BTreeSet<_>>().is_superset(&teams)).collect();
        for (view, dd) in [("all sessions", d.clone()), ("common sessions", d.iter().copied().filter(|c| common.contains(c.0)).collect())] {
            let mut by: BTreeMap<&str, (Vec<f64>, Vec<f64>)> = BTreeMap::new();
            for c in &dd {
                let e = by.entry(c.1).or_default();
                e.0.push(c.2);
                e.1.push(c.3);
            }
            for (team, (p, s)) in by {
                out.push(SeasonRow { as_of: as_of.to_string(), view, team: team.to_string(), sessions: p.len(),
                                     mean_pct: p.iter().sum::<f64>() / p.len() as f64, median_pct: median(&p),
                                     mean_s: s.iter().sum::<f64>() / s.len() as f64, median_s: median(&s) });
            }
        }
    }
    out
}

// ---------- parity check against the research reference ----------
/// Every qualifying session of the current outputs (retrospective era statistics, as the reference).
pub fn check(archive: &crate::archive::Archive, client: &mut postgres::Client, out: &std::path::Path) -> Result<usize> {
    use crate::team_quali::{season_inputs, SeasonInputs};
    use crate::teammates::unified::Aliases;
    use std::fmt::Write as _;
    std::fs::create_dir_all(out)?;
    let aliases = Aliases::load(archive)?;
    let mut seasons: Vec<SeasonInputs> = Vec::new();
    for r in client.query("select id from analysis.outputs where kind = 'teammates.qualifying' and current order by scope_key", &[])? {
        seasons.push(season_inputs(client, &aliases, r.get(0))?);
    }
    let ids: Vec<i64> = client.query("select id from analysis.outputs where kind = 'teammates.unified' and current order by scope_key", &[])?
        .iter().map(|r| r.get(0)).collect();
    let mut rows = Vec::new();
    for id in ids {
        rows.extend(client.query(&format!("select {} from analysis.teammate_gaps where output_id = $1 and {} order by {}", skills::GAP_COLUMNS,
                                          skills::GAP_FILTER, skills::GAP_ORDER), &[&id])?.iter().map(skills::GapRow::from_row));
    }
    let obs = skills::quali_observations(&rows);
    let starts = skills::check::weekend_starts(archive)?;
    // sessions, E15 info and knockout data, then the era statistics over every knockout session
    struct S<'a> { v: Vec<&'a ValidTime>, info: SessionInfo, ko: Option<Knockout>, cond: &'a Conditions, key: String }
    let mut all: Vec<S> = Vec::new();
    let mut cal = Calibration::default();
    for inp in &seasons {
        let mut by: BTreeMap<SessKey, Vec<&ValidTime>> = BTreeMap::new();
        for r in inp.valid.iter().filter(|r| !crate::pipeline::is_sealed(&r.event)) {
            by.entry((r.event.clone(), r.session.clone())).or_default().push(r);
        }
        for (k, v) in by {
            let owned: Vec<ValidTime> = v.iter().map(|r| (*r).clone()).collect();
            let (info, _) = crate::team_quali::measure(&owned, &inp.cond);
            let ko = knockout(&v, &info.class);
            if let Some(ko) = &ko {
                cal.add(&k, ko);
            }
            let key = inp.session_ids.get(&k).cloned().unwrap_or_else(|| format!("{}/{}", k.0, k.1));
            all.push(S { v, info, ko, cond: &inp.cond, key });
        }
    }
    let f = |v: Option<f64>| v.map(|x| format!("{x:.17e}")).unwrap_or_default();
    let mut ses = String::from("event,session,team,cls,unmeasured,basis,car_raw,drivers,flags,strong,car_gap_pct,car_gap_s,lo80,hi80,p_quickest,rank_lo80,rank_hi80\n");
    let mut drv = String::from("event,session,team,driver,segment,actual_ms,projected_ms,gap,skill,est,projected,strong\n");
    let mut sea = String::from("season,as_of,view,team,sessions,mean_pct,median_pct,mean_s,median_s\n");
    let mut pubs = String::from("season,team_sessions,strong\n");
    let mut by_season: BTreeMap<String, Vec<SessionResult>> = BTreeMap::new();
    for s in &all {
        let k = (s.info.event.clone(), s.info.session.clone());
        let knock = s.ko.as_ref().map(|ko| (ko, cal.adjustments(&k, ko)));
        let r = session(&s.v, &s.info, knock, s.cond, &obs, starts[&s.info.event], &s.key)?;
        for c in &r.cars {
            let _ = writeln!(ses, "{},{},{},{},\"{}\",{},{},\"{}\",{},{},{},{},{},{},{},{},{}", r.event, r.session, c.team, r.class,
                             c.unmeasured.clone().unwrap_or_default(), r.basis.clone().unwrap_or_default(), f(c.car_raw), c.drivers, c.flags,
                             c.strong, f(c.car_gap_pct), f(c.car_gap_s), f(c.lo80), f(c.hi80), f(c.p_quickest),
                             c.rank_lo80.map(|x| x.to_string()).unwrap_or_default(), c.rank_hi80.map(|x| x.to_string()).unwrap_or_default());
        }
        for d in &r.drivers {
            let _ = writeln!(drv, "{},{},{},{},{},{},{},{},{},{},{},{}", r.event, r.session, d.team, d.driver, d.segment, d.actual_ms,
                             f(Some(d.projected_ms)), f(Some(d.gap)), f(Some(d.skill)), f(Some(d.est)), d.projected, d.strong);
        }
        by_season.entry(r.event[..4].to_string()).or_default().push(r);
    }
    for (season, rs) in &by_season {
        for t in season_tables(rs) {
            let _ = writeln!(sea, "{season},{},{},{},{},{},{},{},{}", t.as_of, t.view, t.team, t.sessions, f(Some(t.mean_pct)), f(Some(t.median_pct)),
                             f(Some(t.mean_s)), f(Some(t.median_s)));
        }
        let (n, s) = publication(rs);
        let _ = writeln!(pubs, "{season},{n},{s}");
    }
    std::fs::write(out.join("sessions.csv"), ses)?;
    std::fs::write(out.join("driver_links.csv"), drv)?;
    std::fs::write(out.join("season.csv"), sea)?;
    std::fs::write(out.join("publication.csv"), pubs)?;
    Ok(all.len())
}
