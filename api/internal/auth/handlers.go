package auth

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Routes registers the account routes. limiter bounds requests per client address on
// the routes that check passwords.
func (s *Service) Routes(mux *http.ServeMux, limiter *web.Limiter) {
	guarded := func(h http.HandlerFunc) http.Handler { return web.NoStore(limiter.Limit(h)) }
	mux.Handle("POST /api/v1/auth/register", guarded(s.register))
	mux.Handle("POST /api/v1/auth/login", guarded(s.login))
	mux.Handle("POST /api/v1/auth/password", web.NoStore(limiter.Limit(RequireUser(s.changePassword))))
	mux.Handle("POST /api/v1/auth/logout", web.NoStore(RequireUser(s.logout)))
	mux.Handle("POST /api/v1/auth/logout-all", web.NoStore(RequireUser(s.logoutAll)))
	mux.Handle("GET /api/v1/auth/me", web.NoStore(RequireUser(s.me)))
}

// signedIn is the body of every answer that signs a user in, and of /me.
type signedIn struct {
	User      User   `json:"user"`
	CSRFToken string `json:"csrf_token"`
}

func (s *Service) register(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"display_name"`
	}
	if err := web.Decode(w, r, &in); err != nil {
		web.Fail(w, r, err)
		return
	}
	if err := checkEmail(in.Email); err != nil {
		web.Fail(w, r, invalid("email", err))
		return
	}
	if err := checkDisplayName(in.DisplayName); err != nil {
		web.Fail(w, r, invalid("display_name", err))
		return
	}
	if err := checkPassword(in.Password, in.Email, in.DisplayName); err != nil {
		web.Fail(w, r, invalid("password", err))
		return
	}
	var hash string
	var herr error
	if err := s.withSlot(r.Context(), func() { hash, herr = hashPassword(in.Password, current) }); err != nil || herr != nil {
		web.Fail(w, r, errors.Join(err, herr))
		return
	}
	ctx := r.Context()
	var out signedIn
	var cookie *http.Cookie
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			insert into app.users (email, email_normalized, display_name, password_hash)
			values ($1, $2, $3, $4)
			returning id, email, display_name, role, email_verified_at is not null, created_at`,
			strings.TrimSpace(in.Email), normalizeEmail(in.Email), strings.TrimSpace(in.DisplayName), hash).
			Scan(&out.User.ID, &out.User.Email, &out.User.DisplayName, &out.User.Role, &out.User.EmailVerified, &out.User.CreatedAt)
		if err != nil {
			return err
		}
		out.CSRFToken, cookie, err = s.start(ctx, r, tx, out.User.ID)
		return err
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		web.Fail(w, r, web.Errorf(http.StatusConflict, "email_taken", "an account with this email address already exists"))
		return
	}
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	http.SetCookie(w, cookie)
	web.JSON(w, http.StatusCreated, out)
}

var errCredentials = web.Errorf(http.StatusUnauthorized, "invalid_credentials", "wrong email address or password")

func tooManyAttempts(w http.ResponseWriter) *web.Error {
	w.Header().Set("Retry-After", "900")
	return web.Errorf(http.StatusTooManyRequests, "too_many_attempts", "too many failed attempts for this account, try again later")
}

// checkCredentials verifies the password of the account with this address and records a
// failure when it is wrong. The answer and its timing are the same whether or not the
// address has an account.
func (s *Service) checkCredentials(w http.ResponseWriter, r *http.Request, email, password string) (int64, error) {
	ctx := r.Context()
	norm := normalizeEmail(email)
	var failures int
	if err := s.pool.QueryRow(ctx, `
		select count(*) from app.login_failures
		where email_normalized = $1 and at > now() - make_interval(secs => $2)`,
		norm, FailureWindow.Seconds()).Scan(&failures); err != nil {
		return 0, err
	}
	if failures >= MaxFailures {
		return 0, tooManyAttempts(w)
	}
	var id int64
	stored := s.dummyHash
	err := s.pool.QueryRow(ctx, `
		select id, password_hash from app.users where email_normalized = $1 and disabled_at is null`, norm).Scan(&id, &stored)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	known := err == nil
	var ok, outdated bool
	var verr error
	if err := s.withSlot(ctx, func() { ok, outdated, verr = verifyPassword(password, stored) }); err != nil {
		return 0, err
	}
	if verr != nil {
		return 0, verr
	}
	if !known || !ok {
		if _, err := s.pool.Exec(ctx, `insert into app.login_failures (email_normalized, ip) values ($1, $2)`, norm, web.ClientIP(r)); err != nil {
			return 0, err
		}
		return 0, errCredentials
	}
	if _, err := s.pool.Exec(ctx, `delete from app.login_failures where email_normalized = $1`, norm); err != nil {
		return 0, err
	}
	if outdated {
		s.rehash(ctx, id, password, stored)
	}
	return id, nil
}

