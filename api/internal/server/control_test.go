package server

import (
	"context"
	"testing"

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
