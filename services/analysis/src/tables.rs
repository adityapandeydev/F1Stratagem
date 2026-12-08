//! The published measurement tables (adopted E20), one output per season: one uniform event table for the six measurements,
//! season tables as of every round of the championship calendar built only from published team-events, and the publication
//! status of each measurement and season.
//! 1 team race pace (frozen gaps, calibrated fixed-reference ranges: gap +- sqrt(0.33) x the stated half-widths), 2018 on;
//! 2 team qualifying pace (E15 achieved pace P; S as a diagnostic); 3 car-only race pace (E16); 4 car-only qualifying pace
//! (E17b); 5 and 6 combined team and car-only pace (E18; seconds through the race's percentage base).
//! Publication (owner 2026-12-05, team level): for 3, 4 and 6 a team-event is published only when strongly linked (rule C; for a
//! single-input combined row, its source's rule); other team-events stay visible with their flags.

use anyhow::{Context, Result};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const SC: f64 = 0.574456264653803; // sqrt(0.33)

#[cfg(test)]
mod m1_range_tests {
    use super::*;

    #[test]
    fn the_wear_band_widens_the_calibrated_range_in_quadrature() {
        let (lo, hi) = m1_range(1.0, Some(0.0), Some(2.0), (None, None));
        assert!((lo.unwrap() - (1.0 - SC)).abs() < 1e-15 && (hi.unwrap() - (1.0 + SC)).abs() < 1e-15);
        // a stint range above the gap stays above it without a wear band
        let (lo, _) = m1_range(1.0, Some(1.1), Some(2.0), (None, None));
        assert!((lo.unwrap() - (1.0 + SC * 0.1)).abs() < 1e-15);
        let (lo, hi) = m1_range(1.0, Some(0.0), Some(2.0), (Some(0.7), Some(1.4)));
        assert!((lo.unwrap() - (1.0 - (0.33f64 + 0.09).sqrt())).abs() < 1e-12);
        assert!((hi.unwrap() - (1.0 + (0.33f64 + 0.16).sqrt())).abs() < 1e-12);
    }
}

pub const M1: &str = "1 team race pace";
pub const M2: &str = "2 team qualifying pace";
pub const M3: &str = "3 car-only race pace";
pub const M4: &str = "4 car-only qualifying pace";
pub const M5: &str = "5 combined team pace";
pub const M6: &str = "6 combined car-only pace";

#[derive(Debug, Clone, Default)]
pub struct EventRow {
    pub measure: &'static str,
    pub event: String,
    pub team: String,
    pub input: String,
    pub counted: bool,
    pub gap_pct: f64,
    pub gap_s: Option<f64>,
    pub lo80: Option<f64>,
    pub hi80: Option<f64>,
    pub interval_reference: Option<&'static str>,
    pub p_quickest: Option<f64>,
    pub rank_lo80: Option<i32>,
    pub rank_hi80: Option<i32>,
    pub strongly_linked: Option<bool>,
    pub flags: String,
    pub drivers: Option<String>,
    pub segment_or_basis: Option<String>,
    pub w_qualifying: Option<f64>,
    pub source: Option<String>,
    pub source_session: Option<&'static str>,
    pub source_gap_pct: Option<f64>,
    pub source_lo80: Option<f64>,
    pub source_hi80: Option<f64>,
    pub diagnostic_s_gap_pct: Option<f64>,
    pub published: bool,
}

/// Everything the tables of one season read (from the stored outputs).
pub type M1Row = (String, String, Option<String>, f64, f64, Option<f64>, Option<f64>, bool, Option<bool>, bool, Option<f64>, Option<f64>, Option<f64>);

/// A team race pace range on the site: the stint-resample deviations scaled by sqrt(0.33) (E19), combined in quadrature with
/// the borrowed tyre-wear band when the race used historical wear (test A1, 2026-12-08).
pub fn m1_range(gap: f64, lo: Option<f64>, hi: Option<f64>, band: (Option<f64>, Option<f64>)) -> (Option<f64>, Option<f64>) {
    match band {
        // borrowed tyre wear: each side's calibrated stint half-width and wear band half-width in quadrature
        (Some(bl), Some(bh)) => {
            let (wl, wh) = (gap - bl, bh - gap);
            (lo.map(|l| gap - (SC * SC * (gap - l).powi(2) + wl * wl).sqrt()), hi.map(|h| gap + (SC * SC * (h - gap).powi(2) + wh * wh).sqrt()))
        }
        // the race's own wear: the stint range scaled about the gap (a range that lies to one side of the gap stays so)
        _ => (lo.map(|l| gap - SC * (gap - l)), hi.map(|h| gap + SC * (h - gap))),
    }
}

#[derive(Default)]
pub struct SeasonData {
    /// race pace teams: (event, team, driver, gap %, gap s, interval lo, interval hi, counted, tyre corrected, historical wear, percent base,
    /// wear band lo, wear band hi)
    pub m1: Vec<M1Row>,
    /// race pace drivers: (event, team) pairs of counted races (the car-only race publication denominator)
    pub counted_race_teams: BTreeSet<(String, String)>,
    pub rows: Vec<EventRow>,
    /// standalone strong links for single-input combined rows: (event, team) -> strongly linked
    pub s16: HashMap<(String, String), bool>,
    pub s17: HashMap<(String, String), bool>,
    /// car-only qualifying publication: (team-sessions of dry sessions, strongly linked), when the season has dry sessions
    pub e17b_pub: Option<(i64, i64)>,
    pub calendar: BTreeSet<String>,
    /// The season has car-only race outputs (rows of any kind).
    pub has_e16: bool,
    /// Why team-events are unmeasured, hidden, or left out of the season tables.
    pub reasons: Vec<Reason>,
    /// race entry lists per event (teams), part of what the race cards' reasons use
    pub entrants: BTreeMap<String, BTreeSet<String>>,
}

/// One reason row: state unmeasured / hidden / not_in_season_table, a stable code, and the facts behind it.
#[derive(Debug, Clone, PartialEq)]
pub struct Reason {
    pub measure: &'static str,
    pub event: String,
    pub session: String,
    pub team: String,
    pub input: String,
    pub state: &'static str,
    pub code: &'static str,
    pub detail: String,
}

