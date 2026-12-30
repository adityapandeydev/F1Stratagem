package history

import (
	"context"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// GarageSide is one half of My garage: a driver or a team with their career, every season, the weekends of their latest season
// and, where asked for, what they did at one circuit.
type GarageSide struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// a driver's; null for a team
	Given  *string `json:"given_name"`
	Family *string `json:"family_name"`
	Code   *string `json:"code"`
	Number *string `json:"number"`
	// their latest season: a driver's team at its end, a team's drivers in the order they first raced
	Season  int   `json:"season"`
	Team    *Ref  `json:"team"`
	Drivers []Ref `json:"drivers"`
	// the season the results have come to; earlier than Season never, later when they no longer race
	CurrentSeason int `json:"current_season"`
	// the championship of their latest season; null without a place in it
	Position *int     `json:"position"`
	Points   *float64 `json:"points"`
	Starts   int      `json:"starts"`
	Wins     int      `json:"wins"`
	Podiums  int      `json:"podiums"`
	Poles    int      `json:"poles"`
	Titles   int      `json:"titles"`
	// every season they raced in
	Years []GarageYear `json:"years"`
	// every weekend of their latest season
	Weekends []GarageWeekend `json:"weekends"`
	Circuit  *GarageCircuit  `json:"circuit"`
}

type GarageYear struct {
	Season   int  `json:"season"`
	Wins     int  `json:"wins"`
	Champion bool `json:"champion"`
}

// GarageWeekend is one weekend: the points of the race and the sprint, and the place in the race (a team's best car).
type GarageWeekend struct {
	EventKey string  `json:"event_key"`
	Season   int     `json:"season"`
	Round    int     `json:"round"`
	Race     string  `json:"race"`
	Code     string  `json:"code"`
	Points   float64 `json:"points"`
	// null: not classified
	Place *int `json:"place"`
	// won, podium, points, finished, disqualified or out (the driver, or every car of the team, retired)
	Outcome string `json:"outcome"`
}

type GarageCircuit struct {
	ID string `json:"id"`
	// Grands Prix started there, those won, and finishes in the first three (each car of a team counts)
	Races   int `json:"races"`
	Wins    int `json:"wins"`
	Podiums int `json:"podiums"`
	// in race order
	Visits []GarageWeekend `json:"visits"`
}

// GarageDriver and GarageTeam read one side; circuit may be empty.
func (s *Store) GarageDriver(ctx context.Context, id, circuit string) (GarageSide, error) {
	d, err := s.Driver(ctx, id, "")
	if err != nil {
		return GarageSide{}, err
	}
	out := GarageSide{ID: id, Name: fullName(d.Driver.GivenName, d.Driver.FamilyName), Given: &d.Driver.GivenName, Family: &d.Driver.FamilyName,
		Code: d.Driver.Code, Drivers: []Ref{}, Years: []GarageYear{}}
	for _, y := range d.Seasons {
		out.Years = append(out.Years, GarageYear{Season: y.Season, Wins: y.Counts.Wins, Champion: y.Counts.Titles > 0})
	}
	if n := len(d.Seasons); n > 0 {
		last := d.Seasons[n-1]
		out.Position, out.Points = last.Position, last.ChampionshipPoints
	}
	var team Ref
	if err := s.pool.QueryRow(ctx, `
		select car_number, coalesce(constructor_id, ''), coalesce(constructor_name, '') from analysis.event_results_current
		where `+notSealed+` and session = 'race' and driver_id = $2 order by event_key desc limit 1`, sealed(), id).
		Scan(&out.Number, &team.ID, &team.Name); err != nil {
		return out, err
	}
	out.Team = &team
	return out, s.garage(ctx, &out, "driver", d.Career, d.LastEvent, d.AsOf, circuit)
}

func (s *Store) GarageTeam(ctx context.Context, id, circuit string) (GarageSide, error) {
	c, err := s.Constructor(ctx, id, "")
	if err != nil {
		return GarageSide{}, err
	}
	out := GarageSide{ID: id, Name: c.Constructor.Name, Drivers: []Ref{}, Years: []GarageYear{}}
	for _, y := range c.Seasons {
		out.Years = append(out.Years, GarageYear{Season: y.Season, Wins: y.Counts.Wins, Champion: y.Counts.Titles > 0})
	}
	if n := len(c.Seasons); n > 0 {
		last := c.Seasons[n-1]
		out.Position, out.Points, out.Drivers = last.Position, last.ChampionshipPoints, last.Drivers
	}
	return out, s.garage(ctx, &out, "constructor", c.Career, c.LastEvent, c.AsOf, circuit)
}

// garage adds what a driver and a team are read alike for.
func (s *Store) garage(ctx context.Context, out *GarageSide, entity string, career Counts, last, asOf Event, circuit string) error {
	out.Season, out.CurrentSeason = last.Season, asOf.Season
	out.Starts, out.Wins, out.Podiums, out.Poles, out.Titles = career.Starts, career.Wins, career.Podiums, career.Poles, career.Titles
	var err error
	if out.Weekends, _, err = s.garageWeekends(ctx, entity, out.ID, "st.season = $4", last.Season); err != nil || circuit == "" {
		return err
	}
	at := GarageCircuit{ID: circuit}
	var sum Counts
	if at.Visits, sum, err = s.garageWeekends(ctx, entity, out.ID, "e.circuit_id = $4 and st.starts > 0", circuit); err != nil {
		return err
	}
	at.Races, at.Wins, at.Podiums = sum.Starts, sum.Wins, sum.Podiums
	out.Circuit = &at
	return nil
}

// garageWeekends reads the event statistics that fit `where`, in race order, and their sums.
func (s *Store) garageWeekends(ctx context.Context, entity, id, where string, arg any) ([]GarageWeekend, Counts, error) {
	out, sum := []GarageWeekend{}, Counts{}
	rows, err := s.pool.Query(ctx, `
		select st.event_key, st.season, st.round, e.race_name, e.circuit_id, st.points, st.best_finish, st.starts, st.wins, st.podiums,
		       case when st.wins > 0 then 'won' when st.podiums > 0 then 'podium' when st.classified = 0 and st.disqualifications > 0 then 'disqualified'
		            when st.classified = 0 or (st.entity_type = 'driver' and st.retirements > 0) then 'out'
		            when st.points_finishes > 0 then 'points' else 'finished' end
		from analysis.stats_current st
		join lateral (select coalesce(race_name, '') as race_name, coalesce(circuit_id, '') as circuit_id
			from analysis.event_results_current x where x.event_key = st.event_key limit 1) e on true
		where not (st.event_key = any($1)) and st.scope = 'event' and st.entity_type = $2 and st.entity_id = $3 and `+where+`
		order by st.event_key`, sealed(), entity, id, arg)
	if err != nil {
		return out, sum, err
	}
	defer rows.Close()
	for rows.Next() {
		var w GarageWeekend
		var circuit string
		var starts, wins, podiums int
		if err := rows.Scan(&w.EventKey, &w.Season, &w.Round, &w.Race, &circuit, &w.Points, &w.Place, &starts, &wins, &podiums, &w.Outcome); err != nil {
			return out, sum, err
		}
		w.Code = circuits.Code(circuit)
		sum.Starts, sum.Wins, sum.Podiums = sum.Starts+starts, sum.Wins+wins, sum.Podiums+podiums
		out = append(out, w)
	}
	return out, sum, rows.Err()
}
