package history

import (
	"context"
	"sort"
)

// PointsFlowResponse: every point of a season's races and sprints, by the nation, driver, team and engine it was scored with.
// These are the points of the results; a championship that dropped results, counted one car of a team or excluded one counts less.
type PointsFlowResponse struct {
	Season int    `json:"season"`
	AsOf   Event  `json:"as_of"`
	Flows  []Flow `json:"flows"`
	// Without: the drivers who started and have no point yet.
	Without []Ref `json:"without"`
}

// Flow is one driver's points in one team's car with one engine, most first.
type Flow struct {
	Nation string  `json:"nation"`
	Driver Ref     `json:"driver"`
	Code   string  `json:"code"`
	Team   Ref     `json:"team"`
	Engine Ref     `json:"engine"`
	Points float64 `json:"points"`
}

func (s *Store) PointsFlow(ctx context.Context, season int, asOfParam string) (PointsFlowResponse, error) {
	out := PointsFlowResponse{Season: season, Flows: []Flow{}, Without: []Ref{}}
	latest, err := s.Standings(ctx, season, "drivers", asOfParam)
	if err != nil {
		return out, err
	}
	out.AsOf = latest.AsOf
	rows, err := s.pool.Query(ctx, `
		select coalesce(max(r.driver_nationality), 'Not known'), r.driver_id,
		       max(trim(coalesce(r.driver_given_name, '') || ' ' || coalesce(r.driver_family_name, ''))), coalesce(max(r.driver_code), ''),
		       coalesce(r.constructor_id, ''), coalesce((array_agg(r.constructor_name order by r.event_key desc))[1], ''),
		       coalesce(e.engine_builder, 'Not known'), sum(coalesce(r.points, 0))::float8
		from analysis.event_results_current r
		left join lateral (select engine_builder from analysis.reliability_current e where e.event_key = r.event_key and e.driver_id = r.driver_id
		                   and e.constructor_id = r.constructor_id limit 1) e on true
		where r.season = $2 and r.event_key <= $3 and r.session in ('race', 'sprint') and `+notSealed+`
		group by r.driver_id, r.constructor_id, e.engine_builder order by 8 desc, r.driver_id`, sealed, season, out.AsOf.EventKey)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	names, scored := map[string]string{}, map[string]bool{}
	for rows.Next() {
		var f Flow
		if err := rows.Scan(&f.Nation, &f.Driver.ID, &f.Driver.Name, &f.Code, &f.Team.ID, &f.Team.Name, &f.Engine.Name, &f.Points); err != nil {
			return out, err
		}
		names[f.Driver.ID] = f.Driver.Name
		if f.Points > 0 {
			f.Engine.ID = slug(f.Engine.Name)
			scored[f.Driver.ID] = true
			out.Flows = append(out.Flows, f)
		}
	}
	for id, name := range names {
		if !scored[id] {
			out.Without = append(out.Without, Ref{ID: id, Name: name})
		}
	}
	sort.Slice(out.Without, func(i, j int) bool { return out.Without[i].ID < out.Without[j].ID })
	return out, rows.Err()
}
