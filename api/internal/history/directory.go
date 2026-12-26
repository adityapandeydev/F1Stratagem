package history

import (
	"context"
	"sort"
	"strings"
	"unicode"
)

// DirectoryResponse lists every driver, constructor, engine (by the company that built
// it) or nation (drivers' nationality) that started a championship race, with career
// figures, titles, and their standing in the latest season (the History directories).
// Engines and nations count over all their cars; their titles are the drivers'
// championships won with that engine or by a driver of that nationality.
type DirectoryResponse struct {
	// drivers, constructors, engines or nations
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
	// engines: the constructors' championships won with this engine (empty otherwise)
	ConstructorTitleYears []int `json:"constructor_title_years"`
	// engines: every season it raced in (empty otherwise)
	Years []EngineYear `json:"years"`
	// drivers, constructors and nations: every season with a start (empty for engines, see years)
	Seasons []CareerSeason `json:"seasons"`
	// nations: drivers who started a race, race winners, and world champions
	Drivers   int `json:"drivers"`
	Winners   int `json:"winners"`
	Champions int `json:"champions"`
	// the latest season's standing; null when not in it
	Current *CurrentStanding `json:"current"`
}

// CareerSeason is one season of a career: the Grands Prix started, the wins, and for drivers the team they started most of them for.
type CareerSeason struct {
	Season int  `json:"season"`
	Races  int  `json:"races"`
	Wins   int  `json:"wins"`
	Team   *Ref `json:"team"`
}

type CurrentStanding struct {
	Position *int    `json:"position"`
	Points   float64 `json:"points"`
	// drivers: the team of their latest race that season
	Team *Ref `json:"team"`
}

// Directory builds the drivers' or constructors' directory.
func (s *Store) Directory(ctx context.Context, kind string) (DirectoryResponse, error) {
	entity := map[string]string{"drivers": "driver", "constructors": "constructor", "engines": "engine", "nations": "nation"}[kind]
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
		from career c left join span sp using (entity_id)`, sealed(), entity)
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
		e.TitleYears, e.ConstructorTitleYears, e.Years, e.Seasons = []int{}, []int{}, []EngineYear{}, []CareerSeason{}
		out.Entries = append(out.Entries, e)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	idx := map[string]int{}
	for i, e := range out.Entries {
		idx[e.ID] = i
	}

	if entity == "driver" || entity == "constructor" {
		if err := s.nationalities(ctx, entity, out.Entries, idx); err != nil {
			return out, err
		}
	}

	if entity != "engine" {
		if err := s.careerSeasons(ctx, entity, out.Entries, idx); err != nil {
			return out, err
		}
	}

	champs, err := s.champions(ctx, 0, entity)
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

	if kind == "engines" || kind == "nations" {
		if err := s.groupExtras(ctx, kind, out.Entries, idx); err != nil {
			return out, err
		}
		if err := s.groupCurrent(ctx, kind, &out, idx); err != nil {
			return out, err
		}
		sortDirectory(out.Entries)
		return out, nil
	}

	// the latest season's standings
	if err := s.pool.QueryRow(ctx, `
		select coalesce(max(event_key), '') from analysis.standings_current where `+notSealed, sealed()).Scan(&out.AsOfEvent); err != nil {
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
		where st.event_key = $2 and st.championship = $3`, sealed(), out.AsOfEvent, kind)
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
	sortDirectory(out.Entries)
	return out, nil
}

func sortDirectory(entries []DirectoryEntry) {
	sort.SliceStable(entries, func(a, b int) bool {
		x, y := entries[a], entries[b]
		if x.Wins != y.Wins {
			return x.Wins > y.Wins
		}
		return x.Name < y.Name
	})
}

var groupingOf = map[string]string{"engines": "engine_builder", "nations": "nation"}

// groupExtras adds engines' constructors' titles (the champion team's engine at the
// season's last round) and nations' driver, winner and champion counts.
func (s *Store) groupExtras(ctx context.Context, kind string, entries []DirectoryEntry, idx map[string]int) error {
	if kind == "engines" {
		champs, err := s.champions(ctx, 0)
		if err != nil {
			return err
		}
		rows, err := s.pool.Query(ctx, `
			with last as (
				select season, max(event_key) event_key from analysis.group_standings_current
				where grouping = 'engine_builder' and `+notSealed+` group by season)
			select g.season, g.group_id, m->>'id'
			from analysis.group_standings_current g join last l using (event_key)
			cross join lateral jsonb_array_elements(g.members) m
			where g.grouping = 'engine_builder'`, sealed())
		if err != nil {
			return err
		}
		defer rows.Close()
		engineOf := map[champKey]string{}
		for rows.Next() {
			var season int
			var group, team string
			if err := rows.Scan(&season, &group, &team); err != nil {
				return err
			}
			engineOf[champKey{season, team}] = group
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for k, ref := range champs {
			if k.championship != "constructors" {
				continue
			}
			if i, ok := idx[engineOf[champKey{k.season, ref.ID}]]; ok {
				entries[i].ConstructorTitleYears = append(entries[i].ConstructorTitleYears, k.season)
			}
		}
		for i := range entries {
			sort.Ints(entries[i].ConstructorTitleYears)
		}
		return s.engineYears(ctx, entries, idx)
	}
	// nations: from every driver's career and latest nationality
	rows, err := s.pool.Query(ctx, `
		with nat as (
			select distinct on (driver_id) driver_id, coalesce(driver_nationality, '') nationality
			from analysis.event_results_current where session = 'race' and `+notSealed+` and driver_id is not null
			order by driver_id, event_key desc),
		career as (
			select distinct on (entity_id) entity_id, starts, wins, titles from analysis.stats_current
			where scope = 'career' and entity_type = 'driver' and `+notSealed+` order by entity_id, event_key desc)
		select n.nationality, count(*) filter (where c.starts > 0), count(*) filter (where c.wins > 0),
		       count(*) filter (where c.titles > 0)
		from nat n join career c on c.entity_id = n.driver_id group by n.nationality`, sealed())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var nationality string
		var drivers, winners, champions int
		if err := rows.Scan(&nationality, &drivers, &winners, &champions); err != nil {
			return err
		}
		if i, ok := idx[slug(nationality)]; ok {
			entries[i].Drivers += drivers
			entries[i].Winners += winners
			entries[i].Champions += champions
		}
	}
	return rows.Err()
}

