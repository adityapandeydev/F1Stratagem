//! Laps as recorded by the timing feed (`normalized/laps.parquet`), times in seconds.

use std::collections::HashMap;
use std::path::Path;

use anyhow::Result;

use crate::table::Table;

const NS_PER_S: f64 = 1e9;

#[derive(Debug, Clone)]
pub struct Lap {
    pub driver: String,
    pub team: String,
    pub lap_number: u32,
    pub lap_time: Option<f64>,
    /// Session time when the lap was completed.
    pub time: Option<f64>,
    /// Session times when the car crossed the first and second sector lines.
    pub sector1_time: Option<f64>,
    pub sector2_time: Option<f64>,
    pub stint: Option<u32>,
    pub pit_in: bool,
    pub pit_out: bool,
    pub compound: Option<String>,
    pub tyre_life: Option<f64>,
    pub fresh_tyre: Option<bool>,
    /// Every track status seen during the lap ("1" = green throughout).
    pub track_status: Option<String>,
    pub position: Option<u32>,
    pub deleted: bool,
    pub accurate: bool,
}

impl Lap {
    pub fn is_green(&self) -> bool {
        self.track_status.as_deref() == Some("1")
    }

    pub fn is_slick(&self) -> bool {
        matches!(self.compound.as_deref(), Some("SOFT" | "MEDIUM" | "HARD" | "HYPERSOFT" | "ULTRASOFT" | "SUPERSOFT" | "SUPERHARD"))
    }

    pub fn is_wet_tyre(&self) -> bool {
        matches!(self.compound.as_deref(), Some("INTERMEDIATE" | "WET"))
    }

    pub fn is_pit_lap(&self) -> bool {
        self.pit_in || self.pit_out
    }
}

pub fn read(path: &Path) -> Result<Vec<Lap>> {
    Ok(from_table(&Table::read(path)?)?.into_iter().map(|(_, lap)| lap).collect())
}

/// Every lap of a laps table with its row index (rows without a driver or a lap
/// number are skipped), so other columns of the same row can be read alongside.
/// The feed records only changes of the track status, so a lap that ended before the session's first recorded change has none: the
/// track was clear. (A lap without a status after that stays unknown.) Returns the laps filled.
fn clear_before_first_change(status: &mut [Option<String>], ended: &[Option<i64>]) -> Vec<usize> {
    let known = |s: &Option<String>| s.as_deref().is_some_and(|s| !s.is_empty());
    let Some(first) = status.iter().zip(ended).filter(|(s, _)| known(s)).filter_map(|(_, t)| *t).min() else { return vec![] };
    let filled: Vec<usize> = (0..status.len()).filter(|&i| !known(&status[i]) && ended[i].is_some_and(|t| t < first)).collect();
    for &i in &filled {
        status[i] = Some("1".into());
    }
    filled
}

/// Each lap's track status and whether its timing is accurate. The timing library never calls a lap without a status accurate, so for
/// the laps filled by [`clear_before_first_change`] its own test is made here: not an in- or out-lap, not generated, the three sectors
/// add up to the lap time and the lap time to the time between the lap's two ends, each within 3 ms.
pub fn status_and_accuracy(t: &Table) -> Result<(Vec<Option<String>>, Vec<bool>)> {
    const WITHIN_NS: i64 = 3_000_000;
    let n = t.len();
    let ns = |name: &str| if t.has(name) { t.i64s(name) } else { Ok(vec![None; n]) };
    let mut status = if t.has("TrackStatus") { t.strings("TrackStatus")? } else { vec![None; n] };
    let mut accurate: Vec<bool> = if t.has("IsAccurate") { t.bools("IsAccurate")?.into_iter().map(|a| a.unwrap_or(false)).collect() } else { vec![false; n] };
    let end = ns("Time")?;
    let filled = clear_before_first_change(&mut status, &end);
    if filled.is_empty() || !t.has("LapNumber") {
        return Ok((status, accurate));
    }
    let (driver, number, time) = (t.strings("DriverNumber")?, t.f64s("LapNumber")?, ns("LapTime")?);
    let (s1, s2, s3) = (ns("Sector1Time")?, ns("Sector2Time")?, ns("Sector3Time")?);
    let (pit_in, pit_out) = (ns("PitInTime")?, ns("PitOutTime")?);
    let generated = if t.has("FastF1Generated") { t.bools("FastF1Generated")? } else { vec![None; n] };
    let at: std::collections::HashMap<(&str, i64), i64> =
        (0..n).filter_map(|i| Some(((driver[i].as_deref()?, number[i]? as i64), end[i]?))).collect();
    for i in filled {
        accurate[i] = (|| {
            let (lap, before) = (time[i]?, at.get(&(driver[i].as_deref()?, number[i]? as i64 - 1))?);
            Some(pit_in[i].is_none() && pit_out[i].is_none() && !generated[i].unwrap_or(false)
                && (s1[i]? + s2[i]? + s3[i]? - lap).abs() < WITHIN_NS && (before + lap - end[i]?).abs() < WITHIN_NS)
        })().unwrap_or(false);
    }
    Ok((status, accurate))
}

