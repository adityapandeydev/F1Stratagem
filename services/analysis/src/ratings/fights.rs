//! Fights on track: one car within three seconds behind another, lap after lap. The chance that it ends in a pass is learned
//! from every fight of 2018 to the last learned season; a drive is judged by the passes it made and lost against those chances.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use super::math::Logistic;
use super::{season_of, LEARNED_THROUGH};

#[derive(Debug, Clone)]
pub struct FLap {
    pub driver: String,
    pub lap: u32,
    pub time_s: Option<f64>,
    pub end_s: Option<f64>,
    pub position: Option<u32>,
    pub pit_in: bool,
    pub pit_out: bool,
    pub compound: Option<String>,
    pub tyre_age: Option<f64>,
    /// the track status codes of the lap; none = the feed had not reported any yet: clear
    pub status: Option<String>,
}

impl FLap {
    pub fn wet_tyre(&self) -> bool {
        matches!(self.compound.as_deref(), Some("INTERMEDIATE" | "WET"))
    }
    pub fn has(&self, codes: &[char]) -> bool {
        self.status.as_deref().is_some_and(|s| s.contains(codes))
    }
}

/// The longest gap (s) at the line that still counts as a fight, and how many cars ahead are looked at.
const GAP_S: f64 = 3.0;
const AHEAD: usize = 3;
/// Close: the window the pages call "right behind".
pub const CLOSE_S: f64 = 1.0;
const NEW_RULES: i64 = 2022;

/// One lap of one fight.
struct Moment {
    event: String,
    lap: u32,
    attacker: String,
    defender: String,
    gap: f64,
    /// the defender's place after the lap
    place: u32,
    passed: bool,
    x: Vec<f64>,
}

/// How hard a dry tyre is (none: a wet or an unknown one).
fn softness(l: &FLap) -> Option<f64> {
    match l.compound.as_deref()? {
        "HYPERSOFT" => Some(0.0),
        "ULTRASOFT" => Some(0.5),
        "SUPERSOFT" | "SOFT" => Some(1.0),
        "MEDIUM" => Some(2.0),
        "HARD" => Some(3.0),
        _ => None,
    }
}

/// One race for the fights: its laps, the laps that do not count (the two after each neutralisation), the lap of the real start,
/// each driver's car going into the weekend and the circuit.
pub struct FRace<'a> {
    pub event: &'a str,
    pub laps: &'a [FLap],
    pub excluded: HashSet<u32>,
    pub start_lap: u32,
    pub car: HashMap<&'a str, f64>,
    pub circuit: Option<&'a str>,
}

/// What a drive's fights came to.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Fights {
    pub made: u32,
    pub made_likely: f64,
    /// laps of his within a second behind another car
    pub close_behind: u32,
    pub lost: u32,
    pub lost_likely: f64,
    /// laps with a car within a second behind him
    pub pressed: u32,
}

fn moments(r: &FRace, circuits: &[String]) -> Vec<Moment> {
    let mut at: BTreeMap<u32, BTreeMap<&str, &FLap>> = BTreeMap::new();
    for l in r.laps {
        at.entry(l.lap).or_default().insert(&l.driver, l);
    }
    let mut out = vec![];
    for (&lap, now) in &at {
        if lap <= r.start_lap.max(1) || r.excluded.contains(&lap) {
            continue;
        }
        let Some(before) = at.get(&(lap - 1)) else { continue };
        let mut order: Vec<(&FLap, u32, f64)> = before.values().filter(|l| !l.pit_in).filter_map(|l| Some((*l, l.position?, l.end_s?))).collect();
        order.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.driver.cmp(&b.0.driver)));
        let racing = |l: &FLap| !l.pit_in && !l.pit_out && l.position.is_some() && !l.has(&['4', '5', '6', '7']);
        for (i, (ahead, _, t)) in order.iter().enumerate() {
            for (k, (behind, _, u)) in order[i + 1..].iter().take(AHEAD).enumerate() {
                let gap = u - t;
                let (Some(a), Some(d)) = (now.get(behind.driver.as_str()), now.get(ahead.driver.as_str())) else { continue };
                if !(gap > 0.0 && gap <= GAP_S) || !racing(a) || !racing(d) {
                    continue;
                }
                let car = |l: &FLap| r.car.get(l.driver.as_str()).copied().unwrap_or(0.0);
                let flag = |b: bool| f64::from(u8::from(b));
                let (wa, wd) = (a.wet_tyre(), d.wet_tyre());
                let mut x = vec![
                    gap.max(0.05).ln(),
                    flag(gap <= CLOSE_S),
                    flag(k == 1),
                    flag(k == 2),
                    (car(d) - car(a)).clamp(-2.0, 2.0),
                    // tyres not known on either car: no difference between them
                    d.tyre_age.zip(a.tyre_age).map_or(0.0, |(x, y)| (x - y).clamp(-25.0, 25.0) / 10.0),
                    softness(d).zip(softness(a)).map_or(0.0, |(x, y)| (x - y).clamp(-2.0, 2.0)),
                    flag(wa && wd),
                    flag(wa != wd && a.compound.is_some() && d.compound.is_some()),
                    flag(a.has(&['2'])),
                    flag(season_of(r.event) >= NEW_RULES),
                ];
                // a circuit not raced before counts as a typical one
                x.extend(circuits.iter().map(|c| if Some(c.as_str()) == r.circuit { 0.7 } else { 0.0 }));
                out.push(Moment { event: r.event.into(), lap, attacker: a.driver.clone(), defender: d.driver.clone(), gap,
                    place: d.position.unwrap_or(0), passed: a.position < d.position, x });
            }
        }
    }
    out
}

