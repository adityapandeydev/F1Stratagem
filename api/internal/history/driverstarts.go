package history

import "context"

// DriverStartsResponse is every Grand Prix a driver started, in race order.
type DriverStartsResponse struct {
	Driver    Ref           `json:"driver"`
	AsOfEvent string        `json:"as_of_event"`
	Starts    []DriverStart `json:"starts"`
}

// DriverStart is one Grand Prix. Outcome: won, podium, points, finished (without points), disqualified or out
// (retired, also when the fastest lap brought a point).
type DriverStart struct {
	EventKey string `json:"event_key"`
	Season   int    `json:"season"`
	Round    int    `json:"round"`
	Race     string `json:"race"`
	Team     Ref    `json:"team"`
	// null: from the pit lane, or not recorded
	Grid *int `json:"grid"`
	// the place in the classification; null when not in it
	Position *int   `json:"position"`
	Outcome  string `json:"outcome"`
	// the source's words for how the race ended
	Status string `json:"status"`
	Laps   int    `json:"laps"`
}

// DriverStarts reads the starts from the event statistics, so they add up to the career's figures.
func (s *Store) DriverStarts(ctx context.Context, id string) (DriverStartsResponse, error) {
	out := DriverStartsResponse{Starts: []DriverStart{}}
	rows, err := s.pool.Query(ctx, `
		select st.event_key, st.season, st.round, st.entity_name, coalesce(r.race_name, ''), coalesce(r.constructor_id, ''),
		       coalesce(r.constructor_name, ''), nullif(r.grid, 0), r.position, coalesce(r.status, ''), coalesce(r.laps, 0),
		       case when st.wins > 0 then 'won' when st.podiums > 0 then 'podium' when st.disqualifications > 0 then 'disqualified'
		            when st.retirements > 0 then 'out' when st.points_finishes > 0 then 'points' else 'finished' end
		from analysis.stats_current st
		left join lateral (
			select race_name, constructor_id, constructor_name, grid, position, status, laps from analysis.event_results_current x
			where x.event_key = st.event_key and x.session = 'race' and x.driver_id = st.entity_id
			order by x.position nulls last, x.laps desc limit 1) r on true
		where st.entity_type = 'driver' and st.scope = 'event' and st.entity_id = $2 and st.starts > 0
		  and not (st.event_key = any($1))
		order by st.event_key`, sealed(), id)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x DriverStart
		if err := rows.Scan(&x.EventKey, &x.Season, &x.Round, &out.Driver.Name, &x.Race, &x.Team.ID, &x.Team.Name, &x.Grid,
			&x.Position, &x.Status, &x.Laps, &x.Outcome); err != nil {
			return out, err
		}
		out.Starts = append(out.Starts, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Starts) == 0 {
		return out, notFound("no starts of driver %s", id)
	}
	out.Driver.ID, out.AsOfEvent = id, out.Starts[len(out.Starts)-1].EventKey
	return out, nil
}
