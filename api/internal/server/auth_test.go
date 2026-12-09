package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/testdb"
)

const origin = "http://localhost:5173"

type env struct {
	t    *testing.T
	pool *pgxpool.Pool
	h    http.Handler
	srv  *Server
}

func newEnv(t *testing.T) *env {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	cfg := config.Config{AllowedOrigins: []string{origin}, SessionIdle: 30 * 24 * time.Hour, SessionMax: 90 * 24 * time.Hour}
	srv, err := New(cfg, pool)
	if err != nil {
		t.Fatal(err)
	}
	return &env{t: t, pool: pool, h: srv.Handler, srv: srv}
}

var ipCounter atomic.Int64

// browser is one client: its own address, session cookie and CSRF token.
type browser struct {
	e     *env
	ip      string
	token   string
	csrf    string
	control string
}

func (e *env) browser() *browser {
	return &browser{e: e, ip: fmt.Sprintf("10.0.%d.%d:5000", ipCounter.Add(1)/250, ipCounter.Load()%250)}
}

type resp struct {
	status int
	body   map[string]any
	raw    string
	header http.Header
}

func (r resp) code() string {
	if e, ok := r.body["error"].(map[string]any); ok {
		return e["code"].(string)
	}
	return ""
}

// do sends a request like the site would: allowed Origin, session cookie, CSRF header.
func (b *browser) do(method, path, body string, opts ...func(*http.Request)) resp {
	b.e.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rd)
	req.RemoteAddr = b.ip
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet {
		req.Header.Set("Origin", origin)
	}
	if b.token != "" {
		req.AddCookie(&http.Cookie{Name: auth.CookieName, Value: b.token})
	}
	if b.control != "" {
		req.AddCookie(&http.Cookie{Name: auth.ControlCookie, Value: b.control})
	}
	if b.csrf != "" {
		req.Header.Set(auth.CSRFHeader, b.csrf)
	}
	for _, o := range opts {
		o(req)
	}
	rec := httptest.NewRecorder()
	b.e.h.ServeHTTP(rec, req)
	out := resp{status: rec.Code, raw: rec.Body.String(), header: rec.Header()}
	json.Unmarshal(rec.Body.Bytes(), &out.body)
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.CookieName {
			b.token = c.Value
			if c.MaxAge < 0 {
				b.token = ""
			}
		}
		if c.Name == auth.ControlCookie {
			b.control = c.Value
			if c.MaxAge < 0 {
				b.control = ""
			}
		}
	}
	if tok, ok := out.body["csrf_token"].(string); ok {
		b.csrf = tok
	}
	return out
}

func (b *browser) register(email, password, name string) resp {
	return b.do("POST", "/api/v1/auth/register", fmt.Sprintf(`{"email":%q,"password":%q,"display_name":%q}`, email, password, name))
}

func (b *browser) login(email, password string) resp {
	return b.do("POST", "/api/v1/auth/login", fmt.Sprintf(`{"email":%q,"password":%q}`, email, password))
}

func (b *browser) me() resp { return b.do("GET", "/api/v1/auth/me", "") }

func want(t *testing.T, r resp, status int, code string) {
	t.Helper()
	if r.status != status || r.code() != code {
		t.Fatalf("got %d %q, want %d %q; body %s", r.status, r.code(), status, code, r.raw)
	}
}

func userEmail(r resp) string { return r.body["user"].(map[string]any)["email"].(string) }

const pwA, pwB = "monza temple of speed", "spa eau rouge raidillon"

