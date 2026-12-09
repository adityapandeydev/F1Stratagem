//! Driver skills from teammate gaps (the unified teammate table), fitted per event on everything available before the event
//! weekend, with posterior uncertainty. Penalties are Gaussian priors, so one weighted least-squares solve gives the posterior
//! mean (the normal equations) and covariance (their inverse).
//!
//! Race skill (adopted: D13 M0 settings + older dry race history, no qualifying transfer): per driver and season a dry skill
//! r[d,s], per driver a wet adjustment w[d]. A gap = (r_b - r_a) + wet x (w_b - w_a). Observation variance: c x (stated range
//! variance of both drivers) + tau^2 for 2018-on races; for 1996-2017 times-only gaps the median 2018-on variance + 0.29^2
//! (dry), or + 0.97^2 for the races found wet or mixed and those whose weather could not be decided, which enter as wet
//! observations (test 2, adopted 2026-12-09: the times-only method disagrees with the full method by 0.97 % SD on 2018-on
//! wet and mixed races).
//! Priors: season drift (r[d,s] - r[d,s'])^2 / (D^2 |s - s'|) between a driver's consecutive seasons, r^2 / L^2, w^2 / W^2.
//! A race driver's term = r + share x w (share = the driver's laps on intermediate or wet tyres).
//!
//! Qualifying skill (adopted: D13 correction settings): q[d,s] and a qualifying wet adjustment, the same structure, pair spreads
//! 0.45 % (dry segments) and 1.40 % (wet segments).

use anyhow::{Context, Result};
use nalgebra::{DMatrix, DVector};
use std::collections::{BTreeMap, HashMap};

pub const Z80: f64 = 1.2816;

/// Two drivers who never shared a team are compared through the chain of teammates linking them. Test 3a (adopted
/// 2026-12-09): the stated 80 % range of such a skill difference holds (76-86 %) except for the weakest-linked chains (stated
/// SD over 0.26 % of lap time: 72 %), whose SD is widened 1.2x before a range is stated.
pub const CHAIN_WEAK_SD: f64 = 0.26;
pub const CHAIN_WIDEN: f64 = 1.2;

/// The SD to state for a cross-team skill difference whose posterior SD is `sd` (% of lap time).
pub fn chain_comparison_sd(sd: f64) -> f64 {
    if sd > CHAIN_WEAK_SD { sd * CHAIN_WIDEN } else { sd }
}

#[derive(Debug, Clone, Copy)]
pub struct Settings {
    pub c: f64,
    pub tau: f64,
    pub drift_d: f64,
    pub shrink_l: f64,
    pub wet_w: f64,
    pub history_extra_var: f64,
    /// Extra measurement variance of 1996-2017 times-only race gaps in wet, mixed or undecided weather (entered as wet).
    pub history_wet_extra_var: f64,
    pub tau_q_dry: f64,
    pub tau_q_wet: f64,
    /// Prior SD of the experience effects (bins of earlier Grand Prix starts, [`exp_bin`]); 0 = no experience effects.
    pub exp_sd: f64,
}

// The adopted settings are pinned calibration versions: `calibration::RACE_SKILL` and `calibration::QUALI_SKILL`.

/// One teammate gap usable for skills.
#[derive(Debug, Clone)]
pub struct Obs {
    pub season: i64,
    pub driver_a: String,
    pub driver_b: String,
    pub gap_pct: f64,
    pub wet: bool,
    /// Nanoseconds since 1970 when the result became available.
    pub available_ns: i64,
    pub var: f64,
    /// Experience bins ([`exp_bin`]) of drivers a and b at the event.
    pub exp_a: u8,
    pub exp_b: u8,
}

/// A driver to report: id, season, and the multiplier of the wet adjustment in the driver's term (race: share of wet laps;
/// qualifying: 1 in a wet segment, else 0).
#[derive(Debug, Clone)]
pub struct Want {
    pub driver: String,
    pub season: i64,
    pub wet_weight: f64,
    /// Experience bin at the weekend.
    pub exp: u8,
}

#[derive(Debug, Clone)]
pub struct DriverSkill {
    pub driver: String,
    pub seen: bool,
    pub skill_mean: f64,
    pub skill_var: f64,
    pub wet_mean: Option<f64>,
    pub wet_var: Option<f64>,
    pub term_mean: f64,
}

