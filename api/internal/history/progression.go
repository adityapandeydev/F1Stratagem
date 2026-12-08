package history

import (
	"context"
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
}

type ProgressionRound struct {
	Event SeasonEvent `json:"event"`
	// empty when the championship was not held (constructors before 1958)
	Drivers      []Standing  `json:"drivers"`
	Constructors []Standing  `json:"constructors"`
	Results      []ResultRow `json:"results"`
	// empty without a sprint
	SprintResults []ResultRow `json:"sprint_results"`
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
	for _, e := range cal.Events {
		if e.EventKey > out.AsOf.EventKey {
			break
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
		out.Rounds = append(out.Rounds, r)
	}
	return out, nil
}

func nonNil[T any](xs []T) []T {
	if xs == nil {
		return []T{}
	}
	return xs
}
