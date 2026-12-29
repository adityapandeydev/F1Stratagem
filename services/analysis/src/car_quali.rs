//! Car-only qualifying pace (measurement 4, adopted E17b "all segments" + publication rule C), 1996 on. Per qualifying session:
//! - knockout sessions (dry or uncertain, two or more segments): each driver's best lap of the latest segment he ran, projected
//!   to the final segment by the session's own segment improvement - the median gain of the "bubble" drivers (the slowest 5 that
//!   went from Q1 to Q2, the slowest 3 from Q2 to Q3, plus any driver tied with the last of them; from 2018 only those on the
//!   same tyre in both segments). With fewer than
//!   two bubble drivers the era's typical improvement is used. Its uncertainty: the era's scatter of single drivers around their
//!   session's improvement, over the square root of the bubble size (fallback: the scatter of the session medians);
//! - other sessions: one segment for the whole field (mixed: E15's window; otherwise Q1, else the single segment).
//! Car estimate from driver d = projected gap_d - (qualifying skill q[d] (+ what the rain adds in a wet segment)), the driver skill of
//! the site as known before the weekend ([`crate::level::skill`]); teams combined by GLS (skill covariance + single-lap noise + the shared covariance of the
//! segment adjustments both drivers were projected through); quickest car = 0; ranges, P(quickest) and rank ranges from 4,000
//! joint draws (shared normals keyed by the archive session id, before 2018 "<event>/<session>").
//!
//! Era statistics (`Calibration`) pool sessions; how they are versioned for production is decided separately (forward-only
//! recalibration). The parity check uses the retrospective form of the research reference: every session of the era except
//! the session itself.

use crate::car_race::{cholesky_lower, percentile};
use crate::level::skill::{Kind, Weekend};
use crate::normals::Normals;
use crate::team_quali::{segment_order, Conditions, SessionInfo, ValidTime};
use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const DRAWS: usize = 4000;
/// How unsure a one-lap skill may be for a published car, in % (the race keeps its own limit). Before 2008 no car is published: a fifth to
/// a third of the field would not be sure enough, on some days the quickest car, and the list would mislead.
pub fn strong_sd(event: &str) -> f64 {
    if event[..4].parse::<i32>().is_ok_and(|y| y < 2008) { 0.0 } else { 0.35 }
}
pub const MIN_WET: i32 = 3;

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

/// Earlier comparable sessions needed per transition before the era's estimated spreads replace the defaults.
pub const MIN_CAL: usize = 5;
/// Conservative defaults while a transition's calibration is still building (documented: just above the largest era
/// estimates, 0.53 % single-driver and 0.38 % between session medians, over 2006-2026).
pub const DEFAULT_DRIVER_SD: f64 = 0.6;
pub const DEFAULT_MEDIAN_SD: f64 = 0.4;

/// One transition's adjustment for a session: the improvement (None: unknown), its SE, and how it was obtained.
#[derive(Debug, Clone)]
pub struct Adjustment {
    pub tr: Transition,
    pub improvement: Option<f64>,
    pub se: f64,
    /// "session" (its own bubble), "calibration" (era fallback) or "unavailable".
    pub source: &'static str,
    pub own_drivers: usize,
    /// Comparable sessions the statistics came from (production: earlier dry sessions of the era with >= 2 bubble drivers).
    pub calibration_sessions: usize,
    /// The documented default spread was used.
    pub building: bool,
}

/// Every knockout session's bubble gains, for the era statistics.
#[derive(Debug, Default, Clone)]
pub struct Calibration {
    sessions: Vec<(SessKey, &'static str, String, Vec<(Transition, Vec<f64>)>)>,
}

impl Calibration {
    pub fn add(&mut self, key: &SessKey, class: &str, k: &Knockout) {
        let trans = k.trans.iter().map(|(tr, _)| (tr.clone(), k.bubble_gains(tr))).collect();
        self.sessions.push((key.clone(), k.era, class.to_string(), trans));
    }