/// The same two cars lap after lap (a gap of one lap does not end it), over once there is a pass.
#[derive(Debug, Clone)]
pub struct Fight {
    pub event: String,
    pub attacker: String,
    pub defender: String,
    /// every lap of it, with the gap (s) at the line before it
    pub laps: Vec<(u32, f64)>,
    /// the place the defender had after the pass that ended it
    pub passed: Option<u32>,
    /// the chance that it ends in a pass
    pub chance: f64,
    /// the chance that none of its laps does, were they independent
    held: f64,
}

impl Fight {
    pub fn close(&self) -> u32 {
        self.laps.iter().filter(|l| l.1 <= CLOSE_S).count() as u32
    }
    /// What the chance of the whole fight rests on: it can end in one pass however long it lasts.
    fn terms(&self) -> Vec<f64> {
        let q = (1.0 - self.held).clamp(1e-4, 0.9999);
        vec![(q / (1.0 - q)).ln(), (self.laps.len() as f64).ln()]
    }
}

/// The laps put together to fights, in the order of event, attacker, defender and lap.
fn gather<'a>(all: impl Iterator<Item = &'a Moment>, lap_model: &Logistic) -> Vec<Fight> {
    let mut list: Vec<Fight> = vec![];
    for m in all {
        let same = list.last().is_some_and(|f| (&f.event, &f.attacker, &f.defender) == (&m.event, &m.attacker, &m.defender)
            && f.laps.last().is_some_and(|l| m.lap - l.0 <= 2) && f.passed.is_none());
        if !same {
            list.push(Fight { event: m.event.clone(), attacker: m.attacker.clone(), defender: m.defender.clone(), laps: vec![], passed: None, chance: 0.0, held: 1.0 });
        }
        if let Some(f) = list.last_mut() {
            f.laps.push((m.lap, m.gap));
            f.held *= 1.0 - lap_model.p(&m.x);
            f.passed = m.passed.then_some(m.place);
        }
    }
    list
}

/// Every fight of every race. `until`: the first lap from which a car, by (event, driver), no longer counts as defending; what the
/// chances are learned from is the same with and without it.
pub fn each(races: &[FRace], until: &HashMap<(String, String), u32>) -> Option<Vec<Fight>> {
    let learned = |e: &str| season_of(e) <= LEARNED_THROUGH;
    let circuits: Vec<String> = races.iter().filter(|r| learned(r.event)).filter_map(|r| r.circuit).collect::<BTreeSet<_>>().into_iter().map(String::from).collect();
    let mut all: Vec<Moment> = races.iter().flat_map(|r| moments(r, &circuits)).collect();
    all.sort_by(|a, b| (&a.event, &a.attacker, &a.defender, a.lap).cmp(&(&b.event, &b.attacker, &b.defender, b.lap)));
    let learn: Vec<&Moment> = all.iter().filter(|m| learned(&m.event)).collect();
    let lap_model = Logistic::fit(&learn.iter().map(|m| m.x.clone()).collect::<Vec<_>>(), &learn.iter().map(|m| m.passed).collect::<Vec<_>>())?;
    let mut list = gather(all.iter(), &lap_model);
    let known: Vec<&Fight> = list.iter().filter(|f| learned(&f.event)).collect();
    let fight_model = Logistic::fit(&known.iter().map(|f| f.terms()).collect::<Vec<_>>(), &known.iter().map(|f| f.passed.is_some()).collect::<Vec<_>>())?;
    if !until.is_empty() {
        list = gather(all.iter().filter(|m| until.get(&(m.event.clone(), m.defender.clone())).is_none_or(|u| m.lap < *u)), &lap_model);
    }
    for f in &mut list {
        f.chance = fight_model.p(&f.terms());
    }
    Some(list)
}

