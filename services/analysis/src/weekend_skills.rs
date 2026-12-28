//! Driver skills as known before every weekend, one output per season from 1996: for every driver entered in the race the race skill and for
//! every driver entered in qualifying the one-lap skill ([`crate::level::skill`]), each with its spread, what the rain adds, and how
//! often the driver had been compared with a teammate. % of a lap, lower is quicker, 0 is the average driver of the grid.

use std::collections::{BTreeSet, HashMap};

use anyhow::Result;
use postgres::Transaction;

use crate::history::results::EventTable;
use crate::level::skill::Kind;
use crate::level::speeds::LAP_TIMES;
use crate::pipeline::fingerprint::{fingerprint, Inputs};
use crate::pipeline::{is_sealed, DataVersions, Product, Stage, Target};
use crate::skills;

const UP: [&str; 3] = ["results.race", "results.qualifying", "teammates.qualifying"];

#[derive(Default)]
pub struct WeekendSkills {
    /// Per kind of [`UP`]: scope -> fingerprint.
    up: crate::threads::Once<Vec<HashMap<String, String>>>,
}

impl WeekendSkills {
    pub fn new() -> Self {
        Self::default()
    }

    fn upstream(&self, data: &DataVersions) -> Result<&Vec<HashMap<String, String>>> {
        self.up.get_or_make(|| {
            let kinds: [Box<dyn Product>; 3] = [Box::new(EventTable::race()), Box::new(EventTable::qualifying()), Box::new(crate::teammates::qualifying::TeammatesQualifying::new())];
            kinds.iter().map(|p| Ok(p.targets(data)?.into_iter().filter(|t| !is_sealed(&t.scope_key)).map(|t| (t.scope_key.clone(), fingerprint(p.kind(), &t.inputs))).collect())).collect()
        })
    }
}

impl Product for WeekendSkills {
    fn kind(&self) -> &'static str {
        "skills.weekend"
    }

    fn stage(&self) -> Stage {
        Stage::Measurement
    }

    fn targets(&self, data: &DataVersions) -> Result<Vec<Target>> {
        let up = self.upstream(data)?;
        let seasons: BTreeSet<i64> = up[0].keys().filter_map(|e| e[..4].parse().ok()).filter(|y| *y >= LAP_TIMES).collect();
        seasons.into_iter().map(|y| {
            let mut inputs: Inputs = UP.iter().zip(up).flat_map(|(kind, fps)| {
                fps.iter().filter(|(s, _)| s[..4] == y.to_string()).map(move |(s, fp)| (format!("{kind}/{s}"), fp.clone()))
            }).collect();
            inputs.extend(data.skills.inputs(data, y)?);
            Ok(Target { scope_key: y.to_string(), as_of_event: String::new(), inputs })
        }).collect()
    }

    fn compute(&self, target: &Target, data: &DataVersions, tx: &mut Transaction, out_id: i64) -> Result<()> {
        let mut ids = |kind: &str| -> Result<Vec<i64>> {
            let fps = target.inputs.iter().filter_map(|(k, f)| Some((k.strip_prefix(kind)?.strip_prefix('/')?.to_string(), f.clone()))).collect();
            Ok(crate::champions::output_ids(tx, kind, &fps)?.into_values().collect())
        };
        let (results, classification, quali) = (ids(UP[0])?, ids(UP[1])?, ids(UP[2])?);
        let events: Vec<String> = tx.query("select distinct event_key from analysis.event_results where output_id = any($1) and session = 'race' order by 1", &[&results])?
            .iter().map(|r| r.get(0)).collect();
        let season: i32 = target.scope_key.parse()?;
        let mut rows = crate::rows::Rows::of(tx, "analysis.driver_skills",
            "output_id, event_key, season, driver_id, kind, seen, comparisons, skill_pct, skill_sd_pct, wet_adjustment_pct, wet_adjustment_sd_pct")?;
        for ev in &events {
            let known = data.skills.weekend(data, tx, ev)?;
            let entered = [(Kind::Race, skills::entry_list(tx, &results, &classification, &quali, ev)?), (Kind::Lap, skills::qualifying_entries(tx, &classification, &quali, ev)?)];
            for (kind, drivers) in &entered {
                for d in drivers {
                    let [skill, rain] = known.figures(*kind, d);
                    rows.add(&[&out_id, ev, &season, d, &kind.name(), &known.seen(d), &known.comparisons(*kind, d).0, &skill.0, &skill.1, &rain.0, &rain.1])?;
                }
            }
        }
        rows.save(tx)
    }
}