    /// (session medians, single-driver deviations) of the sessions `keep` admits, for one era and transition.
    fn pool(&self, era: &str, tr: &Transition, keep: impl Fn(&SessKey, &str) -> bool) -> (Vec<f64>, Vec<f64>) {
        let (mut meds, mut devs) = (Vec::new(), Vec::new());
        for (key, e, class, trans) in &self.sessions {
            if *e != era || !keep(key, class) {
                continue;
            }
            let Some((_, g)) = trans.iter().find(|(t, _)| t == tr) else { continue };
            if g.is_empty() {
                continue;
            }
            let m = median(g);
            if g.len() >= 2 {
                meds.push(m);
            }
            devs.extend(g.iter().map(|x| x - m));
        }
        (meds, devs)
    }

    /// Only DRY sessions of the same era at EARLIER events. With fewer than MIN_CAL of them (counted per
    /// transition, sessions with >= 2 bubble drivers) the spreads are the documented defaults ("calibration still building"),
    /// and without the session's own improvement there is no fallback point: the transition is unavailable.
    pub fn production(&self, key: &SessKey, k: &Knockout) -> Vec<Adjustment> {
        k.trans
            .iter()
            .map(|(tr, _)| {
                let g = k.bubble_gains(tr);
                let (meds, devs) = self.pool(k.era, tr, |s, class| class == "dry" && s.0 < key.0);
                let ready = meds.len() >= MIN_CAL;
                let ind = if ready && devs.len() > 1 { sd1(&devs) } else { DEFAULT_DRIVER_SD };
                let (a, se, source, building) = if g.len() >= 2 {
                    (Some(median(&g)), ind / (g.len() as f64).sqrt(), "session", !ready)
                } else if ready {
                    (Some(median(&meds)), sd1(&meds), "calibration", false)
                } else {
                    (None, DEFAULT_MEDIAN_SD, "unavailable", true)
                };
                Adjustment { tr: tr.clone(), improvement: a, se, source, own_drivers: g.len(), calibration_sessions: meds.len(), building }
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
    /// Why a driver is or is not strongly linked: main teammate grid, bridge side, skill SD, SD relative to the weekend's
    /// non-bridge main-grid drivers (bridge-side drivers only).
    pub in_main: bool,
    pub bridge_side: bool,
    pub skill_sd: f64,
    pub rel_sd: Option<f64>,
}

/// What the combined (race + qualifying) car-only index needs from one qualifying session, stored exactly (JSON).
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct QualiIngredients {
    /// Drivers used (compared with a teammate before the weekend), in the session's order.
    pub drivers: Vec<String>,
    pub teams: Vec<String>,
    pub time_ms: Vec<f64>,
    /// Projected gap %, skill term, single-lap noise variance, rule-C link per driver.
    pub gap: Vec<f64>,
    pub skill: Vec<f64>,
    pub noise: Vec<f64>,
    pub strong: Vec<bool>,
    /// Transitions each driver's lap was projected through ("Q1-Q2"), and each transition's (improvement %, SE).
    pub miss: Vec<Vec<String>>,
    pub adj: BTreeMap<String, (f64, f64)>,
    pub tref: f64,
    pub class: String,
    pub wet: bool,
    pub cov: Vec<Vec<f64>>,
    /// Team -> (driver index, GLS weight) in the session's order.
    pub weights: BTreeMap<String, Vec<(usize, f64)>>,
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
    pub adjustments: Vec<Adjustment>,
    pub ingredients: Option<QualiIngredients>,
}

/// One driver's lap (ms): as driven, and projected.
pub struct Lap {
    pub driver: String,
    pub team: String,
    pub segment: String,
    pub time: f64,
    pub proj: f64,
}

/// A session's laps on one scale, quickest first.
pub struct Projected {
    pub laps: Vec<Lap>,
    /// Per driver the transitions the lap was projected through, and each transition's (improvement %, SE).
    miss: HashMap<String, Vec<Transition>>,
    adj: Vec<(Transition, (f64, f64))>,
    /// Team -> drivers whose lap would need an unknown improvement.
    not_projectable: BTreeMap<String, Vec<String>>,
    basis: String,
}

/// Every driver's lap of a session on one scale: projected to the final segment, or of one segment common to the field (None: there is
/// no such segment). `knock`: the session's knockout adjustments (None: one segment).
pub fn projected(v: &[&ValidTime], info: &SessionInfo, knock: Option<&(&Knockout, Vec<Adjustment>)>) -> Option<Projected> {
    let ok: Vec<&&ValidTime> = v.iter().filter(|r| r.time_ms.is_some()).collect();
    // drivers whose lap would need an unavailable transition: left out (their team says why)
    let basis;
    let mut not_projectable: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let (laps, miss, adj): (Vec<Lap>, HashMap<String, Vec<Transition>>, Vec<(Transition, (f64, f64))>) = if let Some((k, adjs)) = knock {
        let adj: Vec<(Transition, (f64, f64))> = adjs.iter().filter_map(|a| a.improvement.map(|i| (a.tr.clone(), (i, a.se)))).collect();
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
            if m.iter().any(|tr| !adj.iter().any(|(x, _)| x == tr)) {
                not_projectable.entry(r.team.clone()).or_default().push(d.to_string());
                continue;
            }
            let mut tot = 0.0;
            for tr in &m {
                tot += adj.iter().find(|(x, _)| x == tr).unwrap().1 .0;
            }
            laps.push(Lap { driver: d.to_string(), team: r.team.clone(), segment: r.segment.clone(), time: t, proj: t * (1.0 - tot / 100.0) });
            miss.insert(d.to_string(), m);
        }
        laps.sort_by(|a, b| segment_order(&b.segment).cmp(&segment_order(&a.segment)).then(a.time.total_cmp(&b.time)).then(a.driver.cmp(&b.driver)));
        basis = "all segments".to_string();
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
        let seg = seg?;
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
        basis = format!("common segment {seg}");
        (laps, miss, Vec::new())
    };
    Some(Projected { laps, miss, adj, not_projectable, basis })
}

/// One session. `v`: all its valid-time rows; `info`: its E15 session; `adj`: its knockout adjustments (None: one segment);
/// `skill`: every driver's as known before the weekend; `draw_key`: archive session id or "<event>/<session>".
pub fn session(
    v: &[&ValidTime],
    info: &SessionInfo,
    knock: Option<(&Knockout, Vec<Adjustment>)>,
    cond: &Conditions,
    skill: &Weekend,
    draw_key: &str,
) -> Result<SessionResult> {
    let (ev, ses) = (info.event.clone(), info.session.clone());
    let entered: BTreeSet<String> = v.iter().map(|r| r.team.clone()).collect();
    let mut res = SessionResult { event: ev.clone(), session: ses.clone(), class: info.class.clone(), basis: None, entered_teams: entered.len(),
                                  cars: Vec::new(), drivers: Vec::new(),
                                  adjustments: knock.as_ref().map(|(_, a)| a.clone()).unwrap_or_default(), ingredients: None };
    if info.class == "unknown" {
        res.cars.extend(entered.iter().map(|team| CarRow {
            team: team.clone(), unmeasured: Some("segment conditions unknown".into()), ..Default::default()
        }));
        return Ok(res);
    }
    let unavailable: Vec<String> = knock.as_ref().map(|(_, a)| a.iter().filter(|x| x.improvement.is_none()).map(|x| format!("{}-{}", x.tr.0, x.tr.1)).collect())
        .unwrap_or_default();
    let building: Vec<(Transition, usize)> =
        knock.as_ref().map(|(_, a)| a.iter().filter(|x| x.building && x.improvement.is_some()).map(|x| (x.tr.clone(), x.calibration_sessions)).collect())
            .unwrap_or_default();
    let Some(Projected { mut laps, miss, adj, not_projectable, basis }) = projected(v, info, knock.as_ref()) else {
        for t in &entered {
            res.cars.push(CarRow { team: t.clone(), unmeasured: Some("no common segment (E15 window)".into()), ..Default::default() });
        }
        return Ok(res);
    };
    res.basis = Some(basis);
    let tref = laps.iter().map(|l| l.proj).fold(f64::INFINITY, f64::min);
    let measured_by_team: BTreeMap<String, BTreeSet<String>> = laps.iter().fold(BTreeMap::new(), |mut m, l| {
        m.entry(l.team.clone()).or_default().insert(l.driver.clone());
        m
    });
    laps.retain(|l| skill.seen(&l.driver));
    let used = laps;
    let missing = |t: &String| if measured_by_team.contains_key(t) {
        "no driver compared with a teammate before the weekend".to_string()
    } else if not_projectable.contains_key(t) {
        format!("segment improvement unknown ({}): too few comparable drivers in the session and segment calibration still building",
                unavailable.join(", "))
    } else {
        "no valid lap".to_string()
    };
    if used.is_empty() {
        res.basis = None;
        res.cars.extend(entered.iter().map(|t| CarRow {
            team: t.clone(), unmeasured: Some(missing(t)), ..Default::default()
        }));
        return Ok(res);
    }
    let n = used.len();
    let wseg = (info.class == "wet" || info.class == "mixed")
        && cond.get(&(ev.clone(), ses.clone(), used[0].segment.clone())).is_some_and(|c| c.0 == "wet or mixed");
    let names: Vec<&str> = used.iter().map(|l| l.driver.as_str()).collect();
    let (m, fit_cov) = skill.terms(Kind::Lap, &names, &vec![if wseg { 1.0 } else { 0.0 }; n]);
    let q_sd: Vec<f64> = names.iter().map(|d| skill.figures(Kind::Lap, d)[0].1).collect();
    let gap: Vec<f64> = used.iter().map(|l| 100.0 * (l.proj / tref - 1.0)).collect();
    let est: Vec<f64> = (0..n).map(|i| gap[i] - m[i]).collect();
    let spread = crate::calibration::quali_noise(&ev).value;
    let tq = if wseg { spread.wet } else { spread.dry };
    let noise = tq * tq / 2.0;
    let se: HashMap<&Transition, f64> = adj.iter().map(|(tr, (_, s))| (tr, *s)).collect();
    let fct: Vec<f64> = used.iter().map(|l| l.time / tref).collect();
    let adj_cov = DMatrix::from_fn(n, n, |i, j| {
        let (mi, mj) = (&miss[&used[i].driver], &miss[&used[j].driver]);
        let shared: BTreeSet<&Transition> = mi.iter().filter(|t| mj.contains(t)).collect();
        fct[i] * fct[j] * shared.iter().map(|t| se[*t] * se[*t]).sum::<f64>()
    });
    let in_main = |d: &str| skill.in_main(d);
    let on_bridge = |d: &str| skill.on_bridge(d);
    let refs: Vec<usize> = (0..n).filter(|&i| in_main(&used[i].driver) && !on_bridge(&used[i].driver)).collect();
    let bridged: Vec<usize> = (0..n).filter(|&i| on_bridge(&used[i].driver) && in_main(&used[i].driver)).collect();
    let others: Vec<&str> = refs.iter().map(|&i| names[i]).collect();
    let rel: HashMap<usize, f64> = if others.is_empty() { HashMap::new() } else { bridged.iter().map(|&i| (i, skill.against(Kind::Lap, names[i], &others))).collect() };
    let limit = strong_sd(&ev);
    let strong: Vec<bool> = (0..n)
        .map(|i| in_main(&used[i].driver) && q_sd[i] <= limit && (!on_bridge(&used[i].driver) || rel.get(&i).is_some_and(|&r| r <= limit)))
        .collect();
    let sparse_wet: Vec<bool> = names.iter().map(|d| wseg && skill.comparisons(Kind::Lap, d).1 < MIN_WET).collect();
    for (i, l) in used.iter().enumerate() {
        res.drivers.push(DriverRow { team: l.team.clone(), driver: l.driver.clone(), segment: l.segment.clone(), actual_ms: l.time,
                                     projected_ms: l.proj, gap: gap[i], skill: m[i], est: est[i], projected: !miss[&l.driver].is_empty(),
                                     strong: strong[i], in_main: in_main(&l.driver), bridge_side: on_bridge(&l.driver), skill_sd: q_sd[i],
                                     rel_sd: rel.get(&i).copied() });
    }
    let drivers_in_v: BTreeMap<&str, BTreeSet<&str>> = v.iter().fold(BTreeMap::new(), |mut m, r| {
        m.entry(r.team.as_str()).or_default().insert(r.driver.as_str());
        m
    });
    let mut teams: Vec<(usize, Vec<(usize, f64)>, f64)> = Vec::new();
    let mut weights: BTreeMap<String, Vec<(usize, f64)>> = BTreeMap::new();
    for t in &entered {
        let ii: Vec<usize> = (0..n).filter(|&i| &used[i].team == t).collect();
        if ii.is_empty() {
            res.cars.push(CarRow { team: t.clone(), unmeasured: Some(missing(t)), ..Default::default() });
            continue;
        }
        let k = ii.len();
        let sig = DMatrix::from_fn(k, k, |a, b| fit_cov[(ii[a], ii[b])] + adj_cov[(ii[a], ii[b])] + if a == b { noise } else { 0.0 });
        let wv = sig.lu().solve(&DVector::from_element(k, 1.0)).context("team weights")?;
        let total: f64 = wv.iter().sum();
        let pairs: Vec<(usize, f64)> = ii.iter().copied().zip(wv.iter().map(|w| w / total)).collect();
        let raw: f64 = pairs.iter().map(|&(i, w)| w * est[i]).sum();
        weights.insert(t.clone(), pairs.clone());
        let measured = measured_by_team.get(t).map(|s| s.len()).unwrap_or(0);
        let mut flags: Vec<String> = Vec::new();
        let dropped = not_projectable.get(t).map(|v| v.len()).unwrap_or(0);
        if measured + dropped < drivers_in_v.get(t.as_str()).map(|s| s.len()).unwrap_or(0) {
            flags.push("one driver measured".into());
        }
        if dropped > 0 {
            flags.push("a lap could not be projected".into());
        }
        if measured > k {
            flags.push("rookie in the car".into());
        }
        if ii.iter().any(|&i| on_bridge(&used[i].driver)) {
            flags.push("weakly linked".into());
        }
        if ii.iter().any(|&i| sparse_wet[i]) {
            flags.push("sparse wet data".into());
        }
        if ii.iter().any(|&i| !miss[&used[i].driver].is_empty()) {
            flags.push("projected lap".into());
        }
        let building: Vec<String> = building
            .iter()
            .filter(|(tr, _)| ii.iter().any(|&i| miss[&used[i].driver].contains(tr)))
            .map(|(tr, n)| format!("{}-{}: {n} earlier sessions", tr.0, tr.1))
            .collect();
        if !building.is_empty() {
            flags.push(format!("segment calibration still building ({})", building.join("; ")));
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
    let label = |t: &Transition| format!("{}-{}", t.0, t.1);
    res.ingredients = Some(QualiIngredients {
        drivers: used.iter().map(|l| l.driver.clone()).collect(),
        teams: used.iter().map(|l| l.team.clone()).collect(),
        time_ms: used.iter().map(|l| l.time).collect(),
        gap: gap.clone(),
        skill: m.clone(),
        noise: vec![noise; n],
        strong: strong.clone(),
        miss: used.iter().map(|l| miss[&l.driver].iter().map(label).collect()).collect(),
        adj: adj.iter().map(|(t, a)| (label(t), *a)).collect(),
        tref,
        class: info.class.clone(),
        wet: wseg,
        cov: (0..n).map(|i| (0..n).map(|j| fit_cov[(i, j)]).collect()).collect(),
        weights: weights.clone(),
    });
    // joint draws: drivers in id order, Cholesky of the skill terms, shared normals (skills, noise, transitions in label order)
    let mut all: Vec<usize> = teams.iter().flat_map(|t| t.1.iter().map(|p| p.0)).collect::<BTreeSet<_>>().into_iter().collect();
    all.sort_by(|&a, &b| used[a].driver.cmp(&used[b].driver));
    let na = all.len();
    let l = cholesky_lower(&DMatrix::from_fn(na, na, |a, b| fit_cov[(all[a], all[b])]))?;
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

// ---------- pipeline output: `pace.car_qualifying`, one target per season ----------

/// First season whose knockout sessions are comparable with this season's (same qualifying format): the calibration pool.
pub fn era_start(season: i64) -> i64 {
    match season {
        s if s < 2006 => s,
        s if s < 2010 => 2006,
        s if s < 2018 => 2010,
        _ => 2018,
    }
}

pub struct CarQualifyingPace {
    /// B6 and E15 fingerprints per season in this run.
    up: crate::threads::Once<[HashMap<String, String>; 2]>,
}

impl CarQualifyingPace {
    pub fn new() -> Self {
        CarQualifyingPace { up: Default::default() }
    }

    fn upstream(&self, data: &crate::pipeline::versions::DataVersions) -> Result<&[HashMap<String, String>; 2]> {
        use crate::pipeline::Product;
        self.up.get_or_make(|| {
            let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), crate::pipeline::fingerprint::fingerprint(p.kind(), &t.inputs))).collect())
            };
            Ok([
                fp(&crate::teammates::qualifying::TeammatesQualifying::new())?,
                fp(&crate::team_quali::TeamQualifyingPace::new())?,
            ])
        })?;
        Ok(self.up.get().unwrap())
    }
}

impl Default for CarQualifyingPace {
    fn default() -> Self {
        Self::new()
    }
}

fn output_id(tx: &mut postgres::Transaction, kind: &str, scope: &str, fp: &str) -> Result<i64> {
    Ok(tx
        .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                   &[&kind, &scope, &fp])?
        .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
        .get(0))
}

