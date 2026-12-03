package db

import (
	"context"
	"errors"
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// AnalysisChannel is the notification the analysis service sends when it publishes.
const AnalysisChannel = "analysis_published"

// Version is the version of the published analysis outputs: the id of the latest
// succeeded analysis job. Every publish is a succeeded job, so the version changes
// whenever what the API serves from schema analysis may have changed.
type Version struct{ v atomic.Int64 }

func (v *Version) Get() int64 { return v.v.Load() }

// Load reads the version from the database.
func (v *Version) Load(ctx context.Context, pool *pgxpool.Pool) error {
	var n int64
	if err := pool.QueryRow(ctx, `select coalesce(max(id), 0) from analysis.jobs where status = 'succeeded'`).Scan(&n); err != nil {
		return err
	}
	if old := v.v.Swap(n); old != n {
		slog.Info("analysis version", "from", old, "to", n)
	}
	return nil
}

// Watch keeps the version current until ctx ends: it listens for the analysis
// service's publish notification and also re-reads the version every minute, so a
// missed notification (listener reconnecting) delays an update by a minute at most.
func (v *Version) Watch(ctx context.Context, pool *pgxpool.Pool) {
	for ctx.Err() == nil {
		err := v.listen(ctx, pool)
		if ctx.Err() != nil {
			return
		}
		slog.Warn("analysis listener stopped, retrying", "err", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}

func (v *Version) listen(ctx context.Context, pool *pgxpool.Pool) error {
	pc, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	// a listening connection is taken out of the pool for good and closed here
	conn := pc.Hijack()
	defer conn.Close(context.Background())
	if _, err := conn.Exec(ctx, "listen "+AnalysisChannel); err != nil {
		return err
	}
	if err := v.Load(ctx, pool); err != nil {
		return err
	}
	for {
		wctx, cancel := context.WithTimeout(ctx, time.Minute)
		_, err := conn.WaitForNotification(wctx)
		cancel()
		if err != nil && ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil && !errors.Is(err, context.DeadlineExceeded) {
			return err
		}
		if err := v.Load(ctx, pool); err != nil {
			return err
		}
	}
}
