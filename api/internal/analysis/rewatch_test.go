package analysis

import (
	"context"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

func TestRewatch(t *testing.T) {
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
	if _, err := s.Rewatch(ctx); err == nil {
		t.Fatal("no races worked out yet must be said, not shown as an empty list")
	}
	job := exec(`insert into analysis.jobs(command,status) values ('generate','succeeded') returning id`)
	output := func(kind, scope string) int64 {
		return exec(`insert into analysis.outputs(stage,kind,scope_key,as_of_event,fingerprint,inputs,job_id,current) values ('measurement',$1,$2,'2020-02','fixture','{}',$3,true) returning id`, kind, scope, job)
	}
	chances, scores, results := output("races.win_chance", "2020"), output("races.rewatch", "all"), output("results.race", "2020-01")
	for i, key := range []string{"2020-01", "2020-02"} {
		exec(`insert into analysis.win_chance_races(output_id,event_key,season,round,race_name,circuit_id,laps,scheduled,winner_id,slow_laps,favourite_from,favourites,lowest,lowest_lap)
			values($1,$2,2020,$3,'Alpha Grand Prix','x',3,3,'a','{}','{0}','{a}',.1,1) returning output_id`, chances, key, i+1)
		for j, id := range []string{"a", "b"} {
			exec(`insert into analysis.win_chance_drivers(output_id,event_key,driver_id,name,team_id,team_name,grid,finish,best,best_lap,chances,places,stops)
				values($1,$2,$3,'Driver '||$3,'red','Red',1,$4,.5,1,'{.5,.5,.5,1}','{1,1,1,1}','{}') returning output_id`, chances, key, id, j+1)
		}
	}
	exec(`insert into analysis.event_results(output_id,event_key,session,season,round,race_name,driver_id,position,time_text) values($1,'2020-01','race',2020,1,'x','b',2,'+4.2') returning output_id`, results)
	exec(`insert into analysis.rewatch_races(output_id,event_key,place,kind,thriller,thriller_place,comeback,comeback_place,open_laps,open_last,open_part,changes,changes_part,lowest_part,climb,climb_id,climb_place,climb_part,rain,slowed,slowed_part,open_line)
		values($1,'2020-01',2,'thriller',40,2,null,null,1,1,50,0,0,0,0,null,null,0,false,0,0,'{50,50,0}') returning output_id`, scores)
	exec(`insert into analysis.rewatch_races(output_id,event_key,place,kind,thriller,thriller_place,comeback,comeback_place,masterclass,masterclass_place,open_laps,open_last,open_part,changes,changes_part,lowest_part,climb,climb_id,climb_place,climb_part,rain,slowed,slowed_part,passes,passes_part,ahead,ahead_part,teammate,teammate_part,quickest,compared,quickest_part,ahead_late,ahead_late_part,open_line,ahead_line)
		values($1,'2020-02',1,'masterclass',60,1,70,1,90,1,1,1,50,0,0,0,5,'b',9,80,true,1,50,30,100,.6,100,null,null,2,3,100,.4,100,'{50,50,0}','{0,60,100,100}') returning output_id`, scores)

	got, err := s.Rewatch(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got.From != 2020 || got.AsOf != "2020-02" || len(got.Races) != 2 {
		t.Fatalf("%+v", got)
	}
	best, plain := got.Races[0], got.Races[1]
	if best.Kind != "masterclass" || best.Masterclass.Score != 90 || best.Comeback.Place != 1 || best.Passes.Count != 30 || best.Pace.Quickest != 2 || best.Pace.Teammate != nil || best.Pace.Late.Value != .4 || len(best.AheadLine) != 4 {
		t.Errorf("a masterclass: %+v", best)
	}
	if c := best.Result.Climber; c == nil || c.Driver.Name != "Driver b" || c.Fallen != 9 || c.Finish != 2 || best.Result.Winner.Driver.Name != "Driver a" || best.Result.Margin != "" {
		t.Errorf("the hidden result: %+v", best.Result)
	}
	if plain.Comeback != nil || plain.Masterclass != nil || plain.Passes != nil || plain.Pace != nil || plain.Result.Climber != nil || plain.Result.Margin != "+4.2" || plain.AheadLine == nil {
		t.Errorf("what is not known is null, never nought: %+v", plain)
	}
}
