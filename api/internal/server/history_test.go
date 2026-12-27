package server

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/contract"
	"github.com/aditya/f1stratagem/api/internal/history"
)

// ---- a small published history -----------------------------------------------------

type fixture struct {
	t   *testing.T
	e   *env
	ctx context.Context
	job int64
}

type ev struct {
	key           string
	season, round int
	name, circuit string
	date          string
}

type person struct{ id, code, given, family string }
type team struct{ id, name string }

var (
	e1 = ev{"2023-01", 2023, 1, "Bahrain Grand Prix", "bahrain", "2023-03-05"}
	e2 = ev{"2023-02", 2023, 2, "Saudi Arabian Grand Prix", "jeddah", "2023-03-19"}
	e3 = ev{"2024-01", 2024, 1, "Bahrain Grand Prix", "bahrain", "2024-03-02"}
	e4 = ev{"2024-02", 2024, 2, "Saudi Arabian Grand Prix", "jeddah", "2024-03-09"}
	// a sealed event that must never be served, even though the database has it
	sealedEv = ev{"2026-22", 2026, 22, "Qatar Grand Prix", "losail", "2026-11-29"}

	ver = person{"max_verstappen", "VER", "Max", "Verstappen"}
	ham = person{"hamilton", "HAM", "Lewis", "Hamilton"}
	bea = person{"bearman", "BEA", "Oliver", "Bearman"}
	rbr = team{"red_bull", "Red Bull"}
	mer = team{"mercedes", "Mercedes"}
	fer = team{"ferrari", "Ferrari"}
)

func (f *fixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.e.pool.Exec(f.ctx, sql, args...); err != nil {
		f.t.Fatalf("%v\n%s", err, sql)
	}
}

func (f *fixture) output(kind, scope string, current bool) int64 {
	f.t.Helper()
	var id int64
	if err := f.e.pool.QueryRow(f.ctx, `
		insert into analysis.outputs (stage, kind, scope_key, fingerprint, inputs, job_id, current)
		values ('measurement', $1, $2, 'test', '{}', $3, $4) returning id`, kind, scope, f.job, current).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *fixture) result(out int64, session string, e ev, d person, c team, pos int, points float64) {
	f.exec(`
		insert into analysis.event_results (output_id, session, event_key, season, round, race_name, circuit_id, race_date,
			driver_id, driver_code, driver_given_name, driver_family_name, driver_nationality,
			constructor_id, constructor_name, grid, position, position_text, points, laps, status, fastest_lap_rank)
		values ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10, $11, $12, 'Somewhere', $13, $14, $15::int, $15::int, $15::int::text, $16, 57, 'Finished',
			case when $15::int = 1 and $2 = 'race' then 1 end)`,
		out, session, e.key, e.season, e.round, e.name, e.circuit, e.date, d.id, d.code, d.given, d.family, c.id, c.name, pos, points)
}

func (f *fixture) qualifying(out int64, e ev, d person, c team, pos int, q3 string) {
	f.exec(`
		insert into analysis.qualifying_results (output_id, event_key, season, round, race_name, circuit_id, race_date,
			driver_id, driver_code, driver_given_name, driver_family_name, constructor_id, constructor_name, position, q1, q2, q3)
		values ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11, $12, $13, $14, '1:31.000', '1:30.500', $15)`,
		out, e.key, e.season, e.round, e.name, e.circuit, e.date, d.id, d.code, d.given, d.family, c.id, c.name, pos, q3)
}

func (f *fixture) standing(out int64, e ev, champ, id, name string, pos int, points float64, wins int) {
	f.exec(`
		insert into analysis.standings (output_id, event_key, season, round, championship, entity_id, entity_name,
			position, position_text, points, gross_points, wins)
		values ($1, $2, $3, $4, $5, $6, $7, $8::int, $8::int::text, $9, $9, $10)`,
		out, e.key, e.season, e.round, champ, id, name, pos, points, wins)
}

type st struct {
	wins            int
	points          float64
	titles, runners int
}

func (f *fixture) stat(out int64, e ev, typ, id, name, scope string, s st) {
	f.exec(`
		insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups, best_finish)
		values ($1, $2, $3, $4, $5, $6, $7, $8, 1, 1, $9, 1, 0, $10, 1, 1, 0, 0, 57, 0, 0, 0, 0, $11, $12, 1)`,
		out, e.key, e.season, e.round, typ, id, name, scope, s.wins, s.points, s.titles, s.runners)
}

