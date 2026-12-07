// Package runner executes jobs for the API: it claims a job, runs the registered
// command as a child process (argument vector, no shell), streams its output, renews
// its lease with heartbeats, stops the process when the job is cancelled or taken
// away, and reports the outcome. It talks to the API only over HTTP with its token.
package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/jobs"
)

type Config struct {
	API      string // base URL, e.g. http://127.0.0.1:8080
	Token    string
	Name     string
	Root     string // repository root on this machine
	Registry *commands.Registry
	// Wait is the long-poll time of a claim; Heartbeat the lease renewal interval;
	// Flush how often log lines are sent.
	Wait, Heartbeat, Flush time.Duration
	Version                string
	Client                 *http.Client
}

type Runner struct{ cfg Config }

func New(cfg Config) *Runner {
	if cfg.Wait == 0 {
		cfg.Wait = 20 * time.Second
	}
	if cfg.Heartbeat == 0 {
		cfg.Heartbeat = 20 * time.Second
	}
	if cfg.Flush == 0 {
		cfg.Flush = time.Second
	}
	if cfg.Client == nil {
		cfg.Client = &http.Client{Timeout: cfg.Wait + 15*time.Second}
	}
	return &Runner{cfg: cfg}
}

var errStatus = errors.New("unexpected status")

// post sends a JSON request; out (if any) receives a 200 body. It returns the status.
func (r *Runner) post(ctx context.Context, path string, in, out any) (int, error) {
	body, _ := json.Marshal(in)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(r.cfg.API, "/")+path, bytes.NewReader(body))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+r.cfg.Token)
	resp, err := r.cfg.Client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	switch {
	case resp.StatusCode == http.StatusOK && out != nil:
		return resp.StatusCode, json.Unmarshal(data, out)
	case resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNoContent:
		return resp.StatusCode, nil
	}
	return resp.StatusCode, fmt.Errorf("%w %d from %s: %s", errStatus, resp.StatusCode, path, bytes.TrimSpace(data))
}

// Run registers the runner and executes jobs one at a time until ctx ends.
func (r *Runner) Run(ctx context.Context) error {
	names := r.cfg.Registry.Names()
	backoff := time.Second
	for {
		_, err := r.post(ctx, "/internal/runner/hello", map[string]any{"name": r.cfg.Name, "commands": names, "version": r.cfg.Version}, nil)
		if err == nil {
			break
		}
		if ctx.Err() != nil {
			return nil
		}
		slog.Warn("cannot reach the API", "err", err, "retry_in", backoff)
		if !sleep(ctx, backoff) {
			return nil
		}
		backoff = min(backoff*2, time.Minute)
	}
	slog.Info("runner ready", "name", r.cfg.Name, "commands", names)
	backoff = time.Second
	for ctx.Err() == nil {
		var job jobs.Job
		status, err := r.post(ctx, "/internal/runner/claim",
			map[string]any{"name": r.cfg.Name, "commands": names, "wait_seconds": int(r.cfg.Wait.Seconds())}, &job)
		if err != nil {
			if ctx.Err() != nil {
				break
			}
			slog.Warn("claim failed", "err", err, "retry_in", backoff)
			sleep(ctx, backoff)
			backoff = min(backoff*2, time.Minute)
			continue
		}
		backoff = time.Second
		if status == http.StatusOK {
			r.Execute(ctx, &job)
		}
	}
	return nil
}

func sleep(ctx context.Context, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}

// lineSink drains a pipe even when a command emits a very long line. os/exec
// owns its copy goroutine, so WaitDelay also bounds inherited open pipes.
type lineSink struct {
	add       func(string)
	line      []byte
	truncated bool
}

func (s *lineSink) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) != 0 {
		at := bytes.IndexByte(p, '\n')
		end := at
		if end < 0 {
			end = len(p)
		}
		keep := min(end, 4000-len(s.line))
		s.line = append(s.line, p[:keep]...)
		s.truncated = s.truncated || keep < end
		if at < 0 {
			break
		}
		s.emit()
		p = p[at+1:]
	}
	return n, nil
}
func (s *lineSink) emit() {
	line := strings.ToValidUTF8(strings.TrimSuffix(string(s.line), "\r"), "")
	if s.truncated {
		line += " …"
	}
	s.add(line)
	s.line = s.line[:0]
	s.truncated = false
}
func (s *lineSink) finish() {
	if len(s.line) > 0 {
		s.emit()
	}
}

