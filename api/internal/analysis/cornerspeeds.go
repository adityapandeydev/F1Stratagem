package analysis

import (
	"context"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Corner speeds of a season (analysis product telemetry.corner_speeds): how much slower than the quickest every team and driver takes
// slow, medium and fast corners at their slowest point, in dry qualifying.

// The least a season figure rests on, and the speeds that part the kinds (km/h), as the product has them.
const (
	cornerMinTurns    = 8
	cornerMinSessions = 3
	turnMediumFrom    = 120
	turnFastFrom      = 185
)

// CornerSpeed: slower than the quickest at the slowest point of such a corner, in km/h and in % of that speed.
type CornerSpeed struct {
	OffKmh   float64 `json:"off_kmh"`
	OffPct   float64 `json:"off_pct"`
	Turns    int     `json:"turns"`
	Sessions int     `json:"sessions"`
}

// CornerSpeedEntry is a team (its quicker driver of each session) or a driver; a kind is null when it rests on too little.
type CornerSpeedEntry struct {
	Team   TeamRef                 `json:"team"`
	Driver *LapDriver              `json:"driver,omitempty"`
	Kinds  map[string]*CornerSpeed `json:"kinds"`
}

// CornerSpeedKind: a kind of corner by the field's own speed at its slowest point (km/h; To null: no limit).
type CornerSpeedKind struct {
	Kind string `json:"kind"`
	From int    `json:"from_kmh"`
	To   *int   `json:"to_kmh"`
}

type CornerSpeedsResponse struct {
	Season int `json:"season"`
	// AsOf: the last event measured
	AsOf        string             `json:"as_of"`
	Kinds       []CornerSpeedKind  `json:"kinds"`
	MinTurns    int                `json:"min_turns"`
	MinSessions int                `json:"min_sessions"`
	Teams       []CornerSpeedEntry `json:"teams"`
	Drivers     []CornerSpeedEntry `json:"drivers"`
}

func (s *Store) CornerSpeeds(ctx context.Context, season int) (CornerSpeedsResponse, error) {
	medium, fast := turnMediumFrom, turnFastFrom
	out := CornerSpeedsResponse{Season: season, MinTurns: cornerMinTurns, MinSessions: cornerMinSessions, Teams: []CornerSpeedEntry{}, Drivers: []CornerSpeedEntry{},
		Kinds: []CornerSpeedKind{{"slow", 0, &medium}, {"medium", medium, &fast}, {"fast", fast, nil}}}
	// everybody with a measured lap, by the latest team, so that one without a figure is named too
	rows, err := s.pool.Query(ctx, `select coalesce(r.driver_id, r.driver_code), (array_agg(r.driver_code order by c.event_key desc))[1],
			(array_agg(r.driver_number order by c.event_key desc))[1], (array_agg(coalesce(r.team_id, '') order by c.event_key desc))[1],
			(array_agg(r.team_name order by c.event_key desc))[1], max(c.event_key)
		from analysis.corner_run_laps_current r join analysis.corner_sessions_current c using (session_id)
		where c.season = $1 and not (c.event_key = any($2)) group by 1 order by 1`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	at := map[string]*CornerSpeedEntry{}
	var drivers, teams []*CornerSpeedEntry
	entry := func(list *[]*CornerSpeedEntry, key string, team TeamRef, d *LapDriver) {
		e := &CornerSpeedEntry{Team: team, Driver: d, Kinds: map[string]*CornerSpeed{"slow": nil, "medium": nil, "fast": nil}}
		at[key] = e
		*list = append(*list, e)
	}
	for rows.Next() {
		var d LapDriver
		var last string
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &last); err != nil {
			rows.Close()
			return out, err
		}
		out.AsOf = max(out.AsOf, last)
		entry(&drivers, "driver/"+d.ID, d.Team, &d)
		if k := "team/" + cornerTeamKey(d.Team); at[k] == nil {
			entry(&teams, k, d.Team, nil)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no corners for %d", season)
	}
	rows, err = s.pool.Query(ctx, `select who, coalesce(driver_id, team_id, team_name), kind, off_kmh, off_pct, turns, sessions
		from analysis.corner_speeds_current where season = $1 order by kind, who, off_kmh`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var who, id, kind string
		var v CornerSpeed
		if err := rows.Scan(&who, &id, &kind, &v.OffKmh, &v.OffPct, &v.Turns, &v.Sessions); err != nil {
			return out, err
		}
		if e := at[who+"/"+id]; e != nil {
			e.Kinds[kind] = &v
		}
	}
	for _, e := range drivers {
		out.Drivers = append(out.Drivers, *e)
	}
	for _, e := range teams {
		out.Teams = append(out.Teams, *e)
	}
	return out, rows.Err()
}
