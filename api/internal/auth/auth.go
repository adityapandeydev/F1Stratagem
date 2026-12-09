// Package auth: accounts, passwords and login sessions.
//
// Security rules (docs/backend/design.md §12):
//   - passwords are stored only as Argon2id hashes;
//   - a session is a random 256-bit token in an HttpOnly, Secure, SameSite=Lax cookie
//     with the __Host- prefix; the database stores only its SHA-256;
//   - every request that changes something needs an allowed Origin (web.CheckOrigin)
//     and, when signed in, the session's CSRF token in the X-CSRF-Token header;
//   - a session ends after 30 days unused and after 90 days in any case; logging in
//     replaces any earlier session of the browser; a password change ends every session;
//   - login failures are limited per address and per IP, with the same answer whether
//     the address has an account or not;
//   - the signed-in user always comes from the session, never from the request.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/web"
)

const (
	CookieName = "__Host-session"
	CSRFHeader = "X-CSRF-Token"
	// MaxFailures failed logins for one address within FailureWindow block further
	// attempts on it until the window has passed.
	MaxFailures   = 5
	FailureWindow = 15 * time.Minute
	// touchEvery limits how often a session's last use is written.
	touchEvery = time.Hour
)

type User struct {
	ID            int64     `json:"id"`
	Email         string    `json:"email"`
	DisplayName   string    `json:"display_name"`
	Role          string    `json:"role"`
	EmailVerified bool      `json:"email_verified"`
	CreatedAt     time.Time `json:"created_at"`
}

// Session is the signed-in state of a request.
type Session struct {
	User      User
	CSRFToken string
	tokenHash []byte
}

type Service struct {
	pool      *pgxpool.Pool
	idle, max time.Duration
	// hashSlots bounds concurrent Argon2id work (64 MiB each).
	hashSlots chan struct{}
	// dummyHash is checked for unknown addresses, so a login takes as long whether the
	// address has an account or not.
	dummyHash string
}

func New(pool *pgxpool.Pool, idle, max time.Duration) (*Service, error) {
	dummy, err := hashPassword("not a real password, only for timing", current)
	if err != nil {
		return nil, err
	}
	return &Service{pool: pool, idle: idle, max: max, hashSlots: make(chan struct{}, 4), dummyHash: dummy}, nil
}

func (s *Service) withSlot(ctx context.Context, f func()) error {
	select {
	case s.hashSlots <- struct{}{}:
		defer func() { <-s.hashSlots }()
		f()
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ---- sessions ----------------------------------------------------------------------

type ctxKey int

const sessionKey ctxKey = iota

// FromContext returns the request's session, if signed in.
func FromContext(ctx context.Context) (*Session, bool) {
	s, ok := ctx.Value(sessionKey).(*Session)
	return s, ok
}

func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Load reads the session cookie and, when it names a live session, puts the session in
// the request's context. An unknown or expired cookie is cleared.
func (s *Service) Load(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(CookieName)
		if err != nil || c.Value == "" {
			next.ServeHTTP(w, r)
			return
		}
		sess, err := s.lookup(r.Context(), c.Value)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		if sess == nil {
			clearCookie(w)
			next.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), sessionKey, sess)))
	})
}

func (s *Service) lookup(ctx context.Context, token string) (*Session, error) {
	h := hashToken(token)
	var sess Session
	var lastSeen time.Time
	err := s.pool.QueryRow(ctx, `
		select u.id, u.email, u.display_name, u.role, u.email_verified_at is not null, u.created_at,
		       s.csrf_token, s.last_seen_at
		from app.sessions s join app.users u on u.id = s.user_id
		where s.token_hash = $1 and s.expires_at > now()
		  and s.last_seen_at > now() - make_interval(secs => $2) and u.disabled_at is null`,
		h, s.idle.Seconds()).Scan(&sess.User.ID, &sess.User.Email, &sess.User.DisplayName, &sess.User.Role,
		&sess.User.EmailVerified, &sess.User.CreatedAt, &sess.CSRFToken, &lastSeen)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	sess.tokenHash = h
	if time.Since(lastSeen) >= min(touchEvery, s.idle/4) {
		if _, err := s.pool.Exec(ctx, `update app.sessions set last_seen_at = now() where token_hash = $1`, h); err != nil {
			slog.Warn("touch session", "err", err)
		}
	}
	return &sess, nil
}

