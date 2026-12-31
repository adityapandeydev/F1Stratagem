package analysis

import (
	"context"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

func TestTurningPoints(t *testing.T) {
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
	if _, err := s.Comebacks(ctx); err == nil {
		t.Fatal("no chances worked out yet must be said, not shown as an empty list")
	}
	job := exec(`insert into analysis.jobs(command,status) values ('generate','succeeded') returning id`)
	output := func(kind, scope string) int64 {
		return exec(`insert into analysis.outputs(stage,kind,scope_key,as_of_event,fingerprint,inputs,job_id,current) values ('measurement',$1,$2,'2020-02','fixture','{}',$3,true) returning id`, kind, scope, job)
	}
	out := output("races.win_chance", "2020")
	race := func(key, name string, round, laps int, winner string, from []int, who []string, turn int, before any, cause string, lowest float64, lowestLap int) {
		exec(`insert into analysis.win_chance_races(output_id,event_key,season,round,race_name,circuit_id,laps,scheduled,winner_id,slow_laps,favourite_from,favourites,turn_lap,turn_from,turn_cause,lowest,lowest_lap)
			values($1,$2,2020,$3,$4,'x',$5,$5,$6,'{}',$7,$8,$9,$10,$11,$12,$13) returning output_id`, out, key, round, name, laps, winner, from, who, turn, before, cause, lowest, lowestLap)
	}
	race("2020-01", "Alpha Grand Prix", 1, 4, "a", []int{0, 3}, []string{"b", "a"}, 3, "b", "out", .1, 1)
	race("2020-02", "Beta Grand Prix", 2, 4, "b", []int{0}, []string{"b"}, 0, nil, "never", .6, 0)
	exec(`insert into analysis.win_chance_races(output_id,event_key,season,round,race_name,circuit_id,laps,scheduled,slow_laps,favourite_from,favourites,reason)
		values($1,'2020-03',2020,3,'Gamma Grand Prix','x',1,40,'{}','{}','{}','The race ran no full lap at racing speed.') returning output_id`, out)
	driver := func(event, id, team, number, text string, grid, finish int, best float64, bestLap int, chances []*float32, places []*int16) {
		exec(`insert into analysis.win_chance_drivers(output_id,event_key,driver_id,driver_code,name,team_id,team_name,grid,finish,best,best_lap,chances,places,stops)
			values($1,$2,$3,upper($3),'Driver '||$3,$4,$4,$5,$6,$7,$8,$9,$10,'{}') returning output_id`, out, event, id, team, grid, finish, best, bestLap, chances, places)
		exec(`insert into analysis.event_results(output_id,event_key,session,season,round,race_name,driver_id,driver_given_name,driver_family_name,constructor_id,constructor_name,car_number,position_text)
			values($1,$2,'race',2020,1,'x',$3,'Driver',$3,$4,$4,$5,$6) returning output_id`, output("results.race", event+id), event, id, team, number, text)
	}
	c := func(v ...float32) []*float32 {
		x := make([]*float32, 5)
		for i := range v {
			x[i] = &v[i]
		}
		return x
	}
	p := func(v ...int16) []*int16 {
		x := make([]*int16, 5)
		for i := range v {
			x[i] = &v[i]
		}
		return x
	}
	exec(`insert into analysis.event_results(output_id,event_key,session,season,round,race_name,driver_id) values($1,'2020-03','race',2020,3,'Gamma Grand Prix','a') returning output_id`, output("results.race", "2020-03"))
	driver("2020-01", "a", "red", "11", "1", 2, 1, 1, 4, c(.2, .1, .1, .9, 1), p(2, 2, 2, 1, 1))
	driver("2020-01", "b", "red", "4", "R", 1, 2, .9, 2, c(.8, .9, .9), p(1, 1, 1))
	driver("2020-02", "a", "red", "11", "2", 2, 2, .4, 0, c(.4, .3, .2, .1, 0), p(2, 2, 2, 2, 2))
	driver("2020-02", "b", "red", "4", "1", 1, 1, 1, 4, c(.6, .7, .8, .9, 1), p(1, 1, 1, 1, 1))
	exec(`insert into analysis.win_chance_runs(output_id,event_key,from_lap,to_lap,driver_id,before,after,place_before,place_after,stops,slow,other_id,other_stops,out_ids)
		values($1,'2020-01',3,3,'a',.1,.9,2,1,0,false,'b',0,'{b}') returning output_id`, out)
	exec(`insert into analysis.win_chance_checks(output_id,season,below,said,won,laps,races) values($1,2020,1,7,8,10,2) returning output_id`, out)

	one, err := s.TurningPoint(ctx, "2020-01")
	if err != nil {
		t.Fatal(err)
	}
	if one.Turn.Lap != 3 || *one.Turn.From != "b" || one.Winner != "a" || one.Ranked != 2 || len(one.Runs) != 1 || one.Runs[0].Out[0] != "b" || one.Checks[0].Won != .8 {
		t.Errorf("race: %+v", one)
	}
	a, b := one.Drivers[0], one.Drivers[1]
	if a.Driver.ID != "a" || a.Step != 1 || a.Rank != 1 || *a.Low != .1 || *a.LowLap != 1 || len(a.Chances) != 5 {
		t.Errorf("the winner, ranked among the winners by the lowest chance: %+v", a)
	}
	if b.Finish != nil || b.Step != 0 || b.Rank != 1 || b.Low != nil || len(b.Chances) != 3 || len(b.Places) != 3 {
		t.Errorf("a driver who went out: no finish, nothing after the last lap: %+v", b)
	}
	if blank, err := s.TurningPoint(ctx, "2020-03"); err != nil || blank.Reason == "" || len(blank.Drivers) != 0 {
		t.Errorf("a race without chances says why: %+v %v", blank, err)
	}

	season, err := s.TurningPoints(ctx, 2020)
	if err != nil {
		t.Fatal(err)
	}
	f := season.Facts
	if season.Early != 1 || season.Never != 1 || len(season.Races) != 2 || len(season.None) != 1 || f.Latest.Event != "2020-01" || f.Never.Driver.ID != "b" {
		t.Errorf("season: %+v", season)
	}
	if f.Lost.Driver.Driver.ID != "b" || f.Lost.Lap != 2 || f.Lost.Running != 2 || f.Surprise.Driver.Driver.ID != "a" || f.Surprise.Chance != .2 {
		t.Errorf("lost and surprise: %+v %+v", f.Lost, f.Surprise)
	}
	if got := season.Races[0].Favourites; len(got) != 2 || got[0].To != 3 || got[1].From != 3 || got[1].To != 4 {
		t.Errorf("each favourite reaches to the next, the last to the flag: %+v", got)
	}

	all, err := s.Comebacks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if all.Races != 2 || all.Comebacks[0].Event != "2020-01" || *all.Comebacks[0].Place != 2 || len(all.Lost) != 1 || all.Lost[0].Driver.Driver.ID != "b" {
		t.Errorf("comebacks and lost wins: %+v", all)
	}
	if y := all.Seasons[0]; y.Middle != .375 || y.Wins != 2 || y.Team.ID != "red" || len(y.Turns) != 2 || y.Turns[0].Winner != "Driver a" {
		t.Errorf("season column: %+v", y)
	}
}

func TestSlowSpells(t *testing.T) {
	got := slowSpells([]int{3, 4, 5, 9})
	if len(got) != 2 || *got[0].FromLap != 3 || *got[0].ToLap != 5 || *got[1].FromLap != 9 || *got[1].ToLap != 9 {
		t.Errorf("neighbouring laps are one spell: %+v", got)
	}
}
