//! A season's swap inputs from the stored outputs: every seat's measured gaps, every car with its drivers taken out, the skills
//! as known at the season's end, breakdowns and grid penalties.
//!
//! - A car at a race is the mean of its measured drivers' gaps less their skills, weighted by 1 / (skill variance + the noise of the
//!   day): `c` times the variance of the gap's stated range + tau^2 / 2 in a race, tau_q^2 / 2 in qualifying. In the wet the wet
//!   adjustments are taken out too, by the share of wet laps.
//! - Where no driver of a car was measured, it is as it was in the middle of its season, with the spread of its races as noise.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use anyhow::{ensure, Context, Result};
use postgres::Transaction;

use super::inputs::{Breakdown, Car, CarPace, Cross, Guest, Kind, Kinds, MeasuredRace, Param, Penalty, QualifyingPace, RacePace, Season, SeatPace, Skill, Spreads, KINDS};
use crate::all_time::contests::median;
use crate::history::reliability::part_groups;
use crate::pipeline::{is_sealed, Inputs};
use crate::season_skills::Together;

/// A car's median needs this many measured races.
const FEWEST: usize = 3;
/// Half the width of an 80 % range, in standard deviations.
const Z80: f64 = 1.2816;

/// The outputs a target names, by kind.
struct Sources<'a> {
    inputs: &'a Inputs,
}

impl Sources<'_> {
    fn ids(&self, tx: &mut Transaction, kind: &str) -> Result<Vec<i64>> {
        let fps: BTreeMap<String, String> =
            self.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
        ensure!(!fps.is_empty(), "no {kind} among the inputs");
        let mut ids: Vec<i64> = crate::champions::output_ids(tx, kind, &fps)?.into_values().collect();
        ids.sort_unstable();
        Ok(ids)
    }
}

struct Seat {
    driver: String,
    team: String,
}

/// Everything measured of a season; the races in order.
pub struct Measured {
    pub season: Season,
    pub breakdowns: Vec<Breakdown>,
    pub penalties: Vec<Penalty>,
    /// Who drove which car, and in how many Grands Prix.
    pub starts: Vec<(String, String, usize)>,
}

fn skills(tx: &mut Transaction, output: i64, season: i64) -> Result<(Kinds<Vec<Param>>, Kinds<Vec<Vec<f64>>>, Vec<Cross>)> {
    let mut params = Kinds { race: vec![], qualifying: vec![] };
    let mut cov = Kinds { race: vec![], qualifying: vec![] };
    for r in tx.query("select kind, param, driver_id, mean_pct, sd_pct, cov from analysis.season_skills where output_id = $1 order by kind, pos", &[&output])? {
        let kind = if r.get::<_, &str>(0) == "race" { Kind::Race } else { Kind::Qualifying };
        let season = (r.get::<_, &str>(1) == "skill").then_some(season);
        params.get_mut(kind).push(Param { driver: r.get(2), season, mean_pct: r.get(3), sd_pct: r.get(4) });
        cov.get_mut(kind).push(r.get(5));
    }
    let r = tx.query_one("select teammate_pairs, rho, tau_race_pct, tau_quali_pct from analysis.season_skill_fits where output_id = $1", &[&output])?;
    let all = Together { pairs: r.get::<_, i32>(0) as usize, rho: r.get(1), tau_race: r.get(2), tau_quali: r.get(3) };
    let mut together = vec![];
    for (race, p) in params.race.iter().enumerate().filter(|(_, p)| p.season.is_some()) {
        if let Some(qualifying) = params.qualifying.iter().position(|q| q.season.is_some() && q.driver == p.driver) {
            let (sr, sq) = (p.sd_pct, params.qualifying[qualifying].sd_pct);
            let correlation = all.of(sr, sq);
            together.push(Cross { race, qualifying, cov: correlation * sr * sq, correlation });
        }
    }
    Ok((params, cov, together))
}

