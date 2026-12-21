//! Running a plan: a job row records the run; every target that is not up to date is
//! computed as an unpublished output; when all succeeded, one transaction publishes them
//! together (each takes the place of the current output of its key, which is deleted) and
//! deletes the outputs whose targets are gone, so there is one copy of everything. If any
//! target fails, this run's outputs are deleted and nothing published changes.
//!
//! Several targets are computed at the same time, each worker with its own connection
//! and never more than [`crate::threads::count`] of them working (see [`super::queue`]
//! for which target comes next). Every output gets its number from the plan's order,
//! whichever is finished first, so the rows read back are in the same order on every run.
//!
//! One generate job at a time: the job holds a Postgres advisory lock on its connection
//! from before the plan is made until it has published, so a slower job can never
//! publish an older plan over a newer one. The lock goes when the connection does, so a
//! job whose worker stopped leaves no lock behind; the next job finds it still marked
//! running, marks it abandoned and deletes its unpublished outputs.

use std::collections::HashMap;

use anyhow::{Context, Result};
use postgres::Client;
use serde_json::json;

use super::queue::Queue;
use super::{DataVersions, PlanItem, Product, Status};
use crate::threads;

pub struct RunReport {
    pub job_id: i64,
    pub computed: usize,
    pub removed: usize,
    pub up_to_date: usize,
}

/// Advisory lock key of generate jobs.
pub(crate) const GENERATE_LOCK: i64 = 0x0f1a_0001;

/// Takes the generate lock for this connection's session, or fails when another job
/// holds it. Hold it from before the plan is made until `run` returns.
pub fn lock(client: &mut Client) -> Result<()> {
    let got: bool = client.query_one("select pg_try_advisory_lock($1)", &[&GENERATE_LOCK])?.get(0);
    if !got {
        anyhow::bail!("another generate job is running; try again when it has finished");
    }
    Ok(())
}

/// With the lock held, no other job can be live: any job still marked running was
/// abandoned by a worker that stopped. Marks those failed and deletes their outputs
/// (a job publishes and succeeds in one transaction, so none were published).
/// Returns how many jobs were reconciled.
pub fn reconcile_abandoned(client: &mut Client) -> Result<u64> {
    let mut tx = client.transaction()?;
    let ids: Vec<i64> = tx.query("select id from analysis.jobs where status = 'running'", &[])?.iter().map(|r| r.get(0)).collect();
    if !ids.is_empty() {
        tx.execute("delete from analysis.outputs where job_id = any($1) and not current", &[&ids])?;
        tx.execute(
            "update analysis.jobs set status = 'failed', finished_at = now(),
                 error = 'abandoned: the worker stopped before publishing; its unpublished outputs were deleted'
             where id = any($1)",
            &[&ids],
        )?;
    }
    tx.commit()?;
    Ok(ids.len() as u64)
}

fn fail(client: &mut Client, job_id: i64, error: &anyhow::Error) {
    let _ = client.execute("delete from analysis.outputs where job_id = $1 and not current", &[&job_id]);
    let _ = client.execute(
        "update analysis.jobs set status = 'failed', finished_at = now(), error = $2 where id = $1",
        &[&job_id, &format!("{error:#}")],
    );
}

/// Computes one target as an unpublished output with the number `output_id`.
fn compute(client: &mut Client, product: &dyn Product, item: &PlanItem, data: &DataVersions, output_id: i64, job_id: i64) -> Result<()> {
    let mut tx = client.transaction()?;
    tx.execute(
        "insert into analysis.outputs (id, stage, kind, scope_key, as_of_event, fingerprint, inputs, job_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8)",
        &[
            &output_id,
            &item.stage,
            &item.kind,
            &item.target.scope_key,
            &item.target.as_of_event,
            &item.fingerprint,
            &serde_json::to_value(&item.target.inputs)?,
            &job_id,
        ],
    )?;
    product.compute(&item.target, data, &mut tx, output_id)?;
    tx.commit()?;
    Ok(())
}

