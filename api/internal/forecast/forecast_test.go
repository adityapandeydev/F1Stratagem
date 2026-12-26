package forecast

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

// document is a made-up forecast of four drivers; driver k's chances are those of the first moved by k places.
func document(event, session, route, condition, number string, issued time.Time, chances []float64) string {
	drivers := []map[string]any{}
	for k, id := range []string{"anna", "ben", "cleo", "new_name"} {
		places := make([]float64, len(chances))
		for i := range chances {
			places[(i+k)%len(chances)] = chances[i]
		}
		d := map[string]any{"driver_id": id, "driver_number": fmt.Sprint(k), "lineage_id": []string{"red", "red", "blue", "blue"}[k], "position_probs": places,
			"expected_points": nil, "outcome_probs": nil}
		if session == "R" {
			d["expected_points"], d["outcome_probs"] = 12.345, []float64{places[0], .9 - places[0], .06, .04}
		}
		drivers = append(drivers, d)
	}
	body, _ := json.Marshal(map[string]any{"schema": forecastSchema, "event_key": event, "session_type": session, "route": route, "condition": condition,
		"expected": condition == "wet", "rain_mm": 1.5, "publication_id": number, "issued_at_utc": issued, "information_cutoff_utc": issued, "simulated_races": 60000,
		"outcome_names": []string{"win", "other_points", "mechanical", "incident_or_other"}, "drivers": drivers})
	return string(body)
}

func TestNarrowest(t *testing.T) {
	for _, x := range []struct {
		p         []float64
		low, high int
	}{
		{[]float64{.9, .05, .05}, 1, 1},
		{[]float64{.1, .4, .4, .1}, 2, 3},
		{[]float64{.4, .4, .1, .1}, 1, 2},
		{[]float64{.25, .25, .25, .25}, 1, 4},
	} {
		if low, high := narrowest(x.p, .8); low != x.low || high != x.high {
			t.Errorf("%v: %d to %d", x.p, low, high)
		}
	}
}

