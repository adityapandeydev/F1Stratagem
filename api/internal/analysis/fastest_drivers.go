package analysis

import (
	"context"
	"net/http"
	"strconv"
)

// The fastest drivers: every driver with four measured seasons or more, ranked by their speed against teammates in steps of their
// own era, and how big one step was each season. All figures come from the analysis output (drivers.fastest).

type FastestDriversResponse struct {
	AsOf string `json:"as_of_event"`
	// "qualifying" (from 1950) or "race" (from 1996)
	Session string `json:"session"`
	// the session's first season
	First int `json:"first_season"`
	// each driver's best three measured seasons in a row
	Best3  []FastestDriver `json:"best3"`
	Career []FastestDriver `json:"career"`
	Spread []EraStep       `json:"spread"`
}

// FastestDriver: one driver's place. Steps: ahead of the average driver of those seasons (80 % range); the place's 80 % range; the
// teammates with the most comparisons in those seasons.
type FastestDriver struct {
	Rank        int         `json:"rank"`
	RankLo      int         `json:"rank_lo"`
	RankHi      int         `json:"rank_hi"`
	Driver      DriverRef   `json:"driver"`
	First       int         `json:"first"`
	Last        int         `json:"last"`
	Steps       float64     `json:"steps"`
	StepsLo     float64     `json:"steps_lo"`
	StepsHi     float64     `json:"steps_hi"`
	Comparisons int         `json:"comparisons"`
	Mates       []DriverRef `json:"mates"`
	// the last season they raced and its team (the colour rule)
	LastSeason int     `json:"last_season"`
	LastTeam   TeamRef `json:"last_team"`
}

// EraStep: how far apart drivers were around a season, % of lap time, with its 80 % range.
type EraStep struct {
	Season int    `json:"season"`
	Step   Ranged `json:"step"`
	// the same as a distance: how far behind the slower of the two is after one lap of a 5 km circuit
	Metres float64 `json:"metres"`
}

func fastestSession(r *http.Request) (string, error) {
	switch x := r.URL.Query().Get("session"); x {
	case "", "qualifying":
		return "qualifying", nil
	case "race":
		return x, nil
	}
	return "", invalid("session", "session must be qualifying or race")
}

func (s *Store) FastestDrivers(ctx context.Context, session string) (FastestDriversResponse, error) {
	out := FastestDriversResponse{Session: session, Best3: []FastestDriver{}, Career: []FastestDriver{}, Spread: []EraStep{}}
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = 'drivers.fastest' and current`).Scan(&asOf); err != nil {
		return out, err
	}
	if asOf == nil {
		return out, notFound("the fastest drivers are not measured yet")
	}
	out.AsOf = *asOf
	years, names, _, teams, err := s.seats(ctx, 1950)
	if err != nil {
		return out, err
	}
	// the rows come per season, a driver's main team first
	last := map[string]seatYear{}
	for _, y := range years {
		if l, ok := last[y.driver]; !ok || y.season > l.season {
			last[y.driver] = y
		}
	}
	rows, err := s.pool.Query(ctx, `select span, rank, rank_lo, rank_hi, driver_id, first_season, last_season, steps, steps_lo, steps_hi, comparisons, mates
		from analysis.fastest_drivers_current where session = $1 order by span, rank`, session)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var span string
		var mates []string
		var d FastestDriver
		if err := rows.Scan(&span, &d.Rank, &d.RankLo, &d.RankHi, &d.Driver.ID, &d.First, &d.Last, &d.Steps, &d.StepsLo, &d.StepsHi, &d.Comparisons, &mates); err != nil {
			rows.Close()
			return out, err
		}
		d.Driver.Name = names[d.Driver.ID]
		d.Mates = []DriverRef{}
		for _, m := range mates {
			d.Mates = append(d.Mates, DriverRef{ID: m, Name: names[m]})
		}
		l := last[d.Driver.ID]
		d.LastSeason, d.LastTeam = l.season, TeamRef{ID: l.team, Name: teams[l.team+"|"+strconv.Itoa(l.season)]}
		if span == "career" {
			out.Career = append(out.Career, d)
		} else {
			out.Best3 = append(out.Best3, d)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	steps, err := s.pool.Query(ctx, `select season, step_pct, step_lo, step_hi from analysis.driver_spread_current where session = $1 order by season`, session)
	if err != nil {
		return out, err
	}
	defer steps.Close()
	for steps.Next() {
		var e EraStep
		if err := steps.Scan(&e.Season, &e.Step.Pct, &e.Step.Lo, &e.Step.Hi); err != nil {
			return out, err
		}
		e.Metres = e.Step.Pct / 100 * 5000
		out.Spread = append(out.Spread, e)
	}
	if len(out.Spread) > 0 {
		out.First = out.Spread[0].Season
	}
	return out, steps.Err()
}
