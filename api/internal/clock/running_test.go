package clock

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestARunningClockGoesOnFromWhereItStood(t *testing.T) {
	root := t.TempDir()
	t.Setenv(ReplayRoot, root)
	from := time.Date(2026, 10, 9, 8, 0, 0, 0, time.UTC)
	if err := Set(from); err != nil {
		t.Fatal(err)
	}
	if Running() {
		t.Fatal("a clock that was set stands still")
	}
	if err := Run(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(30 * time.Millisecond)
	a := Now()
	time.Sleep(30 * time.Millisecond)
	if b := Now(); !a.After(from) || !b.After(a) || b.Sub(from) > 5*time.Second {
		t.Errorf("the clock went %s, then %s", a, b)
	}
	// skipping ahead stops it there, and the file other programs read says so
	to := from.Add(time.Hour)
	if err := Set(to); err != nil {
		t.Fatal(err)
	}
	if at, err := Read(); err != nil || Running() || !at.Equal(to) {
		t.Errorf("after skipping: %s, running %v, %v", at, Running(), err)
	}
	if err := Set(from); err == nil {
		t.Error("the clock went back")
	}
	// started 90 seconds ago and stopped now: the file has the minute it reached
	since := time.Now().UTC().Add(-90 * time.Second)
	if err := os.WriteFile(filepath.Join(root, "clock-running.txt"), []byte(to.Format(time.RFC3339Nano)+" "+since.Format(time.RFC3339Nano)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := Stop(); err != nil {
		t.Fatal(err)
	}
	if body, _ := os.ReadFile(filepath.Join(root, "clock.txt")); strings.TrimSpace(string(body)) != "2026-10-09T09:01Z" || Running() {
		t.Errorf("the clock file says %s", body)
	}
}

// The API notes the running clock's time while a skip sets it: the note must never take the clock back.
func TestANoteNeverUndoesASkip(t *testing.T) {
	t.Setenv(ReplayRoot, t.TempDir())
	at := time.Date(2026, 10, 9, 8, 0, 0, 0, time.UTC)
	if err := Set(at); err != nil {
		t.Fatal(err)
	}
	done, ended := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(ended)
		for {
			select {
			case <-done:
				return
			default:
				_ = Mark()
			}
		}
	}()
	for range 100 {
		if err := Run(); err != nil {
			t.Fatal(err)
		}
		at = at.Add(time.Hour)
		if err := Set(at); err != nil {
			t.Fatal(err)
		}
		if got, err := Read(); err != nil || got.Before(at) {
			t.Fatalf("set to %s, stands at %s, %v", at, got, err)
		}
	}
	close(done)
	<-ended
}
