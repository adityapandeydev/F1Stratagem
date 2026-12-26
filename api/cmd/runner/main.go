// Command runner executes the API's jobs on this machine: the registered service
// commands it can run (today: the analysis service's).
package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/config"
	"github.com/aditya/f1stratagem/api/internal/runner"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("runner stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	if err := config.LoadEnv(); err != nil {
		return err
	}
	if err := sealed.Load(); err != nil {
		return err
	}
	token := os.Getenv("RUNNER_TOKEN")
	if token == "" {
		return errors.New("RUNNER_TOKEN is not set")
	}
	root, err := config.RepoRoot()
	if err != nil {
		return err
	}
	host, _ := os.Hostname()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return runner.New(runner.Config{
		API:      config.Get("RUNNER_API_URL", "http://127.0.0.1:"+config.Get("API_PORT", "8080")),
		Token:    token,
		Name:     config.Get("RUNNER_NAME", host),
		Root:     root,
		Registry: commands.Default(),
	}).Run(ctx)
}
