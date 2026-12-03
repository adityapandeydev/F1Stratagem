//! Every lap of every race and sprint from 2018, one output per session.
//!
//! Each lap keeps what the timing feed recorded (times, sectors, position, pit flags,
//! tyre, track status, deleted and accurate flags, speed traps) plus the gaps to the
//! car physically ahead at the three timing lines, and whether it passes the team
//! race pace method's lap rules. `clean` means the lap passes every lap rule of
//! [`RaceFilter::standard`] and has a tyre age (the fit needs one); otherwise
//! `excluded` names the first rule it fails. The method's per-driver lap minimum and
//! its residual trim belong to the fit, not to single laps, and are not applied here.
//! Sprint laps are judged by the same rules.

use std::cell::OnceCell;
use std::collections::{BTreeSet, HashMap};

use anyhow::{Context, Result};

use crate::laps::{self, Gap, Lap};
use crate::pace::{Compounds, RaceFilter};
use crate::pipeline::fingerprint::sha256;
use crate::pipeline::{DataVersions, Inputs, Product, Stage, Target};
use crate::table::Table;

const NS_PER_S: f64 = 1e9;
const FIRST_SEASON: i64 = 2018;

/// The first lap rule a lap fails.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Excluded {
    NoLapTime,
    FirstLap,
    PitLap,
    NotGreen,
    UnknownCompound,
    Deleted,
    NotAccurate,
    AfterNeutral,
    Traffic,
    UnknownTraffic,
    NoTyreAge,
}

impl Excluded {
    pub fn as_str(self) -> &'static str {
        match self {
            Excluded::NoLapTime => "no_lap_time",
            Excluded::FirstLap => "first_lap",
            Excluded::PitLap => "pit_lap",
            Excluded::NotGreen => "not_green",
            Excluded::UnknownCompound => "unknown_compound",
            Excluded::Deleted => "deleted",
            Excluded::NotAccurate => "not_accurate",
            Excluded::AfterNeutral => "after_neutral",
            Excluded::Traffic => "traffic",
            Excluded::UnknownTraffic => "unknown_traffic",
            Excluded::NoTyreAge => "no_tyre_age",
        }
    }
}

fn is_neutralised(lap: &Lap) -> bool {
    lap.track_status.as_deref().is_some_and(|s| s.contains(['4', '5', '6', '7']))
}

/// Each lap of one session judged by the standard lap rules: `None` when clean.
/// The rules and their settings are the method's own ([`RaceFilter::standard`]).
pub fn judge(session: &[Lap], gaps: &[[Gap; 3]]) -> Vec<Option<Excluded>> {
    let f = RaceFilter::standard();
    let neutral: BTreeSet<u32> = session.iter().filter(|l| is_neutralised(l)).map(|l| l.lap_number).collect();
    let after_neutral = |n: u32| {
        f.skip_after_neutral > 0 && neutral.range(n.saturating_sub(f.skip_after_neutral)..n).next().is_some()
    };
    session
        .iter()
        .enumerate()
        .map(|(i, lap)| {
            let compound_ok = match f.compounds {
                Compounds::All => lap.is_slick() || lap.is_wet_tyre(),
                Compounds::Slicks => lap.is_slick(),
                Compounds::Inters => lap.is_wet_tyre(),
            };
            let rule = if lap.lap_time.is_none() {
                Excluded::NoLapTime
            } else if lap.lap_number <= f.skip_laps {
                Excluded::FirstLap
            } else if lap.is_pit_lap() {
                Excluded::PitLap
            } else if !lap.is_green() {
                Excluded::NotGreen
            } else if !compound_ok {
                Excluded::UnknownCompound
            } else if lap.deleted {
                Excluded::Deleted
            } else if f.accurate_only && !lap.accurate {
                Excluded::NotAccurate
            } else if after_neutral(lap.lap_number) {
                Excluded::AfterNeutral
            } else {
                let traffic = f.min_gap_s.and_then(|min| {
                    let status: Vec<Option<bool>> = gaps[i].iter().map(|g| g.clear_of(min)).collect();
                    if status.contains(&Some(false)) {
                        Some(Excluded::Traffic)
                    } else if status.contains(&None) {
                        Some(Excluded::UnknownTraffic)
                    } else {
                        None
                    }
                });
                match traffic {
                    Some(t) => t,
                    None if lap.tyre_life.is_none() => Excluded::NoTyreAge,
                    None => return None,
                }
            };
            Some(rule)
        })
        .collect()
}

