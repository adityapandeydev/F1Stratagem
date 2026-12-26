package server

import (
	"io"
	"log/slog"
	"os"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

func TestMain(m *testing.M) {
	slog.SetDefault(slog.New(slog.NewTextHandler(io.Discard, nil)))
	sealed.Use("2026-22", "2026-23")
	os.Exit(m.Run())
}