/// Stable code of a stored unmeasured text (the texts come from the measurement outputs).
pub fn unmeasured_code(text: &str) -> &'static str {
    match text {
        t if t.starts_with("no valid laps") => "no_valid_laps",
        t if t.starts_with("mixed session before 2018") => "mixed_before_2018",
        t if t.starts_with("mixed session: no uniform segment") => "no_uniform_segment",
        t if t.starts_with("segment conditions unknown") => "conditions_unknown",
        t if t.starts_with("no valid lap") => "no_valid_lap",
        t if t.starts_with("no common segment") => "no_common_segment",
        t if t.starts_with("no driver with race data before the weekend") => "no_prior_race_data",
        t if t.starts_with("no driver with qualifying data before the weekend") => "no_prior_qualifying_data",
        t if t.starts_with("segment improvement unknown") => "segment_improvement_unknown",
        _ => "other",
    }
}

/// Why a driver is not strongly linked: (driver, in main grid, bridge side, skill SD, relative SD) -> "driver=..; check=..; ..".
fn link_failures(links: &[(String, bool, bool, f64, Option<f64>)]) -> String {
    let mut out = Vec::new();
    for (d, main, bridge, sd, rel) in links {
        if !main {
            out.push(format!("driver={d}; check=main_grid"));
        } else if *sd > 0.25 {
            out.push(format!("driver={d}; check=skill_sd; value={sd:.3}; limit=0.25"));
        } else if *bridge && !rel.is_some_and(|r| r <= 0.25) {
            out.push(format!("driver={d}; check=bridge_side; relative_sd={}; limit=0.25", rel.map(|r| format!("{r:.3}")).unwrap_or("none".into())));
        }
    }
    out.join(" | ")
}

fn opt_str(s: Option<String>) -> Option<String> {
    s.filter(|x| !x.is_empty())
}

/// Load one season's rows from the given outputs.
pub struct Outputs {
    pub race: Vec<i64>,
    pub e15: Vec<i64>,
    pub e16: Vec<i64>,
    pub e17b: Vec<i64>,
    pub e18: Vec<i64>,
    /// race results (entry lists)
    pub results: Vec<i64>,
}

pub fn load<C: postgres::GenericClient>(c: &mut C, o: &Outputs, calendar: BTreeSet<String>) -> Result<SeasonData> {
    let mut d = SeasonData { calendar, ..Default::default() };
    let sealed = crate::pipeline::is_sealed;
    // 1: team race pace
    for r in c.query(
        "select t.event_key, t.team_id, t.driver_id, t.gap_pct, t.gap_s, t.interval_pct_lo, t.interval_pct_hi, p.counted, p.tyre_corrected,
                p.historical_wear is not null, p.percent_base_s, t.wear_band_pct_lo, t.wear_band_pct_hi
         from analysis.race_pace_teams t join analysis.race_pace p using (output_id) where t.output_id = any($1) order by t.event_key, t.gap_pct",
        &[&o.race],
    )? {
        let ev: String = r.get(0);
        if sealed(&ev) {
            continue;
        }
        d.m1.push((ev, r.get::<_, Option<String>>(1).unwrap_or_default(), r.get(2), r.get(3), r.get(4), r.get(5), r.get(6), r.get(7), r.get(8), r.get(9), r.get(10), r.get(11), r.get(12)));
    }
    for r in c.query(
        "select distinct d.event_key, d.team_id from analysis.race_pace_drivers d join analysis.race_pace p using (output_id)
         where d.output_id = any($1) and p.counted and d.driver_id is not null and d.team_id is not null",
        &[&o.race],
    )? {
        d.counted_race_teams.insert((r.get(0), r.get(1)));
    }
    let pb: HashMap<String, f64> = d.m1.iter().filter_map(|x| x.10.map(|b| (x.0.clone(), b / 100.0))).collect();
    for x in &d.m1 {
        let flags: Vec<&str> = [("tyre wear from an earlier race", x.9), ("not tyre-corrected", x.8 == Some(false))].iter().filter(|f| f.1).map(|f| f.0).collect();
        let (lo, hi) = m1_range(x.3, x.5, x.6, (x.11, x.12));
        let reference = if x.11.is_some() {
            "race's quickest team (frozen reference), calibrated c=0.33, with the borrowed tyre wear's uncertainty"
        } else {
            "race's quickest team (frozen reference), calibrated c=0.33"
        };
        d.rows.push(EventRow {
            measure: M1, event: x.0.clone(), team: x.1.clone(), input: "race".into(), counted: x.7, gap_pct: x.3, gap_s: Some(x.4),
            lo80: lo, hi80: hi,
            interval_reference: lo.map(|_| reference), flags: flags.join("; "),
            drivers: x.2.clone(), source: Some("frozen team race pace".into()), ..Default::default()
        });
    }
    // 2: team qualifying pace
    for r in c.query(
        "select event_key, season, session, team_id, counted, class, p_gap_pct, p_gap_s, p_driver_id, p_segment, s_gap_pct from analysis.team_quali_pace
         where output_id = any($1) and p_gap_pct is not null order by event_key, session, team_id",
        &[&o.e15],
    )? {
        let (season, cls, session): (i32, String, String) = (r.get(1), r.get(5), r.get(2));
        let seg: Option<String> = r.get(9);
        d.rows.push(EventRow {
            measure: M2, event: r.get(0), team: r.get(3), input: "qualifying".into(), counted: r.get(4), gap_pct: r.get(6), gap_s: r.get(7),
            flags: format!("{}{}", if cls == "dry" { "" } else { cls.as_str() }, if season < 2006 { "; before 2006: different qualifying format" } else { "" }),
            drivers: r.get(8), segment_or_basis: Some(format!("{} ({session})", seg.unwrap_or_default())),
            source: Some("E15 P (achieved; single lap: no interval)".into()), diagnostic_s_gap_pct: r.get(10), ..Default::default()
        });
    }
    // 3: car-only race pace
    for r in c.query(
        "select event_key, team_id, counted_race, car_gap_pct, car_gap_s, lo80, hi80, p_quickest, strongly_linked_c, flags, drivers, unmeasured
         from analysis.car_race_pace where output_id = any($1) order by event_key, team_id",
        &[&o.e16],
    )? {
        let (ev, team): (String, String) = (r.get(0), r.get(1));
        let un: Option<String> = r.get(11);
        d.has_e16 = true;
        if un.is_none() {
            d.s16.insert((ev.clone(), team.clone()), r.get(8));
        }
        let Some(g) = r.get::<_, Option<f64>>(3) else { continue };
        d.rows.push(EventRow {
            measure: M3, event: ev, team, input: "race".into(), counted: r.get(2), gap_pct: g, gap_s: r.get(4), lo80: r.get(5), hi80: r.get(6),
            interval_reference: Some("per-draw quickest car"), p_quickest: r.get(7), strongly_linked: Some(r.get(8)), flags: r.get(9),
            drivers: opt_str(r.get(10)), source: Some("E16".into()), ..Default::default()
        });
    }
    // 4: car-only qualifying pace
    for r in c.query(
        "select event_key, session, team_id, class, basis, car_gap_pct, car_gap_s, lo80, hi80, p_quickest, rank_lo80, rank_hi80, strongly_linked_c,
                flags, drivers, unmeasured from analysis.car_quali_pace where output_id = any($1) order by event_key, session, team_id",
        &[&o.e17b],
    )? {
        let (ev, session, team, cls): (String, String, String, String) = (r.get(0), r.get(1), r.get(2), r.get(3));
        let un: Option<String> = r.get(15);
        if un.is_none() && session == "qualifying" {
            d.s17.insert((ev.clone(), team.clone()), r.get(12));
        }
        let Some(g) = r.get::<_, Option<f64>>(5) else { continue };
        let own: String = r.get(13);
        let flags: Vec<&str> = [own.as_str(), if cls == "dry" { "" } else { cls.as_str() }].into_iter().filter(|x| !x.is_empty()).collect();
        let basis: Option<String> = r.get(4);
        d.rows.push(EventRow {
            measure: M4, event: ev, team, input: "qualifying".into(), counted: cls == "dry", gap_pct: g, gap_s: r.get(6), lo80: r.get(7), hi80: r.get(8),
            interval_reference: Some("per-draw quickest car"), p_quickest: r.get(9), rank_lo80: r.get(10), rank_hi80: r.get(11),
            strongly_linked: Some(r.get(12)), flags: flags.join("; "), drivers: opt_str(r.get(14)),
            segment_or_basis: Some(format!("{} ({session})", basis.unwrap_or_default())), source: Some("E17b".into()), ..Default::default()
        });
    }
    if let Some(r) = c.query_opt("select team_sessions, strongly_linked from analysis.car_quali_publication where output_id = any($1)", &[&o.e17b])? {
        let (n, s): (i32, i32) = (r.get(0), r.get(1));
        if n > 0 {
            d.e17b_pub = Some((n as i64, s as i64));
        }
    }
    // 5 and 6: combined
    for r in c.query(
        "select event_key, measure, team_id, input, gap_pct, lo80, hi80, vs_combined_leader_lo80, vs_combined_leader_hi80, p_quickest, rank_lo80,
                rank_hi80, both_rules_pass, w_qualifying, source, source_gap_pct, source_lo80, source_hi80
         from analysis.combined_pace where output_id = any($1) order by event_key, measure, team_id, input",
        &[&o.e18],
    )? {
        let (ev, measure, input): (String, String, String) = (r.get(0), r.get(1), r.get(3));
        let both = input == "both";
        let no_shared = input.contains("no shared");
        let g: f64 = r.get(4);
        let m6 = measure.starts_with("M6");
        d.rows.push(EventRow {
            measure: if m6 { M6 } else { M5 }, event: ev.clone(), team: r.get(2), counted: both, gap_pct: g, gap_s: pb.get(&ev).map(|b| g * b),
            lo80: if both || no_shared { r.get(5) } else { r.get(7) },
            hi80: if both || no_shared { r.get(6) } else { r.get(8) },
            interval_reference: Some(if both { "per-draw combined leader" } else if no_shared { "per-draw quickest in its own input" } else { "per-draw combined leader (single input)" }),
            p_quickest: if both || no_shared { r.get(9) } else { None },
            rank_lo80: if both { r.get(10) } else { None },
            rank_hi80: if both { r.get(11) } else { None },
            strongly_linked: if m6 && both { Some(r.get(12)) } else { None },
            w_qualifying: if both { r.get(13) } else { None },
            source: if both { Some("E18".into()) } else { r.get(14) },
            source_session: if both { None } else if input.starts_with("qualifying") { Some("qualifying") } else { Some("race") },
            source_gap_pct: if both { None } else { r.get(15) },
            source_lo80: if both { None } else { r.get(16) },
            source_hi80: if both { None } else { r.get(17) },
            input,
            ..Default::default()
        });
    }
    for r in d.rows.iter_mut() {
        r.published = match r.measure {
            M3 | M4 => r.strongly_linked == Some(true),
            M6 if r.input == "both" => r.strongly_linked == Some(true),
            M6 => (if r.input.starts_with("qualifying") { &d.s17 } else { &d.s16 }).get(&(r.event.clone(), r.team.clone())).copied().unwrap_or(false),
            _ => true,
        };
    }
    reasons(c, o, &mut d)?;
    Ok(d)
}

