// Package db opens the Postgres pool and applies the API's migrations.
package db

import (
	"context"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/migrations"
)

// Open connects to Postgres and checks the connection.
func Open(ctx context.Context, url string) (*pgxpool.Pool, error) { return open(ctx, url, 0) }

// OpenServing is Open for the API: the database stops a query of a request after the
// limit, so a slow one cannot hold a connection the other requests need.
func OpenServing(ctx context.Context, url string, limit time.Duration) (*pgxpool.Pool, error) {
	return open(ctx, url, limit)
}

func open(ctx context.Context, url string, limit time.Duration) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("connect: %w", err)
	}
	if limit > 0 {
		cfg.ConnConfig.RuntimeParams["statement_timeout"] = strconv.FormatInt(limit.Milliseconds(), 10)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("connect: %w", err)
	}
	return pool, nil
}

// Migrate applies every migration not yet recorded in api_meta.migrations, each in its
// own transaction, in name order. Returns the names applied.
func Migrate(ctx context.Context, pool *pgxpool.Pool) ([]string, error) {
	if _, err := pool.Exec(ctx, `
		create schema if not exists api_meta;
		create table if not exists api_meta.migrations (
			name text primary key,
			applied_at timestamptz not null default now()
		)`); err != nil {
		return nil, fmt.Errorf("migrations table: %w", err)
	}
	names, err := fs.Glob(migrations.Files, "*.sql")
	if err != nil {
		return nil, err
	}
	sort.Strings(names)
	var applied []string
	for _, name := range names {
		var done bool
		if err := pool.QueryRow(ctx, `select exists (select 1 from api_meta.migrations where name = $1)`, name).Scan(&done); err != nil {
			return applied, err
		}
		if done {
			continue
		}
		sql, err := migrations.Files.ReadFile(name)
		if err != nil {
			return applied, err
		}
		err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `insert into api_meta.migrations (name) values ($1)`, name)
			return err
		})
		if err != nil {
			return applied, fmt.Errorf("migration %s: %w", name, err)
		}
		applied = append(applied, name)
	}
	return applied, nil
}

// Pending reports how many migrations are not yet applied (for readiness checks).
func Pending(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	names, err := fs.Glob(migrations.Files, "*.sql")
	if err != nil {
		return 0, err
	}
	var n int
	err = pool.QueryRow(ctx, `
		select count(*) from unnest($1::text[]) as f(name)
		where not exists (select 1 from api_meta.migrations m where m.name = f.name)`, names).Scan(&n)
	return n, err
}
