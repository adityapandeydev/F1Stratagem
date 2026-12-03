//! Running a plan: a job row records the run; every target that is not up to date is
//! computed as an unpublished output version; when all succeeded, one transaction
//! publishes them together (each replaces the current version of its key, which is
//! kept). If any target fails, this run's unpublished versions are deleted and nothing
//! published changes.

use std::collections::HashMap;

use anyhow::{Context, Result};
use postgres::Client;
use serde_json::json;

use super::{DataVersions, PlanItem, Product, Status};

pub struct RunReport {
    pub job_id: i64,
    pub computed: usize,
    pub up_to_date: usize,
}

fn fail(client: &mut Client, job_id: i64, error: &anyhow::Error) {
    let _ = client.execute("delete from analysis.outputs where job_id = $1 and not current", &[&job_id]);
    let _ = client.execute(
        "update analysis.jobs set status = 'failed', finished_at = now(), error = $2 where id = $1",
        &[&job_id, &format!("{error:#}")],
    );
}

pub fn run(
    client: &mut Client,
    products: &[Box<dyn Product>],
    data: &DataVersions,
    items: &[PlanItem],
    args: serde_json::Value,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<RunReport> {
    let todo: Vec<&PlanItem> = items.iter().filter(|i| i.status != Status::UpToDate).collect();
    let mut summary: HashMap<&str, [usize; 3]> = HashMap::new();
    for i in items {
        summary.entry(i.kind).or_default()[match i.status {
            Status::New => 0,
            Status::Changed => 1,
            Status::UpToDate => 2,
        }] += 1;
    }
    let plan = json!(summary
        .iter()
        .map(|(k, [n, c, u])| (k.to_string(), json!({"new": n, "changed": c, "up_to_date": u})))
        .collect::<serde_json::Map<_, _>>());
    let job_id: i64 = client
        .query_one(
            "insert into analysis.jobs (command, args, status, started_at, plan) values ('generate', $1, 'running', now(), $2) returning id",
            &[&args, &plan],
        )?
        .get(0);
    let by_kind: HashMap<&str, &Box<dyn Product>> = products.iter().map(|p| (p.kind(), p)).collect();
    let mut made: Vec<i64> = Vec::with_capacity(todo.len());
    let result = (|| -> Result<()> {
        for (n, item) in todo.iter().enumerate() {
            let product = by_kind[item.kind];
            let mut tx = client.transaction()?;
            let output_id: i64 = tx
                .query_one(
                    "insert into analysis.outputs (stage, kind, scope_key, as_of_event, algorithm_version, fingerprint, inputs, job_id)
                     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
                    &[
                        &item.stage,
                        &item.kind,
                        &item.target.scope_key,
                        &item.target.as_of_event,
                        &product.algorithm_version(),
                        &item.fingerprint,
                        &serde_json::to_value(&item.target.inputs)?,
                        &job_id,
                    ],
                )?
                .get(0);
            product
                .compute(&item.target, data, &mut tx, output_id)
                .with_context(|| format!("{} {}", item.kind, item.target.scope_key))?;
            tx.commit()?;
            made.push(output_id);
            progress(n + 1, todo.len());
        }
        // publish: every new version replaces the current one of its key, all at once
        let mut tx = client.transaction()?;
        tx.execute(
            "update analysis.outputs o set current = false
             from analysis.outputs n
             where n.id = any($1) and o.current
               and o.stage = n.stage and o.kind = n.kind and o.scope_key = n.scope_key and o.as_of_event = n.as_of_event",
            &[&made],
        )?;
        tx.execute("update analysis.outputs set current = true where id = any($1)", &[&made])?;
        tx.execute(
            "update analysis.jobs set status = 'succeeded', finished_at = now(), log = $2 where id = $1",
            &[&job_id, &format!("computed {}, up to date {}", made.len(), items.len() - todo.len())],
        )?;
        tx.commit()?;
        Ok(())
    })();
    if let Err(error) = result {
        fail(client, job_id, &error);
        return Err(error);
    }
    Ok(RunReport { job_id, computed: made.len(), up_to_date: items.len() - todo.len() })
}
