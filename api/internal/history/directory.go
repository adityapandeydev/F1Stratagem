package history

import (
	"context"
	"sort"
)

// DirectoryResponse lists every driver or constructor that started a championship race,
// with career figures, titles, and their standing in the latest season (the History
// directories).
type DirectoryResponse struct {
	// drivers or constructors
	Kind string `json:"kind"`
	// the latest season with standings; "active" means in its standings
	CurrentSeason int `json:"current_season"`
	// the latest published round the figures include
	AsOfEvent string           `json:"as_of_event"`
	Entries   []DirectoryEntry `json:"entries"`
}

type DirectoryEntry struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Nationality string `json:"nationality"`
	FirstSeason int    `json:"first_season"`
	LastSeason  int    `json:"last_season"`
	Active      bool   `json:"active"`
	// championship race weekends entered and started
	Entries int `json:"entries"`
	Starts  int `json:"starts"`
	Wins    int `json:"wins"`
	Podiums int `json:"podiums"`
	// the car that started from grid position 1
	Poles int `json:"poles"`
	// null when the career began before 2004 (earlier fastest laps are not in the
	// results source, so no complete count exists)
	FastestLaps *int    `json:"fastest_laps"`
	Points      float64 `json:"points"`
	Titles      int     `json:"titles"`
	TitleYears  []int   `json:"title_years"`
	RunnerUps   int     `json:"runner_ups"`
	// drivers: the team of their latest race (the colour of their name)
	LastTeam *Ref `json:"last_team"`
	// the latest season's standing; null when not in it
	Current *CurrentStanding `json:"current"`
}

type CurrentStanding struct {
	Position *int    `json:"position"`
	Points   float64 `json:"points"`
	// drivers: the team of their latest race that season
	Team *Ref `json:"team"`
}

// Directory builds the drivers' or constructors' directory.
func (s *Store) Directory(ctx context.Context, kind string) (DirectoryResponse, error) {
	entity := "driver"
	if kind == "constructors" {
		entity = "constructor"
	}
	out := DirectoryResponse{Kind: kind, Entries: []DirectoryEntry{}}
	rows, err := s.pool.Query(ctx, `
		with career as (
			select distinct on (entity_id) entity_id, entity_name, coalesce(entries, 0) entries, coalesce(starts, 0) starts,
			       coalesce(wins, 0) wins, coalesce(podiums, 0) podiums, coalesce(poles, 0) poles,
			       fastest_laps, coalesce(points, 0) points, coalesce(titles, 0) titles,
			       coalesce(runner_ups, 0) runner_ups
			from analysis.stats_current
			where scope = 'career' and entity_type = $2 and `+notSealed+`
			order by entity_id, event_key desc),
		span as (
			select entity_id, min(season) first_season, max(season) last_season from analysis.stats_current
			where scope = 'event' and entity_type = $2 and `+notSealed+` group by entity_id)
		select c.entity_id, c.entity_name, coalesce(sp.first_season, 0), coalesce(sp.last_season, 0), c.entries, c.starts,
		       c.wins, c.podiums, c.poles, c.fastest_laps, c.points, c.titles, c.runner_ups
		from career c left join span sp using (entity_id)`, sealed, entity)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var e DirectoryEntry
		if err := rows.Scan(&e.ID, &e.Name, &e.FirstSeason, &e.LastSeason, &e.Entries, &e.Starts, &e.Wins, &e.Podiums,
			&e.Poles, &e.FastestLaps, &e.Points, &e.Titles, &e.RunnerUps); err != nil {
			return out, err
		}
		e.TitleYears = []int{}
		out.Entries = append(out.Entries, e)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	idx := map[string]int{}
	for i, e := range out.Entries {
		idx[e.ID] = i
	}

	// nationality (and a driver's team) as of the latest race
	natCol, idCol := "driver_nationality", "driver_id"
	if entity == "constructor" {
		natCol, idCol = "constructor_nationality", "constructor_id"
	}
	rows, err = s.pool.Query(ctx, `
		select distinct on (`+idCol+`) `+idCol+`, coalesce(`+natCol+`, ''), coalesce(constructor_id, ''), coalesce(constructor_name, '')
		from analysis.event_results_current
		where session = 'race' and `+notSealed+` and `+idCol+` is not null order by `+idCol+`, event_key desc`, sealed)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id, nat, teamID, teamName string
		if err := rows.Scan(&id, &nat, &teamID, &teamName); err != nil {
			rows.Close()
			return out, err
		}
		if i, ok := idx[id]; ok {
			out.Entries[i].Nationality = nat
			if entity == "driver" && teamID != "" {
				out.Entries[i].LastTeam = &Ref{ID: teamID, Name: teamName}
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	champs, err := s.champions(ctx, 0)
	if err != nil {
		return out, err
	}
	for k, ref := range champs {
		if k.championship == kind {
			if i, ok := idx[ref.ID]; ok {
				out.Entries[i].TitleYears = append(out.Entries[i].TitleYears, k.season)
			}
		}
	}
	for i := range out.Entries {
		sort.Ints(out.Entries[i].TitleYears)
	}

	// the latest season's standings
	if err := s.pool.QueryRow(ctx, `
		select coalesce(max(event_key), '') from analysis.standings_current where `+notSealed, sealed).Scan(&out.AsOfEvent); err != nil {
		return out, err
	}
	if out.AsOfEvent == "" {
		return out, nil
	}
	rows, err = s.pool.Query(ctx, `
		select st.season, st.entity_id, st.position, st.points, t.constructor_id, t.constructor_name
		from analysis.standings_current st
		left join lateral (
			select r.constructor_id, r.constructor_name from analysis.event_results_current r
			where $3 = 'drivers' and r.season = st.season and r.driver_id = st.entity_id
			  and r.session = 'race' and not (r.event_key = any($1))
			order by r.event_key desc limit 1) t on true
		where st.event_key = $2 and st.championship = $3`, sealed, out.AsOfEvent, kind)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var id string
		var c CurrentStanding
		var teamID, teamName *string
		if err := rows.Scan(&season, &id, &c.Position, &c.Points, &teamID, &teamName); err != nil {
			return out, err
		}
		out.CurrentSeason = season
		if teamID != nil && teamName != nil {
			c.Team = &Ref{ID: *teamID, Name: *teamName}
		}
		if i, ok := idx[id]; ok {
			out.Entries[i].Current = &c
			out.Entries[i].Active = true
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	sort.SliceStable(out.Entries, func(a, b int) bool {
		x, y := out.Entries[a], out.Entries[b]
		if x.Wins != y.Wins {
			return x.Wins > y.Wins
		}
		return x.Name < y.Name
	})
	return out, nil
}
