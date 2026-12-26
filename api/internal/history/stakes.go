package history

import (
	"context"
	"errors"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// WeekendStakes is what one coming weekend can change in the drivers' championship, from the standings before it.
type WeekendStakes struct {
	Season int    `json:"season"`
	Round  int    `json:"round"`
	Name   string `json:"name"`
	Sprint bool   `json:"sprint"`
	// races left, this one included
	Left int `json:"left"`
	// points for winning the race; Most: for winning everything of the weekend
	Win  float64 `json:"win"`
	Most float64 `json:"most"`
	// in the order of the standings; empty before the first race of the season
	Drivers []DriverStakes `json:"drivers"`
}

// DriverStakes is one driver before the weekend.
type DriverStakes struct {
	ID       string  `json:"id"`
	Code     string  `json:"code"`
	Name     string  `json:"name"`
	Team     string  `json:"team"`
	Position int     `json:"position"`
	Points   float64 `json:"points"`
	// can lead the championship after this weekend (for the leader: always)
	CanLead bool `json:"can_lead"`
	// can be champion after this weekend
	CanDecide bool `json:"can_decide"`
	// leads after winning the race when these drivers finish there or lower; null on a sprint weekend, whose sprint also counts
	IfWins *[]FinishBelow `json:"if_wins"`
}

// FinishBelow: the driver must finish in this place or lower; 11 is outside the points.
type FinishBelow struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Place int    `json:"place"`
}

// the points of a Grand Prix since 2010
var racePoints = []float64{25, 18, 15, 12, 10, 8, 6, 4, 2, 1}

// weekendStakes works out the drivers' part. later: the most points of the races after this weekend.
func weekendStakes(table []Standing, most, later float64, sprint bool) []DriverStakes {
	out := []DriverStakes{}
	var in []Standing
	for _, s := range table {
		// a disqualified driver has no position
		if s.Position != nil {
			in = append(in, s)
		}
	}
	if len(in) == 0 {
		return out
	}
	first := in[0]
	for _, s := range in {
		d := DriverStakes{ID: s.ID, Name: s.Name, Position: *s.Position, Points: s.Points}
		d.CanLead = s.ID == first.ID || s.Points+most > first.Points || s.Points+most == first.Points && s.Wins+1 >= first.Wins
		d.CanDecide = true
		conditions := []FinishBelow{}
		for _, o := range in {
			if o.ID == s.ID {
				continue
			}
			if o.Points+later >= s.Points+most {
				d.CanDecide = false
			}
			// the highest place at which the other stays behind when this driver wins
			total := s.Points + racePoints[0]
			for place := 2; place <= len(racePoints)+1; place++ {
				p := o.Points
				if place <= len(racePoints) {
					p += racePoints[place-1]
				}
				if p < total || p == total && s.Wins+1 > o.Wins {
					if place > 2 {
						conditions = append(conditions, FinishBelow{ID: o.ID, Name: o.Name, Place: place})
					}
					break
				}
			}
		}
		if d.CanLead && !sprint {
			d.IfWins = &conditions
		}
		out = append(out, d)
	}
	return out
}

// Stakes: the weekend must be on the season's calendar and not published yet; the standings are the latest published ones.
func (s *Store) Stakes(ctx context.Context, season, round int) (WeekendStakes, error) {
	out := WeekendStakes{Season: season, Round: round, Win: racePoints[0], Drivers: []DriverStakes{}}
	coming, err := s.comingRaces(ctx, season, round-1)
	if err != nil {
		return out, err
	}
	if len(coming) == 0 || coming[0].Round != round {
		return out, notFound("no round %d in %d", round, season)
	}
	out.Name, out.Sprint, out.Left = coming[0].Name, coming[0].Sprint, len(coming)
	out.Most, _ = mostPoints(season, out.Sprint, len(coming) == 1)
	var later float64
	for i, c := range coming[1:] {
		d, _ := mostPoints(season, c.Sprint, i == len(coming)-2)
		later += d
	}
	table, err := s.Standings(ctx, season, "drivers", "")
	var none *web.Error
	if errors.As(err, &none) && none.Status == http.StatusNotFound {
		return out, nil // before the first race of the season
	}
	if err != nil {
		return out, err
	}
	if table.AsOf.Round >= round {
		return out, notFound("round %d of %d is over", round, season)
	}
	out.Drivers = weekendStakes(table.Standings, out.Most, later, out.Sprint)
	teams, err := s.latestTeams(ctx, table.AsOf.EventKey)
	if err != nil {
		return out, err
	}
	for i := range out.Drivers {
		d := &out.Drivers[i]
		d.Team, d.Code = teams[d.ID][0], teams[d.ID][1]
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
