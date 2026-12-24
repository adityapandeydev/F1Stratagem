// Command manage runs administration from the command line.
//
//	manage set-role <email> <member|admin>
//	manage calendar-check    (check the official calendar now; also the admin route)
//	manage admin-password    (hash ADMIN_PASSWORD from .env with Argon2id into the database: the control panel's password)
//	manage swap-inputs <season> [--with driver:season ...] [--fit file] [--out file]
//	                         (the driver-swap replay's inputs for one season, for the predictor; --fit: with the skills of
//	                         `analysis skills-before`, those known before one weekend)
//	manage simulation-inputs <folder>
//	                         (every file the predictor's calendar and driver-swap simulations read, the swap's seasons included)
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/analysis"
	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
	"github.com/aditya/f1stratagem/api/internal/simulation"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "manage:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) >= 2 && args[0] == "swap-inputs" {
		return swapInputs(args[1:])
	}
	if len(args) == 2 && args[0] == "simulation-inputs" {
		return simulationInputs(args[1])
	}
	if len(args) == 1 && args[0] == "admin-password" {
		return adminPassword()
	}
	setRole := len(args) == 3 && args[0] == "set-role"
	calendarCheck := len(args) == 1 && args[0] == "calendar-check"
	if !setRole && !calendarCheck {
		return fmt.Errorf("usage: manage set-role <email> <member|admin> | manage calendar-check | manage admin-password | manage swap-inputs <season> [--with driver:season ...] [--fit file] [--out file] | manage simulation-inputs <folder>")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if calendarCheck {
		summary, err := calendar.New(pool, calendar.DefaultSources()).Check(ctx, time.Now().UTC())
		fmt.Println(summary)
		return err
	}
	if err := auth.SetRole(ctx, pool, args[1], args[2]); err != nil {
		return err
	}
	fmt.Printf("%s is now %s\n", args[1], args[2])
	return nil
}

func swapInputs(args []string) error {
	season, err := strconv.Atoi(args[0])
	if err != nil {
		return fmt.Errorf("swap-inputs: season %q is not a year", args[0])
	}
	var extra []analysis.DriverSeason
	var before *analysis.SkillsBefore
	outPath := ""
	for i := 1; i < len(args); i++ {
		switch {
		case args[i] == "--with" && i+1 < len(args):
			d, y, ok := strings.Cut(args[i+1], ":")
			n, err := strconv.Atoi(y)
			if !ok || err != nil || d == "" {
				return fmt.Errorf("swap-inputs: --with wants driver:season, got %q", args[i+1])
			}
			extra = append(extra, analysis.DriverSeason{Driver: d, Season: n})
			i++
		case args[i] == "--fit" && i+1 < len(args):
			if before, err = analysis.ReadSkillsBefore(args[i+1]); err != nil {
				return err
			}
			i++
		case args[i] == "--out" && i+1 < len(args):
			outPath = args[i+1]
			i++
		default:
			return fmt.Errorf("swap-inputs: unknown argument %q", args[i])
		}
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	in, err := analysis.NewStore(pool).SwapInputsFor(ctx, season, extra, before)
	if err != nil {
		return err
	}
	if err := writeJSON(outPath, in); err != nil || outPath == "" {
		return err
	}
	fmt.Fprintf(os.Stderr, "%s: %d races, %d race and %d qualifying parameters, fingerprint %s\n", outPath, len(in.Races),
		len(in.Params["race"]), len(in.Params["qualifying"]), in.Fingerprint[:12])
	return nil
}

// adminPassword stores the Argon2id hash of ADMIN_PASSWORD (.env) as the control panel's password; the password itself is
// never printed or stored in the database. Every control session ends.
func adminPassword() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	pw := os.Getenv("ADMIN_PASSWORD")
	if pw == "" {
		return fmt.Errorf("ADMIN_PASSWORD is not set in .env")
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := auth.SetControlPassword(ctx, pool, pw); err != nil {
		return err
	}
	fmt.Println("control password set (Argon2id hash stored; every control session ended)")
	return nil
}

// simulationInputs writes every input of the simulations into a folder, the swap's seasons up to the latest with results.
func simulationInputs(folder string) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	files, err := simulation.Files(ctx, pool)
	if err != nil {
		return err
	}
	var last int
	if err := pool.QueryRow(ctx, `select max(season) from analysis.race_pace_drivers_current`).Scan(&last); err != nil {
		return err
	}
	for season := simulation.FirstSeason; season <= last; season++ {
		if files[fmt.Sprintf("swap-%d.json", season)], err = analysis.NewStore(pool).SwapInputsFor(ctx, season, nil, nil); err != nil {
			return fmt.Errorf("%d: %w", season, err)
		}
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	for name, f := range files {
		if err := writeJSON(filepath.Join(folder, name), f); err != nil {
			return err
		}
	}
	fmt.Fprintf(os.Stderr, "%s: %d files\n", folder, len(files))
	return nil
}

// writeJSON writes a file whole or not at all; without a path to the output.
func writeJSON(path string, v any) error {
	body, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	body = append(body, '\n')
	if path == "" {
		_, err = os.Stdout.Write(body)
		return err
	}
	if err := os.WriteFile(path+".tmp", body, 0o644); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}