#[derive(Debug, Clone)]
pub struct EventSkills {
    pub drivers: Vec<DriverSkill>,
    /// Joint posterior covariance of the wanted parameters: skills first (want order), then the wet adjustments present
    /// (`wet_pos[i]` = position of driver i's wet adjustment).
    pub param_cov: DMatrix<f64>,
    pub wet_pos: Vec<Option<usize>>,
    /// Covariance of the drivers' terms (skill + wet_weight x wet), in `drivers` order.
    pub cov: DMatrix<f64>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
enum Key<'a> {
    Skill(&'a str, i64),
    Wet(&'a str),
    Exp(u8),
}

/// Fit on the observations available before `cutoff_ns` and report `want` (the wet terms exist for drivers with wet
/// observations, and for wanted drivers whose wet weight is not zero).
pub fn fit(obs: &[Obs], cutoff_ns: i64, want: &[Want], s: &Settings) -> Result<EventSkills> {
    fit_with_wet_prior(obs, cutoff_ns, want, s, &HashMap::new())
}

/// [`fit`] with prior means for drivers' wet adjustments (research: test 3, qualifying-to-race wet transfer; empty = [`fit`]).
pub fn fit_with_wet_prior(obs: &[Obs], cutoff_ns: i64, want: &[Want], s: &Settings, wet_prior: &HashMap<String, f64>) -> Result<EventSkills> {
    let used: Vec<&Obs> = obs.iter().filter(|o| o.available_ns < cutoff_ns).collect();
    let mut idx: HashMap<Key, usize> = HashMap::new();
    let mut order: Vec<Key> = Vec::new();
    // collect parameters in a deterministic order
    let mut keys: Vec<Key> = Vec::new();
    for o in &used {
        keys.push(Key::Skill(&o.driver_b, o.season));
        keys.push(Key::Skill(&o.driver_a, o.season));
        if o.wet {
            keys.push(Key::Wet(&o.driver_b));
            keys.push(Key::Wet(&o.driver_a));
        }
    }
    for w in want {
        keys.push(Key::Skill(&w.driver, w.season));
        if w.wet_weight != 0.0 {
            keys.push(Key::Wet(&w.driver));
        }
    }
    if s.exp_sd > 0.0 {
        keys.extend((0..REFERENCE_BIN).map(Key::Exp));
    }
    for k in keys {
        if !idx.contains_key(&k) {
            idx.insert(k, order.len());
            order.push(k);
        }
    }
    let p = order.len();
    let mut n = DMatrix::<f64>::zeros(p, p);
    let mut b = DVector::<f64>::zeros(p);
    // data: each gap is a row with +1 / -1 entries, weight 1 / var
    for o in &used {
        let w = 1.0 / o.var;
        let mut row: Vec<(usize, f64)> = vec![(idx[&Key::Skill(&o.driver_b, o.season)], 1.0), (idx[&Key::Skill(&o.driver_a, o.season)], -1.0)];
        if o.wet {
            row.push((idx[&Key::Wet(&o.driver_b)], 1.0));
            row.push((idx[&Key::Wet(&o.driver_a)], -1.0));
        }
        if s.exp_sd > 0.0 {
            if o.exp_b < REFERENCE_BIN {
                row.push((idx[&Key::Exp(o.exp_b)], 1.0));
            }
            if o.exp_a < REFERENCE_BIN {
                row.push((idx[&Key::Exp(o.exp_a)], -1.0));
            }
        }
        for &(i, vi) in &row {
            b[i] += w * vi * o.gap_pct;
            for &(j, vj) in &row {
                n[(i, j)] += w * vi * vj;
            }
        }
    }
    // priors: drift between a driver's consecutive seasons, level of every skill, wet adjustments
    let mut seasons: BTreeMap<&str, Vec<i64>> = BTreeMap::new();
    for k in &order {
        if let Key::Skill(d, s_) = k {
            seasons.entry(d).or_default().push(*s_);
        }
    }
    for (d, ss) in seasons.iter_mut() {
        ss.sort();
        for pair in ss.windows(2) {
            let (i, j) = (idx[&Key::Skill(d, pair[1])], idx[&Key::Skill(d, pair[0])]);
            let w = 1.0 / (s.drift_d * s.drift_d * (pair[1] - pair[0]) as f64);
            n[(i, i)] += w;
            n[(j, j)] += w;
            n[(i, j)] -= w;
            n[(j, i)] -= w;
        }
    }
    for (k, &i) in &idx {
        if let Key::Wet(d) = k {
            if let Some(m) = wet_prior.get(*d) {
                b[i] += m / (s.wet_w * s.wet_w);
            }
        }
        n[(i, i)] += match k {
            Key::Skill(..) => 1.0 / (s.shrink_l * s.shrink_l),
            Key::Wet(_) => 1.0 / (s.wet_w * s.wet_w),
            Key::Exp(_) => 1.0 / (s.exp_sd * s.exp_sd),
        };
    }
    let chol = n.cholesky().context("the posterior precision is not positive definite")?;
    let beta = chol.solve(&b);
    let seen: std::collections::HashSet<&str> = used.iter().flat_map(|o| [o.driver_a.as_str(), o.driver_b.as_str()]).collect();
    // posterior covariance of the wanted parameters and of their terms
    let wk: Vec<Key> = want.iter().map(|w| Key::Skill(&w.driver, w.season)).collect();
    let wetk: Vec<Option<Key>> = want.iter().map(|w| idx.contains_key(&Key::Wet(&w.driver)).then_some(Key::Wet(&w.driver))).collect();
    let mut cols: Vec<usize> = wk.iter().map(|k| idx[k]).collect();
    let wet_cols: Vec<Option<usize>> = wetk.iter().map(|k| k.map(|k| idx[&k])).collect();
    cols.extend(wet_cols.iter().flatten().copied());
    let mut e = DMatrix::<f64>::zeros(p, cols.len());
    for (j, &c) in cols.iter().enumerate() {
        e[(c, j)] = 1.0;
    }
    // a driver's skill at the weekend = season skill + the effect of their experience bin
    for (j, w) in want.iter().enumerate() {
        if let Some(&x) = idx.get(&Key::Exp(w.exp)) {
            e[(x, j)] = 1.0;
        }
    }
    let sol = chol.solve(&e);
    let cov_k = e.transpose() * sol; // covariance of the selected parameters
    let sel = e.transpose() * &beta; // their means
    let pos = |c: usize| cols.iter().position(|&x| x == c).unwrap();
    let m = want.len();
    // terms: A = [I | wet weights on the wet columns]
    let mut a = DMatrix::<f64>::zeros(m, cols.len());
    for (i, w) in want.iter().enumerate() {
        a[(i, i)] = 1.0;
        if w.wet_weight != 0.0 {
            if let Some(c) = wet_cols[i] {
                a[(i, pos(c))] = w.wet_weight;
            }
        }
    }
    let cov = &a * &cov_k * a.transpose();
    let wet_pos: Vec<Option<usize>> = wet_cols.iter().map(|c| c.map(pos)).collect();
    let drivers = want
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let (wm, wv) = match wet_cols[i] {
                Some(c) => (Some(beta[c]), Some(cov_k[(pos(c), pos(c))])),
                None => (None, None),
            };
            DriverSkill {
                driver: w.driver.clone(),
                seen: seen.contains(w.driver.as_str()),
                skill_mean: sel[i],
                skill_var: cov_k[(i, i)],
                wet_mean: wm,
                wet_var: wv,
                term_mean: sel[i] + if w.wet_weight != 0.0 { w.wet_weight * wm.unwrap_or(0.0) } else { 0.0 },
            }
        })
        .collect();
    Ok(EventSkills { drivers, cov, param_cov: cov_k, wet_pos })
}

