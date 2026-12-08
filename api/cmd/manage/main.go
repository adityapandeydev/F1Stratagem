// Command manage runs administration from the command line.
//
//	manage set-role <email> <member|admin>
//	manage calendar-check    (check the official calendar now; also the admin route)
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/db"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "manage:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	setRole := len(args) == 3 && args[0] == "set-role"
	calendarCheck := len(args) == 1 && args[0] == "calendar-check"
	if !setRole && !calendarCheck {
		return fmt.Errorf("usage: manage set-role <email> <member|admin> | manage calendar-check")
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