/// A session's driver ids and team ids, by car number.
#[derive(Clone, Debug, Default)]
struct Entrant {
    driver_id: Option<String>,
    team_id: Option<String>,
}

pub struct SessionLaps {
    entrants: OnceCell<HashMap<String, Vec<(String, Entrant, String)>>>,
}

impl SessionLaps {
    pub fn new() -> Self {
        SessionLaps { entrants: OnceCell::new() }
    }

    /// Session id -> (car number, ids, row text for the version) from `reference/entrants.parquet`.
    fn entrants(&self, data: &DataVersions) -> Result<&HashMap<String, Vec<(String, Entrant, String)>>> {
        if let Some(e) = self.entrants.get() {
            return Ok(e);
        }
        let t = Table::read(&data.root().join("reference/entrants.parquet"))?;
        let (sid, num, drv, team) =
            (t.strings("session_id")?, t.strings("driver_number")?, t.strings("driver_id")?, t.strings("team_id")?);
        let mut out: HashMap<String, Vec<(String, Entrant, String)>> = HashMap::new();
        for i in 0..t.len() {
            let (Some(s), Some(n)) = (sid[i].clone(), num[i].clone()) else { continue };
            let text = format!("{n}\u{1f}{}\u{1f}{}", drv[i].as_deref().unwrap_or(""), team[i].as_deref().unwrap_or(""));
            out.entry(s).or_default().push((n, Entrant { driver_id: drv[i].clone(), team_id: team[i].clone() }, text));
        }
        Ok(self.entrants.get_or_init(|| out))
    }

    fn sessions<'a>(&self, data: &'a DataVersions) -> impl Iterator<Item = &'a crate::pipeline::versions::SessionInfo> {
        data.sessions.values().filter(|s| s.season >= FIRST_SEASON && matches!(s.session_type.as_str(), "R" | "S"))
    }
}

impl Default for SessionLaps {
    fn default() -> Self {
        Self::new()
    }
}

fn session_name(session_type: &str) -> &'static str {
    if session_type == "S" {
        "sprint"
    } else {
        "race"
    }
}

