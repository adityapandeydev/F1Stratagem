package analysis

import (
	"context"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// The season's envelope session by session, for the cards that follow a car through the season and compare teammates
// in one car: every driver's figures against the field in each qualifying and sprint qualifying session (unmeasured
// sessions keep their reason).

type EnvelopeRoundDriver struct {
	Driver  LapDriver  `json:"driver"`
	VsField []*float64 `json:"vs_field"`
	Fade    *float64   `json:"fade_vs_field"`
}

type EnvelopeRound struct {
	EventKey string                `json:"event_key"`
	Round    int                   `json:"round"`
	Session  string                `json:"session"`
	Measured bool                  `json:"measured"`
	Reason   *string               `json:"reason"`
	Drivers  []EnvelopeRoundDriver `json:"drivers"`
}

type SeasonEnvelopeRoundsResponse struct {
	Season  int              `json:"season"`
	Columns []EnvelopeColumn `json:"columns"`
	Rounds  []EnvelopeRound  `json:"rounds"`
}

func (s *Store) SeasonEnvelopeRounds(ctx context.Context, season int) (SeasonEnvelopeRoundsResponse, error) {
	out := SeasonEnvelopeRoundsResponse{Season: season, Columns: envelopeColumns, Rounds: []EnvelopeRound{}}
	rows, err := s.pool.Query(ctx, `select session_id, event_key, round, session, measured, nullif(reason, '') from analysis.envelope_sessions_current
		where season = $1 and not (event_key = any($2)) order by round, session`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	var ids []string
	for rows.Next() {
		var id string
		var r EnvelopeRound
		if err := rows.Scan(&id, &r.EventKey, &r.Round, &r.Session, &r.Measured, &r.Reason); err != nil {
			rows.Close()
			return out, err
		}
		r.Drivers = []EnvelopeRoundDriver{}
		ids, out.Rounds = append(ids, id), append(out.Rounds, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	drivers, err := s.envelopeDrivers(ctx, "s.session_id = any($1) and s.measured", ids)
	if err != nil {
		return out, err
	}
	for i, id := range ids {
		for _, d := range drivers[id] {
			out.Rounds[i].Drivers = append(out.Rounds[i].Drivers, EnvelopeRoundDriver{Driver: d.Driver, VsField: d.VsField, Fade: d.FadeVsField})
		}
	}
	return out, nil
}
