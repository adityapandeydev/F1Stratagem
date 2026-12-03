//! The plan: every target of every kind, marked new, changed or up to date against the
//! current outputs, plus every current output of those kinds whose target no longer
//! exists in the source (marked removed: unpublished by the run).

use std::collections::HashMap;

use anyhow::Result;
use postgres::Client;

use super::{fingerprint, DataVersions, Product, Target};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Status {
    /// Never computed.
    New,
    /// Computed before, but its inputs or algorithm changed.
    Changed,
    UpToDate,
    /// Published, but its target is gone from the source (e.g. a classification
    /// withdrawn by a correction): the run unpublishes it.
    Removed,
}

#[derive(Clone, Debug)]
pub struct PlanItem {
    pub kind: &'static str,
    pub stage: &'static str,
    pub target: Target,
    pub fingerprint: String,
    pub status: Status,
}

/// (stage, kind, scope_key, as_of_event) -> fingerprint of the current output.
pub type Current = HashMap<(String, String, String, String), String>;

pub fn current_outputs(client: &mut Client) -> Result<Current> {
    Ok(client
        .query("select stage, kind, scope_key, as_of_event, fingerprint from analysis.outputs where current", &[])?
        .iter()
        .map(|r| ((r.get(0), r.get(1), r.get(2), r.get(3)), r.get(4)))
        .collect())
}

pub fn plan(products: &[Box<dyn Product>], data: &DataVersions, current: &Current) -> Result<Vec<PlanItem>> {
    let mut items = Vec::new();
    for p in products {
        let mut seen = std::collections::HashSet::new();
        for target in p.targets(data)? {
            seen.insert((target.scope_key.clone(), target.as_of_event.clone()));
            let fp = fingerprint(p.kind(), p.algorithm_version(), &target.inputs);
            let key = (p.stage().as_str().to_string(), p.kind().to_string(), target.scope_key.clone(), target.as_of_event.clone());
            let status = match current.get(&key) {
                None => Status::New,
                Some(existing) if *existing == fp => Status::UpToDate,
                Some(_) => Status::Changed,
            };
            items.push(PlanItem { kind: p.kind(), stage: p.stage().as_str(), target, fingerprint: fp, status });
        }
        let mut gone: Vec<_> = current
            .iter()
            .filter(|((stage, kind, scope, as_of), _)| {
                stage == p.stage().as_str() && kind == p.kind() && !seen.contains(&(scope.clone(), as_of.clone()))
            })
            .collect();
        gone.sort();
        for ((_, _, scope, as_of), fp) in gone {
            items.push(PlanItem {
                kind: p.kind(),
                stage: p.stage().as_str(),
                target: Target { scope_key: scope.clone(), as_of_event: as_of.clone(), inputs: Default::default() },
                fingerprint: fp.clone(),
                status: Status::Removed,
            });
        }
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::super::{Inputs, Stage};
    use super::*;

    struct Fake(i32);

    impl Product for Fake {
        fn kind(&self) -> &'static str {
            "fake.event"
        }
        fn stage(&self) -> Stage {
            Stage::Measurement
        }
        fn algorithm_version(&self) -> i32 {
            self.0
        }
        fn compute(&self, _: &Target, _: &DataVersions, _: &mut postgres::Transaction, _: i64) -> Result<()> {
            Ok(())
        }
        fn targets(&self, _: &DataVersions) -> Result<Vec<Target>> {
            Ok(["2024-01", "2024-02"]
                .iter()
                .map(|e| Target {
                    scope_key: e.to_string(),
                    as_of_event: String::new(),
                    inputs: Inputs::from([(format!("session/{e}-5"), format!("v-{e}"))]),
                })
                .collect())
        }
    }

    fn data() -> DataVersions {
        DataVersions::empty()
    }

    #[test]
    fn statuses_follow_fingerprints() {
        let products: Vec<Box<dyn Product>> = vec![Box::new(Fake(1))];
        let first = plan(&products, &data(), &Current::new()).unwrap();
        assert!(first.iter().all(|i| i.status == Status::New));
        // store the first as current: everything up to date
        let mut current = Current::new();
        for i in &first {
            current.insert(("measurement".into(), i.kind.into(), i.target.scope_key.clone(), String::new()), i.fingerprint.clone());
        }
        assert!(plan(&products, &data(), &current).unwrap().iter().all(|i| i.status == Status::UpToDate));
        // a new algorithm version changes every target
        let products: Vec<Box<dyn Product>> = vec![Box::new(Fake(2))];
        assert!(plan(&products, &data(), &current).unwrap().iter().all(|i| i.status == Status::Changed));
    }

    #[test]
    fn outputs_whose_target_is_gone_are_removed_only_for_kinds_in_the_run() {
        let products: Vec<Box<dyn Product>> = vec![Box::new(Fake(1))];
        let mut current = Current::new();
        for i in plan(&products, &data(), &Current::new()).unwrap() {
            current.insert(("measurement".into(), i.kind.into(), i.target.scope_key.clone(), String::new()), i.fingerprint);
        }
        current.insert(("measurement".into(), "fake.event".into(), "2023-05".into(), String::new()), "old".into());
        current.insert(("measurement".into(), "other.kind".into(), "2023-05".into(), String::new()), "x".into());
        let items = plan(&products, &data(), &current).unwrap();
        let removed: Vec<_> = items.iter().filter(|i| i.status == Status::Removed).collect();
        assert_eq!(removed.len(), 1, "a kind not in the run is never touched");
        assert_eq!((removed[0].kind, removed[0].target.scope_key.as_str()), ("fake.event", "2023-05"));
    }
}