func TestRegisterSetsASecureSessionCookie(t *testing.T) {
	e := newEnv(t)
	b := e.browser()
	req := httptest.NewRequest("POST", "/api/v1/auth/register", strings.NewReader(`{"email":"Ana@Example.com","password":"`+pwA+`","display_name":"Ana"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin)
	req.RemoteAddr = b.ip
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("register: %d %s", rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("cookies: %v", cookies)
	}
	c := cookies[0]
	if c.Name != "__Host-session" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" || len(c.Value) < 43 {
		t.Fatalf("cookie flags: %+v", c)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control %q", cc)
	}
	var body map[string]any
	json.Unmarshal(rec.Body.Bytes(), &body)
	if _, leaked := body["user"].(map[string]any)["password_hash"]; leaked || strings.Contains(rec.Body.String(), pwA) {
		t.Fatal("response leaks the password or its hash")
	}

	// The database holds neither the password nor the session token.
	var hash string
	var stored []byte
	e.pool.QueryRow(context.Background(), `select password_hash from app.users`).Scan(&hash)
	e.pool.QueryRow(context.Background(), `select token_hash from app.sessions`).Scan(&stored)
	if strings.Contains(hash, pwA) || !strings.HasPrefix(hash, "$argon2id$") {
		t.Fatalf("stored password: %q", hash)
	}
	sum := sha256.Sum256([]byte(c.Value))
	if string(stored) != string(sum[:]) || strings.Contains(string(stored), c.Value) {
		t.Fatal("session token not stored as its SHA-256")
	}

	b.token = c.Value
	b.csrf = body["csrf_token"].(string)
	if r := b.me(); r.status != 200 || userEmail(r) != "Ana@Example.com" {
		t.Fatalf("me: %d %s", r.status, r.raw)
	}
}

func TestOneAccountPerAddressWhateverTheCase(t *testing.T) {
	e := newEnv(t)
	want(t, e.browser().register("ana@example.com", pwA, "Ana"), 201, "")
	want(t, e.browser().register(" ANA@example.COM ", pwB, "Other"), 409, "email_taken")
}

func TestRegistrationValidation(t *testing.T) {
	e := newEnv(t)
	b := e.browser()
	want(t, b.register("  spauser@example.com", "spauser racing pass", "Ana"), 422, "invalid_password")
	want(t, b.register("not-an-email", pwA, "Ana"), 422, "invalid_email")
	want(t, b.register("ana@example.com", "short", "Ana"), 422, "invalid_password")
	want(t, b.register("ana@example.com", pwA, "A"), 422, "invalid_display_name")
	want(t, b.do("POST", "/api/v1/auth/register", `{"email":"a@example.com","password":"`+pwA+`","display_name":"Ana","role":"admin"}`), 400, "bad_json")
	want(t, b.do("POST", "/api/v1/auth/register", `{"email":"a@example.com"} {}`), 400, "bad_json")
	want(t, b.do("POST", "/api/v1/auth/register", `x`, func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") }), 415, "unsupported_media_type")
	var n int
	e.pool.QueryRow(context.Background(), `select count(*) from app.users`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d users created by invalid requests", n)
	}
}

func TestUsersOnlyEverSeeTheirOwnAccount(t *testing.T) {
	e := newEnv(t)
	a, b := e.browser(), e.browser()
	want(t, a.register("ana@example.com", pwA, "Ana"), 201, "")
	want(t, b.register("ben@example.com", pwB, "Ben"), 201, "")
	if userEmail(a.me()) != "ana@example.com" || userEmail(b.me()) != "ben@example.com" {
		t.Fatal("me answers for the wrong user")
	}
	// Ana's password does not open Ben's account, and the reverse.
	want(t, e.browser().login("ben@example.com", pwA), 401, "invalid_credentials")
	want(t, e.browser().login("ana@example.com", pwB), 401, "invalid_credentials")

	// A guessed or altered cookie is no session.
	forged := e.browser()
	forged.token = a.token[:len(a.token)-1] + "A"
	if forged.token == a.token {
		forged.token = a.token[:len(a.token)-1] + "B"
	}
	want(t, forged.me(), 401, "not_signed_in")

	// Ana's CSRF token does not work with Ben's session.
	stolen := *b
	stolen.csrf = a.csrf
	want(t, stolen.do("POST", "/api/v1/auth/logout", ""), 403, "bad_csrf")

	// Ana logging out (even of every device) leaves Ben signed in.
	want(t, a.do("POST", "/api/v1/auth/logout-all", ""), 204, "")
	want(t, a.me(), 401, "not_signed_in")
	if userEmail(b.me()) != "ben@example.com" {
		t.Fatal("Ben was signed out by Ana")
	}
}

func TestLoginAnswersTheSameForUnknownAddresses(t *testing.T) {
	e := newEnv(t)
	want(t, e.browser().register("ana@example.com", pwA, "Ana"), 201, "")
	wrong := e.browser().login("ana@example.com", pwB)
	unknown := e.browser().login("nobody@example.com", pwB)
	want(t, wrong, 401, "invalid_credentials")
	want(t, unknown, 401, "invalid_credentials")
	if wrong.raw != unknown.raw {
		t.Fatalf("answers differ:\n%s\n%s", wrong.raw, unknown.raw)
	}
	b := e.browser()
	if r := b.login(" ANA@EXAMPLE.COM", pwA); r.status != 200 || userEmail(r) != "ana@example.com" {
		t.Fatalf("login: %d %s", r.status, r.raw)
	}
	if userEmail(b.me()) != "ana@example.com" {
		t.Fatal("not signed in after login")
	}
}

func TestPasswordGuessingLocksTheAddress(t *testing.T) {
	e := newEnv(t)
	want(t, e.browser().register("ana@example.com", pwA, "Ana"), 201, "")
	for i := 0; i < auth.MaxFailures; i++ {
		want(t, e.browser().login("ana@example.com", fmt.Sprintf("guess number %d!", i)), 401, "invalid_credentials")
	}
	// Even the right password is refused while locked, from any address.
	r := e.browser().login("ana@example.com", pwA)
	want(t, r, 429, "too_many_attempts")
	if r.header.Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
	// Unknown addresses lock the same way (no hint that they don't exist).
	for i := 0; i < auth.MaxFailures; i++ {
		e.browser().login("nobody@example.com", pwB)
	}
	want(t, e.browser().login("nobody@example.com", pwB), 429, "too_many_attempts")
	// After the window the right password works and clears the failures.
	e.pool.Exec(context.Background(), `update app.login_failures set at = at - interval '1 hour'`)
	want(t, e.browser().login("ana@example.com", pwA), 200, "")
	var n int
	e.pool.QueryRow(context.Background(), `select count(*) from app.login_failures where email_normalized = 'ana@example.com'`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d failures left after a good login", n)
	}
}

func TestPerAddressRateLimit(t *testing.T) {
	e := newEnv(t)
	b := e.browser()
	var limited bool
	for i := 0; i < 15; i++ {
		r := b.login(fmt.Sprintf("user%d@example.com", i), pwA)
		if r.status == 429 {
			want(t, r, 429, "rate_limited")
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("15 quick logins from one address were never limited")
	}
}

func TestRequestsFromOtherSitesAreRefused(t *testing.T) {
	e := newEnv(t)
	a := e.browser()
	want(t, a.register("ana@example.com", pwA, "Ana"), 201, "")
	evil := func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") }
	none := func(r *http.Request) { r.Header.Del("Origin") }
	want(t, a.do("POST", "/api/v1/auth/logout", "", evil), 403, "bad_origin")
	want(t, a.do("POST", "/api/v1/auth/logout", "", none), 403, "bad_origin")
	want(t, e.browser().do("POST", "/api/v1/auth/login", `{"email":"ana@example.com","password":"`+pwA+`"}`, evil), 403, "bad_origin")
	// Right origin but no CSRF token: refused too.
	noToken := *a
	noToken.csrf = ""
	want(t, noToken.do("POST", "/api/v1/auth/logout", ""), 403, "bad_csrf")
	want(t, a.me(), 200, "")
}

func TestLoginReplacesTheBrowsersEarlierSession(t *testing.T) {
	e := newEnv(t)
	a := e.browser()
	want(t, a.register("ana@example.com", pwA, "Ana"), 201, "")
	old := *a
	want(t, a.login("ana@example.com", pwA), 200, "")
	if a.token == old.token || a.csrf == old.csrf {
		t.Fatal("login kept the old token")
	}
	want(t, old.me(), 401, "not_signed_in")
	want(t, a.me(), 200, "")
}

func TestSessionsEnd(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	idle, max := e.browser(), e.browser()
	want(t, idle.register("ana@example.com", pwA, "Ana"), 201, "")
	want(t, max.login("ana@example.com", pwA), 200, "")
	sum := func(tok string) []byte { s := sha256.Sum256([]byte(tok)); return s[:] }
	e.pool.Exec(ctx, `update app.sessions set last_seen_at = now() - interval '31 days' where token_hash = $1`, sum(idle.token))
	e.pool.Exec(ctx, `update app.sessions set expires_at = now() - interval '1 second' where token_hash = $1`, sum(max.token))
	r := idle.me()
	want(t, r, 401, "not_signed_in")
	if idle.token != "" {
		t.Fatal("ended session's cookie not cleared")
	}
	want(t, max.me(), 401, "not_signed_in")

	// A disabled account's sessions stop working at once.
	c := e.browser()
	want(t, c.login("ana@example.com", pwA), 200, "")
	e.pool.Exec(ctx, `update app.users set disabled_at = now()`)
	want(t, c.me(), 401, "not_signed_in")
	want(t, e.browser().login("ana@example.com", pwA), 401, "invalid_credentials")
}

func TestChangingThePasswordEndsEverySession(t *testing.T) {
	e := newEnv(t)
	a, other := e.browser(), e.browser()
	want(t, a.register("ana@example.com", pwA, "Ana"), 201, "")
	want(t, other.login("ana@example.com", pwA), 200, "")
	change := func(cur, next string) resp {
		return a.do("POST", "/api/v1/auth/password", fmt.Sprintf(`{"current_password":%q,"new_password":%q}`, cur, next))
	}
	want(t, change(pwB, "a brand new password"), 401, "invalid_credentials")
	want(t, change(pwA, "short"), 422, "invalid_password")
	want(t, change(pwA, "a brand new password"), 200, "")
	want(t, other.me(), 401, "not_signed_in")
	want(t, a.me(), 200, "")
	want(t, e.browser().login("ana@example.com", pwA), 401, "invalid_credentials")
	want(t, e.browser().login("ana@example.com", "a brand new password"), 200, "")
}

func TestSignedOutRequestsAndUnknownRoutes(t *testing.T) {
	e := newEnv(t)
	b := e.browser()
	want(t, b.me(), 401, "not_signed_in")
	want(t, b.do("POST", "/api/v1/auth/logout", ""), 401, "not_signed_in")
	want(t, b.do("GET", "/api/v1/nothing-here", ""), 404, "not_found")
	if r := b.do("GET", "/healthz", ""); r.status != 200 {
		t.Fatalf("healthz %d", r.status)
	}
	if r := b.do("GET", "/readyz", ""); r.status != 200 {
		t.Fatalf("readyz %d %s", r.status, r.raw)
	}
	if r := b.do("GET", "/healthz", ""); r.header.Get("X-Content-Type-Options") != "nosniff" || r.header.Get("X-Request-Id") == "" {
		t.Fatalf("headers %v", r.header)
	}
}
