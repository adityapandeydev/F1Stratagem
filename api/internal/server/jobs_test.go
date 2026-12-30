package server

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/runner"
	"github.com/aditya/f1stratagem/api/internal/testdb"
)

// TestHelperProcess is the fake service command: the test binary run again with
// F1S_HELPER=1 and a mode after "--".
func TestHelperProcess(t *testing.T) {
	if os.Getenv("F1S_HELPER") != "1" {
		return
	}
	args := os.Args
	for len(args) > 0 && args[0] != "--" {
		args = args[1:]
	}
	if len(args) < 2 {
		os.Exit(2)
	}
	switch args[1] {
	case "ok":
		fmt.Println("step 1")
		fmt.Println("  computed 1 of 3")
		fmt.Println("  computed 3 of 3")
		fmt.Println("done: all good")
	case "fail":
		fmt.Fprintln(os.Stderr, "boom")
		os.Exit(3)
	case "slow":
		for i := 0; i < 600; i++ {
			fmt.Println("tick", i)
			time.Sleep(100 * time.Millisecond)
		}
	case "echo":
		fmt.Println("hello", strings.Join(args[2:], " "))
	case "parent": // starts a child that keeps writing, then waits
		child := exec.Command(os.Args[0], "-test.run=^TestHelperProcess$", "--", "ticker")
		child.Env = os.Environ()
		if err := child.Start(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(4)
		}
		fmt.Println("child started")
		child.Wait()
	case "ticker": // appends to F1S_TICK_FILE for a minute
		for i := 0; i < 1200; i++ {
			f, err := os.OpenFile(os.Getenv("F1S_TICK_FILE"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			if err == nil {
				f.WriteString("x")
				f.Close()
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	os.Exit(0)
}

func helper(mode string) func(string, map[string]string) []string {
	return func(_ string, a map[string]string) []string {
		argv := []string{os.Args[0], "-test.run=^TestHelperProcess$", "--", mode}
		if v, ok := a["name"]; ok {
			argv = append(argv, v)
		}
		return argv
	}
}

func testRegistry() *commands.Registry {
	env := []string{"F1S_HELPER=1"}
	return commands.New(
		commands.Command{Name: "test.ok", Argv: helper("ok"), Env: env, Timeout: time.Minute, Group: "g",
			Progress: commands.Analysis()[0].Progress},
		commands.Command{Name: "test.fail", Argv: helper("fail"), Env: env, Timeout: time.Minute, MaxAttempts: 2},
		commands.Command{Name: "test.slow", Argv: helper("slow"), Env: env, Timeout: time.Minute, Group: "g"},
		commands.Command{Name: "test.timeout", Argv: helper("slow"), Env: env, Timeout: time.Second},
		commands.Command{Name: "test.echo", Argv: helper("echo"), Env: env, Timeout: time.Minute,
			Args: []commands.Arg{{Name: "name", Pattern: `[a-z]+`, Required: true}}},
		commands.Command{Name: "test.slowfree", Argv: helper("slow"), Env: env, Timeout: time.Minute},
		commands.Command{Name: "test.parent", Argv: helper("parent"), Env: env, Timeout: time.Minute},
		commands.Command{Name: "test.chain", Argv: helper("ok"), Env: env, Timeout: time.Minute,
			Then: []commands.FollowUp{{Command: "test.echo", Args: map[string]string{"name": "after"}}}},
		commands.Command{Name: "test.chainfail", Argv: helper("fail"), Env: env, Timeout: time.Minute,
			Then: []commands.FollowUp{{Command: "test.echo", Args: map[string]string{"name": "after"}}}},
		commands.Command{Name: "test.chainfirst", Argv: helper("ok"), Env: env, Timeout: time.Minute,
			Then: []commands.FollowUp{{Command: "test.echo", Args: map[string]string{"name": "after"}, First: true}}},
		commands.Command{Name: "test.part", Argv: helper("echo"), Env: env, Timeout: time.Minute, MaxAttempts: 2, Once: true, Partial: []int{75},
			Args: []commands.Arg{{Name: "name", Pattern: `[a-z]+`, Required: true}},
			Then: []commands.FollowUp{{Command: "test.echo", Carry: map[string]string{"name": "name"}}}},
	)
}

const runnerToken = "test-runner-token"

type jobsEnv struct {
	*env
	reg   *commands.Registry
	ts    *httptest.Server
	admin *browser
}

func newJobsEnv(t *testing.T) *jobsEnv {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	reg := testRegistry()
	cfg := config.Config{AllowedOrigins: []string{origin}, SessionIdle: time.Hour, SessionMax: time.Hour, RunnerToken: runnerToken}
	srv, err := NewWith(cfg, pool, reg)
	if err != nil {
		t.Fatal(err)
	}
	e := &jobsEnv{env: &env{t: t, pool: pool, h: srv.Handler, srv: srv}, reg: reg}
	e.ts = httptest.NewServer(srv.Handler)
	t.Cleanup(e.ts.Close)
	e.admin = e.browser()
	want(t, e.admin.register("owner@example.com", pwA, "Owner"), 201, "")
	if err := auth.SetRole(context.Background(), pool, "owner@example.com", "admin"); err != nil {
		t.Fatal(err)
	}
	return e
}

// startRunner runs a runner against the test server until the test ends.
func (e *jobsEnv) startRunner(name string) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		runner.New(runner.Config{API: e.ts.URL, Token: runnerToken, Name: name, Root: ".", Registry: e.reg,
			Wait: time.Second, Heartbeat: 200 * time.Millisecond, Flush: 100 * time.Millisecond}).Run(ctx)
	}()
	e.t.Cleanup(func() { cancel(); <-done })
}

func (e *jobsEnv) enqueue(body string) (jobs.Job, resp) {
	e.t.Helper()
	r := e.admin.do("POST", "/api/v1/admin/jobs", body)
	var out struct {
		Job jobs.Job `json:"job"`
	}
	json.Unmarshal([]byte(r.raw), &out)
	return out.Job, r
}

func (e *jobsEnv) job(id int64) jobs.Job {
	e.t.Helper()
	r := e.admin.do("GET", fmt.Sprintf("/api/v1/admin/jobs/%d", id), "")
	var j jobs.Job
	if r.status != 200 || json.Unmarshal([]byte(r.raw), &j) != nil {
		e.t.Fatalf("get job %d: %d %s", id, r.status, r.raw)
	}
	return j
}

func (e *jobsEnv) logText(id int64) string {
	r := e.admin.do("GET", fmt.Sprintf("/api/v1/admin/jobs/%d/log?limit=1000", id), "")
	var out struct {
		Lines []jobs.LogLine `json:"lines"`
	}
	json.Unmarshal([]byte(r.raw), &out)
	var b strings.Builder
	for _, l := range out.Lines {
		fmt.Fprintf(&b, "[%s] %s\n", l.Stream, l.Line)
	}
	return b.String()
}

func (e *jobsEnv) waitStatus(id int64, status string, within time.Duration) jobs.Job {
	e.t.Helper()
	deadline := time.Now().Add(within)
	for {
		j := e.job(id)
		if j.Status == status {
			return j
		}
		if time.Now().After(deadline) {
			e.t.Fatalf("job %d is %s, want %s; log:\n%s", id, j.Status, status, e.logText(id))
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// runnerCall posts to a runner route with the token, as a runner would.
func (e *jobsEnv) runnerCall(path string, body any) (int, string) {
	e.t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", e.ts.URL+path, strings.NewReader(string(b)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+runnerToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	var sb strings.Builder
	bufio.NewReader(res.Body).WriteTo(&sb)
	return res.StatusCode, sb.String()
}

func (e *jobsEnv) claim(name string) *jobs.Job {
	e.t.Helper()
	status, body := e.runnerCall("/internal/runner/claim", map[string]any{"name": name, "commands": e.reg.Names(), "wait_seconds": 0})
	if status == http.StatusNoContent {
		return nil
	}
	var j jobs.Job
	if status != 200 || json.Unmarshal([]byte(body), &j) != nil {
		e.t.Fatalf("claim: %d %s", status, body)
	}
	return &j
}

// finish reports an outcome for the job's current attempt, as its runner would.
func (e *jobsEnv) finish(name string, id int64, code int) (int, string) {
	return e.finishAttempt(name, id, e.job(id).Attempt, code)
}

func (e *jobsEnv) finishAttempt(name string, id int64, attempt, code int) (int, string) {
	return e.runnerCall(fmt.Sprintf("/internal/runner/jobs/%d/finish", id),
		map[string]any{"name": name, "attempt": attempt, "exit_code": code})
}

// ---- tests -------------------------------------------------------------------------

func TestJobRoutesNeedAnAdminOrTheRunnerToken(t *testing.T) {
	e := newJobsEnv(t)
	body := `{"command":"test.ok"}`
	want(t, e.browser().do("POST", "/api/v1/admin/jobs", body), 401, "not_signed_in")
	member := e.browser()
	want(t, member.register("member@example.com", pwB, "Member"), 201, "")
	want(t, member.do("POST", "/api/v1/admin/jobs", body), 403, "not_admin")
	want(t, member.do("GET", "/api/v1/admin/jobs", ""), 403, "not_admin")
	noCSRF := *e.admin
	noCSRF.csrf = ""
	want(t, noCSRF.do("POST", "/api/v1/admin/jobs", body), 403, "bad_csrf")
	_, r := e.enqueue(body)
	want(t, r, 201, "")
	if r := e.admin.do("GET", "/api/v1/admin/commands", ""); r.status != 200 || !strings.Contains(r.raw, `"test.echo"`) {
		t.Fatalf("commands: %d %s", r.status, r.raw)
	}

	for _, token := range []string{"", "wrong"} {
		req, _ := http.NewRequest("POST", e.ts.URL+"/internal/runner/claim", strings.NewReader(`{"name":"x","commands":["test.ok"]}`))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != 401 {
			t.Fatalf("token %q: %d", token, res.StatusCode)
		}
	}
	// A session cookie is not a runner token.
	want(t, e.admin.do("POST", "/internal/runner/claim", `{"name":"x","commands":["test.ok"]}`), 401, "bad_runner_token")
}

func TestJobRequestsAreValidated(t *testing.T) {
	e := newJobsEnv(t)
	for _, body := range []string{
		`{"command":"rm -rf"}`,
		`{"command":"test.echo"}`,
		`{"command":"test.echo","args":{"name":"Bad Name;"}}`,
		`{"command":"test.echo","args":{"name":"ok","extra":"x"}}`,
		`{"command":"test.ok","depends_on":[999]}`,
	} {
		_, r := e.enqueue(body)
		want(t, r, 422, "invalid_job")
	}
	_, r := e.enqueue(`{"command":"test.ok","shell":"x"}`)
	want(t, r, 400, "bad_json")
}

func TestIdenticalRequestsJoinTheActiveJob(t *testing.T) {
	e := newJobsEnv(t)
	a, r1 := e.enqueue(`{"command":"test.echo","args":{"name":"monza"}}`)
	b, r2 := e.enqueue(`{"command":"test.echo","args":{"name":"monza"}}`)
	c, _ := e.enqueue(`{"command":"test.echo","args":{"name":"imola"}}`)
	if r1.status != 201 || r2.status != 200 || r2.body["joined"] != true || a.ID != b.ID || c.ID == a.ID {
		t.Fatalf("a=%d (%d) b=%d (%d %v) c=%d", a.ID, r1.status, b.ID, r2.status, r2.body["joined"], c.ID)
	}
	// Once it has ended, the same request makes a new job.
	e.startRunner("r1")
	e.waitStatus(a.ID, "succeeded", 10*time.Second)
	d, r3 := e.enqueue(`{"command":"test.echo","args":{"name":"monza"}}`)
	if r3.status != 201 || d.ID == a.ID {
		t.Fatalf("after the end: %d %d", r3.status, d.ID)
	}
}

func TestRunnerRunsAJobAndReportsIt(t *testing.T) {
	e := newJobsEnv(t)
	e.startRunner("r1")
	j, _ := e.enqueue(`{"command":"test.ok"}`)
	done := e.waitStatus(j.ID, "succeeded", 10*time.Second)
	if done.ExitCode == nil || *done.ExitCode != 0 || done.Summary == nil || *done.Summary != "done: all good" ||
		done.Progress == nil || done.Progress.Done != 3 || done.Progress.Total != 3 || done.Attempt != 1 ||
		done.FinishedAt == nil || done.Runner == nil || *done.Runner != "r1" || done.RequestedBy == "" {
		t.Fatalf("job: %+v", done)
	}
	log := e.logText(j.ID)
	for _, want := range []string{"[runner] --- attempt 1 of 1 on r1", "[runner] started: ", "[stdout] step 1", "[stdout] done: all good", "[runner] exited with status 0"} {
		if !strings.Contains(log, want) {
			t.Fatalf("log lacks %q:\n%s", want, log)
		}
	}
	r := e.admin.do("GET", "/api/v1/admin/runners", "")
	if !strings.Contains(r.raw, `"name":"r1"`) {
		t.Fatalf("runners: %s", r.raw)
	}
	echo, _ := e.enqueue(`{"command":"test.echo","args":{"name":"spa"}}`)
	e.waitStatus(echo.ID, "succeeded", 10*time.Second)
	if !strings.Contains(e.logText(echo.ID), "[stdout] hello spa") {
		t.Fatal("arguments not passed")
	}
}

func TestFailuresAreRetriedThenFail(t *testing.T) {
	e := newJobsEnv(t)
	e.startRunner("r1")
	j, _ := e.enqueue(`{"command":"test.fail"}`)
	failed := e.waitStatus(j.ID, "failed", 15*time.Second)
	if failed.Attempt != 2 || failed.Error == nil || *failed.Error != "exit status 3" || *failed.ExitCode != 3 {
		t.Fatalf("job: %+v", failed)
	}
	log := e.logText(j.ID)
	if strings.Count(log, "[stderr] boom") != 2 || !strings.Contains(log, "attempt 1 failed (exit status 3); retrying") {
		t.Fatalf("log:\n%s", log)
	}
	// Retry by hand: fresh attempts.
	r := e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/retry", j.ID), "")
	if r.status != 200 || r.body["status"] != "queued" || r.body["attempt"] != float64(0) {
		t.Fatalf("retry: %d %s", r.status, r.raw)
	}
	e.waitStatus(j.ID, "failed", 15*time.Second)
	if !strings.Contains(e.logText(j.ID), "--- retried by hand") {
		t.Fatal("retry not logged")
	}
	ok, _ := e.enqueue(`{"command":"test.ok"}`)
	e.waitStatus(ok.ID, "succeeded", 10*time.Second)
	want(t, e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/retry", ok.ID), ""), 409, "job_not_retryable")
}

// Windows reports a crash as a number above the range of the column; the job must still end.
func TestACrashOnWindowsIsRecorded(t *testing.T) {
	e := newJobsEnv(t)
	j, r := e.enqueue(`{"command":"test.ok"}`)
	want(t, r, 201, "")
	if c := e.claim("crash"); c == nil || c.ID != j.ID {
		t.Fatalf("claimed %+v", c)
	}
	if status, body := e.finish("crash", j.ID, 0xC0000005); status != 200 {
		t.Fatalf("finish: %d %s", status, body)
	}
	if done := e.job(j.ID); done.Status != "failed" || done.ExitCode == nil || *done.ExitCode != -1073741819 {
		t.Fatalf("%+v", done)
	}
}

func TestCancelStopsTheProcess(t *testing.T) {
	e := newJobsEnv(t)
	// a queued job is cancelled at once
	q, _ := e.enqueue(`{"command":"test.echo","args":{"name":"queued"}}`)
	r := e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/cancel", q.ID), "")
	if r.status != 200 || r.body["status"] != "cancelled" {
		t.Fatalf("cancel queued: %d %s", r.status, r.raw)
	}
	want(t, e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/cancel", q.ID), ""), 409, "job_finished")

	e.startRunner("r1")
	j, _ := e.enqueue(`{"command":"test.slow"}`)
	e.waitStatus(j.ID, "running", 10*time.Second)
	time.Sleep(500 * time.Millisecond)
	start := time.Now()
	r = e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/cancel", j.ID), "")
	if r.status != 200 || r.body["cancel_requested"] != true {
		t.Fatalf("cancel running: %d %s", r.status, r.raw)
	}
	c := e.waitStatus(j.ID, "cancelled", 10*time.Second)
	if time.Since(start) > 5*time.Second || c.Error != nil && !strings.Contains(*c.Error, "exit status") {
		t.Fatalf("cancelled after %s: %+v", time.Since(start), c)
	}
	if log := e.logText(j.ID); !strings.Contains(log, "cancel requested: stopping the process") || !strings.Contains(log, "[stdout] tick 1") {
		t.Fatalf("log:\n%s", log)
	}
}

func TestTimeoutsFailTheJob(t *testing.T) {
	e := newJobsEnv(t)
	e.startRunner("r1")
	j, _ := e.enqueue(`{"command":"test.timeout"}`)
	f := e.waitStatus(j.ID, "failed", 15*time.Second)
	if f.Error == nil || *f.Error != "timed out after 1s" {
		t.Fatalf("job: %+v", f)
	}
}

func TestLostRunnersReleaseTheirJobs(t *testing.T) {
	e := newJobsEnv(t)
	ctx := context.Background()
	j, _ := e.enqueue(`{"command":"test.fail"}`) // 2 attempts
	if c := e.claim("ghost"); c == nil || c.ID != j.ID || c.Attempt != 1 {
		t.Fatalf("claim: %+v", c)
	}
	// The runner vanishes: no heartbeat until the lease expires.
	e.pool.Exec(ctx, `update ops.jobs set lease_until = now() - interval '1 second'`)
	if n, err := e.srv.Jobs.Reap(ctx); n != 1 || err != nil {
		t.Fatalf("reap: %d %v", n, err)
	}
	if got := e.job(j.ID); got.Status != "queued" || *got.Error != "runner lost (no heartbeat)" {
		t.Fatalf("after first loss: %+v", got)
	}
	// The ghost comes back: everything it says about the job is refused.
	status, body := e.finish("ghost", j.ID, 0)
	if status != 409 || !strings.Contains(body, "job_lost") {
		t.Fatalf("stale finish: %d %s", status, body)
	}
	if status, _ := e.runnerCall(fmt.Sprintf("/internal/runner/jobs/%d/heartbeat", j.ID), map[string]any{"name": "ghost", "attempt": 1}); status != 409 {
		t.Fatalf("stale heartbeat: %d", status)
	}
	// Second claim and loss: no attempts left.
	if c := e.claim("other"); c == nil || c.Attempt != 2 {
		t.Fatalf("second claim: %+v", c)
	}
	e.pool.Exec(ctx, `update ops.jobs set lease_until = now() - interval '1 second'`)
	e.srv.Jobs.Reap(ctx)
	if got := e.job(j.ID); got.Status != "failed" || !strings.Contains(e.logText(j.ID), "no attempts left") {
		t.Fatalf("after second loss: %+v", got)
	}

	// A runner that restarts releases what it held at once.
	k, _ := e.enqueue(`{"command":"test.fail"}`)
	e.claim("restarting")
	if status, _ := e.runnerCall("/internal/runner/hello", map[string]any{"name": "restarting", "commands": e.reg.Names()}); status != 204 {
		t.Fatalf("hello: %d", status)
	}
	if got := e.job(k.ID); got.Status != "queued" || *got.Error != "runner restarted" {
		t.Fatalf("after restart: %+v", got)
	}
}

func TestGroupsAndDependenciesOrderTheQueue(t *testing.T) {
	e := newJobsEnv(t)
	slow, _ := e.enqueue(`{"command":"test.slow"}`)
	ok, _ := e.enqueue(`{"command":"test.ok"}`) // same group as slow
	if c := e.claim("r1"); c == nil || c.ID != slow.ID {
		t.Fatalf("first claim: %+v", c)
	}
	if c := e.claim("r2"); c != nil {
		t.Fatalf("claimed %s while its group is busy", c.Command)
	}
	e.finish("r1", slow.ID, 0)
	if c := e.claim("r2"); c == nil || c.ID != ok.ID {
		t.Fatalf("after the group freed: %+v", c)
	}
	e.finish("r2", ok.ID, 0)

	first, _ := e.enqueue(`{"command":"test.echo","args":{"name":"download"}}`)
	second, _ := e.enqueue(fmt.Sprintf(`{"command":"test.echo","args":{"name":"generate"},"depends_on":[%d]}`, first.ID))
	if c := e.claim("r1"); c == nil || c.ID != first.ID {
		t.Fatalf("dependency first: %+v", c)
	}
	if c := e.claim("r2"); c != nil {
		t.Fatal("claimed a job whose dependency is still running")
	}
	e.finish("r1", first.ID, 0)
	if c := e.claim("r2"); c == nil || c.ID != second.ID {
		t.Fatalf("after the dependency: %+v", c)
	}
	e.finish("r2", second.ID, 0)

	// A failed dependency holds the job back.
	bad, _ := e.enqueue(`{"command":"test.echo","args":{"name":"bad"}}`)
	held, _ := e.enqueue(fmt.Sprintf(`{"command":"test.echo","args":{"name":"held"},"depends_on":[%d]}`, bad.ID))
	e.claim("r1")
	e.finish("r1", bad.ID, 1)
	if c := e.claim("r1"); c != nil {
		t.Fatalf("claimed %d although its dependency failed", c.ID)
	}
	if e.job(held.ID).Status != "queued" {
		t.Fatal("held job changed")
	}
}

func TestProgressStreamsUntilTheEnd(t *testing.T) {
	e := newJobsEnv(t)
	j, _ := e.enqueue(`{"command":"test.ok"}`)
	req, _ := http.NewRequest("GET", fmt.Sprintf("%s/api/v1/admin/jobs/%d/events", e.ts.URL, j.ID), nil)
	req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: e.admin.token})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	res, err := http.DefaultClient.Do(req.WithContext(ctx))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("content type %q", res.Header.Get("Content-Type"))
	}
	e.startRunner("r1")
	var events []string
	var sawProgress, sawLog bool
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() {
		line := sc.Text()
		if ev, ok := strings.CutPrefix(line, "event: "); ok {
			events = append(events, ev)
		}
		if strings.HasPrefix(line, "data: ") && strings.Contains(line, `"done":3`) {
			sawProgress = true
		}
		if strings.HasPrefix(line, "data: ") && strings.Contains(line, `"line":"done: all good"`) {
			sawLog = true
		}
		if line == `data: {"status":"succeeded"}` {
			break
		}
	}
	if len(events) == 0 || events[0] != "job" || events[len(events)-1] != "end" || !sawProgress || !sawLog {
		t.Fatalf("events %v progress %v log %v", events, sawProgress, sawLog)
	}
}

func TestAnalysisCommands(t *testing.T) {
	reg := commands.Default()
	gen, ok := reg.Get("analysis.generate")
	if !ok || gen.Group != commands.GroupArchive || gen.MaxAttempts != 2 {
		t.Fatalf("generate: %+v", gen)
	}
	if err := gen.Validate(map[string]string{"kind": "standings.event"}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"Standings", "standings;rm", "standings event", "", "a..b"} {
		if gen.Validate(map[string]string{"kind": bad}) == nil {
			t.Errorf("kind %q accepted", bad)
		}
	}
	argv := gen.Argv("ROOT", map[string]string{"kind": "standings"})
	// the local database only, unless the cloud copy is asked for
	if !strings.Contains(argv[0], "analysis") || strings.Join(argv[1:], " ") != "generate --kind standings --no-cloud-sync" {
		t.Fatalf("argv %v", argv)
	}
	if strings.Join(gen.Argv("ROOT", nil)[1:], " ") != "generate --no-cloud-sync" {
		t.Fatal("argv without kind")
	}
	if strings.Join(gen.Argv("ROOT", map[string]string{"cloud": "yes"})[1:], " ") != "generate" {
		t.Fatal("argv with the cloud copy")
	}
	if m := gen.Progress.FindStringSubmatch("  computed 340 of 1169"); len(m) != 3 || m[1] != "340" || m[2] != "1169" {
		t.Fatalf("progress %v", m)
	}
	if gen.DedupeKey(map[string]string{"kind": "standings"}) == gen.DedupeKey(nil) {
		t.Fatal("dedupe keys collide")
	}
	if names := strings.Join(reg.Names(), " "); names != "analysis.driver-swap analysis.generate analysis.record-check analysis.results-check analysis.standings-check "+
		"calendar.import f1data.race-download f1data.season-sweep forecasts.publish predictor.calendar predictor.calendar-prepare predictor.capture predictor.race-settings predictor.score predictor.season-fit predictor.titles predictor.yearly-state predictor.yearly-values" {
		t.Fatalf("commands %v", names)
	}
}

func TestDriverSwapCommand(t *testing.T) {
	swap, ok := commands.Default().Get(commands.DriverSwap)
	if !ok || swap.Group == commands.GroupArchive {
		t.Fatalf("a swap must not wait for a run of the archive: %+v", swap)
	}
	row := map[string]string{"season": "2023", "driver": "hamilton", "from": "2016"}
	seat := map[string]string{"season": "2023", "driver": "hamilton", "from": "2016", "car": "red_bull", "replacing": "perez"}
	for want, args := range map[string]map[string]string{"driver-swap --season 2023 --driver hamilton --from 2016": row,
		"driver-swap --season 2023 --driver hamilton --from 2016 --car red_bull --replacing perez": seat} {
		if err := swap.Validate(args); err != nil {
			t.Fatal(err)
		}
		if got := strings.Join(swap.Argv("ROOT", args)[1:], " "); got != want {
			t.Errorf("%s, want %s", got, want)
		}
	}
	for k, bad := range map[string]string{"season": "23", "driver": "--from", "from": "x", "car": "red bull"} {
		args := map[string]string{}
		for n, v := range seat {
			args[n] = v
		}
		args[k] = bad
		if swap.Validate(args) == nil {
			t.Errorf("%s %q accepted", k, bad)
		}
	}
}

// The forecasts go out first; then the sprint's result a capture brought, which counts before its race.
func TestACapturePublishesTheSprint(t *testing.T) {
	c, _ := commands.Default().Get("predictor.capture")
	if len(c.Then) != 2 || !c.Then[0].First || c.Then[0].Command != "forecasts.publish" || c.Then[1].Command != "analysis.generate" {
		t.Fatalf("%+v", c.Then)
	}
	generate, _ := commands.Default().Get("analysis.generate")
	args := c.Then[1].Request(map[string]string{"event": "2027-02"})
	if got := strings.Join(generate.Argv("ROOT", args)[1:], " "); got != "generate --kind results.sprint --no-cloud-sync" {
		t.Fatal(got)
	}
}

func TestRaceDownloadCommand(t *testing.T) {
	t.Setenv("F1DATA_PYTHON", `C:\venv\python.exe`)
	dl, ok := commands.Default().Get("f1data.race-download")
	for _, name := range []string{"analysis.standings-check", "analysis.results-check"} {
		if check, _ := commands.Default().Get(name); check.Group != commands.GroupArchive {
			t.Fatalf("%s reads the archive: it must share its group", name)
		}
	}
	if !ok || dl.Group != commands.GroupArchive || dl.MaxAttempts != 3 || len(dl.Then) != 1 || dl.Then[0].Command != "analysis.generate" {
		t.Fatalf("race download: %+v", dl)
	}
	for args, want := range map[string]string{
		`{"event":"2027-05"}`: `C:\venv\python.exe -m f1data race download 2027-05`,
		`{"event":"2027-05","sources":"fia,jolpica","previous":"no","refresh_results":"yes"}`: `C:\venv\python.exe -m f1data race download 2027-05 --sources fia jolpica --no-previous --refresh-results`,
		`{"event":"2027-01","previous":"yes","refresh_results":"no"}`:                         `C:\venv\python.exe -m f1data race download 2027-01`,
	} {
		var a map[string]string
		json.Unmarshal([]byte(args), &a)
		if err := dl.Validate(a); err != nil {
			t.Fatalf("%s: %v", args, err)
		}
		if got := strings.Join(dl.Argv("ROOT", a), " "); got != want {
			t.Errorf("%s:\n got %s\nwant %s", args, got, want)
		}
	}
	for _, args := range []string{
		`{}`, `{"event":"2027-5"}`, `{"event":"2027-00"}`, `{"event":"2027-05; rm"}`,
		`{"event":"2027-05","sources":"fia,"}`, `{"event":"2027-05","sources":"all"}`, `{"event":"2027-05","previous":"maybe"}`,
		`{"event":"2026-22"}`, `{"event":"2026-23","previous":"no"}`, `{"event":"2026-24"}`,
		`{"event":"2026-20"}`, `{"event":"2026-01","sources":"fastf1","previous":"no"}`, // a sealed season
	} {
		var a map[string]string
		json.Unmarshal([]byte(args), &a)
		if dl.Validate(a) == nil {
			t.Errorf("%s accepted", args)
		}
	}
	for _, ok := range []string{"2025-24", "2027-01"} {
		if err := dl.Validate(map[string]string{"event": ok}); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	if m := dl.Progress.FindStringSubmatch("step 3 of 7: open-meteo"); len(m) != 3 || m[1] != "3" || m[2] != "7" {
		t.Fatalf("progress %v", m)
	}
}

func TestSealedDownloadsAreRefusedByTheAPI(t *testing.T) {
	e := newJobsEnv(t)
	// the test registry has no race download; the API checks with the real one in
	// TestRaceDownloadCommand, and refuses unknown commands here
	_, r := e.enqueue(`{"command":"f1data.race-download","args":{"event":"2026-22"}}`)
	want(t, r, 422, "invalid_job")
}

func TestSuccessRequestsTheFollowUps(t *testing.T) {
	e := newJobsEnv(t)
	countEcho := func() int {
		var n int
		e.pool.QueryRow(context.Background(), `select count(*) from ops.jobs where command = 'test.echo'`).Scan(&n)
		return n
	}
	// a follow-up joins an identical queued job
	queued, _ := e.enqueue(`{"command":"test.echo","args":{"name":"after"}}`)
	first, _ := e.enqueue(`{"command":"test.chain"}`)
	if c := e.claim("r1"); c == nil || c.ID != queued.ID {
		t.Fatalf("claim: %+v", c)
	}
	e.finish("r1", queued.ID, 0)
	queued2, _ := e.enqueue(`{"command":"test.echo","args":{"name":"after"}}`)
	if c := e.claim("r1"); c == nil || c.ID != first.ID {
		t.Fatalf("claim: %+v", c)
	}
	e.finish("r1", first.ID, 0)
	if n := countEcho(); n != 2 || !strings.Contains(e.logText(first.ID), fmt.Sprintf("--- then test.echo name=after already queued (job %d)", queued2.ID)) {
		t.Fatalf("%d echo jobs; log:\n%s", n, e.logText(first.ID))
	}
	e.claim("r1")
	e.finish("r1", queued2.ID, 0)

	// with a runner: success requests a new job that runs; failure requests nothing
	e.startRunner("r1")
	chain, _ := e.enqueue(`{"command":"test.chain"}`)
	e.waitStatus(chain.ID, "succeeded", 10*time.Second)
	var next jobs.Job
	r := e.admin.do("GET", "/api/v1/admin/jobs?command=test.echo&limit=1", "")
	var list struct {
		Jobs []jobs.Job `json:"jobs"`
	}
	json.Unmarshal([]byte(r.raw), &list)
	next = list.Jobs[0]
	if next.RequestedBy != fmt.Sprintf("job:%d", chain.ID) || next.Args["name"] != "after" {
		t.Fatalf("follow-up: %+v", next)
	}
	e.waitStatus(next.ID, "succeeded", 10*time.Second)
	before := countEcho()
	bad, _ := e.enqueue(`{"command":"test.chainfail"}`)
	e.waitStatus(bad.ID, "failed", 10*time.Second)
	if countEcho() != before || strings.Contains(e.logText(bad.ID), "--- then") {
		t.Fatal("a failed job requested its follow-up")
	}
}

// What makes a finished forecast visible does not wait behind the longer jobs that were asked for before it.
func TestAFollowUpCanGoFirst(t *testing.T) {
	e := newJobsEnv(t)
	forecast, _ := e.enqueue(`{"command":"test.chainfirst"}`)
	waiting, _ := e.enqueue(`{"command":"test.slowfree"}`)
	if c := e.claim("r1"); c == nil || c.ID != forecast.ID {
		t.Fatalf("claim: %+v", c)
	}
	e.finish("r1", forecast.ID, 0)
	next := e.claim("r1")
	if next == nil || next.Command != "test.echo" || next.ID < waiting.ID {
		t.Fatalf("after the forecast: %+v", next)
	}
	e.finish("r1", next.ID, 0)
	if c := e.claim("r1"); c == nil || c.ID != waiting.ID {
		t.Fatalf("then: %+v", c)
	}
}

// A forecast that could do only a part: it is not tried again by itself, what it made is published with its arguments; any other failure
// is final and starts nothing.
func TestPartOfAJob(t *testing.T) {
	e := newJobsEnv(t)
	echoes := func() (n int) {
		e.pool.QueryRow(context.Background(), `select count(*) from ops.jobs where command = 'test.echo' and args->>'name' = 'spa'`).Scan(&n)
		return n
	}
	for _, x := range []struct{ code, echoes int }{{75, 1}, {1, 1}} {
		j, _ := e.enqueue(`{"command":"test.part","args":{"name":"spa"}}`)
		if c := e.claim("r1"); c == nil || c.ID != j.ID {
			t.Fatalf("claim: %+v", c)
		}
		e.finish("r1", j.ID, x.code)
		if got := e.job(j.ID); got.Status != "failed" || echoes() != x.echoes {
			t.Fatalf("exit %d: %s, %d follow-ups", x.code, got.Status, echoes())
		}
		if c := e.claim("r1"); x.code == 75 && c != nil {
			e.finish("r1", c.ID, 0)
		}
	}
}

func TestARequestWhileRunningQueuesBehindIt(t *testing.T) {
	e := newJobsEnv(t)
	a, _ := e.enqueue(`{"command":"test.slowfree"}`)
	if c := e.claim("r1"); c == nil || c.ID != a.ID {
		t.Fatalf("claim: %+v", c)
	}
	b, r := e.enqueue(`{"command":"test.slowfree"}`)
	if r.status != 201 || b.ID == a.ID {
		t.Fatalf("request while running: %d %+v", r.status, b)
	}
	c, r := e.enqueue(`{"command":"test.slowfree"}`)
	if r.status != 200 || c.ID != b.ID {
		t.Fatalf("second request while queued should join: %d %d", r.status, c.ID)
	}
	if got := e.claim("r2"); got != nil {
		t.Fatal("started a job while an identical one runs")
	}
	e.finish("r1", a.ID, 0)
	if got := e.claim("r2"); got == nil || got.ID != b.ID {
		t.Fatalf("after the first ended: %+v", got)
	}
}

func TestCancelStopsChildProcesses(t *testing.T) {
	tick := filepath.Join(t.TempDir(), "ticks")
	t.Setenv("F1S_TICK_FILE", tick)
	e := newJobsEnv(t)
	e.startRunner("r1")
	j, _ := e.enqueue(`{"command":"test.parent"}`)
	e.waitStatus(j.ID, "running", 10*time.Second)
	size := func() int64 {
		st, err := os.Stat(tick)
		if err != nil {
			return 0
		}
		return st.Size()
	}
	deadline := time.Now().Add(10 * time.Second)
	for size() < 5 && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	if size() < 5 {
		t.Fatal("the child never started writing")
	}
	e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/cancel", j.ID), "")
	e.waitStatus(j.ID, "cancelled", 10*time.Second)
	stopped := size()
	time.Sleep(time.Second)
	if size() != stopped {
		t.Fatalf("the child kept writing after the cancel (%d -> %d bytes)", stopped, size())
	}
}

func TestAFailureWithAnIdenticalJobQueuedIsNotRequeued(t *testing.T) {
	e := newJobsEnv(t)
	ctx := context.Background()
	// finish: the failing attempt would go back to the queue, but its twin is there
	a, _ := e.enqueue(`{"command":"test.fail"}`) // 2 attempts
	e.claim("r1")
	twin, r := e.enqueue(`{"command":"test.fail"}`)
	if r.status != 201 || twin.ID == a.ID {
		t.Fatalf("twin: %d %+v", r.status, twin)
	}
	if status, body := e.finish("r1", a.ID, 3); status != 200 {
		t.Fatalf("finish: %d %s", status, body)
	}
	got := e.job(a.ID)
	if got.Status != "failed" || *got.Error != fmt.Sprintf("exit status 3; not retried: identical job %d is queued", twin.ID) ||
		e.job(twin.ID).Status != "queued" {
		t.Fatalf("after the failure: %+v", got)
	}

	// lease expiry: the same, and the twin then runs
	if c := e.claim("r2"); c == nil || c.ID != twin.ID {
		t.Fatalf("claim twin: %+v", c)
	}
	third, _ := e.enqueue(`{"command":"test.fail"}`)
	e.pool.Exec(ctx, `update ops.jobs set lease_until = now() - interval '1 second' where id = $1`, twin.ID)
	if n, err := e.srv.Jobs.Reap(ctx); n != 1 || err != nil {
		t.Fatalf("reap: %d %v", n, err)
	}
	got = e.job(twin.ID)
	if got.Status != "failed" || !strings.Contains(*got.Error, fmt.Sprintf("not retried: identical job %d is queued", third.ID)) ||
		!strings.Contains(e.logText(twin.ID), "runner lost (no heartbeat); not retried") {
		t.Fatalf("after the lease expired: %+v", got)
	}
	if c := e.claim("r3"); c == nil || c.ID != third.ID {
		t.Fatalf("the queued twin must still run: %+v", c)
	}
	// without a twin, a failure with attempts left is requeued as before
	e.finish("r3", third.ID, 3)
	if s := e.job(third.ID).Status; s != "queued" {
		t.Fatalf("without a twin: %s", s)
	}
}

func TestReportsAboutAnEarlierAttemptAreRefused(t *testing.T) {
	e := newJobsEnv(t)
	ctx := context.Background()
	j, _ := e.enqueue(`{"command":"test.fail"}`)
	e.claim("pc")
	e.pool.Exec(ctx, `update ops.jobs set lease_until = now() - interval '1 second'`)
	e.srv.Jobs.Reap(ctx)
	if c := e.claim("pc"); c == nil || c.Attempt != 2 { // the same runner name holds it again
		t.Fatalf("reclaim: %+v", c)
	}
	path := fmt.Sprintf("/internal/runner/jobs/%d/", j.ID)
	for _, call := range []struct {
		route string
		body  map[string]any
	}{
		{"heartbeat", map[string]any{"name": "pc", "attempt": 1}},
		{"log", map[string]any{"name": "pc", "attempt": 1, "lines": []map[string]string{{"stream": "stdout", "line": "old"}}}},
		{"finish", map[string]any{"name": "pc", "attempt": 1, "exit_code": 0}},
		{"finish", map[string]any{"name": "pc", "exit_code": 0}}, // no attempt at all
	} {
		if status, body := e.runnerCall(path+call.route, call.body); status != 409 || !strings.Contains(body, "job_lost") {
			t.Fatalf("%s from attempt 1: %d %s", call.route, status, body)
		}
	}
	if got := e.job(j.ID); got.Status != "running" || got.Attempt != 2 || strings.Contains(e.logText(j.ID), "old") {
		t.Fatalf("the current attempt was disturbed: %+v", got)
	}
	if status, _ := e.finishAttempt("pc", j.ID, 2, 0); status != 200 || e.job(j.ID).Status != "succeeded" {
		t.Fatalf("current attempt's finish: %d", status)
	}
}

func TestRequestsWithOtherPrerequisitesAreNotJoined(t *testing.T) {
	e := newJobsEnv(t)
	dl, _ := e.enqueue(`{"command":"test.echo","args":{"name":"download"}}`)
	plain, _ := e.enqueue(`{"command":"test.ok"}`)
	after, r := e.enqueue(fmt.Sprintf(`{"command":"test.ok","depends_on":[%d]}`, dl.ID))
	if r.status != 201 || after.ID == plain.ID || len(after.DependsOn) != 1 {
		t.Fatalf("a request after the download joined one without it: %d %+v", r.status, after)
	}
	again, r := e.enqueue(fmt.Sprintf(`{"command":"test.ok","depends_on":[%d,%d]}`, dl.ID, dl.ID))
	if r.status != 200 || again.ID != after.ID {
		t.Fatalf("the same prerequisites must join: %d %d", r.status, again.ID)
	}
	plain2, r := e.enqueue(`{"command":"test.ok"}`)
	if r.status != 200 || plain2.ID != plain.ID {
		t.Fatalf("no prerequisites joins the plain one: %d %d", r.status, plain2.ID)
	}
}

func TestCancelSurvivesLostRunner(t *testing.T) {
	e := newJobsEnv(t)
	j, _ := e.enqueue(`{"command":"test.fail"}`)
	e.claim("lost")
	r := e.admin.do("POST", fmt.Sprintf("/api/v1/admin/jobs/%d/cancel", j.ID), "")
	want(t, r, http.StatusOK, "")
	if _, err := e.pool.Exec(context.Background(), "update ops.jobs set lease_until = now() - interval '1 second' where id = $1", j.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.srv.Jobs.Reap(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := e.job(j.ID); got.Status != "cancelled" {
		t.Fatalf("released cancellation: %+v", got)
	}
	if got := e.claim("replacement"); got != nil {
		t.Fatalf("reclaimed cancellation: %+v", got)
	}
}
