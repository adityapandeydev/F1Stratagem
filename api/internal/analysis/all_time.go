package analysis

import (
	"context"
	"strconv"
	"strings"
)

// The all-time rating: one number for a driver's whole career, from every race and sprint since 1950. All figures come from the
// analysis output (ratings.all_time).

type AllTimeResponse struct {
	AsOf   string `json:"as_of_event"`
	Season int    `json:"season"`
	// the latest race counted
	Race string `json:"race"`
	// drivers with too few races for a place
	Unranked int `json:"unranked"`
	// by peak, highest first
	Drivers []AllTimeDriver `json:"drivers"`
}

// AllTimeDriver: the highest rating a driver held after a race and the one after the latest race, and how the races ended.
type AllTimeDriver struct {
	Driver DriverRef `json:"driver"`
	First  int       `json:"first_season"`
	Last   int       `json:"last_season"`
	// raced in the latest season; otherwise the last rating is final
	Racing bool        `json:"racing"`
	Peak   AllTimeMark `json:"peak"`
	Now    AllTimeMark `json:"now"`
	// points the last rating is below the peak (0: at the peak)
	Below float64 `json:"below_peak"`
	Races int     `json:"races"`
	// how they ended; not own: stops that were not the driver's doing
	Finished   int `json:"finished"`
	Mistakes   int `json:"own_mistakes"`
	Collisions int `json:"collisions"`
	NotOwn     int `json:"not_own"`
}

// AllTimeMark: a rating with its likely range, after which race, and the team then.
type AllTimeMark struct {
	Rating float64 `json:"rating"`
	Lo     float64 `json:"lo"`
	Hi     float64 `json:"hi"`
	Season int     `json:"season"`
	Race   string  `json:"race"`
	Team   TeamRef `json:"team"`
}

func (s *Store) AllTime(ctx context.Context) (AllTimeResponse, error) {
	out := AllTimeResponse{Drivers: []AllTimeDriver{}}
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = 'ratings.all_time' and current`).Scan(&asOf); err != nil {
		return out, err
	}
	if asOf == nil {
		return out, notFound("the all-time rating is not worked out yet")
	}
	out.AsOf = *asOf
	season, _, _ := strings.Cut(out.AsOf, "-")
	out.Season, _ = strconv.Atoi(season)
	_, names, _, teams, err := s.seats(ctx, 1950)
	if err != nil {
		return out, err
	}
	races, err := s.raceNames(ctx)
	if err != nil {
		return out, err
	}
	out.Race = races[out.AsOf]
	if err := s.pool.QueryRow(ctx, `select count(*) from analysis.all_time_ratings_current where peak is null`).Scan(&out.Unranked); err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select driver_id, first_season, last_season, races, finished, own_mistakes, collisions, not_own,
			peak, peak_lo, peak_hi, peak_event, peak_team, final, final_lo, final_hi, final_event, final_team
		from analysis.all_time_ratings_current where peak is not null order by peak desc, driver_id`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d AllTimeDriver
		var peak, now string
		if err := rows.Scan(&d.Driver.ID, &d.First, &d.Last, &d.Races, &d.Finished, &d.Mistakes, &d.Collisions, &d.NotOwn,
			&d.Peak.Rating, &d.Peak.Lo, &d.Peak.Hi, &peak, &d.Peak.Team.ID, &d.Now.Rating, &d.Now.Lo, &d.Now.Hi, &now, &d.Now.Team.ID); err != nil {
			return out, err
		}
		d.Driver.Name = names[d.Driver.ID]
		d.Racing = d.Last == out.Season
		d.Below = d.Peak.Rating - d.Now.Rating
		for _, m := range []struct {
			mark  *AllTimeMark
			event string
		}{{&d.Peak, peak}, {&d.Now, now}} {
			year, _, _ := strings.Cut(m.event, "-")
			m.mark.Season, _ = strconv.Atoi(year)
			m.mark.Race = races[m.event]
			m.mark.Team.Name = teams[m.mark.Team.ID+"|"+year]
		}
		out.Drivers = append(out.Drivers, d)
	}
	return out, rows.Err()
}

// raceNames: every Grand Prix by its event.
func (s *Store) raceNames(ctx context.Context) (map[string]string, error) {
	rows, err := s.pool.Query(ctx, `select distinct event_key, race_name from analysis.event_results_current where session = 'race'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var event string
		var name *string
		if err := rows.Scan(&event, &name); err != nil {
			return nil, err
		}
		if name != nil {
			out[event] = *name
		}
	}
	return out, rows.Err()
}