/// Experience bin of a driver with `starts` earlier Grand Prix starts: 0-4, 5-19, 20-59, 60 and more.
pub fn exp_bin(starts: usize) -> u8 {
    match starts {
        0..=4 => 0,
        5..=19 => 1,
        20..=59 => 2,
        _ => 3,
    }
}

/// The experience bin with no effect (60 or more earlier starts); every other bin's effect is fitted against it.
pub const REFERENCE_BIN: u8 = 3;

/// A race-result row that is a start (see [`Experience::load`]).
pub const STARTED: &str = "not (coalesce(laps, 0) = 0 and (position_text = 'W'
     or (coalesce(grid, 0) = 0 and (position_text = 'D' or status in ('Injury', 'Injured', 'Did not start')))))";

/// Grand Prix starts of every driver from the race results (every season from 1950).
#[derive(Debug, Default)]
pub struct Experience {
    raced: HashMap<String, Vec<String>>,
}

impl Experience {
    /// From (event, driver) pairs of Grand Prix results.
    pub fn from_pairs(pairs: impl IntoIterator<Item = (String, String)>) -> Self {
        let mut raced: HashMap<String, Vec<String>> = HashMap::new();
        for (ev, d) in pairs {
            raced.entry(d).or_default().push(ev);
        }
        for v in raced.values_mut() {
            v.sort();
            v.dedup();
        }
        Experience { raced }
    }