func newHistory(t *testing.T) *env {
	e := newEnv(t)
	f := &fixture{t: t, e: e, ctx: context.Background()}
	if err := e.pool.QueryRow(f.ctx, `
		insert into analysis.jobs (command, status, finished_at) values ('generate', 'succeeded', now()) returning id`).Scan(&f.job); err != nil {
		t.Fatal(err)
	}
	race := func(e ev) int64 { return f.output("results.race", e.key, true) }
	r1, r2, r3, r4, rs := race(e1), race(e2), race(e3), race(e4), race(sealedEv)
	f.result(r1, "race", e1, ver, rbr, 1, 25)
	f.result(r1, "race", e1, ham, mer, 2, 18)
	f.result(r2, "race", e2, ham, mer, 1, 25)
	f.result(r2, "race", e2, ver, rbr, 2, 18)
	f.result(r3, "race", e3, ver, rbr, 1, 25)
	f.result(r3, "race", e3, ham, mer, 2, 18)
	f.result(r4, "race", e4, ver, rbr, 1, 25)
	f.result(r4, "race", e4, bea, fer, 3, 15)
	f.result(rs, "race", sealedEv, ver, rbr, 1, 25)
	// an older, unpublished version of 2023-01 with another winner: never served
	old := f.output("results.race", e1.key, false)
	f.result(old, "race", e1, ham, mer, 1, 25)

	sp := f.output("results.sprint", e2.key, true)
	f.result(sp, "sprint", e2, ver, rbr, 1, 8)
	f.result(sp, "sprint", e2, ham, mer, 2, 7)
	q := f.output("results.qualifying", e1.key, true)
	f.qualifying(q, e1, ver, rbr, 1, "1:29.708")
	f.qualifying(q, e1, ham, mer, 2, "1:30.000")

	stand := func(e ev, rows ...func(int64)) {
		out := f.output("standings.event", e.key, true)
		for _, r := range rows {
			r(out)
		}
	}
	d := func(e ev, p person, pos int, pts float64, wins int) func(int64) {
		return func(out int64) { f.standing(out, e, "drivers", p.id, p.given+" "+p.family, pos, pts, wins) }
	}
	c := func(e ev, tm team, pos int, pts float64, wins int) func(int64) {
		return func(out int64) { f.standing(out, e, "constructors", tm.id, tm.name, pos, pts, wins) }
	}
	stand(e1, d(e1, ver, 1, 25, 1), d(e1, ham, 2, 18, 0), c(e1, rbr, 1, 25, 1), c(e1, mer, 2, 18, 0))
	stand(e2, d(e2, ver, 1, 51, 1), d(e2, ham, 2, 50, 1), c(e2, rbr, 1, 51, 1), c(e2, mer, 2, 50, 1))
	stand(e3, d(e3, ver, 1, 25, 1), d(e3, ham, 2, 18, 0), c(e3, rbr, 1, 25, 1), c(e3, mer, 2, 18, 0))
	stand(e4, d(e4, ver, 1, 50, 2), d(e4, ham, 2, 18, 0), d(e4, bea, 3, 15, 0),
		c(e4, rbr, 1, 50, 2), c(e4, mer, 2, 18, 0), c(e4, fer, 3, 15, 0))
	stand(sealedEv, d(sealedEv, ver, 1, 999, 20))

	stats := func(e ev, rows ...func(int64)) {
		out := f.output("stats.event", e.key, true)
		for _, r := range rows {
			r(out)
		}
	}
	dr := func(e ev, p person, scope string, s st) func(int64) {
		return func(out int64) { f.stat(out, e, "driver", p.id, p.given+" "+p.family, scope, s) }
	}
	co := func(e ev, tm team, scope string, s st) func(int64) {
		return func(out int64) { f.stat(out, e, "constructor", tm.id, tm.name, scope, s) }
	}
	stats(e1, dr(e1, ver, "season", st{1, 25, 0, 0}), dr(e1, ver, "career", st{1, 25, 0, 0}),
		dr(e1, ham, "season", st{0, 18, 0, 0}), dr(e1, ham, "career", st{0, 18, 0, 0}),
		co(e1, rbr, "season", st{1, 25, 0, 0}), co(e1, rbr, "career", st{1, 25, 0, 0}))
	stats(e2, dr(e2, ver, "season", st{1, 51, 1, 0}), dr(e2, ver, "career", st{1, 51, 1, 0}),
		dr(e2, ham, "season", st{1, 50, 0, 1}), dr(e2, ham, "career", st{1, 50, 0, 1}),
		co(e2, rbr, "season", st{1, 51, 1, 0}), co(e2, rbr, "career", st{1, 51, 1, 0}),
		co(e2, mer, "season", st{1, 50, 0, 1}), co(e2, mer, "career", st{1, 50, 0, 1}))
	stats(e3, dr(e3, ver, "season", st{1, 25, 0, 0}), dr(e3, ver, "career", st{2, 76, 1, 0}),
		dr(e3, ham, "season", st{0, 18, 0, 0}), dr(e3, ham, "career", st{1, 68, 0, 1}))
	stats(e4, dr(e4, ver, "season", st{2, 50, 0, 0}), dr(e4, ver, "career", st{3, 101, 1, 0}),
		dr(e4, bea, "season", st{0, 15, 0, 0}), dr(e4, bea, "career", st{0, 15, 0, 0}),
		co(e4, rbr, "season", st{2, 50, 0, 0}), co(e4, rbr, "career", st{3, 101, 1, 0}))
	stats(sealedEv, dr(sealedEv, ver, "season", st{20, 999, 1, 0}), dr(sealedEv, ver, "career", st{99, 9999, 9, 0}))

	noteOut := map[int]int64{2023: f.output("standings.notes", "2023", true), 2024: f.output("standings.notes", "2024", true)}
	notes := func(season int, champ, note, sources, diffs string) {
		out := noteOut[season]
		var n any
		if note != "" {
			n = note
		}
		f.exec(`insert into analysis.standings_notes (output_id, season, championship, rules_text, note, sources, differences, penalties)
			values ($1, $2, $3, 'Every result counted.', $4, $5::jsonb, $6::jsonb, '[]')`, out, season, champ, n, sources, diffs)
	}
	notes(2023, "drivers", "Test note.", `["https://example.com/a"]`, `[{"id":"hamilton","ours":50,"results_source":49}]`)
	notes(2023, "constructors", "", `[]`, `[]`)
	notes(2024, "drivers", "", `[]`, `[]`)
	notes(2024, "constructors", "", `[]`, `[]`)

	if err := e.srv.Version.Load(f.ctx, e.pool); err != nil {
		t.Fatal(err)
	}
	return e
}

