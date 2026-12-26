package weekend

import (
	"slices"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/forecast"
)

func at(day, hour, minute int) time.Time {
	return time.Date(2027, 5, day, hour, minute, 0, 0, time.UTC)
}

func find(t *testing.T, steps []Step, name string) Step {
	t.Helper()
	i := slices.IndexFunc(steps, func(s Step) bool { return s.Name == name })
	if i < 0 {
		t.Fatalf("no step %q", name)
	}
	return steps[i]
}

func TestTimetable(t *testing.T) {
	sprint := []forecast.Session{{Name: "Practice 1", Start: at(7, 8, 30)}, {Name: "Sprint Qualifying", Start: at(7, 12, 30)},
		{Name: "Sprint", Start: at(8, 9, 0)}, {Name: "Qualifying", Start: at(8, 13, 0)}, {Name: "Race", Start: at(9, 12, 0)}}
	steps := Timetable("2027-05", sprint, false)
	names := []string{}
	for i, s := range steps {
		names = append(names, s.Name)
		if i > 0 && s.Due.Before(steps[i-1].Due) || !s.Due.Before(s.Closes) {
			t.Errorf("%s is out of order or never open: %s to %s", s.Name, s.Due, s.Closes)
		}
		for _, j := range s.Jobs {
			cmd, ok := commands.Default().Get(j.Command)
			if !ok {
				t.Fatalf("%s asks for %s", s.Name, j.Command)
			}
			if cmd.Check == nil && cmd.Validate(j.Args) != nil {
				t.Errorf("%s: %s refuses %v", s.Name, j.Command, j.Args)
			}
		}
	}
	want := []string{"before", "first day", "after practice 1", "after sprint qualifying", "after sprint", "after qualifying", "race day", "final grid",
		"score", "results", "analysis", "final"}
	if !slices.Equal(names, want) {
		t.Fatal(names)
	}
	// after practice, both forecasts, until half an hour into the next session
	if s := find(t, steps, "after practice 1"); !s.Due.Equal(at(7, 10, 30)) || !s.Closes.Equal(at(7, 13, 0)) || len(s.Want) != 2 {
		t.Fatalf("%+v", s)
	}
	// a later capture takes over from the one before it
	if s, day := find(t, steps, "before"), find(t, steps, "first day"); !s.Closes.Equal(day.Due) {
		t.Fatalf("%+v", s)
	}
	if s, grid := find(t, steps, "race day"), find(t, steps, "final grid"); !s.Closes.Equal(grid.Due) {
		t.Fatalf("%+v", s)
	}
	if s := find(t, steps, "final grid"); !s.Closes.Equal(at(9, 12, 0)) || len(s.Want) != 1 || s.Want[0].Route != "after_grid" {
		t.Fatalf("%+v", s)
	}
	if len(Timetable("2027-05", sprint, true)[0].Jobs) != 3 || len(steps[0].Jobs) != 2 {
		t.Fatal("a replay fetches before its first forecast")
	}
	for _, name := range []string{"analysis", "final"} {
		if s := find(t, steps, name); s.Jobs[0].Args["refresh_results"] != "yes" {
			t.Fatalf("%s works on results from before the official classification: %+v", name, s.Jobs)
		}
	}
	if Timetable("2027-05", sprint[:3], false) != nil {
		t.Fatal("a weekend without its race has no timetable")
	}
}

func TestDue(t *testing.T) {
	s := Step{Due: at(7, 10, 30), Closes: at(7, 13, 0), Every: 30 * time.Minute}
	for _, x := range []struct {
		st   state
		at   time.Time
		want bool
	}{
		{state{}, at(7, 10, 30), true},
		{state{turns: 1, last: at(7, 10, 40)}, at(7, 11, 10), true},
		{state{turns: 1, last: at(7, 10, 40), done: true}, time.Time{}, false},
		{state{turns: 1, last: at(7, 10, 40), busy: true}, time.Time{}, false},
		{state{turns: 1, last: at(7, 10, 40), stuck: true}, time.Time{}, false},
		{state{turns: 4, last: at(7, 12, 40)}, time.Time{}, false}, // closed by then
		// "later": again in ten minutes, even when its forecasts are there
		{state{turns: 1, last: at(7, 10, 40), done: true, later: []string{"predictor.capture"}}, at(7, 10, 50), true},
		{state{turns: 1, last: at(7, 10, 40), busy: true, later: []string{"predictor.capture"}}, time.Time{}, false},
		{state{turns: 9, last: at(7, 12, 55), later: []string{"predictor.capture"}}, time.Time{}, false},
	} {
		if at, ok := s.due(x.st); ok != x.want || ok && !at.Equal(x.at) {
			t.Errorf("%+v: %s %v", x.st, at, ok)
		}
	}
	if _, ok := (Step{Due: s.Due, Closes: s.Closes}).due(state{turns: 1}); ok {
		t.Error("a step without repeats started twice")
	}
	if at, ok := (Step{Due: s.Due, Closes: s.Closes}).due(state{turns: 1, last: s.Due, later: []string{"predictor.capture"}}); !ok || !at.Equal(s.Due.Add(waitingAgain)) {
		t.Error("a step without repeats is still run again when it said later")
	}
}
