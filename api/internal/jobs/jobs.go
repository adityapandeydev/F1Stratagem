// Package jobs is the queue of service commands: requests become jobs, runners claim
// them under a lease they renew with heartbeats, stream their logs and report the
// outcome. A lease that expires (runner killed, PC asleep) puts the job back in the
// queue while attempts remain. Every command in the registry is safe to run again.
package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/web"
)

const (
	// Lease is how long a claim holds without a heartbeat.
	Lease = 2 * time.Minute
	// MaxLogLines kept per job; later lines are dropped with a note.
	MaxLogLines = 20000
	claimLock   = 0x0f1a_0002
)

var finalStatuses = []string{"succeeded", "failed", "cancelled"}

type Progress struct {
	Done    int    `json:"done"`
	Total   int    `json:"total"`
	Message string `json:"message"`
}

type Job struct {
	ID              int64             `json:"id"`
	Command         string            `json:"command"`
	Args            map[string]string `json:"args"`
	Status          string            `json:"status"`
	Priority        int               `json:"priority"`
	RequestedBy     string            `json:"requested_by"`
	DependsOn       []int64           `json:"depends_on"`
	Attempt         int               `json:"attempt"`
	MaxAttempts     int               `json:"max_attempts"`
	RunAfter        time.Time         `json:"run_after"`
	Runner          *string           `json:"runner"`
	LeaseUntil      *time.Time        `json:"lease_until"`
	HeartbeatAt     *time.Time        `json:"heartbeat_at"`
	CancelRequested bool              `json:"cancel_requested"`
	Progress        *Progress         `json:"progress"`
	LogLines        int               `json:"log_lines"`
	ExitCode        *int              `json:"exit_code"`
	Summary         *string           `json:"summary"`
	Error           *string           `json:"error"`
	RequestedAt     time.Time         `json:"requested_at"`
	StartedAt       *time.Time        `json:"started_at"`
	FinishedAt      *time.Time        `json:"finished_at"`
}

// Final reports whether the job has ended (it may still be retried by hand).
func (j *Job) Final() bool {
	for _, s := range finalStatuses {
		if j.Status == s {
			return true
		}
	}
	return false
}

type LogLine struct {
	Seq    int       `json:"seq"`
	At     time.Time `json:"at"`
	Stream string    `json:"stream"`
	Line   string    `json:"line"`
}

type Runner struct {
	Name       string    `json:"name"`
	Commands   []string  `json:"commands"`
	StartedAt  time.Time `json:"started_at"`
	LastSeenAt time.Time `json:"last_seen_at"`
}

type Service struct {
	pool *pgxpool.Pool
	reg  *commands.Registry

	mu   sync.Mutex
	wake chan struct{}
}

func New(pool *pgxpool.Pool, reg *commands.Registry) *Service {
	return &Service{pool: pool, reg: reg, wake: make(chan struct{})}
}

// changed wakes everyone waiting for queue changes.
func (s *Service) changed() {
	s.mu.Lock()
	close(s.wake)
	s.wake = make(chan struct{})
	s.mu.Unlock()
}

func (s *Service) waitChange() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.wake
}

const jobCols = `id, command, args, status, priority, requested_by, depends_on, attempt, max_attempts, run_after,
	runner, lease_until, heartbeat_at, cancel_requested, progress_done, progress_total, progress_message,
	log_lines, exit_code, summary, error, requested_at, started_at, finished_at`

func scanJob(row pgx.Row) (*Job, error) {
	var j Job
	var done, total *int
	var msg *string
	err := row.Scan(&j.ID, &j.Command, &j.Args, &j.Status, &j.Priority, &j.RequestedBy, &j.DependsOn, &j.Attempt,
		&j.MaxAttempts, &j.RunAfter, &j.Runner, &j.LeaseUntil, &j.HeartbeatAt, &j.CancelRequested, &done, &total, &msg,
		&j.LogLines, &j.ExitCode, &j.Summary, &j.Error, &j.RequestedAt, &j.StartedAt, &j.FinishedAt)
	if err != nil {
		return nil, err
	}
	if j.Args == nil {
		j.Args = map[string]string{}
	}
	if j.DependsOn == nil {
		j.DependsOn = []int64{}
	}
	if done != nil || total != nil || msg != nil {
		j.Progress = &Progress{}
		if done != nil {
			j.Progress.Done = *done
		}
		if total != nil {
			j.Progress.Total = *total
		}
		if msg != nil {
			j.Progress.Message = *msg
		}
	}
	return &j, nil
}

