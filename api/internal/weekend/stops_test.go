package weekend

import (
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/forecast"
)

func TestStopsAreTheNextTimes(t *testing.T) {
	fp1 := time.Date(2026, 10, 9, 8, 30, 0, 0, time.UTC)
	sessions := []forecast.Session{{Name: "Practice 1", Start: fp1}, {Name: "Race", Start: fp1.Add(51 * time.Hour)}}
	got := stops(fp1.Add(-time.Minute), sessions, "after practice 1", fp1.Add(2*time.Hour), true)
	want := []Stop{{"10 minutes on", fp1.Add(9 * time.Minute)}, {"2 min before Race", fp1.Add(51*time.Hour - lead)}, {"Next step: after practice 1", fp1.Add(2 * time.Hour)}}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i := range want {
		if got[i].Name != want[i].Name || !got[i].At.Equal(want[i].At) {
			t.Errorf("stop %d: got %v, want %v", i, got[i], want[i])
		}
	}
	if last := stops(fp1.Add(300*time.Hour), sessions, "", time.Time{}, false); len(last) != 1 {
		t.Errorf("after the weekend: %v", last)
	}
}
