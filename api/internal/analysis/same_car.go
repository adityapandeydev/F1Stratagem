package analysis

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// The same car with an average driver in it: how many of their races the winners since 1996 would have won then. The figures come from the
// analysis job drivers.same_car; the API adds the names, the teams each win was taken with, and the wins before the measured seasons.

type SameCarResponse struct {
	AsOf        string    `json:"as_of"`
	FirstSeason int       `json:"first_season"`
	LastSeason  int       `json:"last_season"`
	Careers     []SameCar `json:"careers"`
	Seasons     []SameCar `json:"seasons"`
}

// SameCar is one driver over all measured seasons, or in one of them.
type SameCar struct {
	// Place: by the wins the driver added (wins less average).
	Place  int       `json:"place"`
	Driver DriverRef `json:"driver"`
	First  int       `json:"first"`
	Last   int       `json:"last"`
	Starts int       `json:"starts"`
	Wins   int       `json:"wins"`
	// Average: the wins of an average driver in the same cars; Low and High: its 80 % range.
	Average float64 `json:"average"`
	Low     float64 `json:"low"`
	High    float64 `json:"high"`
	// Team: the one the wins of a season were taken with; of a career the last one.
	Team TeamRef `json:"team"`
	// Won: the wins in order, by season and team.
	Won []SameCarWins `json:"won"`
	// Earlier: wins before the measured seasons.
	Earlier int `json:"earlier"`
}

type SameCarWins struct {
	Season int    `json:"season"`
	Team   string `json:"team"`
	Wins   int    `json:"wins"`
}

// SameCar serves GET /same-car.
func (s *Store) SameCar(ctx context.Context) (SameCarResponse, error) {
	out := SameCarResponse{Careers: []SameCar{}, Seasons: []SameCar{}}
	type team struct {
		ref          TeamRef
		season, wins int
	}
	names, teams := map[string]string{}, map[string][]team{}
	rows, err := s.pool.Query(ctx, `select driver_id, max(driver_given_name || ' ' || driver_family_name), season, constructor_id, max(constructor_name), count(*) filter (where position = 1)
		from analysis.event_results_current where session = 'race' and driver_id in (select driver_id from analysis.same_car_current)
		group by driver_id, season, constructor_id order by driver_id, season, max(event_key)`)
	if err != nil {
		return out, err
	}
	var id, name string
	var t team
	if _, err = pgx.ForEachRow(rows, []any{&id, &name, &t.season, &t.ref.ID, &t.ref.Name, &t.wins}, func() error {
		names[id], teams[id] = name, append(teams[id], t)
		return nil
	}); err != nil {
		return out, err
	}
	if err = s.pool.QueryRow(ctx, `select coalesce(max(as_of_event), '') from analysis.outputs where kind = 'drivers.same_car' and current`).Scan(&out.AsOf); err != nil {
		return out, err
	}
	rows, err = s.pool.Query(ctx, `select place, driver_id, season, starts, wins, average, low, high, (select min(season) from analysis.same_car_current), (select max(season) from analysis.event_results_current where session = 'race')
		from analysis.same_car_current order by season is not null, place`)
	if err != nil {
		return out, err
	}
	var r SameCar
	var season *int
	_, err = pgx.ForEachRow(rows, []any{&r.Place, &r.Driver.ID, &season, &r.Starts, &r.Wins, &r.Average, &r.Low, &r.High, &out.FirstSeason, &out.LastSeason}, func() error {
		x := r
		x.Driver.Name = names[x.Driver.ID]
		x.Average, x.Low, x.High = to(x.Average, 2), to(x.Low, 2), to(x.High, 2)
		x.Won = []SameCarWins{}
		for _, t := range teams[x.Driver.ID] {
			if t.season < out.FirstSeason {
				x.Earlier += t.wins
				continue
			}
			if season != nil && t.season != *season {
				continue
			}
			if x.First == 0 {
				x.First = t.season
			}
			x.Last = t.season
			if t.wins > 0 {
				x.Won = append(x.Won, SameCarWins{Season: t.season, Team: t.ref.Name, Wins: t.wins})
			}
			if t.wins > 0 || season == nil {
				x.Team = t.ref
			}
		}
		if season == nil {
			out.Careers = append(out.Careers, x)
		} else {
			x.Earlier = 0
			out.Seasons = append(out.Seasons, x)
		}
		return nil
	})
	if err == nil && len(out.Careers) == 0 {
		err = notFound("no wins worked out yet")
	}
	return out, err
}
