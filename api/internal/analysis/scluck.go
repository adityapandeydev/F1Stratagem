package analysis

import (
	"context"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Safety-car luck: who each safety car, virtual safety car and red flag of a Grand Prix moved. A car's place counts the
// stops it still had to make, just before the neutralisation and at the end of the first green lap after it. Dry races
// from 2018. Neutralisations with no green lap completed between them are one comparison, listed under the gravest of them; the
// others carry that as their reason.

const (
	scLuckFrom = 2018
	// scLuckUsualFrom: the earlier neutralisations measured that the usual share of cars moving two places needs
	scLuckUsualFrom = 20
)

// SafetyCarCar is one car at one neutralisation: places from 1 among the cars compared and seconds behind the first of
// them, counting the stops still owed. Took: under (stopped under it), just (had stopped in the 8 laps before), owed (stayed
// out still owing a stop: its team's choice), earlier. A car not compared has only its Reason.
type SafetyCarCar struct {
	Driver      LapDriver `json:"driver"`
	PlaceBefore *int      `json:"place_before"`
	PlaceAfter  *int      `json:"place_after"`
	GapBeforeS  *float64  `json:"gap_before_s"`
	GapAfterS   *float64  `json:"gap_after_s"`
	Took        *string   `json:"took"`
	StopsAfter  *int      `json:"stops_after"`
	Reason      string    `json:"reason"`
}

// SafetyCarPeriod is one neutralisation: the compared cars by their place after it, the cars left out, and the race's usual
// time lost by a stop under green against the stops made under it. Not measured: the Reason, and no cars.
type SafetyCarPeriod struct {
	Seq          int            `json:"seq"`
	Kind         string         `json:"kind"`
	FromLap      *int           `json:"from_lap"`
	ToLap        *int           `json:"to_lap"`
	Measured     bool           `json:"measured"`
	Reason       string         `json:"reason"`
	GreenLossS   *float64       `json:"green_loss_s"`
	NeutralLossS *float64       `json:"neutral_loss_s"`
	NeutralStops int            `json:"neutral_stops"`
	Cars         []SafetyCarCar `json:"cars"`
	LeftOut      []SafetyCarCar `json:"left_out"`
}

// EventSafetyCarLuckResponse is a Grand Prix's neutralisations in race order (none: the race had none). UsualMoved2: the
// share of cars that moved two places or more at the neutralisations measured before this race (null under 20 of them).
type EventSafetyCarLuckResponse struct {
	Event       history.Event     `json:"event"`
	Periods     []SafetyCarPeriod `json:"periods"`
	UsualMoved2 *float64          `json:"usual_moved2"`
}

// EventSafetyCarLuck: every neutralisation of one Grand Prix.
func (s *Store) EventSafetyCarLuck(ctx context.Context, event string) (EventSafetyCarLuckResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventSafetyCarLuckResponse{}, err
	}
	out := EventSafetyCarLuckResponse{Event: ev, Periods: []SafetyCarPeriod{}}
	if ev.Season < scLuckFrom {
		return out, web.Errorf(http.StatusNotFound, "not_found", "safety-car luck is measured from %d", scLuckFrom)
	}
	rows, err := s.pool.Query(ctx, `
		select seq, kind, from_lap, to_lap, measured, reason, green_loss_s, neutral_loss_s, neutral_stops
		from analysis.race_sc_luck_current where event_key = $1 order by seq`, event)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		p := SafetyCarPeriod{Cars: []SafetyCarCar{}, LeftOut: []SafetyCarCar{}}
		if err := rows.Scan(&p.Seq, &p.Kind, &p.FromLap, &p.ToLap, &p.Measured, &p.Reason, &p.GreenLossS, &p.NeutralLossS, &p.NeutralStops); err != nil {
			rows.Close()
			return out, err
		}
		out.Periods = append(out.Periods, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	cars, err := s.pool.Query(ctx, `
		select d.seq, coalesce(d.driver_id, d.driver_code), d.driver_code, d.driver_number, coalesce(d.team_id, ''), d.team_name,
		       d.place_before, d.place_after, d.gap_before_s, d.gap_after_s, d.took, d.stops_after, d.reason
		from analysis.race_sc_luck_drivers_current d join analysis.race_sc_luck_current l using (session_id, seq)
		where l.event_key = $1 order by d.seq, d.place_after nulls last, d.driver_code`, event)
	if err != nil {
		return out, err
	}
	defer cars.Close()
	at := map[int]int{}
	for i, p := range out.Periods {
		at[p.Seq] = i
	}
	for cars.Next() {
		var seq int
		var c SafetyCarCar
		if err := cars.Scan(&seq, &c.Driver.ID, &c.Driver.Code, &c.Driver.Number, &c.Driver.Team.ID, &c.Driver.Team.Name,
			&c.PlaceBefore, &c.PlaceAfter, &c.GapBeforeS, &c.GapAfterS, &c.Took, &c.StopsAfter, &c.Reason); err != nil {
			return out, err
		}
		i, ok := at[seq]
		if !ok {
			continue
		}
		if c.PlaceBefore != nil {
			out.Periods[i].Cars = append(out.Periods[i].Cars, c)
		} else {
			out.Periods[i].LeftOut = append(out.Periods[i].LeftOut, c)
		}
	}
	if err := cars.Err(); err != nil {
		return out, err
	}
	// the usual share, from the races before this one only, so the card does not change as later races are added
	var n int
	var share *float64
	err = s.pool.QueryRow(ctx, `
		select count(distinct (l.session_id, l.seq))::int, avg((abs(d.place_before - d.place_after) >= 2)::int)::float8
		from analysis.race_sc_luck_current l join analysis.race_sc_luck_drivers_current d using (session_id, seq)
		where l.measured and d.place_before is not null and (l.season, l.round) < ($1, $2)`, ev.Season, ev.Round).Scan(&n, &share)
	if err != nil {
		return out, err
	}
	if n >= scLuckUsualFrom {
		out.UsualMoved2 = share
	}
	return out, nil
}
