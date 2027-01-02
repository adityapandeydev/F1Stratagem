package history

import (
	"context"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// TitleRace is what is still open in a championship after a round. A driver or team can still win the title when winning
// everything that is left would bring at least the leader's points of today; level on points, the wins decide.
type TitleRace struct {
	Races   int `json:"races"`
	Sprints int `json:"sprints"`
	// the most points one driver (or one team) can still score
	Points float64 `json:"points"`
	// in the order of the standings; one name: the title is decided
	CanWin []TitleChance `json:"can_win"`
}

type TitleChance struct {
	ID string `json:"id"`
	// the points with every race and sprint still to come won
	Most float64 `json:"most"`
}

// ComingRace is a race of the season not published yet.
type ComingRace struct {
	Round int    `json:"round"`
	Name  string `json:"name"`
	// the circuit's three-letter code
	Code   string `json:"code"`
	Sprint bool   `json:"sprint"`
	// the circuit's id
	circuit string
}

// every race has counted towards both titles since 1991
const everyRaceCounts = 1991

// mostPoints is the best result of a weekend: for a driver, and for a team with both its cars. Shortened races are not
// known beforehand.
func mostPoints(season int, sprint, finale bool) (driver, team float64) {
	switch {
	case season >= 2010:
		driver, team = 25, 43
	case season >= 2003:
		driver, team = 10, 18
	default:
		driver, team = 10, 16
	}
	if season == 2014 && finale {
		driver, team = 2*driver, 2*team
	}
	// the point for the fastest lap
	if season >= 2019 && season <= 2024 {
		driver, team = driver+1, team+1
	}
	switch {
	case sprint && season == 2021:
		driver, team = driver+3, team+5
	case sprint:
		driver, team = driver+8, team+15
	}
	return driver, team
}

// titleRaces fills in what was still open after each round: `later` are the season's races after the last of the rounds.
func titleRaces(season int, rounds []ProgressionRound, later []ComingRace) {
	if season < everyRaceCounts {
		return
	}
	var races, sprints int
	var driver, team float64
	add := func(sprint bool) {
		d, t := mostPoints(season, sprint, races == 0)
		driver, team = driver+d, team+t
		races++
		if sprint {
			sprints++
		}
	}
	for i := len(later) - 1; i >= 0; i-- {
		add(later[i].Sprint)
	}
	for i := len(rounds) - 1; i >= 0; i-- {
		r := &rounds[i]
		r.TitleDrivers = titleRace(r.Drivers, races, sprints, driver)
		r.TitleConstructors = titleRace(r.Constructors, races, sprints, team)
		add(r.Event.HasSprint)
	}
}

func titleRace(table []Standing, races, sprints int, points float64) *TitleRace {
	if len(table) == 0 {
		return nil
	}
	out := TitleRace{Races: races, Sprints: sprints, Points: points, CanWin: []TitleChance{}}
	first := table[0]
	for _, s := range table {
		// a disqualified driver or team has no position
		if s.Position == nil {
			continue
		}
		most := s.Points + points
		can := most > first.Points || most == first.Points && s.Wins+races >= first.Wins
		if races == 0 {
			can = *s.Position == 1
		}
		if can {
			out.CanWin = append(out.CanWin, TitleChance{ID: s.ID, Most: most})
		}
	}
	return &out
}

// comingRaces: the races of the season's calendar after its latest published round.
// Over: no race of the season comes after this round.
func (s *Store) Over(ctx context.Context, season, round int) (bool, error) {
	coming, err := s.comingRaces(ctx, season, round)
	return err == nil && len(coming) == 0, err
}

func (s *Store) comingRaces(ctx context.Context, season, after int) ([]ComingRace, error) {
	out := []ComingRace{}
	rows, err := s.pool.Query(ctx, `
		select round, name, circuit_id, coalesce(sessions @> '[{"name": "Sprint"}]', false)
		from ref.calendar_events where season = $1 and on_schedule and round > $2 order by round`, season, after)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var c ComingRace
		if err := rows.Scan(&c.Round, &c.Name, &c.circuit, &c.Sprint); err != nil {
			return nil, err
		}
		c.Code = circuits.Code(c.circuit)
		out = append(out, c)
	}
	return out, rows.Err()
}
