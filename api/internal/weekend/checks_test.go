package weekend

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/testdb"
)

// a short season: two races before the summer break, two after it
var season2027 = []race{
	{"2027-01", time.Date(2027, 3, 14, 15, 0, 0, 0, time.UTC)},
	{"2027-02", time.Date(2027, 7, 25, 13, 0, 0, 0, time.UTC)},
	{"2027-03", time.Date(2027, 8, 22, 13, 0, 0, 0, time.UTC)},
	{"2027-04", time.Date(2027, 12, 12, 13, 0, 0, 0, time.UTC)},
}

func TestChecksOf(t *testing.T) {
	if checksOf(2027, nil, time.Now()) != nil {
		t.Fatal("a season without races has no checks")
	}
	on := func(month time.Month, day int) []Check {
		return checksOf(2027, season2027, time.Date(2027, month, day, 0, 0, 0, 0, time.UTC))
	}
	c := on(8, 8)
	if len(c) != 2 || c[0].Kind != Summer || c[1].Kind != YearEnd {
		t.Fatalf("%+v", c)
	}
	if want := time.Date(2027, 8, 8, 0, 0, 0, 0, time.UTC); !c[0].Due.Equal(want) || c[0].Through != "2027-02" {
		t.Errorf("the middle of the break: %+v", c[0])
	}
	if !c[0].Closes.Equal(season2027[2].start.Add(-weekendBegins)) {
		t.Errorf("the summer check runs into the next weekend: %+v", c[0])
	}
	if c[1].Through != "" {
		t.Errorf("the year-end check of an unfinished season: %+v", c[1])
	}
	if c := on(3, 1); c[0].Through != "" || c[1].Through != "" {
		t.Errorf("before the first race: %+v", c)
	}
	if c := on(12, 31); c[0].Through != "" || c[1].Through != "2027-04" || !c[1].Due.Equal(time.Date(2027, 12, 31, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("at the end: %+v", c)
	}
}

func TestChecksStart(t *testing.T) {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into ref.circuits(id, name, country) values ('test_track', 'Test Track', 'Nowhere')`)
	for i, r := range season2027 {
		exec(`insert into ref.calendar_events(season, planned_round, round, name, circuit_id, race_date, sessions, origin, source)
			select 2027, $1::int, $1::int, 'Race ' || $1::int, 'test_track', $2::timestamptz::date,
				jsonb_build_array(jsonb_build_object('name', 'Race', 'start_utc', $2::timestamptz)), 'planned', 'schedule'`, i+1, r.start)
	}
	s := New(pool, jobs.New(pool, commands.Default()))
	type row struct {
		ID      int64
		Command string
		After   int
	}
	queued := func() (out []row) {
		t.Helper()
		rows, err := pool.Query(ctx, `select id, command, cardinality(depends_on) from ops.jobs where status = 'queued' order by id`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var x row
			if err := rows.Scan(&x.ID, &x.Command, &x.After); err != nil {
				t.Fatal(err)
			}
			out = append(out, x)
		}
		return out
	}
	tick := func(now time.Time, want ...string) {
		t.Helper()
		got, err := s.tickChecks(ctx, now)
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("%s: started %v, want %v (%v)", now, got, want, err)
		}
	}
	names := func(rows []row) (out []string) {
		for _, r := range rows {
			out = append(out, fmt.Sprint(r.Command, " ", r.After))
		}
		return out
	}
	due := time.Date(2027, 8, 8, 0, 0, 0, 0, time.UTC)
	tick(due.Add(-time.Minute))
	tick(due, "2027 summer check")
	first := queued()
	if want := []string{"f1data.season-sweep 0", "predictor.score 1", "analysis.generate 1", "predictor.calendar 2", "analysis.record-check 3"}; !slices.Equal(names(first), want) {
		t.Fatal(names(first))
	}
	tick(due.Add(time.Minute)) // its jobs wait: not started twice
	tick(due.Add(checkAgain + time.Minute))

	// the analysis failed: the sweep is not made again, what waited for the failed job is taken back
	exec(`update ops.jobs set status = 'succeeded', finished_at = $2 where id = $1`, first[0].ID, due.Add(3*time.Hour))
	exec(`update ops.jobs set status = 'failed', finished_at = $2 where id = $1`, first[2].ID, due.Add(4*time.Hour))
	tick(due.Add(5 * time.Hour)) // not at once
	tick(due.Add(checkAgain), "2027 summer check")
	second := queued()
	if want := []string{"predictor.score 0", "analysis.generate 0", "predictor.calendar 1", "analysis.record-check 2"}; !slices.Equal(names(second), want) {
		t.Fatal(names(second))
	}

	// recorded: done, and never again in this break
	exec(`update ops.jobs set status = 'succeeded', finished_at = $1 where status = 'queued'`, due.Add(14*time.Hour))
	exec(`insert into analysis.data_sweeps(kind, season, through_event, recorded_at) values ('summer', 2027, '2027-02', $1)`, due.Add(14*time.Hour))
	tick(due.Add(48 * time.Hour))
	if c, err := s.Checks(ctx, 2027, due.Add(48*time.Hour)); err != nil || c[0].State != "done" || c[1].State != "waiting" {
		t.Fatalf("%+v %v", c, err)
	}

	// the end of the year, also when the computer was off on the day
	tick(time.Date(2027, 12, 30, 23, 0, 0, 0, time.UTC))
	tick(time.Date(2028, 1, 3, 9, 0, 0, 0, time.UTC), "2027 year_end check")
	if q := queued(); len(q) != 5 || q[0].Command != "f1data.season-sweep" {
		t.Fatalf("the sweep of the summer does not count for the end of the year: %+v", q)
	}
}