/// Every reason of the season: unmeasured team-events, measured but hidden ones, published ones left out of the season tables.
fn reasons<C: postgres::GenericClient>(c: &mut C, o: &Outputs, d: &mut SeasonData) -> Result<()> {
    let mut out: Vec<Reason> = Vec::new();
    let rs = |measure, event: &str, session: &str, team: &str, input: &str, state, code, detail: String| Reason {
        measure, event: event.into(), session: session.into(), team: team.into(), input: input.into(), state, code, detail };
    // race entry lists and race-level pace status
    for r in c.query("select distinct event_key, constructor_id from analysis.event_results where output_id = any($1) and session = 'race' and constructor_id is not null order by 1, 2",
                     &[&o.results])? {
        d.entrants.entry(r.get(0)).or_default().insert(r.get(1));
    }
    let mut race: BTreeMap<String, (bool, bool, Option<String>)> = BTreeMap::new();
    for r in c.query("select event_key, measured, counted, reason from analysis.race_pace where output_id = any($1)", &[&o.race])? {
        let ev: String = r.get(0);
        if !crate::pipeline::is_sealed(&ev) {
            race.insert(ev, (r.get(1), r.get(2), r.get(3)));
        }
    }
    // 1 team race pace (and 3 car-only race pace when the race itself is unmeasured)
    let m1_teams: BTreeSet<(String, String)> = d.rows.iter().filter(|r| r.measure == M1).map(|r| (r.event.clone(), r.team.clone())).collect();
    for (ev, (measured, counted, why)) in &race {
        let why = why.clone().unwrap_or_default();
        for team in d.entrants.get(ev).into_iter().flatten() {
            if !measured {
                out.push(rs(M1, ev, "race", team, "race", "unmeasured", "race_not_measured", format!("reason={why}")));
                out.push(rs(M3, ev, "race", team, "race", "unmeasured", "race_not_measured", format!("reason={why}")));
            } else if !m1_teams.contains(&(ev.clone(), team.clone())) {
                out.push(rs(M1, ev, "race", team, "race", "unmeasured", "team_not_measured", String::new()));
            }
        }
        if *measured && !counted {
            for r in d.rows.iter().filter(|r| (r.measure == M1 || r.measure == M3) && &r.event == ev) {
                out.push(rs(r.measure, ev, "race", &r.team, "race", "not_in_season_table", "race_not_counted", format!("reason={why}")));
            }
        }
    }
    // 2 team qualifying pace
    for r in c.query("select event_key, session, team_id, class, unmeasured, p_gap_pct, counted from analysis.team_quali_pace where output_id = any($1)", &[&o.e15])? {
        let (ev, ses, team, class): (String, String, String, String) = (r.get(0), r.get(1), r.get(2), r.get(3));
        let un: Option<String> = r.get(4);
        if let Some(u) = un {
            out.push(rs(M2, &ev, &ses, &team, "qualifying", "unmeasured", unmeasured_code(&u), format!("class={class}; reason={u}")));
        } else if r.get::<_, Option<f64>>(5).is_some() && !r.get::<_, bool>(6) {
            out.push(rs(M2, &ev, &ses, &team, "qualifying", "not_in_season_table", "session_not_dry", format!("class={class}")));
        }
    }
    // 3 car-only race pace
    let mut links16: BTreeMap<(String, String), Vec<(String, bool, bool, f64, Option<f64>)>> = BTreeMap::new();
    for r in c.query("select event_key, team_id, driver_id, in_main, bridge_side, dry_skill_sd, rel_sd from analysis.car_race_pace_drivers
                      where output_id = any($1) and seen order by event_key, team_id, driver_id", &[&o.e16])? {
        links16.entry((r.get(0), r.get(1))).or_default().push((r.get(2), r.get(3), r.get(4), r.get(5), r.get(6)));
    }
    let mut m3_teams: BTreeSet<(String, String)> = BTreeSet::new();
    for r in c.query("select event_key, team_id, unmeasured from analysis.car_race_pace where output_id = any($1)", &[&o.e16])? {
        let (ev, team, u): (String, String, Option<String>) = (r.get(0), r.get(1), r.get(2));
        if let Some(u) = u {
            out.push(rs(M3, &ev, "race", &team, "race", "unmeasured", unmeasured_code(&u), format!("reason={u}")));
        }
        m3_teams.insert((ev, team));
    }
    // an entrant without any team race pace has no car-only race row either: say so
    for (ev, (measured, _, _)) in &race {
        if !measured {
            continue; // already race_not_measured
        }
        for team in d.entrants.get(ev).into_iter().flatten() {
            if !m3_teams.contains(&(ev.clone(), team.clone())) {
                out.push(rs(M3, ev, "race", team, "race", "unmeasured", "team_not_measured", "input=team race pace".into()));
            }
        }
    }
    // 4 car-only qualifying pace
    let mut links17: BTreeMap<(String, String, String), Vec<(String, bool, bool, f64, Option<f64>)>> = BTreeMap::new();
    for r in c.query("select event_key, session, team_id, driver_id, coalesce(in_main, false), coalesce(bridge_side, false), coalesce(skill_sd, 0), rel_sd
                      from analysis.car_quali_drivers where output_id = any($1) order by event_key, session, team_id, driver_id", &[&o.e17b])? {
        links17.entry((r.get(0), r.get(1), r.get(2))).or_default().push((r.get(3), r.get(4), r.get(5), r.get(6), r.get(7)));
    }
    for r in c.query("select event_key, session, team_id, unmeasured from analysis.car_quali_pace where output_id = any($1) and unmeasured is not null", &[&o.e17b])? {
        let (ev, ses, team, u): (String, String, String, String) = (r.get(0), r.get(1), r.get(2), r.get(3));
        out.push(rs(M4, &ev, &ses, &team, "qualifying", "unmeasured", unmeasured_code(&u), format!("reason={u}")));
    }
    let quali_class: HashMap<String, String> = c
        .query("select event_key, class from analysis.team_quali_sessions where output_id = any($1) and session = 'qualifying' and unmeasured is null",
               &[&o.e15])?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    // measured rows: hidden (not published) and left out of the season table (not counted)
    for r in &d.rows {
        let session = r.segment_or_basis.as_ref().and_then(|s| s.rsplit_once(" (").map(|x| x.1.trim_end_matches(')').to_string()))
            .unwrap_or_else(|| if r.input == "race" { "race".into() } else { String::new() });
        if !r.published {
            let detail = match r.measure {
                M3 => link_failures(links16.get(&(r.event.clone(), r.team.clone())).map(|v| v.as_slice()).unwrap_or(&[])),
                M4 => link_failures(links17.get(&(r.event.clone(), session.clone(), r.team.clone())).map(|v| v.as_slice()).unwrap_or(&[])),
                _ => {
                    let k = (r.event.clone(), r.team.clone());
                    let fail: Vec<&str> = [("race", d.s16.get(&k).copied()), ("qualifying", d.s17.get(&k).copied())]
                        .iter().filter(|(_, s)| *s == Some(false)).map(|(n, _)| *n).collect();
                    format!("inputs_not_strongly_linked={}", fail.join(","))
                }
            };
            let code = match (r.measure, r.input.as_str()) {
                (M6, "both") => "source_rules_not_met",
                (M6, _) => "source_not_strongly_linked",
                _ => "not_strongly_linked",
            };
            out.push(rs(r.measure, &r.event, &session, &r.team, &r.input, "hidden", code, detail));
        }
        if !r.counted && matches!(r.measure, M5 | M6) {
            // race-only because qualifying was measured but not dry: say so (its pace is shown on the qualifying cards)
            let q = quali_class.get(&r.event).filter(|c| c.as_str() != "dry" && r.input.starts_with("race"));
            let detail = match q {
                Some(c) => format!("input={}; qualifying_class={c}", r.input),
                None => format!("input={}", r.input),
            };
            out.push(rs(r.measure, &r.event, "", &r.team, &r.input, "not_in_season_table", "single_input", detail));
        } else if !r.counted && r.measure == M4 {
            let class = r.flags.rsplit("; ").next().unwrap_or("").to_string();
            out.push(rs(M4, &r.event, &session, &r.team, &r.input, "not_in_season_table", "session_not_dry", format!("class={class}")));
        }
    }
    // combined indexes: a team entered in the weekend (race entry list or qualifying session) with neither input usable
    let mut weekend_teams: BTreeMap<String, BTreeSet<String>> = d.entrants.clone();
    for r in out.iter().filter(|r| r.measure == M2 && r.session == "qualifying") {
        weekend_teams.entry(r.event.clone()).or_default().insert(r.team.clone());
    }
    for r in d.rows.iter().filter(|r| r.measure == M2 && r.segment_or_basis.as_deref().is_some_and(|s| s.ends_with("(qualifying)"))) {
        weekend_teams.entry(r.event.clone()).or_default().insert(r.team.clone());
    }
    for m in [M5, M6] {
        let events: BTreeSet<&str> = d.rows.iter().filter(|r| r.measure == m).map(|r| r.event.as_str()).collect();
        for ev in events {
            let shown: BTreeSet<&str> = d.rows.iter().filter(|r| r.measure == m && r.event == ev).map(|r| r.team.as_str()).collect();
            for team in weekend_teams.get(ev).into_iter().flatten().filter(|t| !shown.contains(t.as_str())) {
                out.push(rs(m, ev, "", team, "none", "unmeasured", "no_input", String::new()));
            }
        }
    }
    out.sort_by(|a, b| (a.measure, &a.event, &a.session, &a.team, &a.input, a.state, a.code, &a.detail)
        .cmp(&(b.measure, &b.event, &b.session, &b.team, &b.input, b.state, b.code, &b.detail)));
    out.dedup();
    d.reasons = out;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct SeasonRow {
    pub measure: &'static str,
    pub as_of: String,
    pub view: &'static str,
    pub team: String,
    pub events: usize,
    pub events_in_view: usize,
    pub mean_pct: f64,
    pub median_pct: f64,
    pub mean_s: Option<f64>,
    pub median_s: Option<f64>,
    pub rebased_mean_pct: f64,
    pub rebased_median_pct: f64,
    pub rebased_mean_s: Option<f64>,
    pub rebased_median_s: Option<f64>,
}

fn table(rows: &[&EventRow], measure: &'static str, as_of: &str, view: &'static str) -> Vec<SeasonRow> {
    let mut by: BTreeMap<&str, Vec<&EventRow>> = BTreeMap::new();
    for r in rows {
        by.entry(&r.team).or_default().push(r);
    }
    let n_ev = rows.iter().map(|r| r.event.as_str()).collect::<BTreeSet<_>>().len();
    let mut t: Vec<SeasonRow> = by
        .into_iter()
        .map(|(team, rs)| {
            let mut p: Vec<f64> = rs.iter().map(|r| r.gap_pct).collect();
            let mut s: Vec<f64> = rs.iter().filter_map(|r| r.gap_s).collect();
            SeasonRow {
                measure, as_of: as_of.to_string(), view, team: team.to_string(), events: rs.len(), events_in_view: n_ev,
                mean_pct: p.iter().sum::<f64>() / p.len() as f64, median_pct: crate::pace::median(&mut p),
                mean_s: (!s.is_empty()).then(|| s.iter().sum::<f64>() / s.len() as f64),
                median_s: (!s.is_empty()).then(|| crate::pace::median(&mut s)),
                rebased_mean_pct: 0.0, rebased_median_pct: 0.0, rebased_mean_s: None, rebased_median_s: None,
            }
        })
        .collect();
    let lo = |f: &dyn Fn(&SeasonRow) -> Option<f64>| t.iter().filter_map(f).fold(f64::INFINITY, f64::min);
    let (a, b, c, e) = (lo(&|r| Some(r.mean_pct)), lo(&|r| Some(r.median_pct)), lo(&|r| r.mean_s), lo(&|r| r.median_s));
    for r in t.iter_mut() {
        r.rebased_mean_pct = r.mean_pct - a;
        r.rebased_median_pct = r.median_pct - b;
        r.rebased_mean_s = r.mean_s.map(|x| x - c);
        r.rebased_median_s = r.median_s.map(|x| x - e);
    }
    t
}

/// Season tables of one measure: published team-events only, a snapshot at every calendar round from the first counted one.
pub fn season_tables(d: &SeasonData, measure: &'static str) -> Vec<SeasonRow> {
    let g: Vec<&EventRow> = d.rows.iter().filter(|r| r.measure == measure && r.published).collect();
    if g.is_empty() {
        return Vec::new();
    }
    let cal: BTreeSet<&str> = d.calendar.iter().map(|s| s.as_str()).chain(g.iter().map(|r| r.event.as_str())).collect();
    let mut out = Vec::new();
    let mut started = false;
    let latest = d.rows.iter().map(|r| r.event.as_str()).chain(d.reasons.iter().map(|r| r.event.as_str()))
        .chain(d.entrants.keys().map(String::as_str)).max();
    for as_of in cal.into_iter().take_while(|ev| Some(*ev) <= latest) {
        let dd: Vec<&EventRow> = g.iter().copied().filter(|r| r.counted && r.event.as_str() <= as_of).collect();
        if dd.is_empty() && !started {
            continue;
        }
        started = true;
        let teams: BTreeSet<&str> = dd.iter().map(|r| r.team.as_str()).collect();
        let evs: BTreeSet<&str> = dd.iter().map(|r| r.event.as_str()).collect();
        let common: BTreeSet<&str> =
            evs.into_iter().filter(|e| dd.iter().filter(|r| r.event == *e).map(|r| r.team.as_str()).collect::<BTreeSet<_>>().is_superset(&teams)).collect();
        for (view, rows) in [("all events", dd.clone()), ("common events", dd.iter().copied().filter(|r| common.contains(r.event.as_str())).collect())] {
            if !rows.is_empty() {
                out.extend(table(&rows, measure, as_of, view));
            }
        }
        if measure == M5 || measure == M6 {
            let da: Vec<&EventRow> = g.iter().copied().filter(|r| r.event.as_str() <= as_of).collect();
            if !da.is_empty() {
                out.extend(table(&da, measure, as_of, "any input (secondary)"));
            }
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct Publication {
    pub measure: &'static str,
    pub publishable: bool,
    pub rule: String,
    pub share: Option<f64>,
    pub team_events: usize,
    pub published_team_events: usize,
    pub teams: usize,
    pub teams_published: usize,
}

/// Publication status of every measurement in the season (E20 rules).
pub fn publication(d: &SeasonData, season: i64) -> Vec<Publication> {
    let has = |m: &str| d.rows.iter().any(|r| r.measure == m);
    let mut out: Vec<(&'static str, bool, String, Option<f64>)> = Vec::new();
    out.push((M1, season >= 2018, "always (2018+: full lap data)".into(), None));
    out.push((M2, true, "always; before 2018 from official times (historical note), before 2006 different format".into(), None));
    // 3: rule C share over the team-races of counted races
    let p3 = if d.has_e16 {
        let n = d.counted_race_teams.len();
        let strong = d.counted_race_teams.iter().filter(|k| d.s16.get(*k).copied().unwrap_or(false)).count();
        let share = (n > 0).then(|| strong as f64 / n as f64);
        out.push((M3, share.is_some_and(|s| s >= 0.75), "rule C >= 75 %".into(), share));
        share.is_some_and(|s| s >= 0.75)
    } else {
        false
    };
    let p4 = if let Some((n, s)) = d.e17b_pub {
        let share = s as f64 / n as f64;
        out.push((M4, share >= 0.75, "rule C >= 75 %".into(), Some(share)));
        share >= 0.75
    } else {
        false
    };
    if has(M5) {
        out.push((M5, true, "both inputs available per team-weekend".into(), None));
    }
    if has(M6) {
        let both: Vec<&EventRow> = d.rows.iter().filter(|r| r.measure == M6 && r.input == "both").collect();
        let pass = both.iter().filter(|r| r.strongly_linked == Some(true)).count();
        out.push((M6, p3 && p4, "both source rules (3 and 4)".into(), (!both.is_empty()).then(|| pass as f64 / both.len() as f64)));
    }
    out.into_iter()
        .map(|(m, p, rule, share)| {
            let counted: Vec<&EventRow> = d.rows.iter().filter(|r| r.measure == m && r.counted).collect();
            let teams_published = counted.iter().filter(|r| r.published).map(|r| r.team.as_str()).collect::<BTreeSet<_>>().len();
            let team_rule = m == M3 || m == M4 || m == M6;
            Publication {
                measure: m,
                publishable: if team_rule { teams_published > 0 } else { p },
                rule: if team_rule { "team-level (owner 2026-12-05): team-events not strongly linked are hidden; other teams published".into() } else { rule },
                share,
                team_events: counted.len(),
                published_team_events: counted.iter().filter(|r| r.published).count(),
                teams: counted.iter().map(|r| r.team.as_str()).collect::<BTreeSet<_>>().len(),
                teams_published,
            }
        })
        .collect()
}

/// The championship calendar of a season: the archive's events from 2018 (testing and sealed rounds excluded), Jolpica's rounds
/// before.
pub fn calendars(archive: &crate::archive::Archive) -> Result<BTreeMap<i64, BTreeSet<String>>> {
    use crate::table::Table;
    let mut cal: BTreeMap<i64, BTreeSet<String>> = BTreeMap::new();
    let ev = Table::read(&archive.root().join("reference/events.parquet"))?;
    let (k, t) = (ev.strings("event_key")?, ev.bools("is_testing")?);
    for i in 0..ev.len() {
        let Some(key) = k[i].clone() else { continue };
        if t[i] == Some(true) || crate::pipeline::is_sealed(&key) {
            continue;
        }
        cal.entry(key[..4].parse().context("event key")?).or_default().insert(key);
    }
    let r = Table::read(&archive.root().join("external/jolpica/tables/races.parquet"))?;
    let (s, n) = (r.i64s("season")?, r.i64s("round")?);
    for i in 0..r.len() {
        if let (Some(y), Some(rd)) = (s[i], n[i]) {
            if y < 2018 {
                cal.entry(y).or_default().insert(format!("{y}-{rd:02}"));
            }
        }
    }
    Ok(cal)
}

// ---------- pipeline output: `tables.measurements`, one target per season ----------
const EVENTS_TABLE: &str = "reference/events.parquet";
const RACES_TABLE: &str = "external/jolpica/tables/races.parquet";

pub struct MeasurementTables {
    /// pace.race (session id), pace.team_qualifying (season), pace.car_race (event), pace.car_qualifying (season), pace.combined (season),
    /// results.race (event)
    up: std::cell::OnceCell<[HashMap<String, String>; 6]>,
}

impl MeasurementTables {
    pub fn new() -> Self {
        MeasurementTables { up: Default::default() }
    }

    fn upstream(&self, data: &crate::pipeline::versions::DataVersions) -> Result<&[HashMap<String, String>; 6]> {
        use crate::pipeline::fingerprint::fingerprint;
        use crate::pipeline::Product;
        if self.up.get().is_none() {
            let fp = |p: &dyn Product| -> Result<HashMap<String, String>> {
                Ok(p.targets(data)?.into_iter().map(|t| (t.scope_key.clone(), fingerprint(p.kind(), p.algorithm_version(), &t.inputs))).collect())
            };
            let _ = self.up.set([
                fp(&crate::timing::race_pace::RacePaceRace::new())?,
                fp(&crate::team_quali::TeamQualifyingPace::new())?,
                fp(&crate::car_race::CarRacePace::new())?,
                fp(&crate::car_quali::CarQualifyingPace::new())?,
                fp(&crate::combined::CombinedPace::new())?,
                fp(&crate::history::results::EventTable::race())?,
            ]);
        }
        Ok(self.up.get().unwrap())
    }
}

impl Default for MeasurementTables {
    fn default() -> Self {
        Self::new()
    }
}

impl crate::pipeline::Product for MeasurementTables {
    fn kind(&self) -> &'static str {
        "tables.measurements"
    }

    fn stage(&self) -> crate::pipeline::Stage {
        crate::pipeline::Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        // 2: card versions (input and content hashes, revision ledger); status moved out of the rows
        // 3: race pace cards hashed on the inputs actually used (own session, borrowed tyre wear)
        // 4: reasons (unmeasured / hidden / not in the season table), published-row counts (withdrawn cards), season snapshots
        //    hashed on the rows their views use, race entry lists from the race results
        // 5: same output; every season re-registers its cards after the ledger reset (2026-12-06)
        // 6: reason details in a fixed order (driver links and entry lists read sorted)
        // 7: reasons for entrants with no car-only race row and for weekend teams with neither combined input
        // 8: a race-only combined row names the qualifying class when qualifying was measured but not dry
        // 9: fingerprint combined-card reason inputs and stop snapshots at the latest observed event
        // 10: team race pace ranges with historical tyre wear include the borrowed wear's uncertainty
        // 11: a team without a wear band keeps the range exactly as before (the version-10 combination moved a range lying to one
        //     side of its gap)
        11
    }

    fn targets(&self, data: &crate::pipeline::versions::DataVersions) -> Result<Vec<crate::pipeline::Target>> {
        let [race, e15, e16, e17b, e18, results] = self.upstream(data)?;
        let mut out = Vec::new();
        for season in e15.keys() {
            let y: i64 = season.parse()?;
            let mut inputs = crate::pipeline::fingerprint::Inputs::new();
            for (kind, m) in [("pace.team_qualifying", e15), ("pace.car_qualifying", e17b), ("pace.combined", e18)] {
                if let Some(fp) = m.get(season) {
                    inputs.insert(format!("{kind}/{season}"), fp.clone());
                }
            }
            for s in data.sessions.values().filter(|s| s.season == y && s.session_type == "R") {
                if let Some(fp) = race.get(&s.session_id) {
                    inputs.insert(format!("pace.race/{}", s.session_id), fp.clone());
                }
                if let Some(fp) = e16.get(&s.event_key) {
                    inputs.insert(format!("pace.car_race/{}", s.event_key), fp.clone());
                }
                if let Some(fp) = results.get(&s.event_key) {
                    inputs.insert(format!("results.race/{}", s.event_key), fp.clone());
                }
            }
            inputs.insert(if y >= 2018 { EVENTS_TABLE } else { RACES_TABLE }.into(), data.table(if y >= 2018 { EVENTS_TABLE } else { RACES_TABLE })?);
            out.push(crate::pipeline::Target { scope_key: season.clone(), as_of_event: String::new(), inputs });
        }
        out.sort_by(|a, b| a.scope_key.cmp(&b.scope_key));
        Ok(out)
    }

    fn compute(&self, target: &crate::pipeline::Target, data: &crate::pipeline::versions::DataVersions, tx: &mut postgres::Transaction,
               out_id: i64) -> Result<()> {
        let archive = crate::archive::Archive::locate(Some(data.root()))?;
        let season: i64 = target.scope_key.parse()?;
        let mut o = Outputs { race: vec![], e15: vec![], e16: vec![], e17b: vec![], e18: vec![], results: vec![] };
        for (key, fp) in &target.inputs {
            let Some((kind, scope)) = key.split_once('/') else { continue };
            let v = match kind {
                "pace.race" => &mut o.race,
                "pace.team_qualifying" => &mut o.e15,
                "pace.car_race" => &mut o.e16,
                "pace.car_qualifying" => &mut o.e17b,
                "pace.combined" => &mut o.e18,
                "results.race" => &mut o.results,
                _ => continue,
            };
            let id: i64 = tx
                .query_opt("select id from analysis.outputs where kind = $1 and scope_key = $2 and fingerprint = $3 order by id desc limit 1",
                           &[&kind, &scope, fp])?
                .with_context(|| format!("no {kind} output for {scope} with the fingerprint this target declares"))?
                .get(0);
            v.push(id);
        }
        let cal = calendars(&archive)?.remove(&season).unwrap_or_default();
        let d = load(tx, &o, cal)?;
        write(tx, out_id, season, &d)?;
        let ups = crate::pipeline::fingerprint::upstream_inputs(tx, &[o.e15.clone(), o.e16.clone(), o.e17b.clone(), o.e18.clone()].concat())?;
        let rfp = crate::pipeline::fingerprint::race_inputs_used(tx, &o.race, data.root())?;
        let cards = cards(&d, season, &ups, &rfp, &format!("{}/v{}", self.kind(), self.algorithm_version()));
        version_cards(tx, out_id, &target.scope_key, &cards)
    }
}

/// One published card: (measure, card key, event, input hash, content hash, published team-events).
pub type Card = (String, String, String, String, String, i32);

/// The rows a season snapshot's views use as of an event: published, counted team-events up to it (all and common events), and
/// for the combined indexes every published team-event up to it (any input).
fn snapshot_rows<'a>(d: &'a SeasonData, measure: &str, as_of: &str) -> Vec<&'a EventRow> {
    d.rows
        .iter()
        .filter(|r| r.measure == measure && r.published && r.event.as_str() <= as_of && (r.counted || measure == M5 || measure == M6))
        .collect()
}

/// Every card of a season with what it used (input hash), what it shows (content hash) and how many team-events it publishes.
/// Event cards: measure x event (rows and reasons), from the upstream records of exactly that weekend (race pace inputs and
/// entry list; E15, E16, E17b sessions; combined M5 / M6). Season snapshots: measure x as-of, from the rows their views use.
pub fn cards(d: &SeasonData, season: i64, ups: &BTreeMap<(String, String, String), String>, rfp: &BTreeMap<String, String>, label: &str) -> Vec<Card> {
    use crate::pipeline::fingerprint::{sha256, InputHash};
    let up = |kind: &str, ev: &str| -> Vec<&String> { ups.iter().filter(|(k, _)| k.0 == kind && k.1 == ev).map(|(_, v)| v).collect() };
    let mut keys: BTreeSet<(&str, &str)> = d.rows.iter().map(|r| (r.measure, r.event.as_str())).collect();
    keys.extend(d.reasons.iter().map(|r| (r.measure, r.event.as_str())));
    let mut out: Vec<Card> = Vec::new();
    for (m, ev) in keys {
        let rows: Vec<&EventRow> = d.rows.iter().filter(|r| r.measure == m && r.event == ev).collect();
        let why: Vec<&Reason> = d.reasons.iter().filter(|r| r.measure == m && r.event == ev).collect();
        let mut h = InputHash::new(label);
        h.text(m).text(ev);
        let src: Vec<&String> = match m {
            M1 => rfp.get(ev).into_iter().collect(),
            M2 => up("pace.team_qualifying", ev),
            M3 => {
                let mut v = up("pace.car_race", ev);
                v.extend(rfp.get(ev));
                v
            }
            M4 => up("pace.car_qualifying", ev),
            M5 => up("pace.combined/M5", ev),
            _ => up("pace.combined/M6", ev),
        };
        for s in src {
            h.text(s);
        }
        if matches!(m, M5 | M6) {
            for fp in up("pace.team_qualifying", ev) { h.text(fp); }
        }
        if matches!(m, M1 | M3 | M5 | M6) {
            h.text(&d.entrants.get(ev).map(|t| t.iter().cloned().collect::<Vec<_>>().join(",")).unwrap_or_default());
        }
        let content = sha256(rows.iter().map(|r| format!("{r:?}")).chain(why.iter().map(|r| format!("{r:?}"))).collect::<Vec<_>>().join("\n").as_bytes());
        out.push((m.to_string(), ev.to_string(), ev.to_string(), h.finish(), content, rows.iter().filter(|r| r.published).count() as i32));
    }
    let mut snaps: BTreeMap<(&str, String), Vec<SeasonRow>> = BTreeMap::new();
    for t in all_season_tables(d) {
        snaps.entry((t.measure, t.as_of.clone())).or_default().push(t);
    }
    for ((m, as_of), rows) in snaps {
        let mut h = InputHash::new(label);
        h.text(m).text("season").text(&as_of);
        for r in snapshot_rows(d, m, &as_of) {
            h.text(&format!("{r:?}"));
        }
        let content = sha256(rows.iter().map(|r| format!("{r:?}")).collect::<Vec<_>>().join("\n").as_bytes());
        out.push((format!("{m} / season"), format!("{season} as of {as_of}"), as_of.clone(), h.finish(), content, rows.len() as i32));
    }
    out
}

/// Version the season's cards against the currently published ones: same inputs keep their version (same content required:
/// otherwise the computation is not deterministic and the run fails); changed inputs get the next version, recorded in the
/// ledger with the version they revise.
pub fn version_cards(tx: &mut postgres::Transaction, out_id: i64, season: &str, cards: &[Card]) -> Result<()> {
    let mut current: HashMap<(String, String), (i32, String, String)> = HashMap::new();
    for r in tx.query(
        "select c.measure, c.card_key, c.version, c.input_hash, c.content_hash from analysis.measure_cards c
         join analysis.outputs o on o.id = c.output_id where o.current and o.kind = 'tables.measurements' and o.scope_key = $1",
        &[&season],
    )? {
        current.insert((r.get(0), r.get(1)), (r.get(2), r.get(3), r.get(4)));
    }
    let mut latest: HashMap<(String, String), i32> = HashMap::new();
    for r in tx.query("select measure, card_key, max(version) from analysis.card_versions where card_key like $1 or event_key like $2 group by 1, 2",
                      &[&format!("{season} as of%"), &format!("{season}-%")])? {
        latest.insert((r.get(0), r.get(1)), r.get(2));
    }
    for (m, key, ev, ih, ch, published) in cards {
        let k = (m.clone(), key.clone());
        let version = match current.get(&k) {
            Some((v, i, c)) if i == ih => {
                anyhow::ensure!(c == ch, "card {m} {key}: same inputs, different content (the computation is not deterministic)");
                *v
            }
            prev => {
                let v = latest.get(&k).copied().unwrap_or(0) + 1;
                tx.execute(
                    "insert into analysis.card_versions (measure, card_key, event_key, version, input_hash, content_hash, output_id, revises_version,
                         published_rows) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
                    &[m, key, ev, &v, ih, ch, &out_id, &prev.map(|p| p.0), published],
                )?;
                v
            }
        };
        tx.execute(
            "insert into analysis.measure_cards (output_id, measure, card_key, event_key, version, input_hash, content_hash, published_rows)
             values ($1,$2,$3,$4,$5,$6,$7,$8)",
            &[&out_id, m, key, ev, &version, ih, ch, published],
        )?;
    }
    Ok(())
}

pub fn all_season_tables(d: &SeasonData) -> Vec<SeasonRow> {
    [M1, M2, M3, M4, M5, M6].iter().flat_map(|m| season_tables(d, m)).collect()
}

fn write(tx: &mut postgres::Transaction, out_id: i64, season: i64, d: &SeasonData) -> Result<()> {
    let y = season as i32;
    for r in &d.rows {
        let round: i32 = r.event[5..].parse()?;
        tx.execute(
            "insert into analysis.measure_events (output_id, measure, event_key, season, round, team_id, input, counted, gap_pct, gap_s, lo80_pct,
                 hi80_pct, interval_reference, p_quickest, rank_lo80, rank_hi80, strongly_linked, flags, drivers, segment_or_basis, w_qualifying,
                 source, source_session, source_gap_pct, source_lo80_pct, source_hi80_pct, diagnostic_s_gap_pct, published)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)",
            &[&out_id, &r.measure, &r.event, &y, &round, &r.team, &r.input, &r.counted, &r.gap_pct, &r.gap_s, &r.lo80, &r.hi80, &r.interval_reference,
              &r.p_quickest, &r.rank_lo80, &r.rank_hi80, &r.strongly_linked, &r.flags, &r.drivers, &r.segment_or_basis, &r.w_qualifying, &r.source,
              &r.source_session, &r.source_gap_pct, &r.source_lo80, &r.source_hi80, &r.diagnostic_s_gap_pct, &r.published],
        )?;
    }
    for r in &d.reasons {
        tx.execute(
            "insert into analysis.measure_reasons (output_id, measure, event_key, session, team_id, input, state, code, detail)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            &[&out_id, &r.measure, &r.event, &r.session, &r.team, &r.input, &r.state, &r.code, &r.detail],
        )?;
    }
    for t in all_season_tables(d) {
        tx.execute(
            "insert into analysis.measure_season (output_id, measure, season, as_of_event, view, team_id, events, events_in_view, mean_pct, median_pct,
                 mean_s, median_s, rebased_mean_pct, rebased_median_pct, rebased_mean_s, rebased_median_s)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
            &[&out_id, &t.measure, &y, &t.as_of, &t.view, &t.team, &(t.events as i32), &(t.events_in_view as i32), &t.mean_pct, &t.median_pct,
              &t.mean_s, &t.median_s, &t.rebased_mean_pct, &t.rebased_median_pct, &t.rebased_mean_s, &t.rebased_median_s],
        )?;
    }
    for p in publication(d, season) {
        tx.execute(
            "insert into analysis.measure_publication (output_id, measure, season, publishable, rule, share, team_events, published_team_events, teams,
                 teams_published) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            &[&out_id, &p.measure, &y, &p.publishable, &p.rule, &p.share, &(p.team_events as i32), &(p.published_team_events as i32), &(p.teams as i32),
              &(p.teams_published as i32)],
        )?;
    }
    Ok(())
}


