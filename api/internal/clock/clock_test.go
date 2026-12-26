package clock

import (
	"testing"
	"time"
)

func TestClock(t *testing.T) {
	t.Setenv(ReplayRoot, "")
	if Replay() || time.Since(Now()) > time.Second || Set(time.Now()) == nil {
		t.Fatal("outside a replay the clock is the computer's")
	}
	t.Setenv(ReplayRoot, t.TempDir())
	at := time.Date(2026, 10, 9, 10, 35, 0, 0, time.UTC)
	if err := Set(at); err != nil {
		t.Fatal(err)
	}
	if !Replay() || !Now().Equal(at) {
		t.Fatalf("the clock stands at %s", Now())
	}
	if Set(at.Add(-time.Minute)) == nil {
		t.Fatal("the clock went back")
	}
}
