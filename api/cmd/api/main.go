// Command api serves the F1Stratagem HTTP API.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/server"
)

func main() {
	if err := run(); err != nil {
		slog.Error("api stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if err := sealed.Load(); err != nil {
		return err
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel})))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.OpenServing(ctx, cfg.DatabaseURL, 25*time.Second)
	if err != nil {
		return err
	}
	defer pool.Close()
	if n, err := db.Pending(ctx, pool); err != nil || n > 0 {
		return errors.New("the database is not migrated: run `go run ./cmd/migrate` first")
	}
	srv, err := server.New(cfg, pool)
	if err != nil {
		return err
	}
	if err := srv.Version.Load(ctx, pool); err != nil {
		return fmt.Errorf("read the analysis version (is the analysis schema migrated?): %w", err)
	}
	var workers sync.WaitGroup
	defer func() { stop(); workers.Wait() }()
	workers.Go(func() { srv.Version.Watch(ctx, pool) })
	workers.Go(func() {
		srv.Jobs.Maintain(ctx, func(format string, args ...any) { slog.Warn(fmt.Sprintf(format, args...)) })
	})
	workers.Go(func() { srv.Calendar.Keep(ctx) })
	if cfg.WeekendJobs {
		workers.Go(func() {
			srv.Weekend.Keep(ctx, func(format string, args ...any) { slog.Info(fmt.Sprintf(format, args...)) })
		})
	}
	workers.Go(func() {
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			if err := srv.Auth.Cleanup(ctx); err != nil && ctx.Err() == nil {
				slog.Warn("session cleanup", "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	})

	hs := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", cfg.Addr)
		errc <- hs.ListenAndServe()
	}()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return hs.Shutdown(shutdown)
}
