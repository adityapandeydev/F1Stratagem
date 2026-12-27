package history

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// WeekendStakes is what one coming weekend can change in the drivers' championship, from the points before it; after its sprint, from
// the points with the sprint's.
type WeekendStakes struct {
	Season int    `json:"season"`
	Round  int    `json:"round"`
	Name   string `json:"name"`
	// a sprint whose points are not in the drivers' yet
	Sprint bool `json:"sprint"`
	// races left, this one included
	Left int `json:"left"`
	// points for winning the race; Most: for winning everything of the weekend that is not in the points yet
	Win  float64 `json:"win"`
	Most float64 `json:"most"`
	// in the order of the standings; empty before the first race of the season
	Drivers []DriverStakes `json:"drivers"`
}

// DriverStakes is one driver before the weekend, or before its race.
type DriverStakes struct {
	ID       string  `json:"id"`
	Code     string  `json:"code"`
	Name     string  `json:"name"`
	Team     string  `json:"team"`
	Position int     `json:"position"`
	Points   float64 `json:"points"`
}

// winPoints: for winning a Grand Prix, since 2010
const winPoints = 25

// weekendStakes is the drivers' part, from the standings.
func weekendStakes(table []Standing) []DriverStakes {
	out := []DriverStakes{}
	for _, s := range table {
		// a disqualified driver has no position
		if s.Position != nil {
			out = append(out, DriverStakes{ID: s.ID, Name: s.Name, Position: *s.Position, Points: s.Points})
		}
	}
	return out
}

// sprintResult is one driver of a sprint whose race is still to come.
type sprintResult struct {
	ID, Name, Team, Code string
	Points               float64
}

// afterSprint adds the sprint's points; of drivers with equal points the one ahead before stays ahead.
func afterSprint(drivers []DriverStakes, sprint []sprintResult) []DriverStakes {
	for _, r := range sprint {
		i := slices.IndexFunc(drivers, func(d DriverStakes) bool { return d.ID == r.ID })
		if i < 0 {
			i, drivers = len(drivers), append(drivers, DriverStakes{ID: r.ID, Name: r.Name})
		}
		d := &drivers[i]
		d.Points, d.Team, d.Code = d.Points+r.Points, r.Team, r.Code
	}
	slices.SortStableFunc(drivers, func(a, b DriverStakes) int { return cmp.Compare(b.Points, a.Points) })
	for i := range drivers {
		drivers[i].Position = i + 1
	}
	return drivers
}

// sprintBefore is the published sprint of an event whose race is not, in its finishing order.
func (s *Store) sprintBefore(ctx context.Context, event string) ([]sprintResult, error) {
	rows, err := s.pool.Query(ctx, `select driver_id, coalesce(driver_given_name || ' ', '') || coalesce(driver_family_name, ''), coalesce(constructor_name, ''),
			coalesce(driver_code, ''), coalesce(points, 0)
		from analysis.sprint_before_race where event_key = $1 and not (event_key = any($2)) order by position nulls last, driver_id`, event, sealed())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[sprintResult])
}

// Stakes: the weekend must be on the season's calendar and not published yet; the standings are the latest published ones.
func (s *Store) Stakes(ctx context.Context, season, round int) (WeekendStakes, error) {
	out := WeekendStakes{Season: season, Round: round, Win: winPoints, Drivers: []DriverStakes{}}
	coming, err := s.comingRaces(ctx, season, round-1)
	if err != nil {
		return out, err
	}
	if len(coming) == 0 || coming[0].Round != round {
		return out, notFound("no round %d in %d", round, season)
	}
	var sprint []sprintResult
	if out.Name, out.Sprint, out.Left = coming[0].Name, coming[0].Sprint, len(coming); out.Sprint {
		if sprint, err = s.sprintBefore(ctx, fmt.Sprintf("%d-%02d", season, round)); err != nil {
			return out, err
		}
		out.Sprint = len(sprint) == 0
	}
	out.Most, _ = mostPoints(season, out.Sprint, len(coming) == 1)
	table, err := s.Standings(ctx, season, "drivers", "")
	var none *web.Error
	if errors.As(err, &none) && none.Status == http.StatusNotFound {
		out.Drivers = afterSprint(out.Drivers, sprint) // before the first race of the season
		return out, nil
	}
	if err != nil {
		return out, err
	}
	if table.AsOf.Round >= round {
		return out, notFound("round %d of %d is over", round, season)
	}
	out.Drivers = weekendStakes(table.Standings)
	teams, err := s.latestTeams(ctx, table.AsOf.EventKey)
	if err != nil {
		return out, err
	}
	for i := range out.Drivers {
		d := &out.Drivers[i]
		d.Team, d.Code = teams[d.ID][0], teams[d.ID][1]
	}
	if len(sprint) > 0 {
		out.Drivers = afterSprint(out.Drivers, sprint)
	}
	return out, nil
}

// latestTeams: every driver's team and code at their latest race of the season up to an event.
func (s *Store) latestTeams(ctx context.Context, event string) (map[string][2]string, error) {
	rows, err := s.pool.Query(ctx, `select distinct on (driver_id) driver_id, constructor_name, coalesce(driver_code, '') from analysis.event_results_current
		where session = 'race' and season = left($1, 4)::int and event_key <= $1 and not (event_key = any($2)) order by driver_id, event_key desc`, event, sealed())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][2]string{}
	for rows.Next() {
		var id, team, code string
		if err := rows.Scan(&id, &team, &code); err != nil {
			return nil, err
		}
		out[id] = [2]string{team, code}
	}
	return out, rows.Err()
}
