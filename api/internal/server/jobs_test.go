package server

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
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

func (e *jobsEnv) finish(name string, id int64, code int) (int, string) {
	return e.runnerCall(fmt.Sprintf("/internal/runner/jobs/%d/finish", id), map[string]any{"name": name, "exit_code": code})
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
	if status, _ := e.runnerCall(fmt.Sprintf("/internal/runner/jobs/%d/heartbeat", j.ID), map[string]any{"name": "ghost"}); status != 409 {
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
	if !ok || gen.Group != "analysis" || gen.MaxAttempts != 2 {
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
	if !strings.Contains(argv[0], "analysis") || strings.Join(argv[1:], " ") != "generate --kind standings" {
		t.Fatalf("argv %v", argv)
	}
	if strings.Join(gen.Argv("ROOT", nil)[1:], " ") != "generate" {
		t.Fatal("argv without kind")
	}
	if m := gen.Progress.FindStringSubmatch("  computed 340 of 1169"); len(m) != 3 || m[1] != "340" || m[2] != "1169" {
		t.Fatalf("progress %v", m)
	}
	if gen.DedupeKey(map[string]string{"kind": "standings"}) == gen.DedupeKey(nil) {
		t.Fatal("dedupe keys collide")
	}
	if names := reg.Names(); len(names) != 2 || names[0] != "analysis.generate" || names[1] != "analysis.standings-check" {
		t.Fatalf("commands %v (only the analysis service's are registered)", names)
	}
}