// start creates a session and prepares its cookie for use after commit. Any session the browser
// already had is ended first.
func (s *Service) start(ctx context.Context, r *http.Request, q interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}, userID int64) (string, *http.Cookie, error) {
	if c, err := r.Cookie(CookieName); err == nil && c.Value != "" {
		if _, err := q.Exec(ctx, `delete from app.sessions where token_hash = $1`, hashToken(c.Value)); err != nil {
			return "", nil, err
		}
	}
	token, err := randomToken()
	if err != nil {
		return "", nil, err
	}
	csrf, err := randomToken()
	if err != nil {
		return "", nil, err
	}
	ua := r.UserAgent()
	if len(ua) > 512 {
		ua = strings.ToValidUTF8(ua[:512], "")
	}
	if _, err := q.Exec(ctx, `
		insert into app.sessions (token_hash, user_id, csrf_token, expires_at, ip, user_agent)
		values ($1, $2, $3, now() + make_interval(secs => $4), $5, $6)`,
		hashToken(token), userID, csrf, s.max.Seconds(), web.ClientIP(r), ua); err != nil {
		return "", nil, err
	}
	return csrf, &http.Cookie{
		Name:     CookieName,
		Value:    token,
		Path:     "/",
		Expires:  time.Now().Add(s.max),
		MaxAge:   int(s.max.Seconds()),
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	}, nil
}

func clearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: CookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode})
}

// RequireUser answers 401 without a session and, for requests that change something,
// 403 unless X-CSRF-Token matches the session's token.
func RequireUser(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, ok := FromContext(r.Context())
		if !ok {
			web.Fail(w, r, web.Errorf(http.StatusUnauthorized, "not_signed_in", "sign in first"))
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead &&
			subtle.ConstantTimeCompare([]byte(r.Header.Get(CSRFHeader)), []byte(sess.CSRFToken)) != 1 {
			web.Fail(w, r, web.Errorf(http.StatusForbidden, "bad_csrf", "missing or wrong "+CSRFHeader+" header"))
			return
		}
		h(w, r)
	})
}

// RequireAdmin admits a control panel session (the control password) or an account with the admin role; requests that
// change something need the session's X-CSRF-Token.
func RequireAdmin(h http.HandlerFunc) http.Handler {
	user := RequireUser(func(w http.ResponseWriter, r *http.Request) {
		if sess, _ := FromContext(r.Context()); sess.User.Role != "admin" {
			web.Fail(w, r, web.Errorf(http.StatusForbidden, "not_admin", "this needs an admin account"))
			return
		}
		h(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := ControlFromContext(r.Context()); ok {
			RequireControl(h).ServeHTTP(w, r)
			return
		}
		user.ServeHTTP(w, r)
	})
}

// SetRole gives the account with this email address a role (member or admin). Used by
// the manage command; there is no route for it.
func SetRole(ctx context.Context, pool *pgxpool.Pool, email, role string) error {
	if role != "member" && role != "admin" {
		return errors.New("role must be member or admin")
	}
	tag, err := pool.Exec(ctx, `update app.users set role = $2, updated_at = now() where email_normalized = $1`,
		normalizeEmail(email), role)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("no account with that email address")
	}
	return nil
}

// Cleanup deletes ended sessions and old login failures; run periodically.
func (s *Service) Cleanup(ctx context.Context) error {
	if _, err := s.pool.Exec(ctx, `
		delete from app.sessions where expires_at <= now() or last_seen_at <= now() - make_interval(secs => $1)`,
		s.idle.Seconds()); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `delete from app.login_failures where at < now() - interval '1 day'`)
	return err
}

// ---- input rules -------------------------------------------------------------------

func normalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func checkEmail(email string) error {
	e := strings.TrimSpace(email)
	if len(e) > 254 || strings.ContainsAny(e, " \t\r\n<>") {
		return errors.New("enter a valid email address")
	}
	addr, err := mail.ParseAddress(e)
	if err != nil || addr.Address != e || !strings.Contains(e, "@") {
		return errors.New("enter a valid email address")
	}
	return nil
}

func checkDisplayName(name string) error {
	n := strings.TrimSpace(name)
	if c := utf8.RuneCountInString(n); c < 2 || c > 40 {
		return errors.New("the name must have 2 to 40 characters")
	}
	for _, r := range n {
		if unicode.IsControl(r) {
			return errors.New("the name contains invalid characters")
		}
	}
	return nil
}

func invalid(field string, err error) error {
	return &web.Error{Status: http.StatusUnprocessableEntity, Code: "invalid_" + field, Message: err.Error()}
}