/// The cars of one kind of pace at every race, without their drivers.
fn cars(kind: Kind, races: &[MeasuredRace], params: &[Param], spreads: &Spreads) -> Vec<BTreeMap<String, CarPace>> {
    let find = |driver: &str, skill: bool| params.iter().position(|p| p.driver == driver && p.season.is_some() == skill);
    let half = |sd: f64| sd * sd / 2.0;
    let mut out: Vec<BTreeMap<String, CarPace>> = races.iter().map(|race| {
        let mut by: BTreeMap<String, Vec<(usize, Option<usize>, f64, f64, f64)>> = BTreeMap::new();
        for s in &race.seats {
            let Some(skill) = find(&s.driver, true) else { continue };
            let found = match kind {
                Kind::Race => s.race.as_ref().map(|p| (p.gap_pct, p.wet_share, spreads.c * p.range_var + half(spreads.tau))),
                Kind::Qualifying => s.qualifying.as_ref().map(|p| if p.wet { (p.gap_pct, 1.0, half(spreads.tau_q_wet)) } else { (p.gap_pct, 0.0, half(spreads.tau_q_dry)) }),
            };
            if let Some((gap, share, noise)) = found {
                by.entry(s.team.clone()).or_default().push((skill, find(&s.driver, false).filter(|_| share > 0.0), gap, share, noise));
            }
        }
        by.into_iter().map(|(team, mut drivers)| {
            drivers.sort_by_key(|d| d.0);
            let weight = |d: &(usize, Option<usize>, f64, f64, f64)| 1.0 / (params[d.0].sd_pct * params[d.0].sd_pct + d.4);
            let sum: f64 = drivers.iter().map(weight).sum();
            let mut car = CarPace { raw_pct: 0.0, wet_share: 0.0, noise_var: 0.0, coef: BTreeMap::new() };
            for d in &drivers {
                let (skill, wet, gap, share, noise) = *d;
                let a = weight(d) / sum;
                car.raw_pct += a * (gap - params[skill].mean_pct - wet.map_or(0.0, |w| share * params[w].mean_pct));
                car.wet_share += a * share;
                car.noise_var += a * a * noise;
                *car.coef.entry(skill).or_default() -= a;
                if let Some(w) = wet {
                    *car.coef.entry(w).or_default() -= a * share;
                }
            }
            (team, car)
        }).collect()
    }).collect();
    let mut season: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for (team, car) in out.iter().flatten() {
        season.entry(team.clone()).or_default().push(car.raw_pct);
    }
    for (race, cars) in races.iter().zip(&mut out) {
        for s in &race.seats {
            if let (false, Some(raw)) = (cars.contains_key(&s.team), season.get(&s.team).filter(|v| v.len() >= FEWEST)) {
                let mean = raw.iter().sum::<f64>() / raw.len() as f64;
                let noise_var = raw.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / (raw.len() - 1) as f64;
                cars.insert(s.team.clone(), CarPace { raw_pct: median(raw.clone()), wet_share: 0.0, noise_var, coef: BTreeMap::new() });
            }
        }
    }
    out
}

