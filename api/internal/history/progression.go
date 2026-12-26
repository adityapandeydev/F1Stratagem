package history

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// ProgressionResponse is a season round by round up to an event: after each round, both
// championships' standings and the round's race and sprint classifications. One request
// for what the Championship page draws (the points chart, recent form, the split bars).
type ProgressionResponse struct {
	Season int   `json:"season"`
	AsOf   Event `json:"as_of"`
	// the season's latest published event
	LatestEventKey string             `json:"latest_event_key"`
	Rounds         []ProgressionRound `json:"rounds"`
	// the season's races after its latest published event
	ToCome []ComingRace `json:"to_come"`
}

type ProgressionRound struct {
	Event SeasonEvent `json:"event"`
	// empty when the championship was not held (constructors before 1958)
	Drivers      []Standing  `json:"drivers"`
	Constructors []Standing  `json:"constructors"`
	Results      []ResultRow `json:"results"`
	// empty without a sprint
	SprintResults []ResultRow `json:"sprint_results"`
	// engine manufacturers' points after the round, with each team's share
	Engines []GroupStanding `json:"engines"`
	// what was still open after the round; null before 1991, when not every race counted, and without a championship
	TitleDrivers      *TitleRace `json:"title_drivers"`
	TitleConstructors *TitleRace `json:"title_constructors"`
}

// GroupStanding is a table by group (engine manufacturer) after a round.
type GroupStanding struct {
	ID       string        `json:"id"`
	Name     string        `json:"name"`
	Position int           `json:"position"`
	Points   float64       `json:"points"`
	Wins     int           `json:"wins"`
	Members  []GroupMember `json:"members"`
}

type GroupMember struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Points float64 `json:"points"`
}

// orEmpty turns "not found" into an empty answer: a round can lack a championship's
// standings or a classification.
func orEmpty[T any](v T, err error) (T, error) {
	var e *web.Error
	if errors.As(err, &e) && e.Status == http.StatusNotFound {
		var zero T
		return zero, nil
	}
	return v, err
}

func (s *Store) Progression(ctx context.Context, season int, asOfParam string) (ProgressionResponse, error) {
	out := ProgressionResponse{Season: season, Rounds: []ProgressionRound{}}
	latest, err := s.Standings(ctx, season, "drivers", asOfParam)
	if err != nil {
		return out, err
	}
	out.AsOf, out.LatestEventKey = latest.AsOf, latest.LatestEventKey
	cal, err := s.Season(ctx, season)
	if err != nil {
		return out, err
	}
	engines, err := s.groupStandings(ctx, season, "engine_builder")
	if err != nil {
		return out, err
	}
	if out.ToCome, err = s.comingRaces(ctx, season, cal.Events[len(cal.Events)-1].Round); err != nil {
		return out, err
	}
	later := []ComingRace{}
	for _, e := range cal.Events {
		if e.EventKey > out.AsOf.EventKey {
			later = append(later, ComingRace{Round: e.Round, Name: e.Name, Code: e.CircuitCode, Sprint: e.HasSprint})
			continue
		}
		r := ProgressionRound{Event: e}
		if e.EventKey == out.AsOf.EventKey {
			r.Drivers = latest.Standings
		} else {
			d, err := orEmpty(s.Standings(ctx, season, "drivers", e.EventKey))
			if err != nil {
				return out, err
			}
			r.Drivers = d.Standings
		}
		c, err := orEmpty(s.Standings(ctx, season, "constructors", e.EventKey))
		if err != nil {
			return out, err
		}
		race, err := orEmpty(s.Results(ctx, e.EventKey, "race"))
		if err != nil {
			return out, err
		}
		sprint := ResultsResponse{}
		if e.HasSprint {
			if sprint, err = orEmpty(s.Results(ctx, e.EventKey, "sprint")); err != nil {
				return out, err
			}
		}
		r.Constructors, r.Results, r.SprintResults = nonNil(c.Standings), nonNil(race.Results), nonNil(sprint.Results)
		r.Drivers = nonNil(r.Drivers)
		r.Engines = nonNil(engines[e.EventKey])
		out.Rounds = append(out.Rounds, r)
	}
	titleRaces(season, out.Rounds, append(later, out.ToCome...))
	return out, nil
}

func nonNil[T any](xs []T) []T {
	if xs == nil {
		return []T{}
	}
	return xs
}

// groupStandings: a season's tables by group after each event, by event key.
func (s *Store) groupStandings(ctx context.Context, season int, grouping string) (map[string][]GroupStanding, error) {
	out := map[string][]GroupStanding{}
	rows, err := s.pool.Query(ctx, `
		select event_key, group_id, group_name, position, points, wins, members
		from analysis.group_standings_current
		where `+notSealed+` and season = $2 and grouping = $3 order by event_key, position, group_name`, sealed(), season, grouping)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var g GroupStanding
		var members []byte
		if err := rows.Scan(&key, &g.ID, &g.Name, &g.Position, &g.Points, &g.Wins, &members); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(members, &g.Members); err != nil {
			return nil, err
		}
		g.Members = nonNil(g.Members)
		out[key] = append(out[key], g)
	}
	return out, rows.Err()
}