// groupCurrent fills the latest season's engine or nation standings.
func (s *Store) groupCurrent(ctx context.Context, kind string, out *DirectoryResponse, idx map[string]int) error {
	if err := s.pool.QueryRow(ctx, `
		select coalesce(max(event_key), '') from analysis.group_standings_current where grouping = $2 and `+notSealed,
		sealed(), groupingOf[kind]).Scan(&out.AsOfEvent); err != nil || out.AsOfEvent == "" {
		return err
	}
	rows, err := s.pool.Query(ctx, `
		select season, group_id, position, points from analysis.group_standings_current
		where event_key = $1 and grouping = $2`, out.AsOfEvent, groupingOf[kind])
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var c CurrentStanding
		var id string
		if err := rows.Scan(&out.CurrentSeason, &id, &c.Position, &c.Points); err != nil {
			return err
		}
		if i, ok := idx[id]; ok {
			out.Entries[i].Current = &c
			out.Entries[i].Active = true
		}
	}
	return rows.Err()
}

// slug is the analysis service's group id of a name ("New Zealander" -> "new-zealander").
func slug(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		} else if b.Len() > 0 && !strings.HasSuffix(b.String(), "-") {
			b.WriteByte('-')
		}
	}
	return strings.TrimRight(b.String(), "-")
}

// careerSeasons adds every season with a start to the entries.
func (s *Store) careerSeasons(ctx context.Context, entity string, entries []DirectoryEntry, idx map[string]int) error {
	rows, err := s.pool.Query(ctx, `
		with teams as (
			select distinct on (driver_id, season) driver_id, season, constructor_id, constructor_name from (
				select driver_id, season, constructor_id, max(constructor_name) constructor_name, count(*) n, max(event_key) last
				from analysis.event_results_current
				where $2 = 'driver' and session = 'race' and `+notSealed+` and driver_id is not null group by 1, 2, 3) t
			order by driver_id, season, n desc, last desc)
		select x.entity_id, x.season, x.races, x.wins, t.constructor_id, t.constructor_name from (
			select entity_id, season, count(*) filter (where starts > 0) races, coalesce(sum(wins), 0)::int wins
			from analysis.stats_current where scope = 'event' and entity_type = $2 and `+notSealed+` group by 1, 2) x
		left join teams t on t.driver_id = x.entity_id and t.season = x.season
		where x.races > 0 order by x.entity_id, x.season`, sealed(), entity)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var c CareerSeason
		var teamID, teamName *string
		if err := rows.Scan(&id, &c.Season, &c.Races, &c.Wins, &teamID, &teamName); err != nil {
			return err
		}
		if teamID != nil && teamName != nil {
			c.Team = &Ref{ID: *teamID, Name: *teamName}
		}
		if i, ok := idx[id]; ok {
			entries[i].Seasons = append(entries[i].Seasons, c)
		}
	}
	return rows.Err()
}

// nationalities fills each driver's or constructor's nationality (and a driver's team) as
// of their latest race.
func (s *Store) nationalities(ctx context.Context, entity string, entries []DirectoryEntry, idx map[string]int) error {
	natCol, idCol := "driver_nationality", "driver_id"
	if entity == "constructor" {
		natCol, idCol = "constructor_nationality", "constructor_id"
	}
	rows, err := s.pool.Query(ctx, `
		select distinct on (`+idCol+`) `+idCol+`, coalesce(`+natCol+`, ''), coalesce(constructor_id, ''), coalesce(constructor_name, '')
		from analysis.event_results_current
		where session = 'race' and `+notSealed+` and `+idCol+` is not null order by `+idCol+`, event_key desc`, sealed())
	if err != nil {
		return err
	}
	for rows.Next() {
		var id, nat, teamID, teamName string
		if err := rows.Scan(&id, &nat, &teamID, &teamName); err != nil {
			rows.Close()
			return err
		}
		if i, ok := idx[id]; ok {
			entries[i].Nationality = nat
			if entity == "driver" && teamID != "" {
				entries[i].LastTeam = &Ref{ID: teamID, Name: teamName}
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	return nil
}