pub fn from_table(t: &Table) -> Result<Vec<(usize, Lap)>> {
    let seconds = |name: &str| -> Result<Vec<Option<f64>>> {
        Ok(t.i64s(name)?.into_iter().map(|v| v.map(|ns| ns as f64 / NS_PER_S)).collect())
    };
    let driver = t.strings("Driver")?;
    let team = t.strings("Team")?;
    let lap_number = t.f64s("LapNumber")?;
    let lap_time = seconds("LapTime")?;
    let time = seconds("Time")?;
    let sector1_time = seconds("Sector1SessionTime")?;
    let sector2_time = seconds("Sector2SessionTime")?;
    let stint = t.f64s("Stint")?;
    let pit_in = t.i64s("PitInTime")?;
    let pit_out = t.i64s("PitOutTime")?;
    let compound = t.strings("Compound")?;
    let tyre_life = t.f64s("TyreLife")?;
    let fresh = t.bools("FreshTyre")?;
    let (status, accurate) = status_and_accuracy(t)?;
    let position = t.f64s("Position")?;
    let deleted = t.bools("Deleted")?;

    Ok((0..t.len())
        .filter_map(|i| {
            Some((i, Lap {
                driver: driver[i].clone()?,
                team: team[i].clone().unwrap_or_default(),
                lap_number: lap_number[i]? as u32,
                lap_time: lap_time[i],
                time: time[i],
                sector1_time: sector1_time[i],
                sector2_time: sector2_time[i],
                stint: stint[i].map(|s| s as u32),
                pit_in: pit_in[i].is_some(),
                pit_out: pit_out[i].is_some(),
                compound: compound[i].clone(),
                tyre_life: tyre_life[i],
                fresh_tyre: fresh[i],
                track_status: status[i].clone(),
                position: position[i].map(|p| p as u32),
                deleted: deleted[i].unwrap_or(false),
                accurate: accurate[i],
            }))
        })
        .collect())
}

/// Traffic status at one timing line.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Gap {
    /// This car's crossing time is missing: traffic unknown.
    Unknown,
    /// No other car crossed this line before it.
    NoCarAhead,
    /// Seconds behind the last other car to cross the line.
    Behind(f64),
}

impl Gap {
    pub fn clear_of(self, min_s: f64) -> Option<bool> {
        match self {
            Gap::Unknown => None,
            Gap::NoCarAhead => Some(true),
            Gap::Behind(g) => Some(g > min_s),
        }
    }
}

/// Gaps to the car physically ahead at the three timing lines of each lap (first
/// sector line, second sector line, finish line), each from the last other car to
/// cross that line before this one, whatever its position or lap count. Crossings
/// of the finish line at the end of an in-lap are in the pit lane and are not
/// traffic.
pub fn gaps_at_timing_lines(laps: &[Lap]) -> Vec<[Gap; 3]> {
    let line = |crossing: &dyn Fn(&Lap) -> Option<f64>, skip: &dyn Fn(&Lap) -> bool| -> Vec<Gap> {
        let mut all: Vec<(f64, &str)> =
            laps.iter().filter(|l| !skip(l)).filter_map(|l| crossing(l).map(|t| (t, l.driver.as_str()))).collect();
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        laps.iter()
            .map(|lap| {
                let Some(t) = crossing(lap) else { return Gap::Unknown };
                // another car crossing at the same instant is alongside (a gap of 0), so ties count as ahead
                let before = all.partition_point(|(c, _)| *c <= t);
                match all[..before].iter().rev().find(|(_, d)| *d != lap.driver) {
                    Some((c, _)) => Gap::Behind(t - c),
                    None => Gap::NoCarAhead,
                }
            })
            .collect()
    };
    let s1 = line(&|l| l.sector1_time, &|_| false);
    let s2 = line(&|l| l.sector2_time, &|_| false);
    let finish = line(&|l| l.time, &|l| l.pit_in);
    (0..laps.len()).map(|i| [s1[i], s2[i], finish[i]]).collect()
}

/// The team each driver drove for in this session (first lap seen).
pub fn driver_teams(laps: &[Lap]) -> HashMap<String, String> {
    let mut teams = HashMap::new();
    for lap in laps {
        teams.entry(lap.driver.clone()).or_insert_with(|| lap.team.clone());
    }
    teams
}

