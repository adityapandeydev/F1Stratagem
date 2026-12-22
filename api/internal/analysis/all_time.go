package analysis

import (
	"context"
	"math"
	"sort"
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
	// one for every season: the highest rating after its last race, among the drivers with a place who raced in it
	Leaders []AllTimeLeader `json:"leaders"`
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
	// the rating after every race of the career: when (the season, and how far through its races) and how high
	At   []float64 `json:"at"`
	Line []int     `json:"line"`
}

// AllTimeLeader: who was rated highest when a season ended.
type AllTimeLeader struct {
	Season int       `json:"season"`
	Driver DriverRef `json:"driver"`
	Team   TeamRef   `json:"team"`
	Rating float64   `json:"rating"`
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
	out := AllTimeResponse{Drivers: []AllTimeDriver{}, Leaders: []AllTimeLeader{}}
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
		d := AllTimeDriver{At: []float64{}, Line: []int{}}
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
	if err := rows.Err(); err != nil {
		return out, err
	}
	return out, s.allTimeLines(ctx, &out)
}

// allTimeLines adds the rating after every race to the drivers with a place, and who was rated highest when each season ended.
func (s *Store) allTimeLines(ctx context.Context, out *AllTimeResponse) error {
	idx := map[string]int{}
	for i, d := range out.Drivers {
		idx[d.Driver.ID] = i
	}
	rounds := map[int]int{}
	split := func(event string) (int, int) {
		a, b, _ := strings.Cut(event, "-")
		season, _ := strconv.Atoi(a)
		round, _ := strconv.Atoi(b)
		return season, round
	}
	type point struct {
		driver, season, round int
		rating                float64
	}
	var points []point
	rows, err := s.pool.Query(ctx, `select driver_id, event_key, rating from analysis.all_time_changes_current where session = 'race' order by event_key, driver_id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, event string
		var rating float64
		if err := rows.Scan(&id, &event, &rating); err != nil {
			return err
		}
		season, round := split(event)
		rounds[season] = max(rounds[season], round)
		if i, ok := idx[id]; ok {
			points = append(points, point{i, season, round, rating})
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// a driver's last rating of each season
	last := map[int]map[int]float64{}
	for _, p := range points {
		d := &out.Drivers[p.driver]
		d.At = append(d.At, math.Round((float64(p.season)+(float64(p.round)-.5)/float64(rounds[p.season]))*1000)/1000)
		d.Line = append(d.Line, int(math.Round(p.rating)))
		if last[p.season] == nil {
			last[p.season] = map[int]float64{}
		}
		last[p.season][p.driver] = p.rating
	}
	teams, err := s.lastTeams(ctx)
	if err != nil {
		return err
	}
	for season, of := range last {
		best := -1
		for i, rating := range of {
			if best < 0 || rating > of[best] || rating == of[best] && i < best {
				best = i
			}
		}
		d := out.Drivers[best].Driver
		out.Leaders = append(out.Leaders, AllTimeLeader{Season: season, Driver: d, Team: teams[d.ID+"|"+strconv.Itoa(season)], Rating: of[best]})
	}
	sort.Slice(out.Leaders, func(a, b int) bool { return out.Leaders[a].Season < out.Leaders[b].Season })
	return nil
}

// lastTeams: every driver's team in their last race of a season, by "driver|season".
func (s *Store) lastTeams(ctx context.Context) (map[string]TeamRef, error) {
	rows, err := s.pool.Query(ctx, `select distinct on (driver_id, season) driver_id, season, coalesce(constructor_id, ''), coalesce(constructor_name, '')
		from analysis.event_results_current where session = 'race' and driver_id is not null order by driver_id, season, event_key desc`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]TeamRef{}
	for rows.Next() {
		var id string
		var season int
		var t TeamRef
		if err := rows.Scan(&id, &season, &t.ID, &t.Name); err != nil {
			return nil, err
		}
		out[id+"|"+strconv.Itoa(season)] = t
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
