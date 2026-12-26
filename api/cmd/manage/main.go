// Command manage runs administration from the command line.
//
//	manage set-role <email> <member|admin>
//	manage calendar-check    (check the official calendar now; also the admin route)
//	manage admin-password    (hash ADMIN_PASSWORD from .env with Argon2id into the database: the control panel's password)
//	manage simulation-inputs <folder>
//	                         (the circuits and their climate, for the simulation of fan calendars)
//	manage calendar-races <file>
//	                         (the simulated races of fan calendars, calendar-races.json of the predictor: replaces those before)
//	manage forecasts <event> (a weekend's forecasts, scores and title chances, asked of the predictor and stored)
//	manage weekend-report <event>
//	                         (the steps of a weekend's timetable and how long their jobs took)
//	manage replay <event> [step]
//	                         (with REPLAY_ROOT set: goes through a past weekend's timetable, up to a step or to its end)
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
	"github.com/aditya/f1stratagem/api/internal/forecast"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/simulation"
	"github.com/aditya/f1stratagem/api/internal/weekend"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "manage:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 2 && args[0] == "simulation-inputs" {
		return simulationInputs(args[1])
	}
	if len(args) == 1 && args[0] == "admin-password" {
		return adminPassword()
	}
	setRole := len(args) == 3 && args[0] == "set-role"
	calendarCheck := len(args) == 1 && args[0] == "calendar-check"
	calendarRaces := len(args) == 2 && args[0] == "calendar-races"
	forecasts := len(args) == 2 && args[0] == "forecasts"
	report := len(args) == 2 && args[0] == "weekend-report"
	replay := (len(args) == 2 || len(args) == 3) && args[0] == "replay"
	if !setRole && !calendarCheck && !calendarRaces && !forecasts && !report && !replay {
		return fmt.Errorf("usage: manage set-role <email> <member|admin> | manage calendar-check | manage admin-password | manage simulation-inputs <folder> | " +
			"manage calendar-races <file> | manage forecasts <event> | manage weekend-report <event> | manage replay <event> [step]")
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
	if calendarRaces {
		summary, err := calendar.ImportRaces(ctx, pool, args[1])
		if err == nil {
			fmt.Println(summary)
		}
		return err
	}
	if forecasts {
		summary, err := forecast.Publish(ctx, pool, commands.PredictorPython(), args[1])
		if err == nil {
			fmt.Println(summary)
		}
		return err
	}
	if report || replay {
		w := weekend.New(pool, jobs.New(pool, commands.Default()))
		if report {
			return w.Report(ctx, os.Stdout, args[1])
		}
		return w.Replay(ctx, os.Stdout, args[1], strings.Join(args[2:], ""))
	}
	if err := auth.SetRole(ctx, pool, args[1], args[2]); err != nil {
		return err
	}
	fmt.Printf("%s is now %s\n", args[1], args[2])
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

// simulationInputs writes the inputs of the calendar simulation into a folder.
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

// writeJSON writes a file whole or not at all.
func writeJSON(path string, v any) error {
	body, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	body = append(body, '\n')
	if err := os.WriteFile(path+".tmp", body, 0o644); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}