/// E15's stored sessions of one output (class and comparison window are what this measurement uses).
fn e15_sessions(tx: &mut postgres::Transaction, out: i64) -> Result<HashMap<SessKey, SessionInfo>> {
    Ok(tx
        .query("select event_key, session, segments, entered_teams, class, comparison_window, unmeasured from analysis.team_quali_sessions
                where output_id = $1", &[&out])?
        .iter()
        .map(|r| {
            let (e, s): (String, String) = (r.get(0), r.get(1));
            let split = |x: String| x.split(',').filter(|v| !v.is_empty()).map(String::from).collect::<Vec<_>>();
            let info = SessionInfo {
                event: e.clone(),
                session: s.clone(),
                segments: split(r.get(2)),
                entered_teams: r.get::<_, i32>(3) as usize,
                class: r.get(4),
                window: r.get::<_, Option<String>>(5).map(split),
                unmeasured: r.get(6),
                links: Vec::new(),
                s_status: None,
            };
            ((e, s), info)
        })
        .collect())
}

/// One session of a season as stored: its valid times, its class and window, and its knockout data.
type Held = (SessKey, Vec<ValidTime>, SessionInfo, Option<Knockout>);

/// A season's sessions, and those of its era before it for the calibration (earlier dry sessions only).
struct Loaded {
    cal: Calibration,
    own: Vec<Held>,
    cond: Conditions,
    ids: HashMap<SessKey, String>,
}

/// From the exact outputs the target names, from the first season of the era on.
fn load_season(tx: &mut postgres::Transaction, target: &crate::pipeline::Target, season: i64) -> Result<Loaded> {
    let aliases = crate::teammates::unified::Aliases::load()?;
    let mut out = Loaded { cal: Calibration::default(), own: vec![], cond: HashMap::new(), ids: HashMap::new() };
    for z in era_start(season)..=season {
        let scope = z.to_string();
        let b6 = output_id(tx, "teammates.qualifying", &scope, &target.inputs[&format!("teammates.qualifying/{z}")])?;
        let e15 = output_id(tx, "pace.team_qualifying", &scope, &target.inputs[&format!("pace.team_qualifying/{z}")])?;
        let inp = crate::team_quali::season_inputs(tx, &aliases, b6)?;
        let infos = e15_sessions(tx, e15)?;
        let mut by: BTreeMap<SessKey, Vec<ValidTime>> = BTreeMap::new();
        for r in inp.valid.into_iter().filter(|r| !crate::pipeline::is_sealed(&r.event)) {
            by.entry((r.event.clone(), r.session.clone())).or_default().push(r);
        }
        for (k, v) in by {
            let info = infos.get(&k).with_context(|| format!("no team qualifying session {k:?}"))?.clone();
            let refs: Vec<&ValidTime> = v.iter().collect();
            let ko = knockout(&refs, &info.class);
            if let Some(ko) = &ko {
                out.cal.add(&k, &info.class, ko);
            }
            if z == season {
                out.own.push((k, v, info, ko));
            }
        }
        out.cond.extend(inp.cond);
        out.ids.extend(inp.session_ids);
    }
    Ok(out)
}

/// One session's laps on one scale, with how many teams set one.
pub struct ProjectedSession {
    pub info: SessionInfo,
    pub teams: usize,
    pub laps: Vec<Lap>,
}

/// Every session of a season with laps on one scale, in (event, session) order.
pub fn projected_season(tx: &mut postgres::Transaction, target: &crate::pipeline::Target, season: i64) -> Result<Vec<ProjectedSession>> {
    let l = load_season(tx, target, season)?;
    Ok(l.own.iter().filter_map(|(k, v, info, ko)| {
        let refs: Vec<&ValidTime> = v.iter().collect();
        let p = projected(&refs, info, ko.as_ref().map(|ko| (ko, l.cal.production(k, ko))).as_ref())?;
        let teams = v.iter().filter(|r| r.time_ms.is_some()).map(|r| &r.team).collect::<BTreeSet<_>>().len();
        Some(ProjectedSession { info: info.clone(), teams, laps: p.laps })
    }).collect())
}

impl crate::pipeline::Product for CarQualifyingPace {
    fn kind(&self) -> &'static str {
        "pace.car_qualifying"
    }

    fn stage(&self) -> crate::pipeline::Stage {
        crate::pipeline::Stage::Measurement
    }

    fn targets(&self, data: &crate::pipeline::versions::DataVersions) -> Result<Vec<crate::pipeline::Target>> {
        let [b6, e15] = self.upstream(data)?;
        let aliases = crate::pipeline::fingerprint::sha256(&std::fs::read(
            crate::teammates::qualifying::history_dir().join(crate::teammates::unified::ALIASES))?);
        let mut out = Vec::new();
        for season in b6.keys() {
            let y: i64 = season.parse()?;
            let mut inputs = crate::pipeline::fingerprint::Inputs::new();
            for z in era_start(y)..=y {
                let z = z.to_string();
                for (name, m) in [("teammates.qualifying", b6), ("pace.team_qualifying", e15)] {
                    let fp = m.get(&z).with_context(|| format!("no {name} target for {z}"))?;
                    inputs.insert(format!("{name}/{z}"), fp.clone());
                }
            }
            inputs.extend(data.skills.inputs(data, y)?);
            inputs.insert("f1data/history/team-aliases".into(), aliases.clone());
            inputs.insert("calibration/quali-noise".into(), crate::calibration::identity(crate::calibration::QUALI_NOISE));
            out.push(crate::pipeline::Target { scope_key: season.clone(), as_of_event: String::new(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &crate::pipeline::Target, data: &crate::pipeline::versions::DataVersions, tx: &mut postgres::Transaction,
               out_id: i64) -> Result<()> {
        let season: i64 = target.scope_key.parse()?;
        let Loaded { cal, own, cond: cond_all, ids: ids_all } = load_season(tx, target, season)?;
        let mut results = Vec::new();
        for (k, v, info, ko) in &own {
            let skill = data.skills.weekend(data, tx, &k.0)?;
            let refs: Vec<&ValidTime> = v.iter().collect();
            let knock = ko.as_ref().map(|ko| (ko, cal.production(k, ko)));
            let key = ids_all.get(k).cloned().unwrap_or_else(|| format!("{}/{}", k.0, k.1));
            results.push(session(&refs, info, knock, &cond_all, &skill, &key)?);
        }
        write_season(tx, out_id, season, &results)
    }
}

fn write_season(tx: &mut postgres::Transaction, out_id: i64, season: i64, results: &[SessionResult]) -> Result<()> {
    let y = season as i32;
    let mut car_quali_pace_rows = crate::rows::Rows::of(
        tx,
        "analysis.car_quali_pace",
        "output_id, event_key, season, round, session, team_id, class, basis, unmeasured, car_gap_pct,
         car_gap_s, lo80, hi80, p_quickest, rank_lo80, rank_hi80, drivers, flags, strongly_linked_c",
    )?;
    let mut car_quali_ingredients_rows = crate::rows::Rows::of(
        tx,
        "analysis.car_quali_ingredients",
        "output_id, event_key, session, ingredients",
    )?;
    let mut car_quali_drivers_rows = crate::rows::Rows::of(
        tx,
        "analysis.car_quali_drivers",
        "output_id, event_key, session, team_id, driver_id, segment, actual_ms, projected_ms, gap_pct,
         skill_term, car_estimate, projected, strongly_linked_c, in_main, bridge_side, skill_sd, rel_sd",
    )?;
    for r in results {
        let round: i32 = r.event[5..].parse()?;
        for c in &r.cars {
            car_quali_pace_rows.add(&[&out_id, &r.event, &y, &round, &r.session, &c.team, &r.class, &r.basis, &c.unmeasured, &c.car_gap_pct, &c.car_gap_s, &c.lo80,
                  &c.hi80, &c.p_quickest, &c.rank_lo80, &c.rank_hi80, &c.drivers, &c.flags, &(c.strong && c.car_raw.is_some())])?;
        }
        if let Some(ing) = &r.ingredients {
            car_quali_ingredients_rows.add(&[&out_id, &r.event, &r.session, &serde_json::to_string(ing)?])?;
        }
        for d in &r.drivers {
            car_quali_drivers_rows.add(&[&out_id, &r.event, &r.session, &d.team, &d.driver, &d.segment, &d.actual_ms, &d.projected_ms, &d.gap, &d.skill, &d.est,
                  &d.projected, &d.strong, &d.in_main, &d.bridge_side, &d.skill_sd, &d.rel_sd])?;
        }
    }
    car_quali_pace_rows.save(tx)?;
    car_quali_ingredients_rows.save(tx)?;
    car_quali_drivers_rows.save(tx)?;
    let (n, strong) = publication(results);
    let share = (n > 0).then(|| strong as f64 / n as f64);
    tx.execute(
        "insert into analysis.car_quali_publication (output_id, season, team_sessions, strongly_linked, share, publishable) values ($1,$2,$3,$4,$5,$6)",
        &[&out_id, &y, &(n as i32), &(strong as i32), &share, &share.is_some_and(|s| s >= 0.75)],
    )?;
    Ok(())
}


#[cfg(test)]
mod availability_tests {
    use super::*;

    #[test]
    fn unknown_conditions_and_no_prior_driver_observations_retain_the_entrant() {
        let lap = ValidTime { event: "2027-01".into(), session: "qualifying".into(), segment: "Q1".into(),
            driver: "driver".into(), team: "team".into(), time_ms: Some(80_000.0), compound: None };
        for (class, why) in [("unknown", "segment conditions unknown"), ("dry", "no driver compared with a teammate before the weekend")] {
            let info = SessionInfo { event: lap.event.clone(), session: lap.session.clone(), class: class.into(),
                entered_teams: 1, segments: vec!["Q1".into()], window: Some(vec!["Q1".into()]),
                unmeasured: None, links: vec![], s_status: None };
            let result = session(&[&lap], &info, None, &Conditions::new(), &Weekend::known(&[]), "test").unwrap();
            assert!(result.basis.is_none());
            assert_eq!(result.cars.len(), 1);
            assert_eq!(result.cars[0].unmeasured.as_deref(), Some(why));
            assert_eq!(result.cars[0].team, lap.team);
        }
    }
}