// Execute runs one claimed job to its end. When ctx ends first (the runner is
// stopping) the process is stopped and the job reported as failed, so it is retried.
func (r *Runner) Execute(ctx context.Context, job *jobs.Job) {
	log := slog.With("job", job.ID, "command", job.Command)
	path := fmt.Sprintf("/internal/runner/jobs/%d/", job.ID)
	// reports outlive ctx, so a stopping runner can still say what happened
	report := func(f func(context.Context)) {
		c, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		f(c)
	}
	finish := func(o jobs.Outcome) {
		report(func(c context.Context) {
			if _, err := r.post(c, path+"finish", map[string]any{"name": r.cfg.Name, "attempt": job.Attempt, "exit_code": o.ExitCode, "error": o.Error,
				"summary": o.Summary, "cancelled": o.Cancelled}, nil); err != nil {
				log.Warn("report outcome", "err", err)
			}
		})
	}
	cmd, ok := r.cfg.Registry.Get(job.Command)
	if !ok {
		finish(jobs.Outcome{Error: "this runner does not know command " + job.Command})
		return
	}
	if err := cmd.Validate(job.Args); err != nil {
		finish(jobs.Outcome{Error: "invalid arguments: " + err.Error()})
		return
	}
	argv := cmd.Argv(r.cfg.Root, job.Args)

	procCtx, stop := context.WithTimeout(context.Background(), cmd.Timeout)
	defer stop()
	proc := exec.CommandContext(procCtx, argv[0], argv[1:]...)
	proc.Dir = filepath.Join(r.cfg.Root, cmd.Dir)
	proc.Env = append(os.Environ(), cmd.Env...)
	proc.WaitDelay = 5 * time.Second
	var mu sync.Mutex
	var pending []jobs.Line
	var progress *jobs.Progress
	var lastOut string
	add := func(stream, line string) {
		mu.Lock()
		defer mu.Unlock()
		pending = append(pending, jobs.Line{Stream: stream, Line: line})
		if stream == "stdout" && strings.TrimSpace(line) != "" {
			lastOut = strings.TrimSpace(line)
		}
		if cmd.Progress != nil {
			if m := cmd.Progress.FindStringSubmatch(line); len(m) >= 3 {
				done, _ := strconv.Atoi(m[1])
				total, _ := strconv.Atoi(m[2])
				progress = &jobs.Progress{Done: done, Total: total, Message: strings.TrimSpace(line)}
			}
		}
	}
	// flush sends pending lines; it reports false when the job is no longer ours.
	flush := func(c context.Context) bool {
		for {
			mu.Lock()
			batch, p := pending, progress
			if len(batch) > 200 {
				batch = batch[:200]
			}
			pending, progress = pending[len(batch):], nil
			mu.Unlock()
			if len(batch) == 0 && p == nil {
				return true
			}
			status, err := r.post(c, path+"log", map[string]any{"name": r.cfg.Name, "attempt": job.Attempt, "lines": batch, "progress": p}, nil)
			if status == http.StatusConflict {
				return false
			}
			if err != nil {
				log.Warn("send log", "err", err)
				mu.Lock()
				pending = append(batch, pending...)
				if progress == nil {
					progress = p
				}
				mu.Unlock()
				return true
			}
		}
	}

	stdout := &lineSink{add: func(line string) { add("stdout", line) }}
	stderr := &lineSink{add: func(line string) { add("stderr", line) }}
	proc.Stdout, proc.Stderr = stdout, stderr
	closeTree, err := startTree(proc)
	if err != nil {
		add("runner", "cannot start "+argv[0]+": "+err.Error())
		report(func(c context.Context) { flush(c) })
		finish(jobs.Outcome{Error: "cannot start: " + err.Error()})
		return
	}
	defer closeTree()
	add("runner", "started: "+strings.Join(argv, " "))
	exited := make(chan error, 1)
	go func() {
		err := proc.Wait()
		stdout.finish()
		stderr.finish()
		exited <- err
	}()

	flushTick := time.NewTicker(r.cfg.Flush)
	beat := time.NewTicker(r.cfg.Heartbeat)
	defer flushTick.Stop()
	defer beat.Stop()
	var cancelled, lost, stopping bool
	var waitErr error
	done := ctx.Done() // set to nil once handled, so it fires once
loop:
	for {
		select {
		case waitErr = <-exited:
			break loop
		case <-flushTick.C:
			if !flush(ctx) {
				lost = true
				stop()
			}
		case <-beat.C:
			var hb struct {
				Cancel bool `json:"cancel"`
			}
			status, err := r.post(ctx, path+"heartbeat", map[string]any{"name": r.cfg.Name, "attempt": job.Attempt}, &hb)
			switch {
			case status == http.StatusConflict:
				lost = true
				stop()
			case err != nil:
				log.Warn("heartbeat", "err", err)
			case hb.Cancel && !cancelled:
				cancelled = true
				add("runner", "cancel requested: stopping the process")
				stop()
			}
		case <-done:
			done = nil
			stopping = true
			add("runner", "runner stopping: stopping the process")
			stop()
		}
	}
	if lost {
		log.Warn("job taken away from this runner; process stopped")
		return
	}
	o := jobs.Outcome{Summary: lastOut, Cancelled: cancelled}
	code := proc.ProcessState.ExitCode()
	o.ExitCode = &code
	switch {
	case cancelled:
	case stopping:
		o.Error = "runner stopped"
	case errors.Is(procCtx.Err(), context.DeadlineExceeded):
		o.Error = fmt.Sprintf("timed out after %s", cmd.Timeout)
	case waitErr != nil && code == 0:
		o.Error = waitErr.Error()
	}
	add("runner", fmt.Sprintf("exited with status %d", code))
	report(func(c context.Context) { flush(c) })
	finish(o)
}
