package analysis

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/testdb"
	"github.com/aditya/f1stratagem/api/internal/web"
)

func TestASeatIsTheAverageOfItsRaces(t *testing.T) {
	if seatOf(nil) != nil {
		t.Error("no races, no seat")
	}
	s := seatOf([]simulatedRace{{places: []float64{1, 0}, retired: 0}, {places: []float64{0, 0.25, 0.25}, retired: 0.5}})
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-12 }
	if s.Races != 2 || len(s.Places) != 3 || !near(s.Places[0], 0.5) || !near(s.Places[1], 0.125) || !near(s.Places[2], 0.125) || !near(s.Retired, 0.25) {
		t.Fatalf("%+v", s)
	}
	// the average place counts the races finished: 1 + 0.25*2 + 0.25*3 over 1.5
	if !near(*s.AverageFinish, 1.5) {
		t.Errorf("average finish %v", *s.AverageFinish)
	}
	if out := seatOf([]simulatedRace{{places: []float64{0, 0}, retired: 1}}); out.AverageFinish != nil {
		t.Error("never at the finish, no average finish")
	}
}

func TestSwapRequestsAreChecked(t *testing.T) {
	mux := http.NewServeMux()
	(&Store{}).SimulationRoutes(mux, nil, web.NewLimiter(time.Hour, 6))
	ask := func(method, path, body string) int {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s %s may be cached", method, path)
		}
		return w.Code
	}
	const at = "/api/v1/driver-swap/simulation"
	for _, path := range []string{at, at + "?season=2023&driver=hamilton&car=red_bull", at + "?season=2023&driver=hamilton&from=2016",
		at + "?season=2023&driver=x%3By&car=red_bull&replacing=perez", at + "?season=abc&driver=hamilton&car=red_bull&replacing=perez",
		at + "/matrix", at + "/matrix?season=2023&driver=x%3By&from=2016"} {
		if code := ask("GET", path, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d", path, code)
		}
	}
	for i, body := range []string{`{`, `{}`, `{"season":2023,"driver":"hamilton","from":2016,"car":"red_bull"}`,
		// a whole row is for a driver of another season only
		`{"season":2023,"driver":"hamilton","from":2023}`, `{"season":2023,"driver":"hamilton","from":2016,"else":1}`, `{"season":20230,"driver":"hamilton","from":2016}`} {
		if code := ask("POST", at, body); code != http.StatusBadRequest {
			t.Errorf("body %d: %d", i, code)
		}
	}
	if code := ask("POST", at, `{}`); code != http.StatusTooManyRequests {
		t.Errorf("one address may not ask without end: %d", code)
	}
}

// A swap that is not stored: nobody to do it, to be asked for, in the queue, failed, or too many before it.
func TestWhereASwapInTheQueueStands(t *testing.T) {
	pool := testdb.New(t)
	ctx, s, q := context.Background(), &Store{pool: pool}, jobs.New(pool, commands.Default())
	a := SwapAsk{Season: 2023, Driver: "hamilton", From: 2016, Car: "red_bull", Replacing: "perez"}
	is := func(want string) {
		t.Helper()
		if got, _, err := s.swapQueue(ctx, q, a); err != nil || got != want {
			t.Fatalf("%s, want %s (%v)", got, want, err)
		}
	}
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	put := func(a SwapAsk) {
		t.Helper()
		if _, _, err := q.Enqueue(ctx, jobs.Request{Command: commands.DriverSwap, Args: a.args(), RequestedBy: "test"}); err != nil {
			t.Fatal(err)
		}
	}
	is(simNone)
	if err := q.Hello(ctx, "test", []string{commands.DriverSwap}); err != nil {
		t.Fatal(err)
	}
	is(simAsk)
	put(a)
	is(simWaiting)
	run(`update ops.jobs set status = 'running', started_at = now()`)
	is(simRunning)
	run(`update ops.jobs set status = 'failed', finished_at = now()`)
	is(simFailed)
	run(`update ops.jobs set finished_at = now() - interval '1 hour'`)
	is(simAsk)
	for i := range maxSwapsWaiting {
		put(SwapAsk{Season: 2023, Driver: "hamilton", From: 1990 + i})
	}
	is(simNone)
}

// A season's cars and drivers are swapped once its year-end check covers its last race; 2026 came before the rule.
func TestASeasonOpensForSwapsWhenItIsFinal(t *testing.T) {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	ctx, s := context.Background(), &Store{pool: pool}
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	is := func(season int, want bool) {
		t.Helper()
		if open, err := s.swapOpen(ctx, season); err != nil || open != want {
			t.Fatalf("%d: open %v, want %v (%v)", season, open, want, err)
		}
	}
	is(2026, true)
	is(2027, false)
	run(`with j as (insert into analysis.jobs(command, status) values ('generate', 'succeeded') returning id),
		o as (insert into analysis.outputs(stage, kind, scope_key, fingerprint, inputs, job_id, current)
			select 'measurement', 'results.race', '2027-' || r, 'fixture', '{}', id, true from j, unnest(array['23', '24']) r returning id, scope_key)
		insert into analysis.event_results(output_id, event_key, season, round, session, driver_id) select id, scope_key, 2027, right(scope_key, 2)::int, 'race', 'x' from o`)
	run(`insert into analysis.data_sweeps(kind, season, through_event) values ('summer', 2027, '2027-24')`)
	is(2027, false)
	run(`insert into analysis.data_sweeps(kind, season, through_event) values ('year_end', 2027, '2027-23')`)
	is(2027, false)
	run(`insert into analysis.data_sweeps(kind, season, through_event) values ('year_end', 2027, '2027-24')`)
	is(2027, true)
	is(2028, false)

	// both the car's season and the driver's
	run(`delete from analysis.data_sweeps`)
	for _, a := range []SwapAsk{{Season: 2027, Driver: "x", From: 2016}, {Season: 2023, Driver: "x", From: 2027}} {
		if _, _, err := s.AskSwap(ctx, nil, a); err == nil || !strings.Contains(err.Error(), "2027") {
			t.Errorf("%+v: %v", a, err)
		}
		if _, err := s.loadSwapFit(ctx, a.Season, &dseason{a.Driver, a.From}); err == nil || !strings.Contains(err.Error(), "2027") {
			t.Errorf("%+v: %v", a, err)
		}
	}
	if ys, err := s.openSeasons(ctx, []int{2025, 2026, 2027}); err != nil || len(ys) != 2 {
		t.Errorf("%v %v", ys, err)
	}
}