/// Every driver's fights in every race, by (event, driver).
pub fn fights(races: &[FRace]) -> Option<HashMap<(String, String), Fights>> {
    let mut out: HashMap<(String, String), Fights> = HashMap::new();
    for f in each(races, &HashMap::new())? {
        let passed = u32::from(f.passed.is_some());
        let a = out.entry((f.event.clone(), f.attacker.clone())).or_default();
        a.made += passed;
        a.made_likely += f.chance;
        a.close_behind += f.close();
        let d = out.entry((f.event.clone(), f.defender.clone())).or_default();
        d.lost += passed;
        d.lost_likely += f.chance;
        d.pressed += f.close();
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lap(d: &str, n: u32, end: f64, pos: u32) -> FLap {
        FLap { driver: d.into(), lap: n, time_s: None, end_s: Some(end), position: Some(pos), pit_in: false, pit_out: false, compound: Some("HARD".into()), tyre_age: Some(n as f64),
            status: None }
    }

    /// b follows a 0.5 s behind for laps 1 to 9 and passes on lap 10 when `pass`.
    fn race(pass: bool) -> Vec<FLap> {
        (1..=12).flat_map(|n| {
            let t = 90.0 * n as f64;
            let ahead = pass && n >= 10;
            [lap("a", n, t + if ahead { 5.0 } else { 0.0 }, if ahead { 2 } else { 1 }), lap("b", n, t + if ahead { 0.0 } else { 0.5 }, if ahead { 1 } else { 2 })]
        }).collect()
    }

    #[test]
    fn holding_a_car_off_for_many_laps_is_one_fight() {
        let (x, y) = (race(true), race(false));
        let names: Vec<String> = (1..=20).map(|r| format!("2019-{r:02}")).collect();
        let races: Vec<FRace> = names.iter().enumerate().map(|(i, e)| FRace { event: e, laps: if i % 2 == 0 { &x } else { &y }, excluded: HashSet::new(), start_lap: 1,
            car: HashMap::new(), circuit: Some("c") }).collect();
        let f = fights(&races).unwrap();
        let (lost, held) = (f[&("2019-01".to_string(), "a".to_string())], f[&("2019-02".to_string(), "a".to_string())]);
        assert_eq!((lost.lost, held.lost), (1, 0));
        assert!(held.lost_likely < 1.0, "one fight can cost one place: {held:?}");
        assert_eq!(held.pressed, 11);
        // over all fights as many passes are expected as there were
        let said: f64 = names.iter().map(|e| f[&(e.clone(), "b".to_string())].made_likely).sum();
        assert!((said - 10.0).abs() < 1e-6, "{said}");
    }

    #[test]
    fn a_car_counts_as_defending_only_up_to_its_lap() {
        let (x, y) = (race(true), race(false));
        let names: Vec<String> = (1..=20).map(|r| format!("2019-{r:02}")).collect();
        let races: Vec<FRace> = names.iter().enumerate().map(|(i, e)| FRace { event: e, laps: if i % 2 == 0 { &x } else { &y }, excluded: HashSet::new(), start_lap: 1,
            car: HashMap::new(), circuit: Some("c") }).collect();
        let of = |until: &HashMap<(String, String), u32>, e: &str| each(&races, until).unwrap().into_iter().find(|f| f.event == e && f.defender == "a").unwrap();
        let (all, cut) = (of(&HashMap::new(), "2019-01"), of(&HashMap::from([(("2019-01".to_string(), "a".to_string()), 8)]), "2019-01"));
        assert_eq!((all.laps.len(), all.passed), (9, Some(2)));
        assert_eq!((cut.laps.last().unwrap().0, cut.passed), (7, None));
        // what the other races' fights are worth is not touched by it
        let other = of(&HashMap::from([(("2019-01".to_string(), "a".to_string()), 8)]), "2019-02");
        assert_eq!(other.chance, of(&HashMap::new(), "2019-02").chance);
    }
}