/// One worker: takes the next target until there is none left or one has failed.
fn work(queue: &Queue, by_kind: &HashMap<&str, &dyn Product>, todo: &[&PlanItem], ids: &[i64], data: &DataVersions, job_id: i64) -> Result<()> {
    let mut client = crate::store::connect()?;
    // Nothing is published before the job's last transaction, whose commit writes everything before it to disk:
    // the outputs' own commits need not wait for the disk. A worker is one thread, and so is its connection.
    client.batch_execute("set synchronous_commit = off; set max_parallel_workers_per_gather = 0")?;
    let mut last = None;
    while let Some(n) = queue.next(last) {
        let item = todo[n];
        let result = {
            let _permit = threads::permit();
            // a panic fails the job like any other error, instead of leaving the others waiting for this target
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| compute(&mut client, by_kind[item.kind], item, data, ids[n], job_id)))
                .unwrap_or_else(|_| Err(anyhow::anyhow!("stopped by a panic")))
                .with_context(|| format!("{} {}", item.kind, item.target.scope_key))
        };
        match result {
            Ok(()) => queue.finished(n),
            Err(e) => return Err(e),
        }
        last = Some(n);
    }
    crate::table::forget_session();
    Ok(())
}

pub fn run(
    client: &mut Client,
    products: &[Box<dyn Product>],
    data: &DataVersions,
    items: &[PlanItem],
    args: serde_json::Value,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<RunReport> {
    let todo: Vec<&PlanItem> = items.iter().filter(|i| matches!(i.status, Status::New | Status::Changed)).collect();
    let gone: Vec<&PlanItem> = items.iter().filter(|i| i.status == Status::Removed).collect();
    let up_to_date = items.iter().filter(|i| i.status == Status::UpToDate).count();
    let mut summary: HashMap<&str, [usize; 4]> = HashMap::new();
    for i in items {
        summary.entry(i.kind).or_default()[match i.status {
            Status::New => 0,
            Status::Changed => 1,
            Status::UpToDate => 2,
            Status::Removed => 3,
        }] += 1;
    }
    let plan = json!(summary
        .iter()
        .map(|(k, [n, c, u, r])| (k.to_string(), json!({"new": n, "changed": c, "up_to_date": u, "removed": r})))
        .collect::<serde_json::Map<_, _>>());
    let job_id: i64 = client
        .query_one(
            "insert into analysis.jobs (command, args, status, started_at, plan) values ('generate', $1, 'running', now(), $2) returning id",
            &[&args, &plan],
        )?
        .get(0);
    let by_kind: HashMap<&str, &dyn Product> = products.iter().map(|p| (p.kind(), p.as_ref())).collect();
    let mut made: Vec<i64> = Vec::new();
    let result = (|| -> Result<()> {
        made = client
            .query("select nextval('analysis.outputs_id_seq') from generate_series(1, $1)", &[&i32::try_from(todo.len())?])?
            .iter()
            .map(|r| r.get(0))
            .collect();
        made.sort_unstable();
        let queue = Queue::new(&todo);
        std::thread::scope(|s| {
            for _ in 0..threads::count().min(todo.len()) {
                s.spawn(|| {
                    if let Err(e) = work(&queue, &by_kind, &todo, &made, data, job_id) {
                        queue.failed(e);
                    }
                });
            }
            queue.watch(|done| progress(done, todo.len()))
        })?;
        // publish: every new output takes the place of the current one of its key, all at once
        let mut tx = client.transaction()?;
        tx.execute(
            "delete from analysis.outputs o using analysis.outputs n
             where n.id = any($1) and o.id <> n.id
               and o.stage = n.stage and o.kind = n.kind and o.scope_key = n.scope_key and o.as_of_event = n.as_of_event",
            &[&made],
        )?;
        tx.execute("update analysis.outputs set current = true where id = any($1)", &[&made])?;
        tx.execute("delete from analysis.outputs where not current", &[])?;
        for i in &gone {
            tx.execute(
                "delete from analysis.outputs
                 where current and stage = $1 and kind = $2 and scope_key = $3 and as_of_event = $4",
                &[&i.stage, &i.kind, &i.target.scope_key, &i.target.as_of_event],
            )?;
        }
        tx.execute(
            "update analysis.jobs set status = 'succeeded', finished_at = now(), log = $2 where id = $1",
            &[&job_id, &format!("computed {}, removed {}, up to date {}", made.len(), gone.len(), up_to_date)],
        )?;
        // tell readers (the API's caches) that published outputs changed; delivered only
        // if this transaction commits
        tx.execute("select pg_notify('analysis_published', $1)", &[&job_id.to_string()])?;
        tx.commit()?;
        Ok(())
    })();
    if let Err(error) = result {
        fail(client, job_id, &error);
        return Err(error);
    }
    Ok(RunReport { job_id, computed: made.len(), removed: gone.len(), up_to_date })
}
