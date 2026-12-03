// Command manage does account administration that has no web route.
//
//	manage set-role <email> <member|admin>
package main

import (
	"context"
	"fmt"
	"os"

	"github.com/aditya/f1stratagem/api/internal/auth"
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
	if len(args) != 3 || args[0] != "set-role" {
		return fmt.Errorf("usage: manage set-role <email> <member|admin>")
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
	if err := auth.SetRole(ctx, pool, args[1], args[2]); err != nil {
		return err
	}
	fmt.Printf("%s is now %s\n", args[1], args[2])
	return nil
}