func TestStoreAndServe(t *testing.T) {
	pool, ctx := testdb.New(t), context.Background()
	testdb.WithAnalysis(t, pool)
	if _, err := pool.Exec(ctx, `insert into ref.circuits(id, name) values ('here', 'Here') on conflict do nothing;
		insert into ref.calendar_events(season, planned_round, round, name, circuit_id, race_date, sessions, origin, source) values
		(2027, 5, 5, 'Test Grand Prix', 'here', '2027-05-09', '[{"name":"Practice 1","start_utc":"2027-05-07T10:00:00Z"},{"name":"Practice 2","start_utc":"2027-05-07T14:00:00Z"},
		{"name":"Practice 3","start_utc":"2027-05-08T10:00:00Z"},{"name":"Qualifying","start_utc":"2027-05-08T14:00:00Z"},{"name":"Race","start_utc":"2027-05-09T13:00:00Z"}]', 'planned', 'test')`); err != nil {
		t.Fatal(err)
	}
	early, late := time.Date(2027, 5, 6, 9, 0, 0, 0, time.UTC), time.Date(2027, 5, 7, 12, 0, 0, 0, time.UTC)
	p := []float64{.5, .3, .15, .05}
	docs := strings.Join([]string{
		document("2027-05", "R", "pre_weekend", "dry", "a", early, p), document("2027-05", "R", "pre_weekend", "wet", "b", early, p),
		document("2027-05", "R", "after_FP1", "dry", "c", late, p), document("2027-05", "R", "after_FP1", "wet", "d", late, []float64{.4, .3, .2, .1}),
	}, "\n")
	for i, want := range []string{"4 forecasts", "0 forecasts"} {
		if got, err := Import(ctx, pool, strings.NewReader(docs)); err != nil || !strings.HasPrefix(got, want) {
			t.Fatalf("import %d: %s %v", i+1, got, err)
		}
	}
	// an older forecast never takes the place of a newer one, and a wrong document stores nothing
	if got, _ := Import(ctx, pool, strings.NewReader(document("2027-05", "R", "after_FP1", "dry", "x", early, p))); !strings.HasPrefix(got, "0 forecasts") {
		t.Fatal(got)
	}
	if _, err := Import(ctx, pool, strings.NewReader(document("2027-05", "R", "last", "dry", "y", late, []float64{.5, .3, .15, .15}))); err == nil {
		t.Fatal("chances of more than one were stored")
	}
	s := NewStore(pool)
	w, err := s.Weekend(ctx, 2027, 5, time.Date(2027, 5, 7, 15, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	states := []string{}
	for _, m := range append(w.Race, w.Qualifying...) {
		states = append(states, m.Route+" "+m.State)
	}
	if got, want := strings.Join(states, ", "), "pre_weekend made, after_FP1 made, after_FP2 coming, after_practice coming, last coming, after_grid coming, "+
		"pre_weekend missed, after_FP1 missed, after_FP2 coming, last coming"; got != want {
		t.Fatal(got)
	}
	// before the weekend dry and wet are the same race: one is kept; after a session both, the expected one first
	if m := w.Race[0]; m.Wet != nil || m.Dry == nil || m.Expected != "dry" {
		t.Fatalf("%+v", m)
	}
	m := w.Race[1]
	if m.Wet == nil || m.Expected != "wet" || m.Simulated != 60000 {
		t.Fatalf("%+v", m)
	}
	c := m.Dry.Drivers[0]
	if c.ID != "anna" || c.Win != .5 || c.Podium != .95 || math.Abs(*c.Out-.1) > 1e-9 || *c.Points != 12.35 || c.Low != 1 || c.High != 2 {
		t.Fatalf("%+v", c)
	}
	// nobody has raced yet: the name is made of the id
	if d := w.Drivers[3]; d.Name != "New Name" || d.Short != "Name" || d.Code != "NAM" {
		t.Fatalf("%+v", d)
	}
	if _, err := s.Weekend(ctx, 2027, 6, late); err == nil {
		t.Fatal("a round that is not in the calendar")
	}
	if _, err := s.Titles(ctx, 2027, ""); err == nil {
		t.Fatal("title chances nobody made")
	}
}

func TestTitles(t *testing.T) {
	pool, ctx := testdb.New(t), context.Background()
	testdb.WithAnalysis(t, pool)
	doc := func(asOf, number string, chance float64) string {
		entry := func(id, team string, points, chance float64) map[string]any {
			return map[string]any{"driver_id": id, "constructor_id": team, "points": points, "final_points": points + 50.4, "final_points_low": points + 30,
				"final_points_high": points + 70, "title_chance": chance, "can_win": true, "place_chances": []float64{chance, 1 - chance}}
		}
		body, _ := json.Marshal(map[string]any{"schema": titlesSchema, "season": 2027, "as_of_event": asOf, "next_event": "2027-06", "publication_id": number,
			"issued_at_utc": time.Date(2027, 5, 9, 18, 0, 0, 0, time.UTC), "simulated_seasons": 9000, "drivers": []any{entry("ben", "blue", 80, 1-chance), entry("anna", "red", 90, chance)},
			"constructors": []any{entry("", "red", 150, .7), entry("", "blue", 120, .3)}, "events_left": []any{map[string]any{"event_key": "2027-06", "sprint": true}},
			"next_race": []any{map[string]any{"winner": "anna", "chance": .6, "title_chances": []any{map[string]any{"driver_id": "anna", "title_chance": .9}}}}})
		return string(body)
	}
	if _, err := Import(ctx, pool, strings.NewReader(doc("2027-04", "a", .55)+"\n"+doc("2027-05", "b", .8))); err != nil {
		t.Fatal(err)
	}
	s := NewStore(pool)
	now, err := s.Titles(ctx, 2027, "")
	if err != nil {
		t.Fatal(err)
	}
	if now.AsOf.Round != 5 || now.Drivers[0].ID != "anna" || now.Drivers[0].Chance != .8 || now.Drivers[0].Final != 140 || now.RacesLeft != 1 || now.SprintsLeft != 1 ||
		now.Constructors[0].ID != "red" || now.IfWins[0].Titles[0].Chance != .9 {
		t.Fatalf("%+v", now)
	}
	if now.Champion != nil || now.Drivers[0].Seasons != 7200 {
		t.Fatalf("two can still win: %+v", now)
	}
	// nobody else can win on points: the champion with their season; no result is published yet
	if _, err := pool.Exec(ctx, `insert into ref.circuits(id, name) values ('here', 'Here') on conflict do nothing;
		insert into ref.calendar_events(season, planned_round, round, name, circuit_id, race_date, sessions, origin, source) values
		(2027, 5, 5, 'Test Grand Prix', 'here', '2027-05-09', '[]', 'planned', 'test'), (2027, 6, 6, 'Last Grand Prix', 'here', '2027-05-16', '[]', 'planned', 'test')`); err != nil {
		t.Fatal(err)
	}
	won := strings.Replace(doc("2027-05", "c", 1), `"can_win":true,"constructor_id":"blue"`, `"can_win":false,"constructor_id":"blue"`, -1)
	if _, err := Import(ctx, pool, strings.NewReader(won)); err != nil {
		t.Fatal(err)
	}
	now, err = s.Titles(ctx, 2027, "")
	if err != nil {
		t.Fatal(err)
	}
	if c := now.Champion; c == nil || c.ID != "anna" || c.Won.Name != "Test Grand Prix" || c.Left != 1 || c.Wins != nil || len(c.Races) != 2 || !c.Races[0].Run || c.Races[1].Run {
		t.Fatalf("%+v", now.Champion)
	}
	if then, err := s.Titles(ctx, 2027, "2027-04"); err != nil || then.Drivers[0].Chance != .55 {
		t.Fatalf("%+v %v", then, err)
	}
}