    /// From the Grand Prix starts in the given results outputs: every race-result row except a withdrawal that never raced
    /// (withdrawn, no lap) and a driver excluded or injured before the start (no lap, no grid position). A driver out on
    /// the first lap, or disqualified after the race, started.
    pub fn load<C: postgres::GenericClient>(c: &mut C, outputs: &[i64]) -> Result<Self> {
        let rows = c.query(&format!("select event_key, driver_id from analysis.event_results where output_id = any($1) and session = 'race' and {STARTED}"),
                           &[&outputs])?;
        Ok(Self::from_pairs(rows.iter().map(|r| (r.get(0), r.get(1)))))
    }

    /// Grand Prix starts before an event.
    pub fn starts(&self, driver: &str, event: &str) -> usize {
        self.raced.get(driver).map_or(0, |v| v.partition_point(|e| e.as_str() < event))
    }

    pub fn bin(&self, driver: &str, event: &str) -> u8 {
        exp_bin(self.starts(driver, event))
    }

    /// The experience bin that stands for a driver's whole season: the bin at the middle one of their starts that season
    /// (the season's first race when they did not start in it).
    pub fn season_bin(&self, driver: &str, season: i64) -> u8 {
        let prefix = format!("{season}-");
        let events: Vec<&String> = self.raced.get(driver).map(|v| v.iter().filter(|e| e.starts_with(&prefix)).collect()).unwrap_or_default();
        match events.get(events.len() / 2) {
            Some(ev) => self.bin(driver, ev),
            None => self.bin(driver, &format!("{season}-01")),
        }
    }

    /// Sets each row's drivers' experience bins at the row's event.
    pub fn apply(&self, rows: &mut [GapRow]) {
        for r in rows {
            r.exp_a = self.bin(&r.driver_a, &r.event);
            r.exp_b = self.bin(&r.driver_b, &r.event);
        }
    }
}

/// The race results behind the experience counts of a season's fits: every Grand Prix result output through the season, as one
/// fingerprint input (`results` = event -> fingerprint).
pub fn experience_input(results: &HashMap<String, String>, through_season: i64) -> String {
    let next = format!("{}", through_season + 1);
    let mut v: Vec<(&String, &String)> = results.iter().filter(|(e, _)| e.as_str() < next.as_str()).collect();
    v.sort();
    crate::pipeline::fingerprint::sha256(v.iter().map(|(e, f)| format!("{e}={f}")).collect::<Vec<_>>().join(";").as_bytes())
}