#[cfg(test)]
mod tests {
    use super::*;

    fn crossing(driver: &str, n: u32, time: f64, position: u32) -> Lap {
        Lap {
            driver: driver.into(),
            team: String::new(),
            lap_number: n,
            lap_time: Some(90.0),
            time: Some(time),
            sector1_time: None,
            sector2_time: None,
            stint: None,
            pit_in: false,
            pit_out: false,
            compound: Some("MEDIUM".into()),
            tyre_life: Some(1.0),
            fresh_tyre: None,
            track_status: Some("1".into()),
            position: Some(position),
            deleted: false,
            accurate: true,
        }
    }

    #[test]
    fn before_the_first_change_the_track_was_clear() {
        let mut s = vec![None, Some(String::new()), Some("2".to_string()), None, Some("1".into())];
        assert_eq!(clear_before_first_change(&mut s, &[Some(90), Some(91), Some(180), Some(270), Some(271)]), [0, 1]);
        assert_eq!(s, [Some("1".to_string()), Some("1".into()), Some("2".into()), None, Some("1".into())]);
        // a session without any status says nothing
        let mut none = vec![None, None];
        assert!(clear_before_first_change(&mut none, &[Some(90), Some(180)]).is_empty());
        assert_eq!(none, [None, None]);
    }

    #[test]
    fn a_lapped_car_ahead_on_track_is_traffic() {
        // The leader (P1, lap 30) crosses 0.8 s behind a backmarker (P18, lap 29).
        let laps = vec![crossing("BACK", 29, 1000.0, 18), crossing("LEAD", 30, 1000.8, 1), crossing("P2", 30, 1010.0, 2)];
        let gaps: Vec<Gap> = gaps_at_timing_lines(&laps).iter().map(|g| g[2]).collect();
        assert_eq!(gaps[0], Gap::NoCarAhead);
        assert!(matches!(gaps[1], Gap::Behind(g) if (g - 0.8).abs() < 1e-9));
        assert!(matches!(gaps[2], Gap::Behind(g) if (g - 9.2).abs() < 1e-9));
    }

    #[test]
    fn cars_crossing_at_the_same_instant_are_alongside() {
        // A and B cross the line at the same recorded time: each has the other alongside (gap 0), not clear air.
        let laps = vec![crossing("AHEAD", 7, 995.0, 1), crossing("A", 7, 1000.0, 2), crossing("B", 7, 1000.0, 3)];
        let gaps: Vec<Gap> = gaps_at_timing_lines(&laps).iter().map(|g| g[2]).collect();
        assert!(matches!(gaps[1], Gap::Behind(g) if g == 0.0), "{:?}", gaps[1]);
        assert!(matches!(gaps[2], Gap::Behind(g) if g == 0.0), "{:?}", gaps[2]);
    }

    #[test]
    fn a_car_in_the_pit_lane_is_not_traffic() {
        let mut pitting = crossing("PIT", 10, 500.0, 3);
        pitting.pit_in = true;
        let laps = vec![crossing("AHEAD", 10, 495.0, 2), pitting, crossing("ME", 10, 500.5, 4)];
        assert!(matches!(gaps_at_timing_lines(&laps)[2][2], Gap::Behind(g) if (g - 5.5).abs() < 1e-9));
    }

    #[test]
    fn timing_lines_see_traffic_the_finish_line_misses() {
        // B is 0.6 s behind A at the first sector line, passes, and finishes 3 s ahead.
        let mut a = crossing("A", 5, 1003.0, 2);
        a.sector1_time = Some(930.0);
        a.sector2_time = Some(960.0);
        let mut b = crossing("B", 5, 1000.0, 1);
        b.sector1_time = Some(930.6);
        b.sector2_time = Some(959.0);
        let mut c = crossing("C", 5, 1050.0, 3);
        c.sector1_time = None;
        c.sector2_time = Some(1010.0);
        let gaps = gaps_at_timing_lines(&[a, b, c]);
        assert!(matches!(gaps[1][0], Gap::Behind(g) if (g - 0.6).abs() < 1e-9));
        assert_eq!(gaps[1][2], Gap::NoCarAhead);
        assert_eq!(gaps[2][0], Gap::Unknown);
        assert_eq!(gaps[1][0].clear_of(2.0), Some(false));
    }

    #[test]
    fn superhard_is_a_dry_tyre() {
        let mut lap = crossing("A", 1, 0.0, 1);
        lap.compound = Some("SUPERHARD".into());
        assert!(lap.is_slick());
    }
}
