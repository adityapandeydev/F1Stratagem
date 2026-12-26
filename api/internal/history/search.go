package history

import (
	"context"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// SearchIndex is everything the search box finds by name, small enough to load once: the page matches what is typed
// against it, so results appear with every letter.
type SearchIndex struct {
	Season   int             `json:"season"`
	Drivers  []SearchDriver  `json:"drivers"`
	Teams    []SearchTeam    `json:"teams"`
	Circuits []SearchCircuit `json:"circuits"`
	Races    []SearchRace    `json:"races"`
	// each season's champion, the leader while it runs
	Seasons []SearchSeason `json:"seasons"`
}

type SearchDriver struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Family      string  `json:"family"`
	Code        *string `json:"code"`
	Number      *string `json:"number"`
	Nationality string  `json:"nationality"`
	FirstSeason int     `json:"first_season"`
	LastSeason  int     `json:"last_season"`
	Starts      int     `json:"starts"`
	Titles      int     `json:"titles"`
	Wins        int     `json:"wins"`
	Poles       int     `json:"poles"`
	// the team of the latest race
	Team *Ref `json:"team"`
	// the place in the latest season's championship; null when not in it
	Position *int `json:"position"`
}

type SearchTeam struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	FirstSeason int    `json:"first_season"`
	LastSeason  int    `json:"last_season"`
	Starts      int    `json:"starts"`
	Titles      int    `json:"titles"`
	Wins        int    `json:"wins"`
	Poles       int    `json:"poles"`
}

type SearchCircuit struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Code        string  `json:"code"`
	Locality    string  `json:"locality"`
	Country     string  `json:"country"`
	Races       int     `json:"races"`
	FirstSeason *int    `json:"first_season"`
	LastSeason  *int    `json:"last_season"`
	Drawing     *string `json:"drawing"`
}

type SearchRace struct {
	Season    int    `json:"season"`
	Round     int    `json:"round"`
	Name      string `json:"name"`
	CircuitID string `json:"circuit_id"`
	Date      string `json:"date"`
	// driver ids; more than one when a car was shared
	Winners []string `json:"winners"`
	Second  *string  `json:"second"`
	// the second car's time as published ("+0.526", "+1 lap"); null when there is none
	Margin *string `json:"margin"`
}

type SearchSeason struct {
	Season   int  `json:"season"`
	Rounds   int  `json:"rounds"`
	Champion *Ref `json:"champion"`
	Leader   *Ref `json:"leader"`
}

// SearchIndex gathers the index from the same figures the History pages show.
func (s *Store) SearchIndex(ctx context.Context) (SearchIndex, error) {
	out := SearchIndex{Drivers: []SearchDriver{}, Teams: []SearchTeam{}, Circuits: []SearchCircuit{}, Races: []SearchRace{}, Seasons: []SearchSeason{}}
	drivers, err := s.Directory(ctx, "drivers")
	if err != nil {
		return out, err
	}
	out.Season = drivers.CurrentSeason
	idx := map[string]int{}
	for _, d := range drivers.Entries {
		e := SearchDriver{ID: d.ID, Name: d.Name, Nationality: d.Nationality, FirstSeason: d.FirstSeason, LastSeason: d.LastSeason,
			Starts: d.Starts, Titles: d.Titles, Wins: d.Wins, Poles: d.Poles, Team: d.LastTeam}
		if d.Current != nil {
			e.Position = d.Current.Position
		}
		idx[d.ID] = len(out.Drivers)
		out.Drivers = append(out.Drivers, e)
	}
	rows, err := s.pool.Query(ctx, `select distinct on (driver_id) driver_id, driver_code, car_number, coalesce(driver_family_name, '') from analysis.event_results_current
		where `+notSealed+` and session = 'race' and driver_id is not null order by driver_id, event_key desc`, sealed())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id, family string
		var code, number *string
		if err := rows.Scan(&id, &code, &number, &family); err != nil {
			rows.Close()
			return out, err
		}
		if i, ok := idx[id]; ok {
			out.Drivers[i].Code, out.Drivers[i].Number, out.Drivers[i].Family = code, number, family
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	teams, err := s.Directory(ctx, "constructors")
	if err != nil {
		return out, err
	}
	for _, t := range teams.Entries {
		out.Teams = append(out.Teams, SearchTeam{ID: t.ID, Name: t.Name, FirstSeason: t.FirstSeason, LastSeason: t.LastSeason,
			Starts: t.Starts, Titles: t.Titles, Wins: t.Wins, Poles: t.Poles})
	}

	list, err := s.circuitEntries(ctx, "")
	if err != nil {
		return out, err
	}
	for _, c := range list {
		out.Circuits = append(out.Circuits, SearchCircuit{ID: c.ID, Name: c.Name, Code: circuits.Code(c.ID), Locality: c.Locality, Country: c.Country,
			Races: c.Races, FirstSeason: c.FirstSeason, LastSeason: c.LastSeason, Drawing: c.Drawing})
	}

	rows, err = s.pool.Query(ctx, `
		select season, round, coalesce(max(race_name), ''), coalesce(max(circuit_id), ''), coalesce(to_char(max(race_date), 'YYYY-MM-DD'), ''),
		       coalesce(array_agg(driver_id) filter (where position = 1), '{}'), (array_agg(driver_id) filter (where position = 2))[1],
		       (array_agg(time_text) filter (where position = 2))[1]
		from analysis.event_results_current
		where `+notSealed+` and session = 'race' group by season, round order by season desc, round desc`, sealed())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r SearchRace
		if err := rows.Scan(&r.Season, &r.Round, &r.Name, &r.CircuitID, &r.Date, &r.Winners, &r.Second, &r.Margin); err != nil {
			return out, err
		}
		out.Races = append(out.Races, r)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}

	seasons, err := s.Seasons(ctx)
	if err != nil {
		return out, err
	}
	for i := len(seasons.Seasons) - 1; i >= 0; i-- {
		x := seasons.Seasons[i]
		e := SearchSeason{Season: x.Season, Rounds: x.Rounds, Champion: x.DriversChampion}
		if x.DriversLeader != nil {
			e.Leader = &Ref{ID: x.DriversLeader.ID, Name: x.DriversLeader.Name}
		}
		out.Seasons = append(out.Seasons, e)
	}
	return out, nil
}
