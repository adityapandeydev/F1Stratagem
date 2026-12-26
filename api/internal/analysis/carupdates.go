package analysis

import (
	"context"
	"net/http"
	"slices"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// CarUpdate is one item a team declared to the FIA before a grand prix, in the team's words.
type CarUpdate struct {
	Item      int    `json:"item"`
	Component string `json:"component"`
	// where it sits on the car (front_wing, floor, ...); empty for a component without a place of its own
	Part                string `json:"part"`
	Reason              string `json:"reason"`
	ReasonGroup         string `json:"reason_group"`
	GeometricDifference string `json:"geometric_difference"`
	Description         string `json:"description"`
}

// TeamUpdateRound is a team at one grand prix: its declared updates by reason group (null counts: no document for this
// team at this race) and its pace against the median team that weekend (%, - = faster; null = not measured).
type TeamUpdateRound struct {
	EventKey    string   `json:"event_key"`
	Round       int      `json:"round"`
	Declared    bool     `json:"declared"`
	Performance int      `json:"performance"`
	Circuit     int      `json:"circuit"`
	Reliability int      `json:"reliability"`
	Other       int      `json:"other"`
	QualiGapPct *float64 `json:"quali_gap_pct"`
	RaceGapPct  *float64 `json:"race_gap_pct"`
}

// TeamUpdates is a team's season. Packages: the grands prix where it declared at least 3 performance items, each with
// its pace change: the average gap to the median team over that race and the next two, minus the average over the three
// before (%, - = got faster against the field; null when either side has no measured race).
type TeamUpdates struct {
	Team     TeamRef           `json:"team"`
	Rounds   []TeamUpdateRound `json:"rounds"`
	Packages []UpdatePackage   `json:"packages"`
	// what it changed in the season, one row for each place on the car (part empty: no place of its own)
	Parts []TeamPart `json:"parts"`
}

// TeamPart: how often a team declared something new at one place of the car, by reason group.
type TeamPart struct {
	Part        string `json:"part"`
	Performance int    `json:"performance"`
	Circuit     int    `json:"circuit"`
	Reliability int    `json:"reliability"`
	Other       int    `json:"other"`
}

type UpdatePackage struct {
	EventKey    string   `json:"event_key"`
	Round       int      `json:"round"`
	Performance int      `json:"performance"`
	QualiChange *float64 `json:"quali_change_pct"`
	RaceChange  *float64 `json:"race_change_pct"`
}

type SeasonCarUpdatesResponse struct {
	Season int           `json:"season"`
	Teams  []TeamUpdates `json:"teams"`
}

// centred: each event's team gaps minus that event's median team gap.
func centred(rows map[string]map[string]float64) map[string]map[string]float64 {
	out := map[string]map[string]float64{}
	for ev, teams := range rows {
		var v []float64
		for _, g := range teams {
			v = append(v, g)
		}
		if len(v) < 3 {
			continue
		}
		m := medianOf(v)
		out[ev] = map[string]float64{}
		for t, g := range teams {
			out[ev][t] = g - m
		}
	}
	return out
}

func (s *Store) teamGaps(ctx context.Context, q string, args ...any) (map[string]map[string]float64, error) {
	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]map[string]float64{}
	for rows.Next() {
		var ev, team string
		var g float64
		if err := rows.Scan(&ev, &team, &g); err != nil {
			return nil, err
		}
		if out[ev] == nil {
			out[ev] = map[string]float64{}
		}
		out[ev][team] = g
	}
	return centred(out), rows.Err()
}

