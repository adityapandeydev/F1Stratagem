package auth

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// The control panel (/control) has one password and no user name. Its Argon2id hash is stored in app.control_password
// (set from ADMIN_PASSWORD in .env by `manage admin-password`); a correct password starts a control session in its own
// cookie, which every admin route accepts like an admin account's session. Changing the password ends every session.

const (
	ControlCookie = "__Host-control"
	// ControlActiveHeader marks a request sent after someone used the panel (a click, a key, a scroll) since its last one.
	ControlActiveHeader = "X-Control-Active"
	controlMax          = 12 * time.Hour
	controlIdle         = 2 * time.Hour
)

// ControlSession is a signed-in control panel.
type ControlSession struct {
	CSRFToken string
	tokenHash []byte
}

const controlKey ctxKey = 100

// ControlFromContext returns the request's control session, if any.
func ControlFromContext(ctx context.Context) (*ControlSession, bool) {
	s, ok := ctx.Value(controlKey).(*ControlSession)
	return s, ok
}

// SetControlPassword stores the Argon2id hash of the control panel's password and ends every control session.
func SetControlPassword(ctx context.Context, pool *pgxpool.Pool, password string) error {
	if len([]rune(password)) < minPasswordRunes {
		return errors.New("the control password needs at least 12 characters")
	}
	if len(password) > maxPasswordBytes {
		return errors.New("the control password is too long")
	}
	h, err := hashPassword(password, current)
	if err != nil {
		return err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `insert into app.control_password (id, hash) values (1, $1)
		on conflict (id) do update set hash = excluded.hash, updated_at = now()`, h); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from app.control_sessions`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// controlUsed: whether the request shows someone at the control panel: it changes something, or says the panel was used.
// The panel's own polling and the site's pages (the cookie goes with every request) are not use, so they never keep a
// session alive: a request that does not say so leaves the idle deadline where it was.
func controlUsed(r *http.Request) bool {
	return r.Method != http.MethodGet && r.Method != http.MethodHead || r.Header.Get(ControlActiveHeader) == "1"
}

// LoadControl puts a live control session in the request's context; an unknown or expired cookie is cleared. Only use of
// the panel (controlUsed) moves the idle deadline.
func (s *Service) LoadControl(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(ControlCookie)
		if err != nil || c.Value == "" {
			next.ServeHTTP(w, r)
			return
		}
		h := hashToken(c.Value)
		var sess ControlSession
		live := `where token_hash = $1 and expires_at > now() and last_seen_at > now() - make_interval(secs => $2)`
		q := `select csrf_token from app.control_sessions ` + live
		if controlUsed(r) {
			q = `update app.control_sessions set last_seen_at = now() ` + live + ` returning csrf_token`
		}
		err = s.pool.QueryRow(r.Context(), q, h, controlIdle.Seconds()).Scan(&sess.CSRFToken)
		if errors.Is(err, pgx.ErrNoRows) {
			clearControl(w)
			next.ServeHTTP(w, r)
			return
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		sess.tokenHash = h
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), controlKey, &sess)))
	})
}

func clearControl(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: ControlCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
}

// RequireControl answers 401 without a control session and, for requests that change something, 403 unless
// X-CSRF-Token matches the session's token.
func RequireControl(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, ok := ControlFromContext(r.Context())
		if !ok {
			web.Fail(w, r, web.Errorf(http.StatusUnauthorized, "not_signed_in", "enter the control password first"))
			return
		}
		if !controlCSRF(r, sess) {
			web.Fail(w, r, web.Errorf(http.StatusForbidden, "bad_csrf", "missing or wrong "+CSRFHeader+" header"))
			return
		}
		h(w, r)
	})
}

func controlCSRF(r *http.Request, sess *ControlSession) bool {
	return r.Method == http.MethodGet || r.Method == http.MethodHead ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get(CSRFHeader)), []byte(sess.CSRFToken)) == 1
}

// ControlRoutes: sign in with the password, sign out, and whether this browser is signed in.
func (s *Service) ControlRoutes(mux *http.ServeMux, limit *web.Limiter) {
	mux.Handle("POST /api/v1/control/login", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Password string `json:"password"`
		}
		if err := web.DecodeLimit(w, r, &body, 4<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		if ok, _ := limit.Allow(web.ClientIP(r)); !ok {
			web.Fail(w, r, web.Errorf(http.StatusTooManyRequests, "slow_down", "too many attempts: wait a little"))
			return
		}
		csrf, err := s.controlLogin(r.Context(), w, r, body.Password)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, map[string]any{"signed_in": true, "csrf_token": csrf})
	})))
	mux.Handle("POST /api/v1/control/logout", web.NoStore(RequireControl(func(w http.ResponseWriter, r *http.Request) {
		sess, _ := ControlFromContext(r.Context())
		if _, err := s.pool.Exec(r.Context(), `delete from app.control_sessions where token_hash = $1`, sess.tokenHash); err != nil {
			web.Fail(w, r, err)
			return
		}
		clearControl(w)
		w.WriteHeader(http.StatusNoContent)
	})))
	mux.Handle("GET /api/v1/control/me", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if sess, ok := ControlFromContext(r.Context()); ok {
			web.JSON(w, http.StatusOK, map[string]any{"signed_in": true, "csrf_token": sess.CSRFToken})
			return
		}
		web.JSON(w, http.StatusOK, map[string]any{"signed_in": false})
	})))
}

func (s *Service) controlLogin(ctx context.Context, w http.ResponseWriter, r *http.Request, password string) (string, error) {
	ip := web.ClientIP(r)
	var failures int
	if err := s.pool.QueryRow(ctx, `select count(*) from app.control_login_failures where ip = $1 and at > now() - make_interval(secs => $2)`,
		ip, FailureWindow.Seconds()).Scan(&failures); err != nil {
		return "", err
	}
	if failures >= MaxFailures {
		return "", web.Errorf(http.StatusTooManyRequests, "locked", "too many wrong passwords: try again in 15 minutes")
	}
	var stored string
	err := s.pool.QueryRow(ctx, `select hash from app.control_password where id = 1`).Scan(&stored)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", web.Errorf(http.StatusServiceUnavailable, "no_control_password", "the control password is not set: run `manage admin-password`")
	}
	if err != nil {
		return "", err
	}
	var ok bool
	if err := s.withSlot(ctx, func() { ok, _, err = verifyPassword(password, stored) }); err != nil {
		return "", err
	}
	if err != nil {
		return "", err
	}
	if !ok {
		if _, err := s.pool.Exec(ctx, `insert into app.control_login_failures (ip) values ($1)`, ip); err != nil {
			return "", err
		}
		return "", web.Errorf(http.StatusUnauthorized, "wrong_password", "wrong password")
	}
	if c, err := r.Cookie(ControlCookie); err == nil && c.Value != "" {
		if _, err := s.pool.Exec(ctx, `delete from app.control_sessions where token_hash = $1`, hashToken(c.Value)); err != nil {
			return "", err
		}
	}
	token, err := randomToken()
	if err != nil {
		return "", err
	}
	csrf, err := randomToken()
	if err != nil {
		return "", err
	}
	ua := r.UserAgent()
	if len(ua) > 512 {
		ua = strings.ToValidUTF8(ua[:512], "")
	}
	if _, err := s.pool.Exec(ctx, `insert into app.control_sessions (token_hash, csrf_token, expires_at, ip, user_agent)
		values ($1, $2, now() + make_interval(secs => $3), $4, $5)`, hashToken(token), csrf, controlMax.Seconds(), ip, ua); err != nil {
		return "", err
	}
	if _, err := s.pool.Exec(ctx, `delete from app.control_login_failures where ip = $1`, ip); err != nil {
		return "", err
	}
	http.SetCookie(w, &http.Cookie{Name: ControlCookie, Value: token, Path: "/", Expires: time.Now().Add(controlMax), MaxAge: int(controlMax.Seconds()),
		HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
	return csrf, nil
}