// get fetches path, requires 200 and the response to satisfy its contract, and decodes it.
func get[T any](t *testing.T, b *browser, path, name string) T {
	t.Helper()
	r := b.do("GET", path, "")
	if r.status != http.StatusOK {
		t.Fatalf("GET %s: %d %s", path, r.status, r.raw)
	}
	if err := contract.Validate(contract.Schema(name, history.Contracts[name]), []byte(r.raw)); err != nil {
		t.Fatalf("GET %s breaks contract %s: %v\n%s", path, name, err, r.raw)
	}
	var out T
	if err := json.Unmarshal([]byte(r.raw), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// ---- tests -------------------------------------------------------------------------

func TestSeasonsList(t *testing.T) {
	e := newHistory(t)
	out := get[history.SeasonsResponse](t, e.browser(), "/api/v1/seasons", "seasons")
	if len(out.Seasons) != 2 {
		t.Fatalf("seasons %+v (the sealed-only 2026 must not be listed)", out.Seasons)
	}
	s23, s24 := out.Seasons[0], out.Seasons[1]
	if s23.Season != 2023 || s23.Rounds != 2 || s23.Sprints != 1 || !s23.HasNotes ||
		s23.DriversChampion == nil || s23.DriversChampion.ID != "max_verstappen" ||
		s23.ConstructorsChampion == nil || s23.ConstructorsChampion.ID != "red_bull" {
		t.Fatalf("2023: %+v", s23)
	}
	if s24.Season != 2024 || s24.Rounds != 2 || s24.Sprints != 0 || s24.HasNotes || s24.DriversChampion != nil {
		t.Fatalf("2024 (title not decided yet): %+v", s24)
	}
}

func TestSeasonDetail(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	s := get[history.SeasonResponse](t, b, "/api/v1/seasons/2023", "season")
	if len(s.Events) != 2 {
		t.Fatalf("events %+v", s.Events)
	}
	first, second := s.Events[0], s.Events[1]
	if first.EventKey != "2023-01" || first.Date != "2023-03-05" || !first.HasQualifying || first.HasSprint ||
		len(first.Winners) != 1 || first.Winners[0].Driver.ID != "max_verstappen" || first.Winners[0].Driver.Name != "Max Verstappen" {
		t.Fatalf("2023-01 (the unpublished version's winner must not show): %+v", first)
	}
	if !second.HasSprint || second.HasQualifying || second.Winners[0].Driver.ID != "hamilton" {
		t.Fatalf("2023-02: %+v", second)
	}
	if len(s.Championships) != 2 || s.Championships[0].Championship != "drivers" {
		t.Fatalf("championships %+v", s.Championships)
	}
	d := s.Championships[0]
	if d.Note == nil || *d.Note != "Test note." || len(d.Sources) != 1 || len(d.Differences) != 1 ||
		d.Differences[0].ResultsSource != 49 || d.Champion == nil || d.Champion.ID != "max_verstappen" {
		t.Fatalf("drivers' championship notes: %+v", d)
	}
	want(t, b.do("GET", "/api/v1/seasons/2026", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/seasons/1949", ""), 422, "invalid_season")
	want(t, b.do("GET", "/api/v1/seasons/abc", ""), 422, "invalid_season")
}

func TestStandingsAsOfAnyEvent(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	latest := get[history.StandingsResponse](t, b, "/api/v1/seasons/2023/standings", "season-standings")
	if latest.AsOf.EventKey != "2023-02" || latest.LatestEventKey != "2023-02" || latest.Standings[0].Points != 51 {
		t.Fatalf("latest: %+v", latest)
	}
	early := get[history.StandingsResponse](t, b, "/api/v1/seasons/2023/standings?as_of=2023-01", "season-standings")
	if early.AsOf.EventKey != "2023-01" || early.Standings[0].Points != 25 || early.Standings[1].ID != "hamilton" {
		t.Fatalf("after 2023-01: %+v", early)
	}
	cons := get[history.StandingsResponse](t, b, "/api/v1/seasons/2024/standings?championship=constructors", "season-standings")
	if len(cons.Standings) != 3 || cons.Standings[2].ID != "ferrari" {
		t.Fatalf("constructors: %+v", cons)
	}
	want(t, b.do("GET", "/api/v1/seasons/2023/standings?as_of=2024-01", ""), 422, "invalid_as_of")
	want(t, b.do("GET", "/api/v1/seasons/2023/standings?as_of=2023-09", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/seasons/2023/standings?as_of=bad", ""), 422, "invalid_as_of")
	want(t, b.do("GET", "/api/v1/seasons/2023/standings?championship=teams", ""), 422, "invalid_championship")
	want(t, b.do("GET", "/api/v1/seasons/2026/standings", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/seasons/2026/standings?as_of=2026-22", ""), 404, "not_found")
}

func TestProgressionRoundByRound(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	p := get[history.ProgressionResponse](t, b, "/api/v1/seasons/2023/progression", "season-progression")
	if p.AsOf.EventKey != "2023-02" || p.LatestEventKey != "2023-02" || len(p.Rounds) != 2 {
		t.Fatalf("progression: %+v", p)
	}
	r1, r2 := p.Rounds[0], p.Rounds[1]
	if r1.Event.EventKey != "2023-01" || r1.Drivers[0].Points != 25 || len(r1.Results) != 2 || len(r1.SprintResults) != 0 {
		t.Fatalf("round 1: %+v", r1)
	}
	if !r2.Event.HasSprint || len(r2.SprintResults) != 2 || r2.Drivers[0].Points != 51 || r2.Results[0].Driver.ID != "hamilton" {
		t.Fatalf("round 2: %+v", r2)
	}
	early := get[history.ProgressionResponse](t, b, "/api/v1/seasons/2023/progression?as_of=2023-01", "season-progression")
	if len(early.Rounds) != 1 || early.AsOf.EventKey != "2023-01" {
		t.Fatalf("as of 2023-01: %+v", early)
	}
	want(t, b.do("GET", "/api/v1/seasons/2023/progression?as_of=2024-01", ""), 422, "invalid_as_of")
	want(t, b.do("GET", "/api/v1/seasons/2026/progression", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/seasons/2026/progression?as_of=2026-22", ""), 404, "not_found")
}

func TestSeasonRacesAtAGlance(t *testing.T) {
	e := newHistory(t)
	ctx := context.Background()
	// Hamilton credited with pole at 2023-01 (the event's statistics decide pole)
	if _, err := e.pool.Exec(ctx, `
		insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups)
		select output_id, '2023-01', 2023, 1, 'driver', 'hamilton', 'Lewis Hamilton', 'event',
			1, 1, 0, 1, 1, 18, 1, 1, 0, 0, 57, 0, 0, 0, 0, 0, 0 from analysis.stats_current limit 1`); err != nil {
		t.Fatal(err)
	}
	b := e.browser()
	r := get[history.RacesResponse](t, b, "/api/v1/seasons/2023/races", "season-races")
	if len(r.Races) != 2 || r.Races[0].Event.EventKey != "2023-01" || len(r.Races[0].Podium) != 2 ||
		r.Races[0].Podium[0].Driver.ID != "max_verstappen" || r.Races[0].Podium[0].Constructor.ID != "red_bull" {
		t.Fatalf("races: %+v", r)
	}
	if r.Races[0].Pole == nil || r.Races[0].Pole.Driver.ID != "hamilton" || r.Races[0].Pole.Constructor.ID != "mercedes" {
		t.Fatalf("pole: %+v", r.Races[0].Pole)
	}
	if r.Races[1].Pole != nil || !r.Races[1].Event.HasSprint {
		t.Fatalf("round 2: %+v", r.Races[1])
	}
	want(t, b.do("GET", "/api/v1/seasons/2026/races", ""), 404, "not_found")
}

func TestARaceSaysWhenItsAnalysisAppears(t *testing.T) {
	e := newHistory(t)
	ctx, start := context.Background(), time.Now().UTC().Truncate(time.Second).Add(-24*time.Hour)
	if _, err := e.pool.Exec(ctx, `
		with c as (insert into ref.circuits(id, name, country) values ('test_track', 'Test Track', 'Nowhere') returning id)
		insert into ref.calendar_events(season, planned_round, round, name, circuit_id, race_date, sessions, origin, source)
		select 2023, 2, 2, 'Test Grand Prix', id, $1::timestamptz::date, jsonb_build_array(jsonb_build_object('name', 'Race', 'start_utc', $2::text)), 'planned', 'test' from c`,
		start, start.Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	b := e.browser()
	r := get[history.RacesResponse](t, b, "/api/v1/seasons/2023/races", "season-races")
	if from := r.Races[1].AnalysisFrom; from == nil || !from.Equal(start.Add(history.AnalysisAfter)) || r.Races[0].AnalysisFrom != nil {
		t.Fatalf("the analysis is due %v: %+v", start.Add(history.AnalysisAfter), from)
	}
	if _, err := e.pool.Exec(ctx, `insert into analysis.outputs(stage, kind, scope_key, fingerprint, inputs, job_id, current)
		select 'measurement', 'races.events', '2023-02-5', 'x', '{}', max(job_id), true from analysis.outputs`); err != nil {
		t.Fatal(err)
	}
	if r, err := history.NewStore(e.pool).Races(ctx, 2023); err != nil || r.Races[1].AnalysisFrom != nil {
		t.Fatalf("the analysis is there, and still announced: %v", err)
	}
}

func TestSeasonStatsUseEachEntitysLatestRow(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	out := get[history.SeasonStatsResponse](t, b, "/api/v1/seasons/2024/stats?as_of=2024-02", "season-stats")
	byID := map[string]history.EntityStat{}
	for _, r := range out.Rows {
		byID[r.ID] = r
	}
	// Hamilton did not race 2024-02: his figures are those after 2024-01.
	if len(out.Rows) != 3 || out.Rows[0].ID != "max_verstappen" || byID["hamilton"].EventKey != "2024-01" ||
		byID["hamilton"].Counts.Points != 18 || byID["max_verstappen"].Counts.Wins != 2 {
		t.Fatalf("as of 2024-02: %+v", out.Rows)
	}
	early := get[history.SeasonStatsResponse](t, b, "/api/v1/seasons/2024/stats?as_of=2024-01", "season-stats")
	if len(early.Rows) != 2 {
		t.Fatalf("as of 2024-01 (Bearman not yet): %+v", early.Rows)
	}
	cons := get[history.SeasonStatsResponse](t, b, "/api/v1/seasons/2023/stats?entity=constructor", "season-stats")
	if len(cons.Rows) != 2 || cons.Rows[0].ID != "red_bull" || cons.Rows[0].Counts.Titles != 1 {
		t.Fatalf("constructors: %+v", cons.Rows)
	}
	want(t, b.do("GET", "/api/v1/seasons/2024/stats?entity=team", ""), 422, "invalid_entity")
}

func TestEventsAndResults(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	ev := get[history.EventResponse](t, b, "/api/v1/events/2023-02", "event")
	if ev.Name != "Saudi Arabian Grand Prix" || len(ev.Sessions) != 2 || ev.Sessions[1] != "sprint" ||
		ev.Previous == nil || *ev.Previous != "2023-01" || ev.Next == nil || *ev.Next != "2024-01" {
		t.Fatalf("event: %+v", ev)
	}
	last := get[history.EventResponse](t, b, "/api/v1/events/2024-02", "event")
	if last.Next != nil {
		t.Fatalf("next after 2024-02 must not be the sealed event: %v", *last.Next)
	}
	first := get[history.EventResponse](t, b, "/api/v1/events/2023-01", "event")
	if first.Previous != nil || len(first.Sessions) != 2 || first.Sessions[1] != "qualifying" {
		t.Fatalf("first: %+v", first)
	}

	race := get[history.ResultsResponse](t, b, "/api/v1/events/2023-01/results", "event-results")
	if len(race.Results) != 2 || race.Results[0].Driver.ID != "max_verstappen" || race.Results[0].FastestLap == nil ||
		*race.Results[0].FastestLap.Rank != 1 || race.Results[1].FastestLap != nil {
		t.Fatalf("race: %+v", race.Results)
	}
	sprint := get[history.ResultsResponse](t, b, "/api/v1/events/2023-02/results?session=sprint", "event-results")
	if sprint.Session != "sprint" || *sprint.Results[0].Points != 8 {
		t.Fatalf("sprint: %+v", sprint)
	}
	q := get[history.QualifyingResponse](t, b, "/api/v1/events/2023-01/qualifying", "event-qualifying")
	if len(q.Results) != 2 || *q.Results[0].Q3 != "1:29.708" {
		t.Fatalf("qualifying: %+v", q)
	}
	want(t, b.do("GET", "/api/v1/events/2023-01/results?session=sprint", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/events/2023-02/qualifying", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/events/2023-03", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/events/23-1", ""), 422, "invalid_event")
	want(t, b.do("GET", "/api/v1/events/2023-01/results?session=fp1", ""), 422, "invalid_session")
	for _, p := range []string{"/api/v1/events/2026-22", "/api/v1/events/2026-22/results", "/api/v1/events/2026-22/qualifying"} {
		want(t, b.do("GET", p, ""), 404, "not_found")
	}
}

func TestDriverAndConstructorAsOfAnyEvent(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	// Default: as of the latest unsealed event, so the sealed rows are invisible.
	v := get[history.DriverResponse](t, b, "/api/v1/drivers/max_verstappen", "driver")
	if v.AsOf.EventKey != "2024-02" || v.Career.Wins != 3 || v.Career.Titles != 1 || len(v.Seasons) != 2 ||
		v.Driver.Code == nil || *v.Driver.Code != "VER" || v.FirstEvent.EventKey != "2023-01" || v.LastEvent.EventKey != "2024-02" {
		t.Fatalf("max now: %+v", v)
	}
	if s := v.Seasons[0]; s.Season != 2023 || *s.Position != 1 || *s.ChampionshipPoints != 51 || s.Counts.Titles != 1 ||
		len(s.Constructors) != 1 || s.Constructors[0].ID != "red_bull" {
		t.Fatalf("max 2023: %+v", s)
	}
	h := get[history.DriverResponse](t, b, "/api/v1/drivers/hamilton?as_of=2024-02", "driver")
	if h.Career.Points != 68 || h.LastEvent.EventKey != "2024-01" || len(h.Seasons) != 2 || *h.Seasons[1].Position != 2 {
		t.Fatalf("hamilton as of 2024-02: %+v", h)
	}
	hEarly := get[history.DriverResponse](t, b, "/api/v1/drivers/hamilton?as_of=2023-01", "driver")
	if hEarly.Career.Points != 18 || len(hEarly.Seasons) != 1 || hEarly.Seasons[0].Counts.RunnerUps != 0 {
		t.Fatalf("hamilton as of 2023-01: %+v", hEarly)
	}
	want(t, b.do("GET", "/api/v1/drivers/bearman?as_of=2024-01", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/drivers/nobody", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/drivers/max%20verstappen", ""), 422, "invalid_id")
	want(t, b.do("GET", "/api/v1/drivers/max_verstappen?as_of=2026-22", ""), 404, "not_found")

	c := get[history.ConstructorResponse](t, b, "/api/v1/constructors/red_bull", "constructor")
	if c.Constructor.Name != "Red Bull" || c.Career.Wins != 3 || len(c.Seasons) != 2 ||
		len(c.Seasons[0].Drivers) != 1 || c.Seasons[0].Drivers[0].Name != "Max Verstappen" || *c.Seasons[0].Position != 1 {
		t.Fatalf("red bull: %+v", c)
	}
}

func TestResponsesAreCachedPerAnalysisVersion(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	ctx := context.Background()
	path := "/api/v1/seasons/2023/standings"
	r1 := b.do("GET", path, "")
	etag := r1.header.Get("ETag")
	if r1.status != 200 || etag == "" || r1.header.Get("Cache-Control") != "no-cache" {
		t.Fatalf("first: %d %v", r1.status, r1.header)
	}
	ifNone := func(tag string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set("If-None-Match", tag) }
	}
	if r := b.do("GET", path, "", ifNone(etag)); r.status != http.StatusNotModified || r.raw != "" {
		t.Fatalf("revalidation: %d %q", r.status, r.raw)
	}
	// A change without a new published version is not seen (served from the cache) ...
	e.pool.Exec(ctx, `update analysis.standings set points = 52 where entity_id = 'max_verstappen' and event_key = '2023-02'`)
	if got := get[history.StandingsResponse](t, b, path, "season-standings"); got.Standings[0].Points != 51 {
		t.Fatal("cache bypassed")
	}
	// ... until the analysis service publishes (a new succeeded job).
	e.pool.Exec(ctx, `insert into analysis.jobs (command, status) values ('generate', 'succeeded')`)
	if err := e.srv.Version.Load(ctx, e.pool); err != nil {
		t.Fatal(err)
	}
	r2 := b.do("GET", path, "", ifNone(etag))
	var got history.StandingsResponse
	json.Unmarshal([]byte(r2.raw), &got)
	if r2.status != 200 || r2.header.Get("ETag") == etag || got.Standings[0].Points != 52 {
		t.Fatalf("after publish: %d %s", r2.status, r2.raw)
	}
	// Errors are never cached.
	n := e.srv.Cache.Len()
	want(t, b.do("GET", "/api/v1/events/2099-01", "", ifNone(r2.header.Get("ETag"))), 404, "not_found")
	if e.srv.Cache.Len() != n {
		t.Fatalf("a 404 was cached")
	}
}

func TestPublishNotificationUpdatesTheVersion(t *testing.T) {
	e := newHistory(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go e.srv.Version.Watch(ctx, e.pool)
	before := e.srv.Version.Get()
	// Publish the way the analysis service does: the job and the notification commit together.
	tx, err := e.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var id int64
	tx.QueryRow(ctx, `insert into analysis.jobs (command, status) values ('generate', 'succeeded') returning id`).Scan(&id)
	// give the listener time to subscribe before the notification is sent
	time.Sleep(300 * time.Millisecond)
	tx.Exec(ctx, `select pg_notify('analysis_published', $1)`, "test")
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for e.srv.Version.Get() != id {
		if time.Now().After(deadline) {
			t.Fatalf("version stayed %d (before %d), want %d", e.srv.Version.Get(), before, id)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// On a sprint weekend the sprint is published a day before the race: the event is not
// served (nor the default "latest" moved to it) until its Grand Prix result is.
func TestASprintBeforeItsRaceIsNotTheLatestEvent(t *testing.T) {
	e := newHistory(t)
	f := &fixture{t: t, e: e, ctx: context.Background()}
	if err := e.pool.QueryRow(f.ctx, `select max(id) from analysis.jobs`).Scan(&f.job); err != nil {
		t.Fatal(err)
	}
	e5 := ev{"2024-03", 2024, 3, "Australian Grand Prix", "albert_park", "2024-03-24"}
	sp := f.output("results.sprint", e5.key, true)
	f.result(sp, "sprint", e5, ver, rbr, 1, 8)
	b := e.browser()
	stats := get[history.SeasonStatsResponse](t, b, "/api/v1/seasons/2024/stats", "season-stats")
	if stats.AsOf.EventKey != "2024-02" {
		t.Fatalf("season stats as of %s", stats.AsOf.EventKey)
	}
	driver := get[history.DriverResponse](t, b, "/api/v1/drivers/max_verstappen", "driver")
	if driver.AsOf.EventKey != "2024-02" {
		t.Fatalf("driver as of %s", driver.AsOf.EventKey)
	}
	last := get[history.EventResponse](t, b, "/api/v1/events/2024-02", "event")
	if last.Next != nil {
		t.Fatalf("next points at a weekend without a race: %s", *last.Next)
	}
	want(t, b.do("GET", "/api/v1/events/2024-03", ""), 404, "not_found")
	if races := get[history.RacesResponse](t, b, "/api/v1/seasons/2024/races", "season-races").Races; len(races) != 2 {
		t.Fatalf("a race of the season that was not run: %+v", races)
	}
}

// The points before a race have its sprint's in them as soon as its result is published.
func TestTheSprintCountsBeforeItsRace(t *testing.T) {
	e := newHistory(t)
	f := &fixture{t: t, e: e, ctx: context.Background()}
	if err := e.pool.QueryRow(f.ctx, `select max(id) from analysis.jobs`).Scan(&f.job); err != nil {
		t.Fatal(err)
	}
	f.exec(`with c as (insert into ref.circuits(id, name, country) values ('test_track', 'Test Track', 'Nowhere') returning id)
		insert into ref.calendar_events(season, planned_round, round, name, circuit_id, race_date, sessions, origin, source)
		select 2024, 3, 3, 'Test Grand Prix', id, '2024-03-24', '[{"name": "Sprint", "start_utc": "2024-03-23T03:00:00Z"}, {"name": "Race", "start_utc": "2024-03-24T03:00:00Z"}]', 'planned', 'test' from c`)
	s := history.NewStore(e.pool)
	before, err := s.Stakes(f.ctx, 2024, 3)
	if err != nil || !before.Sprint || before.Most != 34 || len(before.Drivers) != 3 {
		t.Fatalf("before the sprint: %+v %v", before, err)
	}
	points := map[string]float64{}
	for _, d := range before.Drivers {
		points[d.ID] = d.Points
	}
	e5 := ev{"2024-03", 2024, 3, "Test Grand Prix", "test_track", "2024-03-24"}
	sp := f.output("results.sprint", e5.key, true)
	f.result(sp, "sprint", e5, ham, mer, 1, 8)
	f.result(sp, "sprint", e5, ver, rbr, 2, 7)
	after := get[history.WeekendStakes](t, e.browser(), "/api/v1/seasons/2024/rounds/3/stakes", "weekend-stakes")
	if after.Sprint || after.Most != 26 || len(after.Drivers) != 3 {
		t.Fatalf("after the sprint: %+v", after)
	}
	for _, d := range after.Drivers {
		if won := d.Points - points[d.ID]; won != map[string]float64{"hamilton": 8, "max_verstappen": 7}[d.ID] {
			t.Errorf("%s gained %v", d.ID, won)
		}
	}
	f.result(f.output("results.race", e5.key, true), "race", e5, ver, rbr, 1, 25)
	if sprint := get[history.ResultsResponse](t, e.browser(), "/api/v1/events/2024-03/results?session=sprint", "event-results"); len(sprint.Results) != 2 {
		t.Fatalf("with its race the sprint is there as ever: %+v", sprint)
	}
}

func TestHistoryDirectory(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	d := get[history.DirectoryResponse](t, b, "/api/v1/history/drivers", "history-directory")
	if d.CurrentSeason != 2024 || d.AsOfEvent != "2024-02" || len(d.Entries) != 3 {
		t.Fatalf("drivers: %+v", d)
	}
	ver, ham := d.Entries[0], d.Entries[1]
	// sealed rounds are never counted: Verstappen's career stops at 2024-02
	if ver.ID != "max_verstappen" || ver.Wins != 3 || ver.Titles != 1 || len(ver.TitleYears) != 1 || ver.TitleYears[0] != 2023 {
		t.Fatalf("verstappen: %+v", ver)
	}
	if !ver.Active || ver.Current == nil || ver.Current.Points != 50 || ver.Current.Team == nil || ver.Current.Team.ID != "red_bull" {
		t.Fatalf("verstappen now: %+v", ver.Current)
	}
	if ham.ID != "hamilton" || ham.Wins != 1 || len(ham.TitleYears) != 0 || ham.Nationality != "Somewhere" {
		t.Fatalf("hamilton: %+v", ham)
	}
	// engines and nations: their own statistics rows; a nation counts its drivers, winners and champions
	ctx := context.Background()
	for _, q := range []string{
		`insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups)
		select output_id, '2024-02', 2024, 2, 'engine', 'honda', 'Honda', 'career', 4, 4, 3, 4, 0, 101, 4, 4, 0, 0, 228,
			0, 0, 0, 0, 1, 0 from analysis.stats_current limit 1`,
		`insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups)
		select output_id, '2024-02', 2024, 2, 'nation', 'somewhere', 'Somewhere', 'career', 4, 4, 4, 6, 0, 184, 4, 4, 0, 0, 228,
			0, 0, 0, 0, 1, 1 from analysis.stats_current limit 1`,
	} {
		if _, err := e.pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	// a nation's title in 2023 is the nation's, never the season's constructors' champion
	if _, err := e.pool.Exec(ctx, `
		insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups)
		select output_id, '2023-02', 2023, 2, 'nation', 'somewhere', 'Somewhere', 'season', 2, 2, 1, 2, 0, 101, 2, 2, 0, 0, 114,
			0, 0, 0, 0, 1, 0 from analysis.stats_current limit 1`); err != nil {
		t.Fatal(err)
	}
	seasons := get[history.SeasonsResponse](t, b, "/api/v1/seasons", "seasons")
	for _, x := range seasons.Seasons {
		if x.Season == 2023 && (x.ConstructorsChampion == nil || x.ConstructorsChampion.ID != "red_bull") {
			t.Fatalf("2023 constructors' champion: %+v", x.ConstructorsChampion)
		}
	}
	en := get[history.DirectoryResponse](t, b, "/api/v1/history/engines", "history-directory")
	if len(en.Entries) != 1 || en.Entries[0].Name != "Honda" || en.Entries[0].Wins != 3 {
		t.Fatalf("engines: %+v", en.Entries)
	}
	na := get[history.DirectoryResponse](t, b, "/api/v1/history/nations", "history-directory")
	if len(na.Entries) != 1 || na.Entries[0].Drivers != 3 || na.Entries[0].Winners != 2 || na.Entries[0].Champions != 1 ||
		len(na.Entries[0].TitleYears) != 1 || na.Entries[0].TitleYears[0] != 2023 {
		t.Fatalf("nations: %+v", na.Entries)
	}
	c := get[history.DirectoryResponse](t, b, "/api/v1/history/constructors", "history-directory")
	if len(c.Entries) != 2 || c.Entries[0].ID != "red_bull" || c.Entries[0].TitleYears[0] != 2023 || c.Entries[0].Current.Team != nil {
		t.Fatalf("constructors: %+v", c.Entries)
	}
}

func TestCircuitMap(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	ctx := context.Background()
	for _, q := range []string{
		`insert into analysis.outputs (stage, kind, scope_key, fingerprint, inputs, current)
			values ('measurement', 'circuits.facts', 'circuits', 't', '{}', true), ('measurement', 'circuits.maps', 'yas_marina/2021', 't', '{}', true),
			('measurement', 'circuits.maps', 'yas_marina/pre-2021', 't', '{}', true)`,
		`insert into analysis.event_circuits (output_id, event_key, season, round, circuit_id, layout_id, facts_source, circuit_type, direction)
			select id, '2020-17', 2020, 17, 'yas_marina', 'yas_marina/pre-2021', 'f1db+track-layouts', 'race', 'anti-clockwise'
			from analysis.outputs where kind = 'circuits.facts'`,
		`insert into analysis.layout_maps (output_id, layout_id, circuit_id, source_event, source_session, rotation, length_m,
			points, corners, corners_source, corner_fit_m, pit, pit_source)
			select id, scope_key, 'yas_marina', case when scope_key = 'yas_marina/2021' then '2025-24' else '2020-17' end, 's', 280, 5220,
				'[[1, 2, 200], [3, 4, 210]]', '[{"number": 1, "letter": "", "x": 1, "y": 2, "distance_m": 0}]', 'official map', 3.5,
				case when scope_key = 'yas_marina/2021' then '[[5, 6], [7, 8]]'::jsonb end, 'pit stop'
			from analysis.outputs where kind = 'circuits.maps'`,
		// two drivers' heights on the newest layout: the middle of them is drawn, above the lowest point
		`insert into analysis.outputs (stage, kind, scope_key, fingerprint, inputs, current)
			values ('measurement', 'corners', '2025-24', 't', '{}', true)`,
		`insert into analysis.corner_sessions (output_id, session_id, event_key, season, round, session, layout_id, measured)
			select id, 's', '2025-24', 2025, 24, 'qualifying', 'yas_marina/2021', true from analysis.outputs where kind = 'corners'`,
		`insert into analysis.corner_driver_traces (output_id, session_id, driver_number, driver_code, team_name, lap_time_s, step_m,
			speed, throttle, time_s, top_speed, height_m)
			select id, 's', n, n, 'T', 80, 10, '{1,1}', '{1,1}', '{0,1}', 300, h::real[]
			from analysis.outputs, (values ('1', '{10,24}'), ('44', '{12,26}')) d(n, h) where kind = 'corners'`,
	} {
		if _, err := e.pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	m := get[history.CircuitMap](t, b, "/api/v1/circuits/yas_marina/map", "circuit-map")
	if m.LayoutID != "yas_marina/2021" || m.Match != "newest" || len(m.Points) != 2 || m.Points[1][2] != 210 || m.Pit == nil || len(*m.Pit) != 2 || m.Corners[0].Number != 1 {
		t.Fatalf("newest: %+v", m)
	}
	// 11 and 25 m, each point the mean of the seven around it: 19 against 17
	if m.HeightsM == nil || !slices.Equal(*m.HeightsM, []float64{2, 0}) {
		t.Fatalf("heights: %v", m.HeightsM)
	}
	old := get[history.CircuitMap](t, b, "/api/v1/circuits/yas_marina/map?event=2020-17", "circuit-map")
	if old.LayoutID != "yas_marina/pre-2021" || old.Match != "event" || old.Pit != nil || old.HeightsM != nil {
		t.Fatalf("2020: %+v", old)
	}
	// a weekend with no known layout yet: the newest map
	if m := get[history.CircuitMap](t, b, "/api/v1/circuits/yas_marina/map?event=2027-24", "circuit-map"); m.LayoutID != "yas_marina/2021" {
		t.Fatalf("future: %+v", m)
	}
	if r := b.do("GET", "/api/v1/circuits/monaco/map", ""); r.status != http.StatusNotFound {
		t.Fatalf("no map: %d", r.status)
	}
	if m := get[history.CircuitMap](t, b, "/api/v1/circuits/yas_marina/map?layout=yas_marina/pre-2021", "circuit-map"); m.Match != "layout" || m.Pit != nil {
		t.Fatalf("layout: %+v", m)
	}
	// the circuits directory and a circuit's page
	if _, err := e.pool.Exec(ctx, `insert into ref.circuits (id, name, locality, country) values ('yas_marina', 'Yas Marina Circuit', 'Abu Dhabi', 'UAE')
		on conflict (id) do nothing`); err != nil {
		t.Fatal(err)
	}
	list := get[history.CircuitsResponse](t, b, "/api/v1/history/circuits", "history-circuits")
	var yas *history.CircuitEntry
	for i := range list.Entries {
		if list.Entries[i].ID == "yas_marina" {
			yas = &list.Entries[i]
		}
	}
	if yas == nil || yas.Races != 1 || yas.Map != "telemetry" || yas.Code != "YAS" {
		t.Fatalf("circuits: %+v", list)
	}
	d := get[history.CircuitDetail](t, b, "/api/v1/history/circuits/yas_marina", "history-circuit")
	if len(d.Layouts) != 1 || d.Layouts[0].LayoutID != "yas_marina/pre-2021" || d.Layouts[0].Map != "telemetry" {
		t.Fatalf("circuit: %+v", d)
	}
	if r := b.do("GET", "/api/v1/history/circuits/nowhere", ""); r.status != http.StatusNotFound {
		t.Fatalf("no circuit: %d", r.status)
	}
}

func TestCircuitLeaderboardAndTeammates(t *testing.T) {
	e := newHistory(t)
	b := e.browser()
	ctx := context.Background()
	for _, q := range []string{
		`insert into analysis.outputs (stage, kind, scope_key, fingerprint, inputs, current)
			values ('measurement', 'circuits.facts', 'circuits', 't', '{}', true), ('measurement', 'teammates.h2h', 'all', 't', '{}', true)`,
		`insert into analysis.event_circuits (output_id, event_key, season, round, circuit_id, layout_id, facts_source, circuit_type, direction)
			select o.id, k, left(k, 4)::int, right(k, 2)::int, c, c || '/grand_prix', 'f1db', 'race', 'clockwise'
			from analysis.outputs o, (values ('2023-01', 'bahrain'), ('2024-01', 'bahrain'), ('2024-02', 'jeddah')) v(k, c)
			where o.kind = 'circuits.facts'`,
		`insert into analysis.teammate_h2h (output_id, event_key, season, round, constructor_id, constructor_name, driver_a, driver_b,
			quali_basis, quali_winner, race_winner, race_reason)
			select o.id, k, 2024, r, 'red_bull', 'Red Bull', 'max_verstappen', 'perez', 'qualifying', qw, rw, why
			from analysis.outputs o, (values ('2024-01', 1, 'perez', 'max_verstappen', ''), ('2024-02', 2, 'max_verstappen', null, 'perez retired')) v(k, r, qw, rw, why)
			where o.kind = 'teammates.h2h'`,
		// event-scope statistics at Bahrain (the fixture has season and career scopes only)
		`insert into analysis.stats (output_id, event_key, season, round, entity_type, entity_id, entity_name, scope,
			entries, starts, wins, podiums, poles, points, points_finishes, classified, retirements, disqualifications,
			laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles, runner_ups, finish_sum, finish_n)
			select output_id, k, left(k, 4)::int, 1, 'driver', 'max_verstappen', 'Max Verstappen', 'event',
			1, 1, 1, 1, 1, 25, 1, 1, 0, 0, 57, 0, 0, 0, 0, 0, 0, 1, 1
			from (select output_id from analysis.stats_current limit 1) o, (values ('2023-01'), ('2024-01')) v(k)`,
	} {
		if _, err := e.pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	lb := get[history.CircuitLeaderboard](t, b, "/api/v1/history/circuits/bahrain/leaderboard", "circuit-leaderboard")
	if len(lb.Rows) == 0 || lb.Rows[0].Counts.Starts < 1 {
		t.Fatalf("leaderboard: %+v", lb)
	}
	only := get[history.CircuitLeaderboard](t, b, "/api/v1/history/circuits/bahrain/leaderboard?from=2024&to=2024", "circuit-leaderboard")
	for _, r := range only.Rows {
		if r.Counts.Starts != 1 {
			t.Fatalf("2024 only: %+v", r)
		}
	}
	tm := get[history.TeammatesResponse](t, b, "/api/v1/seasons/2024/teammates", "season-teammates")
	if dp := get[history.DriverPaceResponse](t, b, "/api/v1/seasons/2024/driver-pace", "season-driver-pace"); dp.Season != 2024 {
		t.Fatalf("driver pace season = %d", dp.Season)
	}
	if len(tm.Pairs) != 1 {
		t.Fatalf("pairs: %+v", tm)
	}
	p := tm.Pairs[0]
	if p.Quali.A != 1 || p.Quali.B != 1 || p.Race.A != 1 || p.Race.Undecided != 1 || p.QualiStreak == nil || p.QualiStreak.Driver != "max_verstappen" ||
		p.RaceStreak == nil || p.RaceStreak.Count != 1 {
		t.Fatalf("pair: %+v", p)
	}
	if r := b.do("GET", "/api/v1/history/circuits/bahrain/leaderboard?entity=engine", ""); r.status != http.StatusUnprocessableEntity {
		t.Fatalf("bad entity: %d", r.status)
	}
}
