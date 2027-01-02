package analysis

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

// The five things a Grand Prix showed: of every kind of finding the race's best, and of those the five rarest. What is found and how rare it
// is are the analysis job races.findings's; the API adds the chances of winning the card draws them on.

// FindingsResponse: the race with everybody's chance of winning after every lap, and its findings, the rarest first. Race.Reason: why there
// are none.
type FindingsResponse struct {
	Race     TurningPointResponse `json:"race"`
	Findings []Finding            `json:"findings"`
}

// Finding: Driver and Other are drivers of the race. Lap: nil when it is about the whole race. Of Races races that can be compared, this one
// included, Had had as much.
type Finding struct {
	Kind    string         `json:"kind"`
	Driver  *string        `json:"driver"`
	Other   *string        `json:"other"`
	Lap     *int           `json:"lap"`
	Had     int            `json:"had"`
	Races   int            `json:"races"`
	Figures FindingFigures `json:"figures"`
}

// FindingFigures: what the sentence and the picture of a finding need; each kind has its own of them.
type FindingFigures struct {
	// turn: why the favourite changed, the laps left, the highest chance of the one who lost it, and where the winner passed them, when they did
	Cause  *string  `json:"cause,omitempty"`
	Left   *int     `json:"left,omitempty"`
	Peak   *float64 `json:"peak,omitempty"`
	Passed *bool    `json:"passed,omitempty"`
	Turn   *string  `json:"turn,omitempty"`
	// pole and passes: passes made on the track, from 2018; climb: From is the lowest place, after lap At
	Passes *int `json:"passes,omitempty"`
	From   *int `json:"from,omitempty"`
	At     *int `json:"at,omitempty"`
	// undercut: seconds to the other car, ahead below nought, and the laps it stopped earlier; neutral, slump and start: places
	Before  *float64 `json:"before,omitempty"`
	After   *float64 `json:"after,omitempty"`
	Earlier *int     `json:"earlier,omitempty"`
	// neutral and stop: seconds a stop cost, and usually costs in this race; passes: the middle race so far
	Neutralisation *string  `json:"neutralisation,omitempty"`
	Cost           *float64 `json:"cost,omitempty"`
	Usual          *float64 `json:"usual,omitempty"`
	// slump: the laps it took, the chance lost, seconds a lap slower than the other driver, and the tyres; traffic: seconds lost in Behind of
	// Racing laps
	Laps     *int     `json:"laps,omitempty"`
	Lost     *float64 `json:"lost,omitempty"`
	Slower   *float64 `json:"slower,omitempty"`
	Age      *float64 `json:"age,omitempty"`
	Compound *string  `json:"compound,omitempty"`
	Behind   *int     `json:"behind,omitempty"`
	Racing   *int     `json:"racing,omitempty"`
	// held_off: the gap at the line on the laps of the attack, and how likely a pass was
	OnLaps []int     `json:"on_laps,omitempty"`
	Gaps   []float64 `json:"gaps,omitempty"`
	Likely *float64  `json:"likely,omitempty"`
	// pace: seconds a lap quicker than the next driver, and the laps quicker than everyone, of those compared
	Ahead    *float64 `json:"ahead,omitempty"`
	Quickest *int     `json:"quickest,omitempty"`
	Compared *int     `json:"compared,omitempty"`
	// stint: laps From to To; out: cars that did not finish, of those that started
	To      *int `json:"to,omitempty"`
	Out     *int `json:"out,omitempty"`
	Started *int `json:"started,omitempty"`
}

// Findings: of the race `event`, or of the latest one.
func (s *Store) Findings(ctx context.Context, event string) (FindingsResponse, error) {
	out := FindingsResponse{Findings: []Finding{}}
	if event == "" {
		err := s.pool.QueryRow(ctx, `select event_key from analysis.win_chance_races_current order by event_key desc limit 1`).Scan(&event)
		if errors.Is(err, pgx.ErrNoRows) {
			return out, notFound("no race is worked out yet")
		}
		if err != nil {
			return out, err
		}
	}
	var err error
	if out.Race, err = s.TurningPoint(ctx, event); err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select kind, driver_id, other_id, lap, had, races, figures from analysis.race_findings_current where event_key = $1 order by place`, event)
	if err != nil {
		return out, err
	}
	out.Findings, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (f Finding, err error) {
		var figures []byte
		if err = row.Scan(&f.Kind, &f.Driver, &f.Other, &f.Lap, &f.Had, &f.Races, &figures); err != nil {
			return f, err
		}
		return f, f.Figures.read(figures)
	})
	return out, err
}

// read: a figure the API does not know is an error, so that none gets lost between the analysis and the site.
func (f *FindingFigures) read(stored []byte) error {
	d := json.NewDecoder(bytes.NewReader(stored))
	d.DisallowUnknownFields()
	return d.Decode(f)
}
