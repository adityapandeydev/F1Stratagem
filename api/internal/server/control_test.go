package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
)

// The control panel: no password set -> 503; wrong password -> 401 and counted; right password -> a control session that
// opens the admin routes (with its CSRF token for changes); a member account does not; logout ends it; a new password
// ends every control session.
func TestControlPanelPassword(t *testing.T) {
	e := newEnv(t)
	b := e.browser()
	want(t, b.do("POST", "/api/v1/control/login", `{"password":"not set yet at all"}`), 503, "no_control_password")
	if err := auth.SetControlPassword(context.Background(), e.pool, "short"); err == nil {
		t.Fatal("a short control password was accepted")
	}
	if err := auth.SetControlPassword(context.Background(), e.pool, "correct horse battery staple"); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", "/api/v1/admin/commands", ""), 401, "not_signed_in")
	want(t, b.do("POST", "/api/v1/control/login", `{"password":"wrong password here"}`), 401, "wrong_password")
	r := b.do("POST", "/api/v1/control/login", `{"password":"correct horse battery staple"}`)
	want(t, r, 200, "")
	if b.control == "" || b.csrf == "" {
		t.Fatal("no control session cookie or CSRF token")
	}
	want(t, b.do("GET", "/api/v1/admin/commands", ""), 200, "")
	want(t, b.do("GET", "/api/v1/control/ratings", ""), 200, "")
	// a change without the CSRF token is refused
	csrf := b.csrf
	b.csrf = ""
	want(t, b.do("POST", "/api/v1/admin/jobs", `{"command":"analysis.standings-check"}`), 403, "bad_csrf")
	b.csrf = csrf
	// a job asked for from the control panel is queued, named as the control panel's
	j := b.do("POST", "/api/v1/admin/jobs", `{"command":"analysis.standings-check"}`)
	if j.status != 201 || j.body["job"].(map[string]any)["requested_by"] != "control" {
		t.Fatalf("job from the control panel: %d %s", j.status, j.raw)
	}
	if me := b.do("GET", "/api/v1/control/me", ""); me.body["signed_in"] != true {
		t.Fatalf("me: %s", me.raw)
	}
	// another browser without the password sees nothing
	want(t, e.browser().do("GET", "/api/v1/control/ratings", ""), 401, "not_signed_in")
	// a new password ends the session
	if err := auth.SetControlPassword(context.Background(), e.pool, "another long password"); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("GET", "/api/v1/admin/commands", ""), 401, "not_signed_in")
	// five wrong passwords block the address (the rate limit or the lock, whichever comes first)
	c := e.browser()
	for i := 0; i < 5; i++ {
		c.do("POST", "/api/v1/control/login", `{"password":"wrong password here"}`)
	}
	if r := c.do("POST", "/api/v1/control/login", `{"password":"another long password"}`); r.status != 429 {
		t.Fatalf("sixth attempt: %d %s", r.status, r.raw)
	}
}

// The idle deadline moves only when someone uses the panel: polling (the session check, the runners, the jobs) and the
// site's own pages leave it; a request marked as use, or one that changes something, moves it; two idle hours end it.
func TestControlIdleIgnoresPolling(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	if err := auth.SetControlPassword(ctx, e.pool, "correct horse battery staple"); err != nil {
		t.Fatal(err)
	}
	b := e.browser()
	want(t, b.do("POST", "/api/v1/control/login", `{"password":"correct horse battery staple"}`), 200, "")
	idle := func(d time.Duration) {
		t.Helper()
		if _, err := e.pool.Exec(ctx, `update app.control_sessions set last_seen_at = now() - make_interval(secs => $1)`, d.Seconds()); err != nil {
			t.Fatal(err)
		}
	}
	since := func() time.Duration {
		t.Helper()
		var s float64
		if err := e.pool.QueryRow(ctx, `select extract(epoch from now() - last_seen_at)::float8 from app.control_sessions`).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return time.Duration(s * float64(time.Second))
	}
	used := func(r *http.Request) { r.Header.Set(auth.ControlActiveHeader, "1") }

	idle(time.Hour)
	for _, path := range []string{"/api/v1/control/me", "/api/v1/admin/runners", "/api/v1/admin/jobs?limit=25", "/api/v1/seasons"} {
		b.do("GET", path, "")
		if since() < 59*time.Minute {
			t.Fatalf("%s kept the idle session alive", path)
		}
	}
	want(t, b.do("GET", "/api/v1/admin/runners", "", used), 200, "")
	if since() > time.Minute {
		t.Fatal("using the panel did not move the idle deadline")
	}
	idle(time.Hour)
	if r := b.do("POST", "/api/v1/admin/jobs", `{"command":"analysis.standings-check"}`); r.status != 201 {
		t.Fatalf("job: %d %s", r.status, r.raw)
	}
	if since() > time.Minute {
		t.Fatal("a change did not move the idle deadline")
	}
	// past the deadline neither polling nor use brings it back
	idle(2*time.Hour + time.Minute)
	want(t, b.do("GET", "/api/v1/admin/runners", "", used), 401, "not_signed_in")
}