var (
	errNotFound = web.Errorf(http.StatusNotFound, "not_found", "no such job")
	// ErrLost: the job is no longer this runner's (lease expired and reassigned, or
	// cancelled and finished); the runner must stop it.
	ErrLost = web.Errorf(http.StatusConflict, "job_lost", "this job is no longer held by this runner")
)

func invalid(format string, args ...any) error {
	return web.Errorf(http.StatusUnprocessableEntity, "invalid_job", format, args...)
}

// ---- requests ----------------------------------------------------------------------

type Request struct {
	Command     string            `json:"command"`
	Args        map[string]string `json:"args"`
	Priority    int               `json:"priority"`
	DependsOn   []int64           `json:"depends_on"`
	RequestedBy string            `json:"-"`
}

// Enqueue adds a job. An identical active job (same command and arguments) is
// returned instead, with joined = true.
func (s *Service) Enqueue(ctx context.Context, req Request) (job *Job, joined bool, err error) {
	cmd, ok := s.reg.Get(req.Command)
	if !ok {
		return nil, false, invalid("unknown command %q", req.Command)
	}
	if req.Args == nil {
		req.Args = map[string]string{}
	}
	if err := cmd.Validate(req.Args); err != nil {
		return nil, false, invalid("%v", err)
	}
	req.DependsOn = slices.Compact(slices.Sorted(slices.Values(req.DependsOn)))
	if req.DependsOn == nil {
		req.DependsOn = []int64{}
	}
	if len(req.DependsOn) > 0 {
		var n int
		if err := s.pool.QueryRow(ctx, `select count(*) from ops.jobs where id = any($1)`, req.DependsOn).Scan(&n); err != nil {
			return nil, false, err
		}
		if n != len(req.DependsOn) {
			return nil, false, invalid("depends_on names an unknown job")
		}
	}
	key := dedupeKey(cmd, req.Args, req.DependsOn)
	for range 3 {
		job, err = scanJob(s.pool.QueryRow(ctx, `
			insert into ops.jobs (command, args, status, priority, dedupe_key, concurrency_group, requested_by,
				depends_on, max_attempts, retry_delay_s)
			values ($1, $2, 'queued', $3, $4, $5, $6, $7, $8, $9)
			on conflict (dedupe_key) where status = 'queued' do nothing
			returning `+jobCols,
			cmd.Name, req.Args, req.Priority, key, cmd.Group, req.RequestedBy, req.DependsOn, cmd.MaxAttempts,
			int(cmd.RetryDelay.Seconds())))
		if err == nil {
			s.changed()
			return job, false, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, false, err
		}
		job, err = scanJob(s.pool.QueryRow(ctx, `
			select `+jobCols+` from ops.jobs where dedupe_key = $1 and status = 'queued'`, key))
		if err == nil {
			return job, true, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, false, err
		}
		// the queued job started in between: try again
	}
	return nil, false, fmt.Errorf("enqueue %s: conflicting job kept changing", key)
}

// Latest is the last job of a command with these arguments, one still going before a finished one; nil when there was none.
func (s *Service) Latest(ctx context.Context, command string, args map[string]string) (*Job, error) {
	cmd, ok := s.reg.Get(command)
	if !ok {
		return nil, invalid("unknown command %q", command)
	}
	j, err := scanJob(s.pool.QueryRow(ctx, `select `+jobCols+` from ops.jobs where dedupe_key = $1
		order by status in ('queued', 'running') desc, id desc limit 1`, dedupeKey(cmd, args, nil)))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return j, err
}

