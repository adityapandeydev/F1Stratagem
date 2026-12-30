// Package server assembles the API: routes of every package and the middleware every
// request goes through.
package server

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/analysis"
	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
	"github.com/aditya/f1stratagem/api/internal/forecast"
	"github.com/aditya/f1stratagem/api/internal/garage"
	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/live"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/aditya/f1stratagem/api/internal/weekend"
)

// momentSeconds is how long an answer that can change at any time is kept.
const momentSeconds = 20

type Server struct {
	Handler http.Handler
	Auth    *auth.Service
	// Version is the published analysis version; main keeps it current (Watch).
	Version *db.Version
	// Cache holds history responses for the current version.
	Cache *web.Cache
	// Jobs is the queue; main runs its maintenance (Maintain).
	Jobs *jobs.Service
	// Calendar is the official calendar; main keeps it checked (Keep).
	Calendar *calendar.Calendar
	// Weekend is the race weekend's timetable; main keeps it (Keep) where the weekends' jobs are to start by themselves.
	Weekend *weekend.Service
}

// New assembles the API with the default command registry.
func New(cfg config.Config, pool *pgxpool.Pool) (*Server, error) {
	return NewWith(cfg, pool, commands.Default())
}

// NewWith assembles the API with the given command registry (tests use their own).
func NewWith(cfg config.Config, pool *pgxpool.Pool, reg *commands.Registry) (*Server, error) {
	authSvc, err := auth.New(pool, cfg.SessionIdle, cfg.SessionMax)
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	root := http.NewServeMux()
	root.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		web.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	root.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		pending, err := db.Pending(ctx, pool)
		if err != nil || pending > 0 {
			web.JSON(w, http.StatusServiceUnavailable, map[string]any{"status": "not ready", "pending_migrations": pending})
			return
		}
		web.JSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
	// 10 password checks at once per address, then one every 6 seconds.
	authSvc.Routes(mux, web.NewLimiter(6*time.Second, 10))
	// the control panel: one password; 5 attempts at once per address, then one every 10 seconds
	authSvc.ControlRoutes(mux, web.NewLimiter(10*time.Second, 5))

	version := &db.Version{}
	// answers not in memory yet, per address: 300 at once (a page asks for about 20), then 10 a second
	computed := web.NewLimiter(100*time.Millisecond, 300)
	cache := web.NewCache(64<<20, computed)
	published := cache.Wrap(version.Get)
	history.NewStore(pool).Routes(mux, published)
	an := analysis.NewStore(pool)
	an.Routes(mux, published)
	// forecasts and ratings change without the analysis publishing: kept for a moment, and the control panel's
	// reviews empty them at once
	moment := web.NewCache(16<<20, computed).Wrap(func() int64 { return time.Now().Unix()/momentSeconds + an.Reviewed.Load() })
	an.RatingsRoutes(mux, moment)

	garage.New(pool).Routes(mux)

	cal := calendar.New(pool, calendar.DefaultSources())
	cal.Routes(mux)

	jobsSvc := jobs.New(pool, reg)
	jobsSvc.Routes(mux, cfg.RunnerToken)
	// a visitor's driver swaps: 20 at once per address, then one every 5 seconds
	an.SimulationRoutes(mux, jobsSvc, web.NewLimiter(5*time.Second, 20))
	forecast.NewStore(pool).Routes(mux, moment)
	weekends := weekend.New(pool, jobsSvc)
	weekends.Routes(mux, cfg.WeekendJobs)
	live.New(pool).Routes(mux, cfg.RunnerToken)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		web.Fail(w, r, web.Errorf(http.StatusNotFound, "not_found", "no such route"))
	})
	root.Handle("/", authSvc.Load(authSvc.LoadControl(mux)))
	h := web.Chain(root,
		web.WithRequestID,
		web.Recover,
		web.Logging,
		web.SecurityHeaders,
		web.Gzip,
		web.CheckOrigin(cfg.AllowedOrigins),
		web.WithTrustedProxies(cfg.TrustedProxies),
	)
	return &Server{Handler: h, Auth: authSvc, Version: version, Cache: cache, Jobs: jobsSvc, Calendar: cal, Weekend: weekends}, nil
}
