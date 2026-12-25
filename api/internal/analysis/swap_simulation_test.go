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
