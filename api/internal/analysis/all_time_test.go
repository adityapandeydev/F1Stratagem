package analysis

import (
	"context"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

func TestAllTimeRatings(t *testing.T) {
	ctx := context.Background()
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	exec := func(sql string, args ...any) int64 {
		t.Helper()
		var id int64
		if err := pool.QueryRow(ctx, sql, args...).Scan(&id); err != nil {
			t.Fatalf("%v: %s", err, sql)
		}
		return id
	}
	s := NewStore(pool)
	if _, err := s.AllTime(ctx); err == nil {
		t.Fatal("no rating worked out yet must be said, not shown as an empty list")
	}
	job := exec(`insert into analysis.jobs(command,status) values ('generate','succeeded') returning id`)
	output := func(kind, scope, asOf string) int64 {
		return exec(`insert into analysis.outputs(stage,kind,scope_key,as_of_event,fingerprint,inputs,job_id,current)
			values ('measurement',$1,$2,$3,'fixture','{}',$4,true) returning id`, kind, scope, asOf, job)
	}
	for _, r := range [][]any{{"2004-15", 2004, 15, "Italian Grand Prix", "old", "ferrari", "Ferrari"}, {"2025-03", 2025, 3, "Japanese Grand Prix", "new", "sauber", "Sauber"},
		{"2026-02", 2026, 2, "Chinese Grand Prix", "new", "audi", "Audi"}} {
		exec(`insert into analysis.event_results(output_id,event_key,session,season,round,race_name,driver_id,driver_given_name,driver_family_name,constructor_id,constructor_name)
			values($1,$2,'race',$3,$4,$5,$6,'A',$6,$7,$8) returning output_id`, append([]any{output("results.race", r[0].(string), "")}, r...)...)
	}
	out := output("ratings.all_time", "all", "2026-02")
	rated := func(id string, first, last, races int, peak any, peakEvent any, peakTeam any, final float64, event, team string) {
		exec(`insert into analysis.all_time_ratings(output_id,driver_id,first_season,last_season,races,finished,own_mistakes,collisions,not_own,peak,peak_lo,peak_hi,peak_event,peak_team,
			final,final_lo,final_hi,final_event,final_team) values($1,$2,$3,$4,$5,$5-3,1,1,1,$6,$6::float8-90,$6::float8+90,$7,$8,$9::float8,$9::float8-80,$9::float8+80,$10,$11) returning output_id`,
			out, id, first, last, races, peak, peakEvent, peakTeam, final, event, team)
	}
	rated("new", 2024, 2026, 30, 1700.25, "2025-03", "sauber", 1650.0, "2026-02", "audi")
	rated("old", 1999, 2004, 90, 1900.5, "2004-15", "ferrari", 1900.5, "2004-15", "ferrari")
	rated("few", 2026, 2026, 4, nil, nil, nil, 1440.0, "2026-02", "audi")
	for _, r := range [][]any{{"2004-15", "race", "old", 1900.5}, {"2025-03", "race", "new", 1700.25}, {"2026-02", "sprint", "new", 1690.0}, {"2026-02", "race", "new", 1650.0}, {"2026-02", "race", "few", 1840.0}} {
		exec(`insert into analysis.all_time_changes(output_id,event_key,session,driver_id,rating,change,race_teammate,race_field,gap_teammate,gap_field,qualifying_teammate,qualifying_field,newcomer_limit,teammate_rule)
			values($1,$2,$3,$4,$5,0,0,0,0,0,0,0,0,0) returning output_id`, append([]any{out}, r...)...)
	}

	got, err := s.AllTime(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got.Season != 2026 || got.Race != "Chinese Grand Prix" || got.Unranked != 1 || len(got.Drivers) != 2 {
		t.Fatalf("head: %+v", got)
	}
	old, now := got.Drivers[0], got.Drivers[1]
	if old.Driver.ID != "old" || old.Racing || old.Below != 0 || old.Finished != 87 || old.Peak.Race != "Italian Grand Prix" {
		t.Errorf("a driver who stopped at the peak: %+v", old)
	}
	if !now.Racing || now.Below != 50.25 || now.Peak.Season != 2025 || now.Peak.Team.Name != "Sauber" || now.Now.Team.Name != "Audi" {
		t.Errorf("a driver racing today, with the team of each rating: %+v", now)
	}
	if len(now.At) != 2 || len(now.Line) != 2 || now.Line[0] != 1700 || now.Line[1] != 1650 || now.At[1] != 2026.75 {
		t.Errorf("one point for every Grand Prix, none for a sprint: %v %v", now.At, now.Line)
	}
	if len(got.Leaders) != 3 || got.Leaders[2].Driver.ID != "new" || got.Leaders[2].Team.Name != "Audi" || got.Leaders[0].Season != 2004 {
		t.Errorf("rated highest when a season ended, only among drivers with a place: %+v", got.Leaders)
	}
}