/// The experience counts from exactly the Grand Prix result outputs through a season (`results` = event -> fingerprint).
pub fn experience_through<C: postgres::GenericClient>(c: &mut C, results: &HashMap<String, String>, through_season: i64) -> Result<Experience> {
    let next = format!("{}", through_season + 1);
    let (events, fps): (Vec<String>, Vec<String>) =
        results.iter().filter(|(e, _)| e.as_str() < next.as_str()).map(|(e, f)| (e.clone(), f.clone())).unzip();
    let ids: Vec<i64> = c
        .query("select o.id from analysis.outputs o join unnest($1::text[], $2::text[]) as t(e, f) on o.scope_key = t.e and o.fingerprint = t.f
                where o.kind = 'results.race'", &[&events, &fps])?
        .iter()
        .map(|r| r.get(0))
        .collect();
    anyhow::ensure!(ids.len() >= events.len(), "results.race outputs missing for the experience counts ({} of {})", ids.len(), events.len());
    Experience::load(c, &ids)
}

/// The posterior mean and variance of a teammate gap (b - a) predicted from the observations before `cutoff`, for each
/// observation in `at` (indices into `obs`): the same model as [`fit`], one fit for all of them.
pub fn predict_gaps(obs: &[Obs], cutoff: i64, at: &[usize], s: &Settings) -> Result<Vec<(f64, f64)>> {
    predict_gaps_with_wet_prior(obs, cutoff, at, s, &HashMap::new())
}

/// [`predict_gaps`] with prior means for the wet adjustments (research, see [`fit_with_wet_prior`]).
pub fn predict_gaps_with_wet_prior(obs: &[Obs], cutoff: i64, at: &[usize], s: &Settings, wet_prior: &HashMap<String, f64>) -> Result<Vec<(f64, f64)>> {
    let mut want: Vec<Want> = Vec::new();
    for &j in at {
        let o = &obs[j];
        let wet = if o.wet { 1.0 } else { 0.0 };
        want.push(Want { driver: o.driver_a.clone(), season: o.season, wet_weight: wet, exp: o.exp_a });
        want.push(Want { driver: o.driver_b.clone(), season: o.season, wet_weight: wet, exp: o.exp_b });
    }
    let f = fit_with_wet_prior(obs, cutoff, &want, s, wet_prior)?;
    Ok((0..at.len()).map(|k| {
        let (a, b) = (2 * k, 2 * k + 1);
        (f.drivers[b].term_mean - f.drivers[a].term_mean, f.cov[(a, a)] + f.cov[(b, b)] - 2.0 * f.cov[(a, b)])
    }).collect())
}

/// Season-end recalibration of the qualifying noise (test B3, adopted 2026-12-08): every dry and wet qualifying teammate gap
/// of the three seasons through `season` is predicted from the gaps before its weekend under the first pinned settings; the
/// noise variance is the mean of (squared error - prediction variance), shrunk toward the first version's value with
/// [`RECAL_N0`] gaps. Returns the dry and wet spreads for the next season's pinned version. `rows`: experience bins applied.
pub fn quali_noise_recalibration(rows: &[GapRow], starts: &HashMap<String, i64>, season: i64) -> Result<(f64, f64)> {
    let v1 = crate::calibration::QUALI_SKILL[0].value;
    let q: Vec<&GapRow> = rows.iter().filter(|r| r.session.starts_with("qualifying")).collect();
    let obs = quali_observations(rows, &v1);
    let mut by_event: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (j, r) in q.iter().enumerate() {
        if r.season > season - RECAL_SEASONS && r.season <= season {
            by_event.entry(r.event.as_str()).or_default().push(j);
        }
    }
    let (mut dry, mut wet): (Vec<f64>, Vec<f64>) = (vec![], vec![]);
    for (ev, at) in by_event {
        let Some(&cutoff) = starts.get(ev) else { continue };
        for (k, (m, v)) in predict_gaps(&obs, cutoff, &at, &v1)?.into_iter().enumerate() {
            let o = &obs[at[k]];
            let e = (o.gap_pct - m).powi(2) - v;
            if o.wet { wet.push(e) } else { dry.push(e) }
        }
    }
    let shrink = |e: &[f64], pinned: f64| -> f64 {
        if e.is_empty() {
            return pinned;
        }
        let n = e.len() as f64;
        let w = n / (n + RECAL_N0);
        (w * (e.iter().sum::<f64>() / n).max(0.0) + (1.0 - w) * pinned * pinned).sqrt()
    };
    Ok((shrink(&dry, v1.tau_q_dry), shrink(&wet, v1.tau_q_wet)))
}

/// Seasons behind a qualifying noise recalibration, and the gaps that weigh as much as the first version's value.
pub const RECAL_SEASONS: i64 = 3;
pub const RECAL_N0: f64 = 300.0;

/// A weekend's canonical skill fit (one per skill type): every driver of the weekend's entry list (sorted) with a
/// current-season skill and a wet adjustment, fitted on the comparisons available before the weekend. Every measurement and
/// the stored driver skills take their numbers from this fit, so a driver's shown skill and the one that adjusts their car are
/// the same.
pub fn weekend_fit(obs: &[Obs], cutoff_ns: i64, season: i64, entries: &[String], exp: &dyn Fn(&str) -> u8, s: &Settings) -> Result<EventSkills> {
    let want: Vec<Want> = entries.iter().map(|d| Want { driver: d.clone(), season, wet_weight: 1.0, exp: exp(d) }).collect();
    fit(obs, cutoff_ns, &want, s)
}

impl EventSkills {
    /// Position of a driver in the fit.
    pub fn index(&self, driver: &str) -> Option<usize> {
        self.drivers.iter().position(|d| d.driver == driver)
    }

    /// Means and covariance of the terms skill_i + wet_i x wet adjustment_i of the given drivers (positions in the fit).
    pub fn terms(&self, at: &[usize], wet: &[f64]) -> (Vec<f64>, DMatrix<f64>) {
        let k = at.len();
        let mut a = DMatrix::<f64>::zeros(k, self.param_cov.ncols());
        let mut m = Vec::with_capacity(k);
        for (r, (&i, &w)) in at.iter().zip(wet).enumerate() {
            a[(r, i)] = 1.0;
            let d = &self.drivers[i];
            let mut mean = d.skill_mean;
            if w != 0.0 {
                if let Some(p) = self.wet_pos[i] {
                    a[(r, p)] = w;
                    mean += w * d.wet_mean.unwrap_or(0.0);
                }
            }
            m.push(mean);
        }
        (m, &a * &self.param_cov * a.transpose())
    }
}

/// A weekend's qualifying entry list: every driver in the qualifying classification (with or without a time) and every
/// driver with a valid qualifying time (sorted, unique). Known on Saturday; the qualifying fits use it, so a race result
/// never changes a qualifying figure. By the FIA rule every driver who starts the race took part in qualifying.
pub fn qualifying_entries<C: postgres::GenericClient>(c: &mut C, classification: &[i64], quali: &[i64], event: &str) -> Result<Vec<String>> {
    let mut out: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for r in c.query("select driver_id from analysis.qualifying_results where output_id = any($1) and event_key = $2 and driver_id is not null",
                     &[&classification, &event])? {
        out.insert(r.get(0));
    }
    for r in c.query("select driver_id from analysis.qualifying_valid_times where output_id = any($1) and event_key = $2", &[&quali, &event])? {
        out.insert(r.get(0));
    }
    Ok(out.into_iter().collect())
}

/// A weekend's race entry list: the qualifying entry list and the race result's drivers (the same drivers by the FIA rule;
/// the race result only guards against gaps in old qualifying records). The race fits use it.
pub fn entry_list<C: postgres::GenericClient>(c: &mut C, results: &[i64], classification: &[i64], quali: &[i64], event: &str) -> Result<Vec<String>> {
    let mut out: std::collections::BTreeSet<String> = qualifying_entries(c, classification, quali, event)?.into_iter().collect();
    for r in c.query("select driver_id from analysis.event_results where output_id = any($1) and event_key = $2 and session = 'race' and driver_id is not null",
                     &[&results, &event])? {
        out.insert(r.get(0));
    }
    Ok(out.into_iter().collect())
}

/// Variance of one stated 80 % range expressed as a normal variance.
pub fn range_var(width: Option<f64>) -> f64 {
    width.map_or(0.0, |w| (w / (2.0 * Z80)).powi(2))
}

/// "YYYY-MM-DDTHH:MM:SS(.ffffff)Z" -> nanoseconds since 1970.
pub fn iso_ns(s: &str) -> Option<i64> {
    let (date, time) = s.trim_end_matches('Z').split_once('T')?;
    let mut d = date.split('-');
    let (y, m, day): (i64, i64, i64) = (d.next()?.parse().ok()?, d.next()?.parse().ok()?, d.next()?.parse().ok()?);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.split(':');
    let (hh, mm, ss): (i64, i64, i64) = (t.next()?.parse().ok()?, t.next()?.parse().ok()?, t.next()?.parse().ok()?);
    let ns_frac: i64 = format!("{:0<9}", &frac[..frac.len().min(9)]).parse().ok()?;
    // days from civil (H. Hinnant)
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400 + hh * 3600 + mm * 60 + ss) * 1_000_000_000) + ns_frac)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weak_chains_are_widened() {
        assert_eq!(chain_comparison_sd(0.2), 0.2);
        assert!((chain_comparison_sd(0.3) - 0.36).abs() < 1e-12);
    }

    #[test]
    fn iso_times_round_trip() {
        let ns = 1_521_960_250_918_000_000;
        assert_eq!(iso_ns(&crate::teammates::race_modern::utc_iso(ns)), Some(ns));
        assert_eq!(iso_ns("1996-03-11T00:00:00.000000Z"), Some(826_502_400_000_000_000));
    }

    #[test]
    fn experience_counts_only_earlier_starts() {
        let e = Experience::from_pairs([("2020-01", "a"), ("2020-02", "a"), ("2020-02", "b"), ("2020-02", "a")].map(|(e, d)| (e.into(), d.into())));
        assert_eq!((e.starts("a", "2020-01"), e.starts("a", "2020-02"), e.starts("a", "2020-03"), e.starts("c", "2020-03")), (0, 1, 2, 0));
        assert_eq!((exp_bin(4), exp_bin(5), exp_bin(59), exp_bin(60)), (0, 1, 2, REFERENCE_BIN));
    }

    #[test]
    fn rookies_slower_than_their_teammates_teach_the_experience_effect() {
        // rookies (bin 0) lose 0.4 % to veterans in many pairings; a new rookie's predicted gap to a new veteran follows
        let mut obs = vec![];
        for k in 0..40 {
            let (a, b) = (format!("v{k}"), format!("r{k}"));
            obs.push(Obs { season: 2020, driver_a: a, driver_b: b, gap_pct: 0.4, wet: false, available_ns: k, var: 0.1, exp_a: 3, exp_b: 0 });
        }
        let s = Settings { exp_sd: 0.5, ..crate::calibration::QUALI_SKILL[0].value };
        let want = vec![Want { driver: "vx".into(), season: 2021, wet_weight: 0.0, exp: 3 }, Want { driver: "rx".into(), season: 2021, wet_weight: 0.0, exp: 0 }];
        let f = fit(&obs, 100, &want, &s).unwrap();
        let gap = f.drivers[1].skill_mean - f.drivers[0].skill_mean;
        assert!(gap > 0.3 && gap < 0.4, "{gap}");
        let none = fit(&obs, 100, &want, &Settings { exp_sd: 0.0, ..s }).unwrap();
        assert!((none.drivers[1].skill_mean - none.drivers[0].skill_mean).abs() < 1e-12);
    }

    #[test]
    fn a_driver_compared_more_often_is_known_more_precisely() {
        let o = |a: &str, b: &str, g: f64, t: i64| Obs { season: 2020, driver_a: a.into(), driver_b: b.into(), gap_pct: g, wet: false,
                                                       available_ns: t, var: 0.1, exp_a: 3, exp_b: 3 };
        let obs = vec![o("a", "b", 0.3, 1), o("a", "b", 0.5, 2), o("a", "b", 0.4, 3), o("b", "c", 0.2, 4)];
        let want = vec![Want { driver: "a".into(), season: 2020, wet_weight: 0.0, exp: 3 }, Want { driver: "b".into(), season: 2020, wet_weight: 0.0, exp: 3 },
                        Want { driver: "c".into(), season: 2020, wet_weight: 0.0, exp: 3 }];
        let s = fit(&obs, 10, &want, &crate::calibration::RACE_SKILL[0].value).unwrap();
        assert!(s.drivers[1].skill_mean > s.drivers[0].skill_mean); // b slower than a
        assert!(s.cov.is_square() && (s.cov[(0, 1)] - s.cov[(1, 0)]).abs() < 1e-15);
        let late = fit(&obs, 0, &want, &crate::calibration::RACE_SKILL[0].value).unwrap(); // nothing available yet: prior only
        assert!(late.drivers.iter().all(|d| !d.seen && d.skill_mean.abs() < 1e-15));
    }
}

