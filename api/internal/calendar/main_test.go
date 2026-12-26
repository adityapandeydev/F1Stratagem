package calendar

import (
	"os"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// the tests' own sealed round: opening one of the project's changes nothing here
func TestMain(m *testing.M) {
	sealed.Use("2026-23")
	os.Exit(m.Run())
}