func (s *Store) SeasonCarUpdates(ctx context.Context, season int) (SeasonCarUpdatesResponse, error) {
	out := SeasonCarUpdatesResponse{Season: season, Teams: []TeamUpdates{}}
	quali, err := s.teamGaps(ctx, `select event_key, team_id, p_gap_pct from analysis.team_quali_pace_current
		where season = $1 and session = 'qualifying' and counted and p_gap_pct is not null and not (event_key = any($2))`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	race, err := s.teamGaps(ctx, `select t.event_key, t.team_id, t.gap_pct from analysis.race_pace_teams_current t
		join analysis.race_event_sessions_current r on r.session_id = t.session_id and r.session = 'race'
		where t.season = $1 and t.gap_pct is not null and not (t.event_key = any($2))`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	// every grand prix of the season with a document, in order; each team's declared counts
	rows, err := s.pool.Query(ctx, `select e.event_key, e.round, e.team_id, e.team_name,
			count(u.*) filter (where u.reason_group = 'performance')::int, count(u.*) filter (where u.reason_group = 'circuit')::int,
			count(u.*) filter (where u.reason_group = 'reliability')::int, count(u.*) filter (where u.reason_group = 'other')::int
		from analysis.car_update_events_current e
		left join analysis.car_updates_current u on u.event_key = e.event_key and u.team_id = e.team_id
		where e.season = $1 and not (e.event_key = any($2)) group by 1, 2, 3, 4 order by 2`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	type key struct{ ev, team string }
	declared := map[key]TeamUpdateRound{}
	names := map[string]string{}
	events := map[string]int{}
	for rows.Next() {
		var r TeamUpdateRound
		var team, name string
		if err := rows.Scan(&r.EventKey, &r.Round, &team, &name, &r.Performance, &r.Circuit, &r.Reliability, &r.Other); err != nil {
			rows.Close()
			return out, err
		}
		r.Declared = true
		declared[key{r.EventKey, team}] = r
		names[team] = name // the latest name, rows are in round order
		events[r.EventKey] = r.Round
	}
	rows.Close()
	if len(names) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no car update documents for %d (the FIA publishes them from 2024)", season)
	}
	parts, err := s.teamParts(ctx, season)
	if err != nil {
		return out, err
	}
	// rounds with pace or a document, in order
	for ev := range quali {
		if _, ok := events[ev]; !ok {
			events[ev] = roundOf(ev)
		}
	}
	for ev := range race {
		if _, ok := events[ev]; !ok {
			events[ev] = roundOf(ev)
		}
	}
	order := make([]string, 0, len(events))
	for ev := range events {
		order = append(order, ev)
	}
	sort.Slice(order, func(i, j int) bool { return events[order[i]] < events[order[j]] })
	teams := make([]string, 0, len(names))
	for t := range names {
		teams = append(teams, t)
	}
	sort.Strings(teams)
	gap := func(m map[string]map[string]float64, ev, team string) *float64 {
		if g, ok := m[ev][team]; ok {
			return &g
		}
		return nil
	}
	avg := func(m map[string]map[string]float64, evs []string, team string) *float64 {
		var v []float64
		for _, ev := range evs {
			if g, ok := m[ev][team]; ok {
				v = append(v, g)
			}
		}
		if len(v) == 0 {
			return nil
		}
		x := mean(v)
		return &x
	}
	for _, team := range teams {
		tu := TeamUpdates{Team: TeamRef{ID: team, Name: names[team]}, Rounds: []TeamUpdateRound{}, Packages: []UpdatePackage{}, Parts: parts[team]}
		if tu.Parts == nil {
			tu.Parts = []TeamPart{}
		}
		for i, ev := range order {
			r, ok := declared[key{ev, team}]
			if !ok {
				r = TeamUpdateRound{EventKey: ev, Round: events[ev]}
			}
			r.QualiGapPct, r.RaceGapPct = gap(quali, ev, team), gap(race, ev, team)
			tu.Rounds = append(tu.Rounds, r)
			if r.Performance >= 3 {
				before := order[max(0, i-3):i]
				after := order[i:min(len(order), i+3)]
				p := UpdatePackage{EventKey: ev, Round: r.Round, Performance: r.Performance}
				if b, a := avg(quali, before, team), avg(quali, after, team); b != nil && a != nil {
					p.QualiChange = ptr(*a - *b)
				}
				if b, a := avg(race, before, team), avg(race, after, team); b != nil && a != nil {
					p.RaceChange = ptr(*a - *b)
				}
				tu.Packages = append(tu.Packages, p)
			}
		}
		out.Teams = append(out.Teams, tu)
	}
	return out, nil
}

// teamParts is every team's declared components of a season by place on the car, most often first.
func (s *Store) teamParts(ctx context.Context, season int) (map[string][]TeamPart, error) {
	rows, err := s.pool.Query(ctx, `select team_id, component, reason_group, count(*)::int from analysis.car_updates_current
		where season = $1 and not (event_key = any($2)) group by 1, 2, 3 order by 1, 2, 3`, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]TeamPart{}
	for rows.Next() {
		var team, component, group string
		var n int
		if err := rows.Scan(&team, &component, &group, &n); err != nil {
			return nil, err
		}
		part := carPart(component)
		i := slices.IndexFunc(out[team], func(p TeamPart) bool { return p.Part == part })
		if i < 0 {
			i = len(out[team])
			out[team] = append(out[team], TeamPart{Part: part})
		}
		p := &out[team][i]
		switch group {
		case "performance":
			p.Performance += n
		case "circuit":
			p.Circuit += n
		case "reliability":
			p.Reliability += n
		default:
			p.Other += n
		}
	}
	sum := func(p TeamPart) int { return p.Performance + p.Circuit + p.Reliability + p.Other }
	for _, list := range out {
		sort.SliceStable(list, func(i, j int) bool { return sum(list[i]) > sum(list[j]) })
	}
	return out, rows.Err()
}

func roundOf(ev string) int {
	r := 0
	for _, c := range ev[5:] {
		if c < '0' || c > '9' {
			break
		}
		r = r*10 + int(c-'0')
	}
	return r
}

// EventTeamUpdates: a team's declared updates at one grand prix (none declared: empty list, Declared true).
type EventTeamUpdates struct {
	Team        TeamRef     `json:"team"`
	DocumentURL string      `json:"document_url"`
	Updates     []CarUpdate `json:"updates"`
}

type EventCarUpdatesResponse struct {
	Event history.Event      `json:"event"`
	Teams []EventTeamUpdates `json:"teams"`
}

func (s *Store) EventCarUpdates(ctx context.Context, event string) (EventCarUpdatesResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventCarUpdatesResponse{}, err
	}
	out := EventCarUpdatesResponse{Event: ev, Teams: []EventTeamUpdates{}}
	rows, err := s.pool.Query(ctx, `select e.team_id, e.team_name, e.document_url, u.item, u.component, u.reason, u.reason_group, u.geometric_difference, u.description
		from analysis.car_update_events_current e
		left join analysis.car_updates_current u on u.event_key = e.event_key and u.team_id = e.team_id
		where e.event_key = $1 order by e.items desc, e.team_name, u.item`, event)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var team, name, url string
		var item *int
		var comp, reason, group, geo, desc *string
		if err := rows.Scan(&team, &name, &url, &item, &comp, &reason, &group, &geo, &desc); err != nil {
			return out, err
		}
		if len(out.Teams) == 0 || out.Teams[len(out.Teams)-1].Team.ID != team {
			out.Teams = append(out.Teams, EventTeamUpdates{Team: TeamRef{ID: team, Name: name}, DocumentURL: url, Updates: []CarUpdate{}})
		}
		if item != nil {
			t := &out.Teams[len(out.Teams)-1]
			t.Updates = append(t.Updates, CarUpdate{Item: *item, Component: *comp, Part: carPart(*comp), Reason: *reason, ReasonGroup: *group, GeometricDifference: *geo, Description: *desc})
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Teams) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no car update document for %s (the FIA publishes them from the 2024 Saudi Arabian Grand Prix)", event)
	}
	return out, nil
}