// rehash stores the password with the current cost after a login with an older hash.
func (s *Service) rehash(ctx context.Context, id int64, password, stored string) {
	var hash string
	var herr error
	if err := s.withSlot(ctx, func() { hash, herr = hashPassword(password, current) }); err != nil || herr != nil {
		return
	}
	s.pool.Exec(ctx, `update app.users set password_hash = $2, updated_at = now() where id = $1 and password_hash = $3`, id, hash, stored)
}

func (s *Service) user(ctx context.Context, id int64) (User, error) {
	var u User
	err := s.pool.QueryRow(ctx, `
		select id, email, display_name, role, email_verified_at is not null, created_at from app.users where id = $1`, id).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.EmailVerified, &u.CreatedAt)
	return u, err
}

func (s *Service) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := web.Decode(w, r, &in); err != nil {
		web.Fail(w, r, err)
		return
	}
	if in.Email == "" || in.Password == "" || len(in.Password) > maxPasswordBytes || len(in.Email) > 254 {
		web.Fail(w, r, errCredentials)
		return
	}
	id, err := s.checkCredentials(w, r, in.Email, in.Password)
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	var out signedIn
	var cookie *http.Cookie
	if out.User, err = s.user(r.Context(), id); err != nil {
		web.Fail(w, r, err)
		return
	}
	if err = pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		var e error
		out.CSRFToken, cookie, e = s.start(r.Context(), r, tx, id)
		return e
	}); err != nil {
		web.Fail(w, r, err)
		return
	}
	http.SetCookie(w, cookie)
	web.JSON(w, http.StatusOK, out)
}

func (s *Service) logout(w http.ResponseWriter, r *http.Request) {
	sess, _ := FromContext(r.Context())
	if _, err := s.pool.Exec(r.Context(), `delete from app.sessions where token_hash = $1`, sess.tokenHash); err != nil {
		web.Fail(w, r, err)
		return
	}
	clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) logoutAll(w http.ResponseWriter, r *http.Request) {
	sess, _ := FromContext(r.Context())
	if _, err := s.pool.Exec(r.Context(), `delete from app.sessions where user_id = $1`, sess.User.ID); err != nil {
		web.Fail(w, r, err)
		return
	}
	clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) me(w http.ResponseWriter, r *http.Request) {
	sess, _ := FromContext(r.Context())
	web.JSON(w, http.StatusOK, signedIn{User: sess.User, CSRFToken: sess.CSRFToken})
}

// changePassword needs the current password; it ends every session of the account and
// starts a new one for this browser.
func (s *Service) changePassword(w http.ResponseWriter, r *http.Request) {
	sess, _ := FromContext(r.Context())
	var in struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := web.Decode(w, r, &in); err != nil {
		web.Fail(w, r, err)
		return
	}
	if len(in.CurrentPassword) > maxPasswordBytes {
		web.Fail(w, r, errCredentials)
		return
	}
	var stored string
	if err := s.pool.QueryRow(r.Context(), "select password_hash from app.users where id = $1 and disabled_at is null", sess.User.ID).Scan(&stored); err != nil {
		web.Fail(w, r, err)
		return
	}
	var verified bool
	var verifyErr error
	if err := s.withSlot(r.Context(), func() { verified, _, verifyErr = verifyPassword(in.CurrentPassword, stored) }); err != nil || verifyErr != nil {
		web.Fail(w, r, errors.Join(err, verifyErr))
		return
	}
	if !verified {
		web.Fail(w, r, errCredentials)
		return
	}
	if err := checkPassword(in.NewPassword, sess.User.Email, sess.User.DisplayName); err != nil {
		web.Fail(w, r, invalid("password", err))
		return
	}
	var hash string
	var herr error
	if err := s.withSlot(r.Context(), func() { hash, herr = hashPassword(in.NewPassword, current) }); err != nil || herr != nil {
		web.Fail(w, r, errors.Join(err, herr))
		return
	}
	ctx := r.Context()
	out := signedIn{User: sess.User}
	var cookie *http.Cookie
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			update app.users set password_hash = $2, password_changed_at = now(), updated_at = now() where id = $1 and password_hash = $3`,
			sess.User.ID, hash, stored)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return errCredentials
		}
		if _, err := tx.Exec(ctx, `delete from app.sessions where user_id = $1`, sess.User.ID); err != nil {
			return err
		}
		out.CSRFToken, cookie, err = s.start(ctx, r, tx, sess.User.ID)
		return err
	})
	if err != nil {
		web.Fail(w, r, err)
		return
	}
	http.SetCookie(w, cookie)
	web.JSON(w, http.StatusOK, out)
}
