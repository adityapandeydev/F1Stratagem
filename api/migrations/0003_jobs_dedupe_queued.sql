-- Identical requests join a job that has not started yet. Once it is running, a new
-- request queues behind it (its inputs may have changed since it started, e.g. a
-- download finishing while an analysis runs); the claim never starts a job while an
-- identical one is running.
drop index ops.jobs_one_active;
create unique index jobs_one_queued on ops.jobs (dedupe_key) where status = 'queued';
create index jobs_running_dedupe on ops.jobs (dedupe_key) where status = 'running';
