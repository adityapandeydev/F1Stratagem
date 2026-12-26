// Package config reads the API's settings from the environment. Values not already set
// in the environment are taken from the repository's .env file (found by walking up from
// the working directory, or named by F1S_ENV_FILE). Secrets are never printed.
package config

import (
	"bufio"
	"errors"
	"fmt"
	"log/slog"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/clock"
)

type Config struct {
	// DatabaseURL is the Postgres connection string (DATABASE_URL).
	DatabaseURL string
	// Addr is where the API listens (API_HOST:API_PORT); local by default.
	Addr string
	// AllowedOrigins are the browser origins allowed to send requests that change
	// something (API_ALLOWED_ORIGINS, comma-separated, plus APP_ORIGIN, the site's
	// public address such as a tunnel).
	AllowedOrigins []string
	// TrustedProxies may supply X-Forwarded-For; default none.
	TrustedProxies []netip.Prefix
	// LogLevel (LOG_LEVEL: debug, info, warn, error).
	LogLevel slog.Level
	// SessionIdle and SessionMax bound a login session: it ends after SessionIdle without
	// use, and after SessionMax in any case.
	SessionIdle time.Duration
	SessionMax  time.Duration
	// RunnerToken authenticates runners (RUNNER_TOKEN); empty disables the runner routes.
	RunnerToken string
	// WeekendJobs: the jobs of race weekends start by themselves (WEEKEND_JOBS=yes; always in a replay).
	WeekendJobs bool
}

// Load reads the configuration. It fails when a required value is missing.
func Load() (Config, error) {
	if err := LoadEnv(); err != nil {
		return Config{}, err
	}
	c := Config{
		DatabaseURL:    os.Getenv("DATABASE_URL"),
		Addr:           get("API_HOST", "127.0.0.1") + ":" + get("API_PORT", "8080"),
		AllowedOrigins: split(get("API_ALLOWED_ORIGINS", "http://localhost:5173,http://localhost:8080")),
		SessionIdle:    30 * 24 * time.Hour,
		SessionMax:     90 * 24 * time.Hour,
		RunnerToken:    os.Getenv("RUNNER_TOKEN"),
		WeekendJobs:    get("WEEKEND_JOBS", "no") == "yes" || clock.Replay(),
	}
	for _, o := range split(os.Getenv("APP_ORIGIN")) {
		if !slices.Contains(c.AllowedOrigins, o) {
			c.AllowedOrigins = append(c.AllowedOrigins, o)
		}
	}
	for _, value := range split(os.Getenv("API_TRUSTED_PROXIES")) {
		prefix, err := netip.ParsePrefix(value)
		if err != nil {
			return Config{}, fmt.Errorf("API_TRUSTED_PROXIES: invalid CIDR %q", value)
		}
		c.TrustedProxies = append(c.TrustedProxies, prefix)
	}
	if c.DatabaseURL == "" {
		return Config{}, errors.New("DATABASE_URL is not set")
	}
	switch strings.ToLower(get("LOG_LEVEL", "info")) {
	case "debug":
		c.LogLevel = slog.LevelDebug
	case "warn":
		c.LogLevel = slog.LevelWarn
	case "error":
		c.LogLevel = slog.LevelError
	default:
		c.LogLevel = slog.LevelInfo
	}
	return c, nil
}

// LoadEnv reads the .env file into the environment (values already set win), for
// commands that need a few variables but not the whole configuration.
func LoadEnv() error {
	if err := loadEnvFile(); err != nil {
		return err
	}
	return replay()
}

// ReplaySuffix ends the name of a replay's database, a copy of the one it is named after.
const ReplaySuffix = "_replay"

// replay turns the settings into those of a replay when REPLAY_ROOT names its data folder: that folder as the archive, the
// database's copy, and an address beside the site's own. The programs a replay starts get the same.
func replay() error {
	root := os.Getenv(clock.ReplayRoot)
	if root == "" {
		return nil
	}
	if !filepath.IsAbs(root) {
		repo, err := RepoRoot()
		if err != nil {
			return err
		}
		root = filepath.Join(repo, filepath.FromSlash(root))
	}
	if _, err := os.Stat(filepath.Join(root, "REHEARSAL.json")); err != nil {
		return fmt.Errorf("%s: %s is not the data folder of a replay", clock.ReplayRoot, root)
	}
	base, err := url.Parse(os.Getenv("DATABASE_URL"))
	if err != nil || base.Path == "" {
		return errors.New("a replay needs DATABASE_URL")
	}
	if !strings.HasSuffix(base.Path, ReplaySuffix) {
		base.Path += ReplaySuffix
		os.Setenv("API_PORT", get("REPLAY_API_PORT", "8081"))
	}
	os.Setenv("RUNNER_API_URL", "http://127.0.0.1:"+os.Getenv("API_PORT"))
	os.Setenv("RUNNER_NAME", "replay")
	os.Setenv("API_ALLOWED_ORIGINS", "http://localhost:5174")
	os.Setenv("DATABASE_URL", base.String())
	os.Setenv(clock.ReplayRoot, root)
	os.Setenv("F1_DATA_ROOT", root)
	// nothing of a replay goes to the cloud
	os.Setenv("NEON_DATABASE_URL", "")
	return nil
}

// Get returns an environment variable, or fallback when it is empty.
func Get(key, fallback string) string { return get(key, fallback) }

// RepoRoot is the repository root: the nearest directory above the working directory
// holding .git.
func RepoRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for d := dir; ; d = filepath.Dir(d) {
		if _, err := os.Stat(filepath.Join(d, ".git")); err == nil {
			return d, nil
		}
		if filepath.Dir(d) == d {
			return "", errors.New("not inside the repository (no .git above " + dir + ")")
		}
	}
}

func get(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func split(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimRight(strings.TrimSpace(p), "/"); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// loadEnvFile sets every KEY=VALUE of the .env file that is not already in the
// environment. A missing file is not an error (production sets the environment).
func loadEnvFile() error {
	path := os.Getenv("F1S_ENV_FILE")
	if path == "" {
		path = findUp(".env")
		if path == "" {
			return nil
		}
	}
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("open env file: %w", err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(strings.TrimPrefix(key, "export "))
		value = strings.TrimSpace(value)
		if len(value) >= 2 && (value[0] == '"' && value[len(value)-1] == '"' || value[0] == '\'' && value[len(value)-1] == '\'') {
			value = value[1 : len(value)-1]
		}
		if _, set := os.LookupEnv(key); !set {
			os.Setenv(key, value)
		}
	}
	return sc.Err()
}

func findUp(name string) string {
	dir, err := os.Getwd()
	if err != nil {
		return ""
	}
	for {
		p := filepath.Join(dir, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return ""
		}
		dir = parent
	}
}