// Waiting counts a command's queued jobs, and says whether a runner that takes it is connected.
func (s *Service) Waiting(ctx context.Context, command string) (queued int, connected bool, err error) {
	err = s.pool.QueryRow(ctx, `select (select count(*) from ops.jobs where command = $1 and status = 'queued'),
		exists (select 1 from ops.runners where $1 = any(commands) and last_seen_at > now() - make_interval(secs => $2))`,
		command, Lease.Seconds()).Scan(&queued, &connected)
	return queued, connected, err
}

func (s *Service) Get(ctx context.Context, id int64) (*Job, error) {
	j, err := scanJob(s.pool.QueryRow(ctx, `select `+jobCols+` from ops.jobs where id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotFound
	}
	return j, err
}

type Filter struct {
	Status  string
	Command string
	Without string // leaves this command out
	Before  int64
	Limit   int
}

func (s *Service) List(ctx context.Context, f Filter) ([]*Job, error) {
	if f.Limit <= 0 || f.Limit > 200 {
		f.Limit = 50
	}
	rows, err := s.pool.Query(ctx, `
		select `+jobCols+` from ops.jobs
		where ($1 = '' or status = $1) and ($2 = '' or command = $2) and ($3 = 0 or id < $3) and command <> $5
		order by id desc limit $4`, f.Status, f.Command, f.Before, f.Limit, f.Without)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Job{}
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

func (s *Service) Logs(ctx context.Context, id int64, after, limit int) ([]LogLine, error) {
	if limit <= 0 || limit > 1000 {
		limit = 500
	}
	rows, err := s.pool.Query(ctx, `
		select seq, at, stream, line from ops.job_logs where job_id = $1 and seq > $2 order by seq limit $3`, id, after, limit)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[LogLine])
	if out == nil {
		out = []LogLine{}
	}
	return out, err
}

// Cancel ends a queued job at once and asks the runner of a running job to stop it.
func (s *Service) Cancel(ctx context.Context, id int64) (*Job, error) {
	j, err := scanJob(s.pool.QueryRow(ctx, `
		update ops.jobs set
			status = case when status = 'queued' then 'cancelled' else status end,
			finished_at = case when status = 'queued' then now() else finished_at end,
			cancel_requested = status = 'running'
		where id = $1 and status in ('queued', 'running')
		returning `+jobCols, id))
	if errors.Is(err, pgx.ErrNoRows) {
		if _, gerr := s.Get(ctx, id); gerr != nil {
			return nil, gerr
		}
		return nil, web.Errorf(http.StatusConflict, "job_finished", "the job has already finished")
	}
	if err == nil {
		s.changed()
	}
	return j, err
}

// Retry puts a failed or cancelled job back in the queue with fresh attempts.
func (s *Service) Retry(ctx context.Context, id int64) (*Job, error) {
	j, err := scanJob(s.pool.QueryRow(ctx, `
		update ops.jobs set status = 'queued', attempt = 0, run_after = now(), cancel_requested = false,
			error = null, exit_code = null, summary = null, finished_at = null, runner = null, lease_until = null,
			progress_done = null, progress_total = null, progress_message = null
		where id = $1 and status in ('failed', 'cancelled')
		returning `+jobCols, id))
	if errors.Is(err, pgx.ErrNoRows) {
		if _, gerr := s.Get(ctx, id); gerr != nil {
			return nil, gerr
		}
		return nil, web.Errorf(http.StatusConflict, "job_not_retryable", "only failed or cancelled jobs can be retried")
	}
	if isUniqueViolation(err) {
		return nil, web.Errorf(http.StatusConflict, "job_active", "an identical job is already queued")
	}
	if err == nil {
		s.appendRunnerLine(ctx, id, "--- retried by hand")
		s.changed()
	}
	return j, err
}

func (s *Service) Runners(ctx context.Context) ([]Runner, error) {
	rows, err := s.pool.Query(ctx, `select name, commands, started_at, last_seen_at from ops.runners order by name`)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Runner])
	if out == nil {
		out = []Runner{}
	}
	return out, err
}

// ---- runner side -------------------------------------------------------------------

// Hello registers a runner that (re)started; jobs it held before are released at once,
// since a fresh runner runs nothing.
func (s *Service) Hello(ctx context.Context, name string, cmds []string) error {
	if _, err := s.pool.Exec(ctx, `
		insert into ops.runners (name, commands) values ($1, $2)
		on conflict (name) do update set commands = $2, started_at = now(), last_seen_at = now()`,
		name, cmds); err != nil {
		return err
	}
	_, err := s.release(ctx, &name, "runner restarted")
	return err
}

// Claim gives the runner the next job it can run, or nil: queued, due, its
// dependencies succeeded, and no job of its group running. Claims are serialised.
func (s *Service) Claim(ctx context.Context, name string, cmds []string) (*Job, error) {
	var job *Job
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock($1)`, claimLock); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update ops.runners set last_seen_at = now() where name = $1`, name); err != nil {
			return err
		}
		var err error
		job, err = scanJob(tx.QueryRow(ctx, `
			update ops.jobs set status = 'running', runner = $1, attempt = attempt + 1, started_at = now(),
				lease_until = now() + make_interval(secs => $3), heartbeat_at = now(), exit_code = null, summary = null
			where id = (
				select j.id from ops.jobs j
				where j.status = 'queued' and not j.cancel_requested and j.run_after <= now() and j.command = any($2)
				  and (j.concurrency_group = '' or not exists (
				      select 1 from ops.jobs r where r.status = 'running' and r.concurrency_group = j.concurrency_group))
				  and not exists (select 1 from ops.jobs d where d.id = any(j.depends_on) and d.status <> 'succeeded')
				  and not exists (select 1 from ops.jobs r where r.status = 'running' and r.dedupe_key = j.dedupe_key)
				order by j.priority desc, j.id
				limit 1 for update skip locked)
			returning `+jobCols, name, cmds, Lease.Seconds()))
		if errors.Is(err, pgx.ErrNoRows) {
			job = nil
			return nil
		}
		return err
	})
	if job != nil {
		s.appendRunnerLine(ctx, job.ID, fmt.Sprintf("--- attempt %d of %d on %s", job.Attempt, job.MaxAttempts, name))
	}
	return job, err
}

// WaitClaim claims, waiting up to wait for a job to become available.
func (s *Service) WaitClaim(ctx context.Context, name string, cmds []string, wait time.Duration) (*Job, error) {
	if wait <= 0 {
		return s.Claim(ctx, name, cmds)
	}
	poll, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	for {
		changed := s.waitChange()
		job, err := s.Claim(poll, name, cmds)
		if errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
			return nil, nil
		}
		if err != nil || job != nil {
			return job, err
		}
		select {
		case <-poll.Done():
			return nil, ctx.Err()
		case <-changed:
		case <-time.After(2 * time.Second):
		}
	}
}

// Holder names the attempt a runner reports on: its name and the attempt number it
// claimed. A report about any other attempt (an earlier one, by a runner of the same
// name) is refused.
type Holder struct {
	Name    string `json:"name"`
	Attempt int    `json:"attempt"`
}

// Heartbeat renews the runner's lease; it reports whether the job should be cancelled.
func (s *Service) Heartbeat(ctx context.Context, id int64, h Holder) (cancel bool, err error) {
	err = s.pool.QueryRow(ctx, `
		update ops.jobs set lease_until = now() + make_interval(secs => $4), heartbeat_at = now()
		where id = $1 and status = 'running' and runner = $2 and attempt = $3
		returning cancel_requested`, id, h.Name, h.Attempt, Lease.Seconds()).Scan(&cancel)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrLost
	}
	if err == nil {
		s.pool.Exec(ctx, `update ops.runners set last_seen_at = now() where name = $1`, h.Name)
	}
	return cancel, err
}

type Line struct {
	Stream string `json:"stream"`
	Line   string `json:"line"`
}

// AppendLog stores the runner's log lines (and progress) for a job it holds.
func (s *Service) AppendLog(ctx context.Context, id int64, h Holder, lines []Line, p *Progress) error {
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var have int
		err := tx.QueryRow(ctx, `
			select log_lines from ops.jobs where id = $1 and status = 'running' and runner = $2 and attempt = $3
			for update`, id, h.Name, h.Attempt).Scan(&have)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrLost
		}
		if err != nil {
			return err
		}
		keep := lines
		if room := MaxLogLines - have; len(keep) > room {
			keep = keep[:max(room, 0)]
			if room >= 0 {
				keep = append(keep, Line{Stream: "runner", Line: fmt.Sprintf("--- log truncated at %d lines", MaxLogLines)})
			}
		}
		streams := make([]string, len(keep))
		texts := make([]string, len(keep))
		for i, l := range keep {
			streams[i], texts[i] = l.Stream, l.Line
			if streams[i] != "stdout" && streams[i] != "stderr" {
				streams[i] = "runner"
			}
		}
		if len(keep) > 0 {
			if _, err := tx.Exec(ctx, `
				insert into ops.job_logs (job_id, seq, stream, line)
				select $1, $2 + o, s, l from unnest($3::text[], $4::text[]) with ordinality as t(s, l, o)`,
				id, have, streams, texts); err != nil {
				return err
			}
		}
		var done, total *int
		var msg *string
		if p != nil {
			done, total, msg = &p.Done, &p.Total, &p.Message
		}
		_, err = tx.Exec(ctx, `
			update ops.jobs set log_lines = log_lines + $2,
				progress_done = coalesce($3, progress_done), progress_total = coalesce($4, progress_total),
				progress_message = coalesce($5, progress_message)
			where id = $1`, id, len(keep), done, total, msg)
		return err
	})
	if err == nil {
		s.changed()
	}
	return err
}

func (s *Service) appendRunnerLine(ctx context.Context, id int64, line string) {
	s.pool.Exec(ctx, `
		with n as (update ops.jobs set log_lines = log_lines + 1 where id = $1 and log_lines < $3 returning log_lines)
		insert into ops.job_logs (job_id, seq, stream, line) select $1, log_lines, 'runner', $2 from n`, id, line, MaxLogLines)
}

type Outcome struct {
	ExitCode  *int   `json:"exit_code"`
	Error     string `json:"error"`
	Summary   string `json:"summary"`
	Cancelled bool   `json:"cancelled"`
}

// Finish records the outcome of a job the runner holds: succeeded, cancelled, failed,
// or back in the queue after the retry delay while attempts remain.
func (s *Service) Finish(ctx context.Context, id int64, h Holder, o Outcome) (job *Job, err error) {
	// a request queued in between can collide with a requeue (one queued job per
	// identity): the next try sees it and does not requeue
	for range 3 {
		if job, err = s.finishOnce(ctx, id, h, o); !isUniqueViolation(err) {
			return job, err
		}
	}
	return job, err
}

// worthRetrying: another attempt can help. Of a command that runs once, only a job that ended without an exit status is tried again.
func (s *Service) worthRetrying(command string, code *int) bool {
	cmd, ok := s.reg.Get(command)
	return !ok || !cmd.Once || code == nil
}

// partial: the job did what it could, so what follows it starts.
func (s *Service) partial(command string, code *int) bool {
	cmd, ok := s.reg.Get(command)
	return ok && code != nil && slices.Contains(cmd.Partial, *code)
}

func isUniqueViolation(err error) bool {
	var pgErr interface{ SQLState() string }
	return errors.As(err, &pgErr) && pgErr.SQLState() == "23505"
}

func (s *Service) finishOnce(ctx context.Context, id int64, h Holder, o Outcome) (*Job, error) {
	var job *Job
	var followed []string
	var twin *int64
	var code *int32
	if o.ExitCode != nil {
		// Windows gives a crash as an unsigned number (0xC0000005); kept in 32 bits it is the negative number Windows itself shows
		c := int32(*o.ExitCode)
		code = &c
	}
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		cur, err := scanJob(tx.QueryRow(ctx, `
			select `+jobCols+` from ops.jobs where id = $1 and status = 'running' and runner = $2 and attempt = $3
			for update`, id, h.Name, h.Attempt))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrLost
		}
		if err != nil {
			return err
		}
		ok := o.Error == "" && o.ExitCode != nil && *o.ExitCode == 0
		var errText *string
		if !ok {
			msg := o.Error
			if msg == "" {
				msg = "exit status " + exitText(o.ExitCode)
			}
			errText = &msg
		}
		var summary *string
		if o.Summary != "" {
			summary = &o.Summary
		}
		status, requeue := "failed", false
		switch {
		case o.Cancelled || cur.CancelRequested:
			status = "cancelled"
		case ok:
			status = "succeeded"
		case cur.Attempt < cur.MaxAttempts && s.worthRetrying(cur.Command, o.ExitCode):
			// an identical job already queued does this work: this one is not requeued
			twin = nil
			if err := tx.QueryRow(ctx, `
				select q.id from ops.jobs q join ops.jobs j on j.id = $1
				where q.dedupe_key = j.dedupe_key and q.status = 'queued' limit 1`, id).Scan(&twin); err != nil &&
				!errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			if twin == nil {
				status, requeue = "queued", true
			} else {
				msg := fmt.Sprintf("%s; not retried: identical job %d is queued", *errText, *twin)
				errText = &msg
			}
		}
		job, err = scanJob(tx.QueryRow(ctx, `
			update ops.jobs set status = $2, exit_code = $3, summary = $4, error = $5,
				runner = case when $6 then null else runner end, lease_until = null,
				run_after = case when $6 then now() + make_interval(secs => retry_delay_s) else run_after end,
				finished_at = case when $6 then null else now() end
			where id = $1 returning `+jobCols, id, status, code, summary, errText, requeue))
		if err != nil || status != "succeeded" && !(status == "failed" && s.partial(cur.Command, o.ExitCode)) {
			return err
		}
		followed, err = s.followUps(ctx, tx, job)
		return err
	})
	if err == nil {
		if job.Status == "queued" {
			s.appendRunnerLine(ctx, id, fmt.Sprintf("--- attempt %d failed (%s); retrying", job.Attempt, *job.Error))
		}
		if job.Status == "failed" && twin != nil {
			s.appendRunnerLine(ctx, id, fmt.Sprintf("--- attempt %d failed; not retried: identical job %d is queued", job.Attempt, *twin))
		}
		for _, f := range followed {
			s.appendRunnerLine(ctx, id, "--- then "+f)
		}
		s.changed()
	}
	return job, err
}

// followUps requests the jobs that follow a succeeded job (in its finishing
// transaction): each joins an identical queued job, else is queued. It returns what
// happened, for the log.
func (s *Service) followUps(ctx context.Context, tx pgx.Tx, parent *Job) ([]string, error) {
	cmd, ok := s.reg.Get(parent.Command)
	if !ok {
		return nil, nil
	}
	var out []string
	for _, f := range cmd.Then {
		next, ok := s.reg.Get(f.Command)
		if !ok {
			continue
		}
		args, priority := f.Request(parent.Args), parent.Priority
		if f.First {
			priority++
		}
		key := dedupeKey(next, args, nil)
		// insert, else join the queued twin; a twin claimed in between is no longer
		// queued, so the next round inserts
		done := false
		for range 3 {
			var id int64
			err := tx.QueryRow(ctx, `
				insert into ops.jobs (command, args, status, priority, dedupe_key, concurrency_group, requested_by,
					depends_on, max_attempts, retry_delay_s)
				values ($1, $2, 'queued', $3, $4, $5, $6, '{}', $7, $8)
				on conflict (dedupe_key) where status = 'queued' do nothing
				returning id`,
				next.Name, args, priority, key, next.Group, fmt.Sprintf("job:%d", parent.ID), next.MaxAttempts,
				int(next.RetryDelay.Seconds())).Scan(&id)
			if err == nil {
				out, done = append(out, fmt.Sprintf("%s requested (job %d)", key, id)), true
				break
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return nil, err
			}
			err = tx.QueryRow(ctx, `select id from ops.jobs where dedupe_key = $1 and status = 'queued'`, key).Scan(&id)
			if err == nil {
				out, done = append(out, fmt.Sprintf("%s already queued (job %d)", key, id)), true
				break
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return nil, err
			}
		}
		if !done {
			return nil, fmt.Errorf("follow-up %s: the queued job kept changing", key)
		}
	}
	return out, nil
}

// dedupeKey identifies identical requests: the command, its sorted arguments and its
// sorted prerequisites (a request after a download is not the same as one without).
func dedupeKey(c *commands.Command, args map[string]string, deps []int64) string {
	key := c.DedupeKey(args)
	if len(deps) == 0 {
		return key
	}
	sorted := slices.Clone(deps)
	slices.Sort(sorted)
	sorted = slices.Compact(sorted)
	parts := make([]string, len(sorted))
	for i, d := range sorted {
		parts[i] = strconv.FormatInt(d, 10)
	}
	return key + " after=" + strings.Join(parts, ",")
}

func exitText(code *int) string {
	if code == nil {
		return "unknown"
	}
	return fmt.Sprint(*code)
}

// Reap releases jobs whose lease expired: back in the queue while attempts remain,
// else failed. Returns how many.
func (s *Service) Reap(ctx context.Context) (int, error) {
	return s.release(ctx, nil, "runner lost (no heartbeat)")
}

// release frees running jobs: those of the named runner, or (runner nil) those whose
// lease expired.
func (s *Service) release(ctx context.Context, runner *string, reason string) (int, error) {
	var list []struct {
		id     int64
		status string
		twin   *int64
	}
	var err error
	// a request queued in between can collide with a requeue: the next try sees it
	for range 3 {
		if list, err = s.releaseOnce(ctx, runner, reason); !isUniqueViolation(err) {
			break
		}
	}
	if err != nil {
		return 0, err
	}
	for _, r := range list {
		what := map[string]string{"queued": "requeued", "failed": "no attempts left", "cancelled": "cancelled"}[r.status]
		if r.twin != nil {
			what = fmt.Sprintf("not retried: identical job %d is queued", *r.twin)
		}
		s.appendRunnerLine(ctx, r.id, "--- "+reason+"; "+what)
	}
	if len(list) > 0 {
		s.changed()
	}
	return len(list), nil
}

// releaseOnce frees the jobs in one statement. A job with attempts left goes back to
// the queue unless an identical job is already queued (that one does the work; this
// one fails, naming it).
func (s *Service) releaseOnce(ctx context.Context, runner *string, reason string) ([]struct {
	id     int64
	status string
	twin   *int64
}, error) {
	rows, err := s.pool.Query(ctx, `
		with gone as (
			select j.id, j.cancel_requested, j.attempt < j.max_attempts and not j.cancel_requested as left,
			       (select q.id from ops.jobs q where q.dedupe_key = j.dedupe_key and q.status = 'queued' limit 1) as twin
			from ops.jobs j
			where j.status = 'running' and (($1::text is null and j.lease_until < now()) or j.runner = $1::text)
			for update of j)
		update ops.jobs j set
			status = case when g.cancel_requested then 'cancelled' when g.left and g.twin is null then 'queued' else 'failed' end,
			run_after = now(), runner = null, lease_until = null,
			error = case when g.left and g.twin is not null
			             then $2 || '; not retried: identical job ' || g.twin || ' is queued' else $2 end,
			finished_at = case when g.left and g.twin is null then null else now() end
		from gone g where j.id = g.id
		returning j.id, j.status, case when g.left then g.twin end`, runner, reason)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []struct {
		id     int64
		status string
		twin   *int64
	}
	for rows.Next() {
		var r struct {
			id     int64
			status string
			twin   *int64
		}
		if err := rows.Scan(&r.id, &r.status, &r.twin); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Maintain reaps expired leases every 30 seconds until ctx ends.
func (s *Service) Maintain(ctx context.Context, logf func(string, ...any)) {
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		if n, err := s.Reap(ctx); err != nil && ctx.Err() == nil {
			logf("reap jobs: %v", err)
		} else if n > 0 {
			logf("released %d jobs from lost runners", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