/// Columns and filter of the unified teammate table rows that train skills.
pub const GAP_COLUMNS: &str = "season, session, era, driver_a, driver_b, gap_pct, fit_condition, available_utc, range_a_pct, range_b_pct, event_key";
pub const GAP_FILTER: &str = "skill_training_eligible and available_utc is not null";
/// A fixed row order, so a fit sums its observations in the same order on every rebuild.
pub const GAP_ORDER: &str = "season, event_key, session, team_id, driver_a, driver_b";

/// One unified teammate row (B8) as the skill models read it.
#[derive(Debug, Clone)]
pub struct GapRow {
    pub event: String,
    pub exp_a: u8,
    pub exp_b: u8,
    pub season: i64,
    pub session: String,
    pub modern: bool,
    pub driver_a: String,
    pub driver_b: String,
    pub gap_pct: f64,
    pub wet: bool,
    /// The weather check could not decide dry or wet (1996-2017 times-only rows).
    pub uncertain: bool,
    pub available_ns: i64,
    pub m2: f64,
}

impl GapRow {
    /// From a row selected with GAP_COLUMNS.
    pub fn from_row(x: &postgres::Row) -> Self {
        let t: String = x.get(7);
        GapRow {
            event: x.get(10),
            exp_a: REFERENCE_BIN,
            exp_b: REFERENCE_BIN,
            season: x.get::<_, i32>(0) as i64,
            session: x.get(1),
            modern: x.get::<_, String>(2) == "2018+ full lap data",
            driver_a: x.get(3),
            driver_b: x.get(4),
            gap_pct: x.get(5),
            wet: x.get::<_, String>(6) == "wet or mixed",
            uncertain: x.get::<_, String>(6) == "uncertain",
            available_ns: iso_ns(&t).unwrap_or(i64::MAX),
            m2: range_var(x.get(8)) + range_var(x.get(9)),
        }
    }

