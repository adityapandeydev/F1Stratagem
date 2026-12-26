package sealed

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestOpened(t *testing.T) {
	if err := Load(); err != nil {
		t.Fatal(err)
	}
	root, rounds := t.TempDir(), []string{"2026-21", "2026-22"}
	if got, err := still(rounds, root); err != nil || !slices.Equal(got, rounds) {
		t.Fatal(got, err)
	}
	// the race opens the round, a practice session does not
	if err := os.WriteFile(filepath.Join(root, opened), []byte(`{"2026-21-5": "x", "2026-22-1": "x"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got, err := still(rounds, root); err != nil || !slices.Equal(got, []string{"2026-22"}) || len(rounds) != 2 {
		t.Fatal(got, err)
	}
}