impl Product for SessionLaps {
    fn kind(&self) -> &'static str {
        "laps.session"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn algorithm_version(&self) -> i32 {
        1
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let entrants = self.entrants(data)?;
        let mut out = vec![];
        for s in self.sessions(data) {
            let Some(v) = data.session_versions.get(&s.session_id) else { continue };
            let mut rows: Vec<&str> =
                entrants.get(&s.session_id).map(|e| e.iter().map(|(_, _, t)| t.as_str()).collect()).unwrap_or_default();
            rows.sort_unstable();
            let mut inputs = Inputs::new();
            inputs.insert(format!("session/{}", s.session_id), v.clone());
            inputs.insert(format!("entrants/{}", s.session_id), sha256(rows.join("\n").as_bytes()));
            out.push(Target { scope_key: s.session_id.clone(), as_of_event: String::new(), inputs });
        }
        Ok(out)
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut postgres::Transaction, output_id: i64) -> Result<()> {
        let info = data.sessions.get(&target.scope_key).context("unknown session")?;
        let path = data
            .root()
            .join("sessions")
            .join(info.season.to_string())
            .join(&info.session_id)
            .join("normalized/laps.parquet");
        let t = Table::read(&path).with_context(|| path.display().to_string())?;
        let rows = laps::from_table(&t)?;
        let session: Vec<Lap> = rows.iter().map(|(_, l)| l.clone()).collect();
        let gaps = laps::gaps_at_timing_lines(&session);
        let verdicts = judge(&session, &gaps);

        let secs = |name: &str| -> Result<Vec<Option<f64>>> {
            Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / NS_PER_S)).collect())
        };
        let opt_f64 = |name: &str| -> Result<Vec<Option<f64>>> { if t.has(name) { t.f64s(name) } else { Ok(vec![None; t.len()]) } };
        let (s1, s2, s3) = (secs("Sector1Time")?, secs("Sector2Time")?, secs("Sector3Time")?);
        let number = t.strings("DriverNumber")?;
        let reason = if t.has("DeletedReason") { t.strings("DeletedReason")? } else { vec![None; t.len()] };
        let generated = if t.has("FastF1Generated") { t.bools("FastF1Generated")? } else { vec![None; t.len()] };
        let (i1, i2, fl, st) = (opt_f64("SpeedI1")?, opt_f64("SpeedI2")?, opt_f64("SpeedFL")?, opt_f64("SpeedST")?);

        let entrants: HashMap<&str, &Entrant> = self
            .entrants(data)?
            .get(&info.session_id)
            .map(|v| v.iter().map(|(n, e, _)| (n.as_str(), e)).collect())
            .unwrap_or_default();
        let round: i32 = info.event_key.split_once('-').context("event key")?.1.parse()?;
        let gap = |g: Gap| match g {
            Gap::Behind(s) => Some(s),
            _ => None,
        };
        let insert = tx.prepare(
            "insert into analysis.laps (output_id, session_id, event_key, season, round, session, driver_number,
                 driver_code, driver_id, team_name, team_id, lap_number, lap_time_s, sector1_s, sector2_s, sector3_s,
                 lap_end_s, position, pit_in, pit_out, stint, compound, tyre_age, fresh_tyre, track_status, deleted,
                 deleted_reason, accurate, generated, speed_i1, speed_i2, speed_fl, speed_st, gap_s1, gap_s2,
                 gap_finish, clean, excluded)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
                 $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38)",
        )?;
        for (k, (i, lap)) in rows.iter().enumerate() {
            let i = *i;
            let num = number[i].clone().unwrap_or_default();
            let e = entrants.get(num.as_str());
            tx.execute(
                &insert,
                &[
                    &output_id,
                    &info.session_id,
                    &info.event_key,
                    &(info.season as i32),
                    &round,
                    &session_name(&info.session_type),
                    &num,
                    &lap.driver,
                    &e.and_then(|e| e.driver_id.clone()),
                    &lap.team,
                    &e.and_then(|e| e.team_id.clone()),
                    &(lap.lap_number as i32),
                    &lap.lap_time,
                    &s1[i],
                    &s2[i],
                    &s3[i],
                    &lap.time,
                    &lap.position.map(|p| p as i32),
                    &lap.pit_in,
                    &lap.pit_out,
                    &lap.stint.map(|s| s as i32),
                    &lap.compound,
                    &lap.tyre_life,
                    &lap.fresh_tyre,
                    &lap.track_status,
                    &lap.deleted,
                    &reason[i],
                    &lap.accurate,
                    &generated[i],
                    &i1[i],
                    &i2[i],
                    &fl[i],
                    &st[i],
                    &gap(gaps[k][0]),
                    &gap(gaps[k][1]),
                    &gap(gaps[k][2]),
                    &verdicts[k].is_none(),
                    &verdicts[k].map(Excluded::as_str),
                ],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::Archive;
    use crate::pace::race_laps;

    fn lap(driver: &str, n: u32, end: f64) -> Lap {
        Lap {
            driver: driver.into(),
            team: "T".into(),
            lap_number: n,
            lap_time: Some(90.0),
            time: Some(end),
            sector1_time: Some(end - 60.0),
            sector2_time: Some(end - 30.0),
            stint: Some(1),
            pit_in: false,
            pit_out: false,
            compound: Some("MEDIUM".into()),
            tyre_life: Some(n as f64),
            fresh_tyre: Some(true),
            track_status: Some("1".into()),
            position: Some(1),
            deleted: false,
            accurate: true,
        }
    }

    fn verdicts(laps: &[Lap]) -> Vec<Option<Excluded>> {
        judge(laps, &laps::gaps_at_timing_lines(laps))
    }

    #[test]
    fn each_rule_names_the_first_one_a_lap_fails() {
        // one car alone on track: nothing ahead, so traffic never applies
        let mut l = vec![lap("A", 1, 100.0), lap("A", 2, 190.0)];
        assert_eq!(verdicts(&l), vec![Some(Excluded::FirstLap), None]);
        l[1].lap_time = None;
        assert_eq!(verdicts(&l)[1], Some(Excluded::NoLapTime));
        l[1].lap_time = Some(90.0);
        l[1].pit_in = true;
        assert_eq!(verdicts(&l)[1], Some(Excluded::PitLap));
        l[1].pit_in = false;
        l[1].pit_out = true;
        assert_eq!(verdicts(&l)[1], Some(Excluded::PitLap));
        l[1].pit_out = false;
        l[1].track_status = Some("14".into()); // green then safety car
        assert_eq!(verdicts(&l)[1], Some(Excluded::NotGreen));
        l[1].track_status = Some("6".into()); // virtual safety car
        assert_eq!(verdicts(&l)[1], Some(Excluded::NotGreen));
        l[1].track_status = Some("5".into()); // red flag
        assert_eq!(verdicts(&l)[1], Some(Excluded::NotGreen));
        l[1].track_status = None;
        assert_eq!(verdicts(&l)[1], Some(Excluded::NotGreen));
        l[1].track_status = Some("1".into());
        l[1].compound = Some("UNKNOWN".into());
        assert_eq!(verdicts(&l)[1], Some(Excluded::UnknownCompound));
        l[1].compound = Some("INTERMEDIATE".into());
        assert_eq!(verdicts(&l)[1], None, "intermediates are a known tyre");
        l[1].deleted = true;
        assert_eq!(verdicts(&l)[1], Some(Excluded::Deleted));
        l[1].deleted = false;
        l[1].accurate = false;
        assert_eq!(verdicts(&l)[1], Some(Excluded::NotAccurate));
        l[1].accurate = true;
        l[1].tyre_life = None;
        assert_eq!(verdicts(&l)[1], Some(Excluded::NoTyreAge));
    }

    #[test]
    fn traffic_and_unknown_traffic() {
        // B is 1.5 s behind A at every line; C is far behind; D has no first-sector time
        let a = lap("A", 5, 1000.0);
        let b = lap("B", 5, 1001.5);
        let c = lap("C", 5, 1030.0);
        let mut d = lap("D", 5, 1060.0);
        d.sector1_time = None;
        let v = verdicts(&[a, b, c, d]);
        assert_eq!(v, vec![None, Some(Excluded::Traffic), None, Some(Excluded::UnknownTraffic)]);
        // a restart lap after a safety car is NOT left out by the standard rules
        let mut sc = lap("A", 3, 800.0);
        sc.track_status = Some("4".into());
        let v = verdicts(&[sc, lap("A", 4, 890.0)]);
        assert_eq!(v[1], None);
    }

    /// Reference check on real races: the clean laps are exactly the laps the team race
    /// pace code keeps for its fit (its lap rules plus a tyre age).
    #[test]
    fn clean_laps_are_the_laps_the_pace_code_keeps() {
        let Ok(archive) = Archive::locate(None) else { return };
        let mut checked = 0;
        for (event, kind) in [("2024-05", "R"), ("2021-15", "R"), ("2023-04", "S"), ("2019-11", "R"), ("2025-10", "R")] {
            let Ok(Some(s)) = archive.session_of_type(event, kind) else { continue };
            let Ok(session) = archive.laps(&s.session_id) else { continue };
            let gaps = laps::gaps_at_timing_lines(&session);
            let ours: BTreeSet<(String, u32)> = session
                .iter()
                .zip(judge(&session, &gaps))
                .filter(|(_, v)| v.is_none())
                .map(|(l, _)| (l.driver.clone(), l.lap_number))
                .collect();
            let pace: BTreeSet<(String, u32)> = race_laps(&session, &RaceFilter::standard())
                .into_iter()
                .filter(|(l, _, _)| l.tyre_life.is_some())
                .map(|(l, _, _)| (l.driver.clone(), l.lap_number))
                .collect();
            assert!(!pace.is_empty(), "{event} {kind}: no laps kept");
            assert_eq!(ours, pace, "{event} {kind}");
            eprintln!("reference {event} {kind}: {} clean laps of {}", ours.len(), session.len());
            checked += 1;
        }
        assert!(checked >= 3, "too few reference sessions found in the archive");
    }

    /// The same check over every race and sprint in the archive (slow; run with --ignored).
    #[test]
    #[ignore]
    fn clean_laps_are_the_laps_the_pace_code_keeps_everywhere() {
        let archive = Archive::locate(None).expect("archive");
        let data = DataVersions::load(&archive).expect("versions");
        let (mut sessions, mut clean) = (0, 0);
        for s in SessionLaps::new().sessions(&data) {
            let Ok(session) = archive.laps(&s.session_id) else { continue };
            let gaps = laps::gaps_at_timing_lines(&session);
            let ours: BTreeSet<(String, u32)> = session
                .iter()
                .zip(judge(&session, &gaps))
                .filter(|(_, v)| v.is_none())
                .map(|(l, _)| (l.driver.clone(), l.lap_number))
                .collect();
            let pace: BTreeSet<(String, u32)> = race_laps(&session, &RaceFilter::standard())
                .into_iter()
                .filter(|(l, _, _)| l.tyre_life.is_some())
                .map(|(l, _, _)| (l.driver.clone(), l.lap_number))
                .collect();
            assert_eq!(ours, pace, "{}", s.session_id);
            sessions += 1;
            clean += ours.len();
        }
        eprintln!("every session: {sessions} sessions, {clean} clean laps, identical to the pace code");
        assert!(sessions >= 200);
    }
}
