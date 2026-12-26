package history

import (
	"context"
	"strconv"
	"time"

	"github.com/aditya/f1stratagem/api/internal/clock"
)

// AnalysisAfter: from the start of a race to its analysis, three days after the race. Until then the analysis service holds back
// everything but the result and the championship.
const AnalysisAfter = 66 * time.Hour

// RacesResponse is a season's races at a glance: each round's podium, pole and fastest
// lap (the face of a race card).
type RacesResponse struct {
	Season int           `json:"season"`
	Races  []RaceSummary `json:"races"`
}

type RaceSummary struct {
	Event SeasonEvent `json:"event"`
	// the drawing of the layout it was run on
	Drawing *string `json:"drawing"`
	// the top three of the race classification
	Podium []PodiumPlace `json:"podium"`
	// the car that started from grid position 1 (a fastest qualifier with a grid
	// penalty does not have pole; 2022 sprint weekends: the fastest qualifier)
	Pole *Achiever `json:"pole"`
	// before 2004 from the event's statistics (curated from F1DB), without a time; the
	// first of several drivers when it was tied
	FastestLap *Achiever `json:"fastest_lap"`
	// when the analysis of a race that has only its result so far appears; null once it is there
	AnalysisFrom *time.Time `json:"analysis_from"`
}

type PodiumPlace struct {
	Position    int    `json:"position"`
	Driver      Driver `json:"driver"`
	Constructor Ref    `json:"constructor"`
}

type Achiever struct {
	Driver      Driver  `json:"driver"`
	Constructor Ref     `json:"constructor"`
	Time        *string `json:"time"`
}

func (s *Store) Races(ctx context.Context, season int) (RacesResponse, error) {
	out := RacesResponse{Season: season, Races: []RaceSummary{}}
	cal, err := s.Season(ctx, season)
	if err != nil {
		return out, err
	}
	idx := map[string]int{}
	for i, e := range cal.Events {
		idx[e.EventKey] = i
		out.Races = append(out.Races, RaceSummary{Event: e, Podium: []PodiumPlace{}})
	}
	layouts, err := s.pool.Query(ctx, `select event_key, nullif(f1db_layout, '') from analysis.event_circuits_current where event_key like $1`, strconv.Itoa(season)+"-%")
	if err != nil {
		return out, err
	}
	for layouts.Next() {
		var key string
		var drawing *string
		if err := layouts.Scan(&key, &drawing); err != nil {
			layouts.Close()
			return out, err
		}
		if i, ok := idx[key]; ok {
			out.Races[i].Drawing = drawing
		}
	}
	layouts.Close()
	if err := layouts.Err(); err != nil {
		return out, err
	}
	now := clock.Now()
	waiting, err := s.pool.Query(ctx, `
		select e.key, e.start from (select c.season || '-' || lpad(c.round::text, 2, '0') as key, (x->>'start_utc')::timestamptz as start
			from ref.calendar_events c, jsonb_array_elements(c.sessions) x where c.season = $1 and c.round is not null and x->>'name' = 'Race') e
		where e.start between $2 and $3 and not exists (
			select from analysis.outputs o where o.current and o.kind = 'races.events' and o.scope_key like e.key || '-%')`,
		season, now.Add(-AnalysisAfter-4*24*time.Hour), now)
	if err != nil {
		return out, err
	}
	for waiting.Next() {
		var key string
		var start time.Time
		if err := waiting.Scan(&key, &start); err != nil {
			waiting.Close()
			return out, err
		}
		if i, ok := idx[key]; ok {
			from := start.Add(AnalysisAfter).UTC()
			out.Races[i].AnalysisFrom = &from
		}
	}
	waiting.Close()
	if err := waiting.Err(); err != nil {
		return out, err
	}
	const driverCols = `driver_id, driver_code, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''),
		driver_nationality, car_number, coalesce(constructor_id, ''), coalesce(constructor_name, '')`
	scanDriver := func(d *Driver, c *Ref) []any {
		return []any{&d.ID, &d.Code, &d.GivenName, &d.FamilyName, &d.Nationality, &d.Number, &c.ID, &c.Name}
	}
	rows, err := s.pool.Query(ctx, `
		select event_key, position, `+driverCols+` from analysis.event_results_current
		where `+notSealed+` and season = $2 and session = 'race' and position between 1 and 3
		order by event_key, position`, sealed(), season)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var key string
		var p PodiumPlace
		if err := rows.Scan(append([]any{&key, &p.Position}, scanDriver(&p.Driver, &p.Constructor)...)...); err != nil {
			rows.Close()
			return out, err
		}
		if i, ok := idx[key]; ok {
			out.Races[i].Podium = append(out.Races[i].Podium, p)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// pole: the driver credited with it in the event's statistics; fastest lap: rank 1 in
	// the results from 2004, before then the driver and car credited in the statistics
	rows, err = s.pool.Query(ctx, `
		select r.event_key, 'pole', null::text, `+driverCols+`
		from analysis.event_results_current r
		join analysis.stats_current st on st.event_key = r.event_key and st.entity_type = 'driver'
		  and st.scope = 'event' and st.entity_id = r.driver_id and st.poles > 0
		where not (r.event_key = any($1)) and r.season = $2 and r.session = 'race'
		union all
		select event_key, 'fastest', fastest_lap_time, `+driverCols+`
		from analysis.event_results_current
		where `+notSealed+` and season = $2 and session = 'race' and fastest_lap_rank = 1
		union all
		select r.event_key, 'fastest', null::text, `+driverCols+`
		from analysis.event_results_current r
		join analysis.stats_current st on st.event_key = r.event_key and st.entity_type = 'driver'
		  and st.scope = 'event' and st.entity_id = r.driver_id and st.fastest_laps > 0
		join analysis.stats_current sc on sc.event_key = r.event_key and sc.entity_type = 'constructor'
		  and sc.scope = 'event' and sc.entity_id = r.constructor_id and sc.fastest_laps > 0
		where not (r.event_key = any($1)) and r.season = $2 and r.season < 2004 and r.session = 'race'`, sealed(), season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, kind string
		a := &Achiever{}
		if err := rows.Scan(append([]any{&key, &kind, &a.Time}, scanDriver(&a.Driver, &a.Constructor)...)...); err != nil {
			return out, err
		}
		i, ok := idx[key]
		if !ok {
			continue
		}
		if kind == "pole" && out.Races[i].Pole == nil {
			out.Races[i].Pole = a
		} else if kind == "fastest" && out.Races[i].FastestLap == nil {
			out.Races[i].FastestLap = a
		}
	}
	return out, rows.Err()
}
