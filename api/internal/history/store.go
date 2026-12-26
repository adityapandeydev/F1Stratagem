package history

import (
	"context"
	"errors"
	"github.com/aditya/f1stratagem/api/internal/circuits"
	"net/http"
	"sort"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	sealedpkg "github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// sealed events are never served, whatever the database holds (the analysis service
// never computes them; this is the second line). The list is in package sealed.
func sealed() []string { return sealedpkg.Events() }

// IsSealed reports whether an event key is sealed.
func IsSealed(eventKey string) bool { return sealedpkg.Is(eventKey) }

const notSealed = `not (event_key = any($1))`

type Store struct{ pool *pgxpool.Pool }

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func notFound(format string, args ...any) error {
	return web.Errorf(http.StatusNotFound, "not_found", format, args...)
}

const countCols = `entries, starts, wins, podiums, poles, fastest_laps, points, points_finishes, classified,
	retirements, disqualifications, laps, sprint_starts, sprint_wins, sprint_podiums, one_twos, titles,
	runner_ups, best_finish, best_grid, top10s, finish_sum, finish_n, grid_sum, grid_n, quali_sum, quali_n, gained_sum,
	gained_n, worst_finish, car_starts`

func (c *Counts) dest() []any {
	return []any{&c.Entries, &c.Starts, &c.Wins, &c.Podiums, &c.Poles, &c.FastestLaps, &c.Points, &c.PointsFinishes,
		&c.Classified, &c.Retirements, &c.Disqualifications, &c.Laps, &c.SprintStarts, &c.SprintWins, &c.SprintPodiums,
		&c.OneTwos, &c.Titles, &c.RunnerUps, &c.BestFinish, &c.BestGrid, &c.Top10s, &c.FinishSum, &c.FinishN, &c.GridSum,
		&c.GridN, &c.QualiSum, &c.QualiN, &c.GainedSum, &c.GainedN, &c.WorstFinish, &c.CarStarts}
}

func fullName(given, family string) string {
	switch {
	case given == "":
		return family
	case family == "":
		return given
	}
	return given + " " + family
}

// event reads one (unsealed) event, from its Grand Prix results.
func (s *Store) event(ctx context.Context, key string) (Event, error) {
	if IsSealed(key) {
		return Event{}, notFound("no event %s", key)
	}
	var e Event
	err := s.pool.QueryRow(ctx, `
		select event_key, season, round, coalesce(race_name, ''), coalesce(circuit_id, ''),
		       coalesce(to_char(race_date, 'YYYY-MM-DD'), '')
		from analysis.event_results_current where event_key = $1 and session = 'race' limit 1`, key).
		Scan(&e.EventKey, &e.Season, &e.Round, &e.Name, &e.CircuitID, &e.Date)
	if errors.Is(err, pgx.ErrNoRows) {
		return Event{}, notFound("no event %s", key)
	}
	return e, err
}

// latestEvent is the latest unsealed event of the season (season 0: of all seasons)
// with a Grand Prix result: on a sprint weekend the sprint is published a day before
// the race, and an event is served only once its race is.
func (s *Store) latestEvent(ctx context.Context, season int) (string, error) {
	var key *string
	err := s.pool.QueryRow(ctx, `
		select max(event_key) from analysis.event_results_current
		where `+notSealed+` and session = 'race' and ($2 = 0 or season = $2)`, sealed(), season).Scan(&key)
	if err != nil {
		return "", err
	}
	if key == nil {
		if season == 0 {
			return "", notFound("no events published")
		}
		return "", notFound("no events in %d", season)
	}
	return *key, nil
}

// asOf resolves an as_of parameter: the given event (which must exist and, when
// season > 0, belong to it) or the latest event.
func (s *Store) asOf(ctx context.Context, param string, season int) (Event, error) {
	key := param
	if key == "" {
		var err error
		if key, err = s.latestEvent(ctx, season); err != nil {
			return Event{}, err
		}
	}
	e, err := s.event(ctx, key)
	if err != nil {
		return Event{}, err
	}
	if season > 0 && e.Season != season {
		return Event{}, web.Errorf(http.StatusUnprocessableEntity, "invalid_as_of", "event %s is not in the %d season", key, season)
	}
	return e, nil
}

// ---- seasons -----------------------------------------------------------------------

func (s *Store) Seasons(ctx context.Context) (SeasonsResponse, error) {
	out := SeasonsResponse{Seasons: []SeasonSummary{}}
	rows, err := s.pool.Query(ctx, `
		select season,
		       count(distinct event_key) filter (where session = 'race'),
		       count(distinct event_key) filter (where session = 'sprint')
		from analysis.event_results_current where `+notSealed+`
		group by season order by season`, sealed())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[int]int{}
	for rows.Next() {
		var x SeasonSummary
		if err := rows.Scan(&x.Season, &x.Rounds, &x.Sprints); err != nil {
			return out, err
		}
		idx[x.Season] = len(out.Seasons)
		out.Seasons = append(out.Seasons, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	champs, err := s.champions(ctx, 0)
	if err != nil {
		return out, err
	}
	for key, ref := range champs {
		if i, ok := idx[key.season]; ok {
			r := ref
			if key.championship == "drivers" {
				out.Seasons[i].DriversChampion = &r
			} else {
				out.Seasons[i].ConstructorsChampion = &r
			}
		}
	}
	if err := s.seasonLeaders(ctx, out.Seasons, idx); err != nil {
		return out, err
	}
	rows, err = s.pool.Query(ctx, `
		select season, bool_or(note is not null or jsonb_array_length(differences) > 0 or jsonb_array_length(penalties) > 0)
		from analysis.standings_notes_current group by season`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var has bool
		if err := rows.Scan(&season, &has); err != nil {
			return out, err
		}
		if i, ok := idx[season]; ok {
			out.Seasons[i].HasNotes = has
		}
	}
	return out, rows.Err()
}

// seasonLeaders fills each season's standings leaders after its latest published round.
func (s *Store) seasonLeaders(ctx context.Context, seasons []SeasonSummary, idx map[int]int) error {
	rows, err := s.pool.Query(ctx, `
		with latest as (
			select distinct on (season) season, event_key from analysis.standings_current
			where `+notSealed+` order by season, event_key desc)
		select distinct on (st.season, st.championship) st.season, st.championship, st.entity_id, st.entity_name,
		       coalesce(t.constructor_id, ''), coalesce(t.constructor_name, ''), st.points
		from analysis.standings_current st
		join latest l on l.event_key = st.event_key
		left join lateral (
			select r.constructor_id, r.constructor_name from analysis.event_results_current r
			where st.championship = 'drivers' and r.season = st.season and r.driver_id = st.entity_id
			  and r.session = 'race' and not (r.event_key = any($1))
			order by r.event_key desc limit 1) t on true
		where st.position = 1
		order by st.season, st.championship, st.entity_id`, sealed())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var championship, id, name, teamID, teamName string
		var points float64
		if err := rows.Scan(&season, &championship, &id, &name, &teamID, &teamName, &points); err != nil {
			return err
		}
		i, ok := idx[season]
		if !ok {
			continue
		}
		if championship == "drivers" {
			seasons[i].DriversLeader = &Leader{ID: id, Name: name, Constructor: Ref{ID: teamID, Name: teamName}}
			seasons[i].DriversPoints = &points
		} else if championship == "constructors" {
			seasons[i].ConstructorsLeader = &Ref{ID: id, Name: name}
			seasons[i].ConstructorsPoints = &points
		}
	}
	return rows.Err()
}

type champKey struct {
	season       int
	championship string
}

// champions are the title winners: credited in their season row at the scheduled
// finale (season 0: every season).
func (s *Store) champions(ctx context.Context, season int, types ...string) (map[champKey]Ref, error) {
	if len(types) == 0 {
		types = []string{"driver", "constructor"}
	}
	rows, err := s.pool.Query(ctx, `
		select season, entity_type, entity_id, entity_name from analysis.stats_current
		where scope = 'season' and titles > 0 and `+notSealed+` and ($2 = 0 or season = $2)
		  and entity_type = any($3)`, sealed(), season, types)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[champKey]Ref{}
	for rows.Next() {
		var k champKey
		var typ string
		var r Ref
		if err := rows.Scan(&k.season, &typ, &r.ID, &r.Name); err != nil {
			return nil, err
		}
		k.championship = typ + "s"
		out[k] = r
	}
	return out, rows.Err()
}

func (s *Store) Season(ctx context.Context, season int) (SeasonResponse, error) {
	out := SeasonResponse{Season: season, Events: []SeasonEvent{}, Championships: []Championship{}}
	rows, err := s.pool.Query(ctx, `
		select distinct on (event_key) event_key, season, round, coalesce(race_name, ''), coalesce(circuit_id, ''),
		       coalesce(to_char(race_date, 'YYYY-MM-DD'), ''),
		       coalesce((select country_code from ref.circuits c where c.id = r.circuit_id), '')
		from analysis.event_results_current r
		where `+notSealed+` and season = $2 and session = 'race' order by event_key`, sealed(), season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[string]int{}
	for rows.Next() {
		var e SeasonEvent
		if err := rows.Scan(&e.EventKey, &e.Season, &e.Round, &e.Name, &e.CircuitID, &e.Date, &e.CountryCode); err != nil {
			return out, err
		}
		e.CircuitCode = circuits.Code(e.CircuitID)
		e.Winners = []EventWinner{}
		idx[e.EventKey] = len(out.Events)
		out.Events = append(out.Events, e)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Events) == 0 {
		return out, notFound("no events in %d", season)
	}
	flag := func(sql string, set func(*SeasonEvent)) error {
		rows, err := s.pool.Query(ctx, sql, sealed(), season)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var key string
			if err := rows.Scan(&key); err != nil {
				return err
			}
			if i, ok := idx[key]; ok {
				set(&out.Events[i])
			}
		}
		return rows.Err()
	}
	if err := flag(`select distinct event_key from analysis.event_results_current where `+notSealed+` and season = $2 and session = 'sprint'`,
		func(e *SeasonEvent) { e.HasSprint = true }); err != nil {
		return out, err
	}
	if err := flag(`select distinct event_key from analysis.qualifying_results_current where `+notSealed+` and season = $2`,
		func(e *SeasonEvent) { e.HasQualifying = true }); err != nil {
		return out, err
	}
	winners, err := s.winners(ctx, `season = $2`, season)
	if err != nil {
		return out, err
	}
	for key, w := range winners {
		if i, ok := idx[key]; ok {
			out.Events[i].Winners = w
		}
	}

	champs, err := s.champions(ctx, season)
	if err != nil {
		return out, err
	}
	rows, err = s.pool.Query(ctx, `
		select championship, rules_text, note, sources, differences, penalties
		from analysis.standings_notes_current where season = $1 order by championship desc`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var c Championship
		if err := rows.Scan(&c.Championship, &c.Rules, &c.Note, &c.Sources, &c.Differences, &c.Penalties); err != nil {
			return out, err
		}
		if c.Sources == nil {
			c.Sources = []string{}
		}
		if c.Differences == nil {
			c.Differences = []Difference{}
		}
		if c.Penalties == nil {
			c.Penalties = []Penalty{}
		}
		for i := range c.Penalties {
			if c.Penalties[i].Sources == nil {
				c.Penalties[i].Sources = []string{}
			}
		}
		if r, ok := champs[champKey{season, c.Championship}]; ok {
			c.Champion = &r
		}
		out.Championships = append(out.Championships, c)
	}
	return out, rows.Err()
}

// winners of Grand Prix events matching where (with $2), by event key.
func (s *Store) winners(ctx context.Context, where string, arg any) (map[string][]EventWinner, error) {
	rows, err := s.pool.Query(ctx, `
		select event_key, driver_id, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''),
		       coalesce(constructor_id, ''), coalesce(constructor_name, '')
		from analysis.event_results_current
		where `+notSealed+` and session = 'race' and position = 1 and `+where+`
		order by event_key, driver_id`, sealed(), arg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]EventWinner{}
	for rows.Next() {
		var key, given, family string
		var w EventWinner
		if err := rows.Scan(&key, &w.Driver.ID, &given, &family, &w.Constructor.ID, &w.Constructor.Name); err != nil {
			return nil, err
		}
		w.Driver.Name = fullName(given, family)
		out[key] = append(out[key], w)
	}
	return out, rows.Err()
}

// ---- standings and season statistics -----------------------------------------------

func (s *Store) Standings(ctx context.Context, season int, championship, asOfParam string) (StandingsResponse, error) {
	out := StandingsResponse{Season: season, Championship: championship, Standings: []Standing{}}
	var latest *string
	if err := s.pool.QueryRow(ctx, `
		select max(event_key) from analysis.standings_current
		where `+notSealed+` and season = $2 and championship = $3`, sealed(), season, championship).Scan(&latest); err != nil {
		return out, err
	}
	if latest == nil {
		return out, notFound("no %s' championship standings in %d", championship, season)
	}
	out.LatestEventKey = *latest
	if asOfParam == "" {
		asOfParam = *latest
	}
	asOf, err := s.asOf(ctx, asOfParam, season)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	rows, err := s.pool.Query(ctx, `
		select position, position_text, entity_id, entity_name, points, gross_points, wins
		from analysis.standings_current where event_key = $1 and championship = $2
		order by position nulls last, points desc, entity_name`, asOf.EventKey, championship)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x Standing
		if err := rows.Scan(&x.Position, &x.PositionText, &x.ID, &x.Name, &x.Points, &x.GrossPoints, &x.Wins); err != nil {
			return out, err
		}
		out.Standings = append(out.Standings, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Standings) == 0 {
		return out, notFound("no standings after %s", asOf.EventKey)
	}
	return out, nil
}

func (s *Store) SeasonStats(ctx context.Context, season int, entity, asOfParam string) (SeasonStatsResponse, error) {
	out := SeasonStatsResponse{Season: season, Entity: entity, Rows: []EntityStat{}}
	asOf, err := s.asOf(ctx, asOfParam, season)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	rows, err := s.pool.Query(ctx, `
		select distinct on (entity_id) entity_id, entity_name, event_key, `+countCols+`
		from analysis.stats_current
		where `+notSealed+` and entity_type = $2 and scope = 'season' and season = $3 and event_key <= $4
		order by entity_id, event_key desc`, sealed(), entity, season, asOf.EventKey)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x EntityStat
		if err := rows.Scan(append([]any{&x.ID, &x.Name, &x.EventKey}, x.Counts.dest()...)...); err != nil {
			return out, err
		}
		out.Rows = append(out.Rows, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	// qualifying form: the last five races with a qualifying position, up to as_of
	form, err := s.pool.Query(ctx, `
		select entity_id, avg(q)::float8, count(*)::int from (
		  select entity_id, quali_sum::float8 / quali_n q,
		         row_number() over (partition by entity_id order by event_key desc) n
		  from analysis.stats_current
		  where `+notSealed+` and entity_type = $2 and scope = 'event' and season = $3 and event_key <= $4 and quali_n > 0) x
		where n <= 5 group by entity_id`, sealed(), entity, season, asOf.EventKey)
	if err != nil {
		return out, err
	}
	byID := map[string]int{}
	for i, r := range out.Rows {
		byID[r.ID] = i
	}
	for form.Next() {
		var id string
		var avg float64
		var n int
		if err := form.Scan(&id, &avg, &n); err != nil {
			form.Close()
			return out, err
		}
		if i, ok := byID[id]; ok {
			out.Rows[i].QualiForm, out.Rows[i].QualiFormN = &avg, n
		}
	}
	form.Close()
	if err := form.Err(); err != nil {
		return out, err
	}
	sort.SliceStable(out.Rows, func(i, j int) bool {
		a, b := out.Rows[i], out.Rows[j]
		if a.Counts.Points != b.Counts.Points {
			return a.Counts.Points > b.Counts.Points
		}
		if a.Counts.Wins != b.Counts.Wins {
			return a.Counts.Wins > b.Counts.Wins
		}
		return a.Name < b.Name
	})
	return out, nil
}

// ---- events ------------------------------------------------------------------------

func (s *Store) Event(ctx context.Context, key string) (EventResponse, error) {
	e, err := s.event(ctx, key)
	if err != nil {
		return EventResponse{}, err
	}
	out := EventResponse{Event: e, Sessions: []string{"race"}, Winners: []EventWinner{}}
	var sprint, qualifying bool
	if err := s.pool.QueryRow(ctx, `
		select exists (select 1 from analysis.event_results_current where event_key = $1 and session = 'sprint'),
		       exists (select 1 from analysis.qualifying_results_current where event_key = $1)`, key).Scan(&sprint, &qualifying); err != nil {
		return out, err
	}
	if sprint {
		out.Sessions = append(out.Sessions, "sprint")
	}
	if qualifying {
		out.Sessions = append(out.Sessions, "qualifying")
	}
	w, err := s.winners(ctx, `event_key = $2`, key)
	if err != nil {
		return out, err
	}
	if w[key] != nil {
		out.Winners = w[key]
	}
	err = s.pool.QueryRow(ctx, `
		select (select max(event_key) from analysis.event_results_current
		        where `+notSealed+` and session = 'race' and event_key < $2),
		       (select min(event_key) from analysis.event_results_current
		        where `+notSealed+` and session = 'race' and event_key > $2)`,
		sealed(), key).Scan(&out.Previous, &out.Next)
	return out, err
}

func (s *Store) Results(ctx context.Context, key, session string) (ResultsResponse, error) {
	out := ResultsResponse{Session: session, Results: []ResultRow{}}
	e, err := s.event(ctx, key)
	if err != nil {
		return out, err
	}
	out.Event = e
	rows, err := s.pool.Query(ctx, `
		select position, coalesce(position_text, ''), driver_id, driver_code, coalesce(driver_given_name, ''),
		       coalesce(driver_family_name, ''), driver_nationality, car_number, coalesce(constructor_id, ''),
		       coalesce(constructor_name, ''), grid, laps, status, time_text, time_ms, points,
		       fastest_lap_rank, fastest_lap_number, fastest_lap_time
		from analysis.event_results_current where event_key = $1 and session = $2
		order by position nulls last, driver_id`, key, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x ResultRow
		var fl FastestLap
		d := &x.Driver
		if err := rows.Scan(&x.Position, &x.PositionText, &d.ID, &d.Code, &d.GivenName, &d.FamilyName, &d.Nationality, &d.Number,
			&x.Constructor.ID, &x.Constructor.Name, &x.Grid, &x.Laps, &x.Status, &x.Time, &x.TimeMS, &x.Points,
			&fl.Rank, &fl.Lap, &fl.Time); err != nil {
			return out, err
		}
		if fl.Rank != nil || fl.Lap != nil || fl.Time != nil {
			x.FastestLap = &fl
		}
		out.Results = append(out.Results, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Results) == 0 {
		return out, notFound("no %s classification for %s", session, key)
	}
	return out, nil
}

func (s *Store) Qualifying(ctx context.Context, key string) (QualifyingResponse, error) {
	out := QualifyingResponse{Results: []QualifyingRow{}}
	e, err := s.event(ctx, key)
	if err != nil {
		return out, err
	}
	out.Event = e
	rows, err := s.pool.Query(ctx, `
		select position, driver_id, driver_code, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''),
		       driver_nationality, car_number, coalesce(constructor_id, ''), coalesce(constructor_name, ''), q1, q2, q3
		from analysis.qualifying_results_current where event_key = $1
		order by position nulls last, driver_id`, key)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x QualifyingRow
		d := &x.Driver
		if err := rows.Scan(&x.Position, &d.ID, &d.Code, &d.GivenName, &d.FamilyName, &d.Nationality, &d.Number,
			&x.Constructor.ID, &x.Constructor.Name, &x.Q1, &x.Q2, &x.Q3); err != nil {
			return out, err
		}
		out.Results = append(out.Results, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Results) == 0 {
		return out, notFound("no qualifying classification for %s", key)
	}
	return out, nil
}

// ---- drivers and constructors ------------------------------------------------------

// span reads the first and last event of an entity at or before asOf.
func (s *Store) span(ctx context.Context, column, id, asOf string) (first, last Event, err error) {
	var a, b *string
	if err = s.pool.QueryRow(ctx, `
		select min(event_key), max(event_key) from analysis.event_results_current
		where `+notSealed+` and `+column+` = $2 and event_key <= $3`, sealed(), id, asOf).Scan(&a, &b); err != nil {
		return
	}
	if a == nil {
		err = notFound("no %s %s as of %s", map[string]string{"driver_id": "driver", "constructor_id": "constructor"}[column], id, asOf)
		return
	}
	if first, err = s.event(ctx, *a); err != nil {
		return
	}
	last, err = s.event(ctx, *b)
	return
}

func (s *Store) career(ctx context.Context, entity, id, asOf string) (Counts, error) {
	var c Counts
	err := s.pool.QueryRow(ctx, `
		select `+countCols+` from analysis.stats_current
		where `+notSealed+` and entity_type = $2 and entity_id = $3 and scope = 'career' and event_key <= $4
		order by event_key desc limit 1`, sealed(), entity, id, asOf).Scan(c.dest()...)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, nil
	}
	return c, err
}

type seasonRow struct {
	season       int
	counts       Counts
	position     *int
	positionText *string
	points       *float64
	partners     []Ref
}

// seasons reads an entity's per-season figures as of asOf: the latest season row of
// each season, the championship position at that point and its teams or drivers.
func (s *Store) seasons(ctx context.Context, entity, id, asOf string) ([]*seasonRow, error) {
	rows, err := s.pool.Query(ctx, `
		select distinct on (season) season, `+countCols+` from analysis.stats_current
		where `+notSealed+` and entity_type = $2 and entity_id = $3 and scope = 'season' and event_key <= $4
		order by season, event_key desc`, sealed(), entity, id, asOf)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*seasonRow
	by := map[int]*seasonRow{}
	for rows.Next() {
		r := &seasonRow{partners: []Ref{}}
		if err := rows.Scan(append([]any{&r.season}, r.counts.dest()...)...); err != nil {
			return nil, err
		}
		out = append(out, r)
		by[r.season] = r
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `
		select distinct on (season) season, position, position_text, points from analysis.standings_current
		where `+notSealed+` and championship = $2 and entity_id = $3 and event_key <= $4
		order by season, event_key desc`, sealed(), entity+"s", id, asOf)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var pos *int
		var text string
		var pts float64
		if err := rows.Scan(&season, &pos, &text, &pts); err != nil {
			return nil, err
		}
		if r, ok := by[season]; ok {
			r.position, r.positionText, r.points = pos, &text, &pts
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var partnerSQL string
	if entity == "driver" {
		partnerSQL = `select season, constructor_id, max(constructor_name), min(event_key) as first
			from analysis.event_results_current
			where ` + notSealed + ` and driver_id = $2 and event_key <= $3 and constructor_id is not null
			group by season, constructor_id order by season, first, constructor_id`
	} else {
		partnerSQL = `select season, driver_id,
			       max(trim(coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, ''))), min(event_key) as first
			from analysis.event_results_current
			where ` + notSealed + ` and constructor_id = $2 and event_key <= $3
			group by season, driver_id order by season, first, driver_id`
	}
	rows, err = s.pool.Query(ctx, partnerSQL, sealed(), id, asOf)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var ref Ref
		var first string
		if err := rows.Scan(&season, &ref.ID, &ref.Name, &first); err != nil {
			return nil, err
		}
		if r, ok := by[season]; ok {
			r.partners = append(r.partners, ref)
		}
	}
	return out, rows.Err()
}

func (s *Store) Driver(ctx context.Context, id, asOfParam string) (DriverResponse, error) {
	out := DriverResponse{Seasons: []DriverSeason{}}
	asOf, err := s.asOf(ctx, asOfParam, 0)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	if out.FirstEvent, out.LastEvent, err = s.span(ctx, "driver_id", id, asOf.EventKey); err != nil {
		return out, err
	}
	p := &out.Driver
	if err := s.pool.QueryRow(ctx, `
		select driver_id, driver_code, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''), driver_nationality,
		       to_char(driver_date_of_birth, 'YYYY-MM-DD')
		from analysis.event_results_current where `+notSealed+` and driver_id = $2 and event_key <= $3
		order by event_key desc, session limit 1`, sealed(), id, asOf.EventKey).
		Scan(&p.ID, &p.Code, &p.GivenName, &p.FamilyName, &p.Nationality, &p.DateOfBirth); err != nil {
		return out, err
	}
	if out.Career, err = s.career(ctx, "driver", id, asOf.EventKey); err != nil {
		return out, err
	}
	seasons, err := s.seasons(ctx, "driver", id, asOf.EventKey)
	if err != nil {
		return out, err
	}
	for _, r := range seasons {
		out.Seasons = append(out.Seasons, DriverSeason{Season: r.season, Constructors: r.partners, Position: r.position,
			PositionText: r.positionText, ChampionshipPoints: r.points, Counts: r.counts})
	}
	return out, nil
}

func (s *Store) Constructor(ctx context.Context, id, asOfParam string) (ConstructorResponse, error) {
	out := ConstructorResponse{Seasons: []ConstructorSeason{}}
	asOf, err := s.asOf(ctx, asOfParam, 0)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	if out.FirstEvent, out.LastEvent, err = s.span(ctx, "constructor_id", id, asOf.EventKey); err != nil {
		return out, err
	}
	p := &out.Constructor
	if err := s.pool.QueryRow(ctx, `
		select constructor_id, coalesce(constructor_name, ''), constructor_nationality
		from analysis.event_results_current where `+notSealed+` and constructor_id = $2 and event_key <= $3
		order by event_key desc, session limit 1`, sealed(), id, asOf.EventKey).Scan(&p.ID, &p.Name, &p.Nationality); err != nil {
		return out, err
	}
	if out.Career, err = s.career(ctx, "constructor", id, asOf.EventKey); err != nil {
		return out, err
	}
	seasons, err := s.seasons(ctx, "constructor", id, asOf.EventKey)
	if err != nil {
		return out, err
	}
	for _, r := range seasons {
		out.Seasons = append(out.Seasons, ConstructorSeason{Season: r.season, Drivers: r.partners, Position: r.position,
			PositionText: r.positionText, ChampionshipPoints: r.points, Counts: r.counts})
	}
	return out, nil
}

// PublishedEvents provides metadata for analysis cards. Qualifying and sprint
// classifications can supply the event before the Sunday race is published.
func (s *Store) PublishedEvents(ctx context.Context, keys []string) (map[string]Event, error) {
	rows, err := s.pool.Query(ctx, `
		select distinct on (event_key) event_key, season, round, coalesce(race_name, ''), coalesce(circuit_id, ''),
			coalesce(to_char(race_date, 'YYYY-MM-DD'), '')
		from (
			select event_key, season, round, race_name, circuit_id, race_date, case session when 'race' then 0 else 2 end as priority
			from analysis.event_results_current where event_key = any($1)
			union all
			select event_key, season, round, race_name, circuit_id, race_date, 1
			from analysis.qualifying_results_current where event_key = any($1)
		) e where not (event_key = any($2)) order by event_key, priority`, keys, sealed())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := make(map[string]Event)
	for rows.Next() {
		var e Event
		if err = rows.Scan(&e.EventKey, &e.Season, &e.Round, &e.Name, &e.CircuitID, &e.Date); err != nil {
			return nil, err
		}
		events[e.EventKey] = e
	}
	return events, rows.Err()
}

// EventByKey reads one unsealed published event for the analysis endpoints.
func (s *Store) EventByKey(ctx context.Context, key string) (Event, error) {
	events, err := s.PublishedEvents(ctx, []string{key})
	if err != nil {
		return Event{}, err
	}
	if e, ok := events[key]; ok {
		return e, nil
	}
	return Event{}, notFound("no event %s", key)
}