/// The season from exactly the outputs `inputs` names.
pub fn read(tx: &mut Transaction, inputs: &Inputs, season: i64) -> Result<Measured> {
    let src = Sources { inputs };
    let [skill] = src.ids(tx, "skills.season_end")?[..] else { anyhow::bail!("one fit of the driver skills") };
    let (params, cov, together) = skills(tx, skill, season)?;
    let first = format!("{season}-01");
    let (r, q) = (crate::calibration::race_skill(&first).value, crate::calibration::quali_skill(&first).value);
    let spreads = Spreads { c: r.c, tau: r.tau, tau_q_dry: q.tau_q_dry, tau_q_wet: q.tau_q_wet };

    let results = src.ids(tx, "results.race")?;
    let (race_pace, quali_pace, quali_segments) = (src.ids(tx, "pace.race")?, src.ids(tx, "pace.car_qualifying")?, src.ids(tx, "teammates.qualifying")?);
    let (reliability, events, grid) = (src.ids(tx, "results.reliability")?, src.ids(tx, "races.events")?, src.ids(tx, "results.grid_penalties")?);
    let mut seats: BTreeMap<String, BTreeMap<(String, String), SeatPace>> = BTreeMap::new();
    let mut seat = |event: String, Seat { driver, team }: Seat, set: &dyn Fn(&mut SeatPace)| {
        if !is_sealed(&event) {
            set(seats.entry(event).or_default().entry((team.clone(), driver.clone())).or_insert(SeatPace { driver, team, race: None, qualifying: None }));
        }
    };
    let mut starts: Vec<(String, String, usize)> = vec![];
    for r in tx.query("select event_key, driver_id, constructor_id from analysis.event_results
                       where output_id = any($1) and driver_id is not null and constructor_id is not null order by 1, 2, 3", &[&results])? {
        let s = Seat { driver: r.get(1), team: r.get(2) };
        match starts.iter_mut().find(|x| x.0 == s.driver && x.1 == s.team) {
            Some(x) => x.2 += 1,
            None => starts.push((s.driver.clone(), s.team.clone(), 1)),
        }
        seat(r.get(0), s, &|_| ());
    }
    for r in tx.query("select event_key, driver_id, team_id, gap_pct, coalesce(((interval_pct_hi - interval_pct_lo) / (2 * $2::float8))^2, 0),
                              case when laps > 0 then coalesce(wet_laps, 0)::float8 / laps else 0 end
                       from analysis.race_pace_drivers where output_id = any($1) and driver_id is not null and team_id is not null and gap_pct is not null",
                      &[&race_pace, &Z80])? {
        let pace = RacePace { gap_pct: r.get(3), range_var: r.get(4), wet_share: r.get(5) };
        seat(r.get(0), Seat { driver: r.get(1), team: r.get(2) }, &|s| s.race = Some(pace.clone()));
    }
    // a wet lap: the car's pace there is a wet one, and so was that part of qualifying
    for r in tx.query("select distinct on (c.event_key, c.driver_id) c.event_key, c.driver_id, c.team_id, c.gap_pct,
                              exists (select 1 from analysis.car_quali_pace p where p.output_id = c.output_id and p.event_key = c.event_key and p.session = c.session
                                      and p.team_id = c.team_id and p.class in ('wet', 'mixed'))
                              and exists (select 1 from analysis.qualifying_segment_conditions q where q.output_id = any($2) and q.event_key = c.event_key
                                      and q.session = c.session and q.segment = c.segment and q.condition = 'wet or mixed')
                       from analysis.car_quali_drivers c where c.output_id = any($1) and c.session = 'qualifying' and c.driver_id is not null and c.team_id is not null
                       order by c.event_key, c.driver_id",
                      &[&quali_pace, &quali_segments])? {
        let pace = QualifyingPace { gap_pct: r.get(3), wet: r.get(4) };
        seat(r.get(0), Seat { driver: r.get(1), team: r.get(2) }, &|s| s.qualifying = Some(pace.clone()));
    }
    let mut races: Vec<MeasuredRace> =
        seats.into_iter().map(|(event_key, s)| MeasuredRace { event_key, seats: s.into_values().collect(), cars: vec![] }).collect();
    let [race, qualifying] = KINDS.map(|kind| cars(kind, &races, params.get(kind), &spreads));
    for ((r, mut race), mut qualifying) in races.iter_mut().zip(race).zip(qualifying) {
        let teams: BTreeSet<&String> = r.seats.iter().map(|s| &s.team).collect();
        r.cars = teams.into_iter().map(|t| Car { team: t.clone(), race: race.remove(t), qualifying: qualifying.remove(t) }).collect();
    }

    let sprints: Vec<i64> = if inputs.keys().any(|k| k.starts_with("results.sprint/")) { src.ids(tx, "results.sprint")? } else { vec![] };
    let mut breakdowns: Vec<Breakdown> = tx.query("select r.event_key, r.driver_id, coalesce(e.laps, 0)::int from analysis.reliability r
            left join analysis.event_results e on e.output_id = any($2) and e.event_key = r.event_key and e.driver_id = r.driver_id
            where r.output_id = any($1) and r.outcome = 'broke' order by 1, 2", &[&reliability, &results])?
        .iter().map(|r| Breakdown { event_key: r.get(0), sprint: false, driver: r.get(1), laps: r.get(2) }).collect();
    let groups = part_groups()?;
    let broke = |words: Option<String>| words.and_then(|w| Some(groups.get(&w.to_lowercase())?.0)).is_some_and(|g| !["crash", "other", "ran", "no_cause"].contains(&g));
    for r in tx.query("select e.event_key, e.driver_id, coalesce(e.laps, 0)::int, d.cause from analysis.event_results e
            join analysis.race_event_drivers d on d.output_id = any($2) and d.driver_id = e.driver_id and d.session_id like e.event_key || '-%' and right(d.session_id, 1) <> '5'
            where e.output_id = any($1) and e.position_text in ('R', 'W') order by 1, 2", &[&sprints, &events])? {
        if broke(r.get(3)) {
            breakdowns.push(Breakdown { event_key: r.get(0), sprint: true, driver: r.get(1), laps: r.get(2) });
        }
    }
    let penalties = tx.query("select event_key, session = 'sprint', driver_id, places, back_of_grid, pit_lane, whose = 'car' from analysis.grid_penalties
            where output_id = any($1) and season = $2 order by event_key, session, team_id, driver_id, whose, reason, source",
            &[&grid, &(season as i32)])?
        .iter().map(|r| Penalty { event_key: r.get(0), sprint: r.get(1), driver: r.get(2), places: r.get(3), back_of_grid: r.get(4), pit_lane: r.get(5), of_car: r.get(6) }).collect();
    breakdowns.retain(|b| !is_sealed(&b.event_key));
    Ok(Measured { season: Season { season, spreads, params, cov, together, races }, breakdowns, penalties, starts })
}

/// A driver as good as at the end of another season, on the scale of `season`'s own fit, and the output that skill is from.
///
/// Skills are only defined against other drivers, and each season's fit has its own middle. So the driver keeps their distance to the
/// field of their own season, and that field is put where the later of the two fits, which knows both fields, has it.
pub fn guest(tx: &mut Transaction, root: &std::path::Path, season: i64, driver: &str, year: i64) -> Result<(Guest, i64)> {
    let output: i64 = tx.query_opt("select output_id from analysis.season_skill_fits_current where season = $1", &[&(year as i32)])?
        .with_context(|| format!("no driver skills of {year}"))?.get(0);
    let mut found: HashMap<String, Skill> = HashMap::new();
    for r in tx.query("select s.kind, s.mean_pct, s.sd_pct, w.mean_pct, w.sd_pct, s.cov[w.pos + 1] from analysis.season_skills s
            left join analysis.season_skills w on w.output_id = s.output_id and w.kind = s.kind and w.driver_id = s.driver_id and w.param = 'wet'
            where s.output_id = $1 and s.driver_id = $2 and s.param = 'skill'", &[&output, &driver])? {
        let wet = match (r.get(3), r.get(4), r.get(5)) {
            (Some(mean), Some(sd), Some(cov)) => Some([mean, sd, cov]),
            _ => None,
        };
        found.insert(r.get(0), Skill { mean_pct: r.get(1), sd_pct: r.get(2), wet });
    }
    let (Some(race), Some(qualifying)) = (found.remove("race"), found.remove("qualifying")) else {
        anyhow::bail!("no race and qualifying skill of {driver} in {year}");
    };
    let (early, late) = (season.min(year), season.max(year));
    let mut level = |fit: i64, kind: &str| -> Result<f64> {
        Ok(tx.query_opt("select mean_pct from analysis.season_skill_levels_current where season = $1 and field_season = $2 and kind = $3", &[&(fit as i32), &(early as i32), &kind])?
            .with_context(|| format!("no level of the field of {early} in the fit of {fit}"))?.get(0))
    };
    let sign = if year == early { 1.0 } else { -1.0 };
    let shift = Kinds { race: sign * (level(late, "race")? - level(early, "race")?), qualifying: sign * (level(late, "qualifying")? - level(early, "qualifying")?) };
    let traits = if root.join(super::inputs::settings_file(year)).is_file() { super::inputs::read_settings(root, year)?.drivers.get(driver).copied() } else { None };
    Ok((Guest { driver: driver.into(), year, skill: Kinds { race, qualifying }, shift, traits }, output))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn race(event: &str, gaps: &[(&str, &str, Option<f64>, f64)]) -> MeasuredRace {
        let seats = gaps.iter().map(|&(driver, team, gap, wet_share)| SeatPace {
            driver: driver.into(), team: team.into(), race: gap.map(|gap_pct| RacePace { gap_pct, range_var: 0.0, wet_share }), qualifying: None });
        MeasuredRace { event_key: event.into(), seats: seats.collect(), cars: vec![] }
    }

    #[test]
    fn a_car_is_its_drivers_gaps_less_their_skills() {
        let p = |driver: &str, season, mean_pct| Param { driver: driver.into(), season, mean_pct, sd_pct: 0.1 };
        let params = [p("a", Some(2020), -0.2), p("b", Some(2020), 0.2), p("a", None, -0.4)];
        let spreads = Spreads { c: 0.0, tau: 0.2, tau_q_dry: 0.0, tau_q_wet: 0.0 };
        let races = [race("2020-01", &[("a", "x", Some(0.3), 0.0), ("b", "x", Some(0.9), 0.0), ("c", "y", Some(1.0), 0.0)]),
            race("2020-02", &[("a", "x", Some(0.3), 0.5), ("b", "x", None, 0.0)]),
            race("2020-03", &[("a", "x", Some(0.5), 0.0)]),
            race("2020-04", &[("a", "x", None, 0.0), ("c", "y", None, 0.0)])];
        let got = cars(Kind::Race, &races, &params, &spreads);
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-12, "{a} {b}");
        close(got[0]["x"].raw_pct, 0.6);
        close(got[0]["x"].noise_var, 0.01);
        assert_eq!(got[0]["x"].coef.keys().collect::<Vec<_>>(), [&0, &1]);
        assert!(!got[0].contains_key("y"), "a driver without a skill cannot be taken out");
        // half the laps in the wet: half of the wet adjustment goes as well
        close(got[1]["x"].raw_pct, 0.3 + 0.2 + 0.2);
        close(got[1]["x"].coef[&2], -0.5);
        // not measured: the middle of 0.6, 0.7 and 0.7
        close(got[3]["x"].raw_pct, 0.7);
        assert!(got[3]["x"].coef.is_empty() && !got[3].contains_key("y"));
    }
}
