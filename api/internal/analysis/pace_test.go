package analysis

import (
	"context"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

func TestQualifyingWeekendPaceUsesRequestedPublicationVersion(t *testing.T) {
	pool := testdb.New(t)
	testdb.WithAnalysis(t, pool)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	var job int64
	if err := pool.QueryRow(ctx, "insert into analysis.jobs(command,status) values ('generate','succeeded') returning id").Scan(&job); err != nil {
		t.Fatal(err)
	}
	output := func(kind string, current bool) int64 {
		t.Helper()
		var id int64
		if err := pool.QueryRow(ctx, `insert into analysis.outputs(stage,kind,scope_key,algorithm_version,fingerprint,inputs,job_id,current)
			values ('measurement',$1,'2027',1,'fixture','{}',$2,$3) returning id`, kind, job, current).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	exec(`insert into analysis.qualifying_results(output_id,event_key,season,round,race_name,driver_id)
		values ($1,'2027-01',2027,1,'First GP','driver')`, output("results.qualifying", true))
	for version := 1; version <= 2; version++ {
		id := output("tables.measurements", version == 2)
		for _, key := range []struct{ measure, card string }{{"M2", "2027-01"}, {"M2 / season", "2027 as of 2027-01"}} {
			exec(`insert into analysis.measure_cards(output_id,measure,card_key,event_key,version,input_hash,content_hash)
				values ($1,$2,$3,'2027-01',$4,'fixture','fixture')`, id, key.measure, key.card, version)
			exec(`insert into analysis.card_versions(output_id,measure,card_key,event_key,version,input_hash,content_hash)
				values ($1,$2,$3,'2027-01',$4,'fixture','fixture')`, id, key.measure, key.card, version)
		}
		exec(`insert into analysis.measure_publication(output_id,measure,season,publishable,rule,team_events,published_team_events,teams,teams_published)
			values ($1,'M2',2027,true,'fixture',$2,1,1,1)`, id, version)
		exec(`insert into analysis.measure_events(output_id,measure,event_key,season,round,team_id,input,counted,gap_pct,flags,published)
			values ($1,'M2','2027-01',2027,1,'team','qualifying',true,$2,'',true)`, id, version)
	}
	store := NewStore(pool)
	m := measure{stored: "M2"}
	card, err := store.PaceSeason(ctx, m, 2027, "", 1)
	if err != nil {
		t.Fatal(err)
	}
	if card.AsOf.Name != "First GP" || card.Card.Version != 1 || card.Publication == nil || card.Publication.TeamEvents != 1 {
		t.Fatalf("wrong season card: %+v", card)
	}
	events, err := store.PaceSeasonEvents(ctx, m, 2027)
	if err != nil {
		t.Fatal(err)
	}
	if len(events.Events) != 1 || events.Events[0].Event.Name != "First GP" || events.Events[0].Version != 2 || len(events.Events[0].Rows) != 1 {
		t.Fatalf("wrong event cards: %+v", events)
	}
}
