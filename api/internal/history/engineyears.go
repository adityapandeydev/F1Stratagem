package history

import (
	"context"
	"sort"
)

// EngineYear is one season of an engine maker: the Grands Prix at least one of its cars started, the wins and who won them.
type EngineYear struct {
	Season  int            `json:"season"`
	Races   int            `json:"races"`
	Wins    int            `json:"wins"`
	Winners []EngineWinner `json:"winners"`
}

type EngineWinner struct {
	Driver Ref `json:"driver"`
	Team   Ref `json:"team"`
	Wins   int `json:"wins"`
}

// engineYears adds every season to the engine makers' entries.
func (s *Store) engineYears(ctx context.Context, entries []DirectoryEntry, idx map[string]int) error {
	rows, err := s.pool.Query(ctx, `
		select entity_id, season, count(*) filter (where starts > 0), coalesce(sum(wins), 0)::int from analysis.stats_current
		where scope = 'event' and entity_type = 'engine' and `+notSealed+` group by entity_id, season order by entity_id, season`, sealed())
	if err != nil {
		return err
	}
	defer rows.Close()
	type key struct {
		entry, season int
	}
	at := map[key]*EngineYear{}
	years := map[int][]*EngineYear{}
	for rows.Next() {
		var id string
		y := EngineYear{Winners: []EngineWinner{}}
		if err := rows.Scan(&id, &y.Season, &y.Races, &y.Wins); err != nil {
			return err
		}
		if i, ok := idx[id]; ok {
			years[i] = append(years[i], &y)
			at[key{i, y.Season}] = &y
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	won, err := s.pool.Query(ctx, `
		select e.engine_builder, r.season, r.driver_id, max(trim(coalesce(r.driver_given_name, '') || ' ' || coalesce(r.driver_family_name, ''))),
		       coalesce(r.constructor_id, ''), coalesce(max(r.constructor_name), ''), count(*)
		from analysis.event_results_current r
		join analysis.reliability_current e on e.event_key = r.event_key and e.driver_id = r.driver_id and e.constructor_id = r.constructor_id
		where r.session = 'race' and r.position = 1 and not (r.event_key = any($1))
		group by 1, 2, 3, 5`, sealed())
	if err != nil {
		return err
	}
	defer won.Close()
	for won.Next() {
		var builder string
		var season int
		var w EngineWinner
		if err := won.Scan(&builder, &season, &w.Driver.ID, &w.Driver.Name, &w.Team.ID, &w.Team.Name, &w.Wins); err != nil {
			return err
		}
		if i, ok := idx[slug(builder)]; ok {
			if y := at[key{i, season}]; y != nil {
				y.Winners = append(y.Winners, w)
			}
		}
	}
	if err := won.Err(); err != nil {
		return err
	}
	for i, list := range years {
		for _, y := range list {
			sort.Slice(y.Winners, func(a, b int) bool {
				p, q := y.Winners[a], y.Winners[b]
				if p.Wins != q.Wins {
					return p.Wins > q.Wins
				}
				return p.Driver.Name < q.Driver.Name
			})
			entries[i].Years = append(entries[i].Years, *y)
		}
	}
	return nil
}
