// Package testdb gives tests a fresh, migrated Postgres database on the server named by
// DATABASE_URL. Each call creates a database with a random name and drops it when the
// test ends, so tests never touch the real data. Tests are skipped when DATABASE_URL is
// not set.
package testdb

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
)

func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	cfg, err := config.Load()
	if err != nil {
		t.Skip("no database configured:", err)
	}
	base, err := url.Parse(cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("parse DATABASE_URL: %v", err)
	}
	b := make([]byte, 6)
	rand.Read(b)
	// the creation time in the name lets later runs remove databases a crashed run left
	name := prefix + strconv.FormatInt(time.Now().Unix(), 10) + "_" + hex.EncodeToString(b)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin := *base
	admin.Path = "/postgres"
	conn, err := pgx.Connect(ctx, admin.String())
	if err != nil {
		t.Fatalf("connect to postgres: %v", err)
	}
	defer conn.Close(ctx)
	sweep.Do(func() { removeStale(ctx, t, conn) })
	if _, err := conn.Exec(ctx, "create database "+pgx.Identifier{name}.Sanitize()); err != nil {
		t.Fatalf("create test database: %v", err)
	}

	test := *base
	test.Path = "/" + name
	pool, err := db.Open(ctx, test.String())
	if err != nil {
		t.Fatalf("open test database: %v", err)
	}
	t.Cleanup(func() {
		pool.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		c, err := pgx.Connect(ctx, admin.String())
		if err != nil {
			t.Logf("drop test database %s: %v", name, err)
			return
		}
		defer c.Close(ctx)
		if _, err := c.Exec(ctx, "drop database if exists "+pgx.Identifier{name}.Sanitize()+" with (force)"); err != nil {
			t.Logf("drop test database %s: %v", name, err)
		}
	})
	if _, err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate test database: %v", err)
	}
	return pool
}

// WithAnalysis creates the analysis service's schema in the test database, from the
// analysis service's own migration files (its owner), so tests read the same tables
// and views as production.
func WithAnalysis(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	dir := ""
	wd, _ := os.Getwd()
	for d := wd; ; d = filepath.Dir(d) {
		if st, err := os.Stat(filepath.Join(d, "services", "analysis", "migrations")); err == nil && st.IsDir() {
			dir = filepath.Join(d, "services", "analysis", "migrations")
			break
		}
		if filepath.Dir(d) == d {
			t.Fatal("services/analysis/migrations not found above " + wd)
		}
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.sql"))
	if err != nil || len(files) == 0 {
		t.Fatalf("analysis migrations: %v", err)
	}
	sort.Strings(files)
	ctx := context.Background()
	for _, f := range files {
		sql, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, string(sql)); err != nil {
			t.Fatalf("%s: %v", filepath.Base(f), err)
		}
	}
}

const prefix = "f1s_api_test_"

var sweep sync.Once

// removeStale drops test databases more than an hour old: left by a run that crashed
// before its cleanup (a panic skips t.Cleanup).
func removeStale(ctx context.Context, t *testing.T, conn *pgx.Conn) {
	rows, err := conn.Query(ctx, `select datname from pg_database where starts_with(datname, $1)`, prefix)
	if err != nil {
		return
	}
	names, _ := pgx.CollectRows(rows, pgx.RowTo[string])
	for _, n := range names {
		stamp, _, _ := strings.Cut(strings.TrimPrefix(n, prefix), "_")
		created, err := strconv.ParseInt(stamp, 10, 64)
		if err != nil || time.Since(time.Unix(created, 0)) > time.Hour {
			if _, err := conn.Exec(ctx, "drop database if exists "+pgx.Identifier{n}.Sanitize()+" with (force)"); err == nil {
				t.Logf("removed stale test database %s", n)
			}
		}
	}
}