    fn obs(&self, var: f64) -> Obs {
        Obs { season: self.season, driver_a: self.driver_a.clone(), driver_b: self.driver_b.clone(), gap_pct: self.gap_pct, wet: self.wet,
              available_ns: self.available_ns, var, exp_a: self.exp_a, exp_b: self.exp_b }
    }
}

/// Historical-row variance calibration: the median measurement variance of the modern Grand Prix rows through 2025.
pub fn history_m2(rows: &[GapRow]) -> f64 {
    let mut m2s: Vec<f64> = rows.iter().filter(|r| r.modern && r.session == "race" && r.season <= 2025).map(|r| r.m2).collect();
    m2s.sort_by(|a, b| a.total_cmp(b));
    let n = m2s.len();
    if n == 0 {
        return f64::NAN;
    }
    if n % 2 == 1 { m2s[n / 2] } else { (m2s[n / 2 - 1] + m2s[n / 2]) / 2.0 }
}

/// Race-skill observations: modern Grand Prix rows (dry and wet) and the older times-only rows (dry; wet, mixed or undecided
/// weather as wet observations), the older rows' measurement variance from the data (research form; production uses the pinned calibration, `race_observations_with`).
pub fn race_observations(rows: &[GapRow]) -> Vec<Obs> {
    race_observations_with(rows, history_m2(rows), &crate::calibration::RACE_SKILL[0].value)
}

