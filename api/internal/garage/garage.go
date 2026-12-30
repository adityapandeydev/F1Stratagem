// Package garage keeps My garage of a signed-in member: one driver, one team and whether the site marks them.
package garage

import (
	"context"
	"errors"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Picks is what a member picked; null: nothing.
type Picks struct {
	Driver      *string `json:"driver"`
	Constructor *string `json:"constructor"`
	Mark        bool    `json:"mark"`
}

// Kept is a member's garage; Saved is false while they never picked anything.
type Kept struct {
	Picks
	Saved bool `json:"saved"`
}

type Service struct{ pool *pgxpool.Pool }

func New(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

var idRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func (s *Service) Routes(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/my-garage", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		sess, _ := auth.FromContext(r.Context())
		out, err := s.read(r.Context(), sess.User.ID)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, out)
	})))
	mux.Handle("PUT /api/v1/my-garage", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		sess, _ := auth.FromContext(r.Context())
		var in Picks
		err := web.Decode(w, r, &in)
		if err == nil {
			err = s.write(r.Context(), sess.User.ID, in)
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, Kept{Picks: in, Saved: true})
	})))
}

func (s *Service) read(ctx context.Context, user int64) (Kept, error) {
	out := Kept{Saved: true}
	err := s.pool.QueryRow(ctx, `select driver_id, constructor_id, mark from app.garages where user_id = $1`, user).
		Scan(&out.Driver, &out.Constructor, &out.Mark)
	if errors.Is(err, pgx.ErrNoRows) {
		return Kept{}, nil
	}
	return out, err
}

func (s *Service) write(ctx context.Context, user int64, p Picks) error {
	for column, id := range map[string]*string{"driver_id": p.Driver, "constructor_id": p.Constructor} {
		if id == nil {
			continue
		}
		known := false
		if idRe.MatchString(*id) {
			if err := s.pool.QueryRow(ctx, `select exists (select 1 from analysis.event_results_current where `+column+` = $1)`, *id).Scan(&known); err != nil {
				return err
			}
		}
		if !known {
			return web.Errorf(http.StatusUnprocessableEntity, "unknown_pick", "there is no such driver or team")
		}
	}
	_, err := s.pool.Exec(ctx, `
		insert into app.garages (user_id, driver_id, constructor_id, mark) values ($1, $2, $3, $4)
		on conflict (user_id) do update set driver_id = excluded.driver_id, constructor_id = excluded.constructor_id,
			mark = excluded.mark, updated_at = now()`, user, p.Driver, p.Constructor, p.Mark)
	return err
}