#[cfg(test)]
mod boundary_tests {
    use super::*;

    #[test]
    fn combined_reasons_depend_on_entrants_and_qualifying_only_in_the_same_weekend() {
        let ev = "2027-01";
        let mut data = SeasonData::default();
        for measure in [M5, M6] {
            data.rows.push(EventRow { measure, event: ev.into(), counted: true, published: true,
                                      team: "a".into(), ..Default::default() });
        }
        data.calendar.insert("2027-02".into());
        let hashes = |d: &SeasonData, ups: &BTreeMap<_, _>| {
            let all = cards(d, 2027, ups, &BTreeMap::new(), "test");
            assert!(all.iter().all(|c| c.2 == ev), "future calendar round acquired a snapshot");
            all.into_iter().filter(|c| c.0 == M5 || c.0 == M6).map(|c| c.3).collect::<Vec<_>>()
        };
        let mut ups = BTreeMap::new();
        let initial = hashes(&data, &ups);
        data.entrants.entry(ev.into()).or_default().insert("b".into());
        let entrants = hashes(&data, &ups);
        assert!(initial.iter().zip(&entrants).all(|(a,b)| a != b));
        ups.insert(("pace.team_qualifying".into(), ev.into(), "qualifying".into()), "changed".into());
        let qualifying = hashes(&data, &ups);
        assert!(entrants.iter().zip(&qualifying).all(|(a,b)| a != b));
        ups.insert(("pace.team_qualifying".into(), "2027-02".into(), "qualifying".into()), "later".into());
        assert_eq!(qualifying, hashes(&data, &ups));
    }
}