/// Race-skill observations with a given historical measurement variance and race skill settings (the pinned calibrations in
/// force).
pub fn race_observations_with(rows: &[GapRow], med: f64, s: &Settings) -> Vec<Obs> {
    rows.iter()
        .filter(|r| r.session == "race")
        .map(|r| {
            if r.modern {
                r.obs(s.c * r.m2 + s.tau.powi(2))
            } else if r.wet || r.uncertain {
                Obs { wet: true, ..r.obs(s.c * med + s.tau.powi(2) + s.history_wet_extra_var) }
            } else {
                r.obs(s.c * med + s.tau.powi(2) + s.history_extra_var)
            }
        })
        .collect()
}

/// Qualifying-skill observations: every qualifying row, the dry or wet pair spread (of the settings in force) as variance.
pub fn quali_observations(rows: &[GapRow], s: &Settings) -> Vec<Obs> {
    rows.iter()
        .filter(|r| r.session.starts_with("qualifying"))
        .map(|r| {
            let tq = if r.wet { s.tau_q_wet } else { s.tau_q_dry };
            r.obs(tq * tq)
        })
        .collect()
}

/// Event -> the start of its weekend (ns): the first scheduled session from 2018; before, the race date - 2 days at 00:00 UTC.
pub fn weekend_starts(archive: &crate::archive::Archive) -> Result<HashMap<String, i64>> {
    let mut out: HashMap<String, i64> = HashMap::new();
    let s = crate::table::Table::read(&archive.root().join("reference/sessions.parquet"))?;
    let (e, st, test, season) = (s.strings("event_key")?, s.i64s("scheduled_start_utc")?, s.bools("is_testing")?, s.i64s("season")?);
    for i in 0..s.len() {
        let (Some(ev), Some(t)) = (e[i].clone(), st[i]) else { continue };
        if test[i] == Some(true) || !season[i].is_some_and(|y| y >= 2018) || crate::pipeline::is_sealed(&ev) {
            continue;
        }
        let x = out.entry(ev).or_insert(i64::MAX);
        *x = (*x).min(t);
    }
    let r = crate::table::Table::read(&archive.root().join("external/jolpica/tables/races.parquet"))?;
    let (rs, rr, rd) = (r.i64s("season")?, r.i64s("round")?, r.strings("date")?);
    for i in 0..r.len() {
        let (Some(y), Some(n), Some(d)) = (rs[i], rr[i], rd[i].clone()) else { continue };
        if y < 2018 {
            if let Some(ns) = iso_ns(&format!("{d}T00:00:00Z")) {
                out.insert(format!("{y}-{n:02}"), ns - 2 * 86_400 * 1_000_000_000);
            }
        }
    }
    Ok(out)
}

