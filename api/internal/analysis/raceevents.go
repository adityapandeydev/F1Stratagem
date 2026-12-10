package analysis

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/jackc/pgx/v5"
)

// causeGroup sorts a retirement cause: "incident" (accidents, collisions, spins, damage), "car" (a failure of the car),
// "dns" (did not start), "dsq" (disqualified) or "other" (withdrew).
func causeGroup(cause string) string {
	c := strings.ToLower(cause)
	switch {
	case c == "did not start" || strings.Contains(c, "did not start"):
		return "dns"
	case strings.Contains(c, "disqualif") || strings.Contains(c, "illegal") || strings.Contains(c, "underweight") || strings.Contains(c, "fuel sample") || strings.Contains(c, "plank"):
		return "dsq"
	case strings.Contains(c, "withdr") || strings.Contains(c, "excluded"):
		return "other"
	case strings.Contains(c, "collision") || strings.Contains(c, "accident") || strings.Contains(c, "spun") || strings.Contains(c, "damage") || strings.Contains(c, "debris") || strings.Contains(c, "puncture"):
		return "incident"
	}
	return "car"
}

type Neutralisation struct {
	Kind    string `json:"kind"`
	FromLap *int   `json:"from_lap"`
	ToLap   *int   `json:"to_lap"`
}

type RaceEventDriver struct {
	Driver       LapDriver `json:"driver"`
	Grid         *int      `json:"grid"`
	PitLaneStart bool      `json:"pit_lane_start"`
	Lap1         *int      `json:"lap1"`
	Finish       *int      `json:"finish"`
	PositionText *string   `json:"position_text"`
	Laps         *int      `json:"laps"`
	// Cause: why the car did not finish (null when it did); CauseGroup: incident, car, dns, dsq or other.
	Cause      *string `json:"cause"`
	CauseGroup *string `json:"cause_group"`
	PassesMade int     `json:"passes_made"`
	PassesLost int     `json:"passes_lost"`
}

type RacePenalty struct {
	Code    string  `json:"code"`
	Lap     *int    `json:"lap"`
	Kind    string  `json:"kind"`
	Seconds *int    `json:"seconds"`
	Places  *int    `json:"places"`
	Reason  string  `json:"reason"`
	Message *string `json:"message"`
}

type RacePass struct {
	Lap      int    `json:"lap"`
	Passer   string `json:"passer"`
	Passed   string `json:"passed"`
	Position int    `json:"position"`
	// the numbered turn the pass belongs to (the turn it led into, or the one just behind on the exit); null when the
	// car positions do not show it
	Turn *string `json:"turn"`
}

// PassPlaceTurn: passes placed at one numbered turn.
type PassPlaceTurn struct {
	Turn   string `json:"turn"`
	Passes int    `json:"passes"`
}

// PassPlaces: where the passes were made, at this race and at every race (or sprint) on the same layout from 2018 up to
// this one. Passes counts the passes; Placed those the car positions show; Reason says why none could be placed.
type PassPlaces struct {
	LayoutID string           `json:"layout_id"`
	Reason   *string          `json:"reason"`
	Passes   int              `json:"passes"`
	Placed   int              `json:"placed"`
	Turns    []PassPlaceTurn  `json:"turns"`
	Layout   PassPlacesLayout `json:"layout"`
}

type PassPlacesLayout struct {
	Races  int             `json:"races"`
	First  int             `json:"first_season"`
	Passes int             `json:"passes"`
	Placed int             `json:"placed"`
	Turns  []PassPlaceTurn `json:"turns"`
}

type EventRaceEventsResponse struct {
	Event     history.Event     `json:"event"`
	Session   string            `json:"session"`
	Laps      *int              `json:"laps"`
	Starters  int               `json:"starters"`
	Neutral   []Neutralisation  `json:"neutral"`
	Drivers   []RaceEventDriver `json:"drivers"`
	Penalties []RacePenalty     `json:"penalties"`
	Passes    []RacePass        `json:"passes"`
	// null when not measured for this session
	Places *PassPlaces `json:"places"`
}

func (s *Store) EventRaceEvents(ctx context.Context, event, session string) (EventRaceEventsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventRaceEventsResponse{}, err
	}
	out := EventRaceEventsResponse{Event: ev, Session: session, Neutral: []Neutralisation{}, Drivers: []RaceEventDriver{}, Penalties: []RacePenalty{}, Passes: []RacePass{}}
	var id string
	err = s.pool.QueryRow(ctx, `select session_id, laps, starters from analysis.race_event_sessions_current where event_key = $1 and session = $2`,
		event, session).Scan(&id, &out.Laps, &out.Starters)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s events for %s", session, event)
	}
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select kind, from_lap, to_lap from analysis.race_neutral_current where session_id = $1 order by start_s`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var n Neutralisation
		if err := rows.Scan(&n.Kind, &n.FromLap, &n.ToLap); err != nil {
			rows.Close()
			return out, err
		}
		out.Neutral = append(out.Neutral, n)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `select coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name, grid,
		pit_lane_start, lap1, finish, position_text, laps, cause, passes_made, passes_lost
		from analysis.race_event_drivers_current where session_id = $1 order by finish nulls last`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var d RaceEventDriver
		if err := rows.Scan(&d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name, &d.Grid, &d.PitLaneStart,
			&d.Lap1, &d.Finish, &d.PositionText, &d.Laps, &d.Cause, &d.PassesMade, &d.PassesLost); err != nil {
			rows.Close()
			return out, err
		}
		if d.Cause != nil {
			g := causeGroup(*d.Cause)
			d.CauseGroup = &g
		}
		out.Drivers = append(out.Drivers, d)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `select driver_code, lap, kind, seconds, places, reason, message from analysis.race_penalties_current
		where session_id = $1 order by lap nulls first, kind`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var p RacePenalty
		if err := rows.Scan(&p.Code, &p.Lap, &p.Kind, &p.Seconds, &p.Places, &p.Reason, &p.Message); err != nil {
			rows.Close()
			return out, err
		}
		out.Penalties = append(out.Penalties, p)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `select p.lap, p.passer, p.passed, p.position, pl.turn from analysis.race_passes_current p
		left join analysis.pass_places_current pl on pl.session_id = p.session_id and pl.lap = p.lap and pl.passer = p.passer and pl.passed = p.passed
		where p.session_id = $1 order by p.lap, p.position`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var p RacePass
		if err := rows.Scan(&p.Lap, &p.Passer, &p.Passed, &p.Position, &p.Turn); err != nil {
			rows.Close()
			return out, err
		}
		out.Passes = append(out.Passes, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.Places, err = s.passPlaces(ctx, id, event, session)
	return out, err
}

// passPlaces: this session's passes by turn, and those of every session of the same kind on its layout up to it.
func (s *Store) passPlaces(ctx context.Context, id, event, session string) (*PassPlaces, error) {
	pp := PassPlaces{Turns: []PassPlaceTurn{}, Layout: PassPlacesLayout{Turns: []PassPlaceTurn{}}}
	var measured bool
	var reason string
	err := s.pool.QueryRow(ctx, `select layout_id, measured, reason, passes, placed from analysis.pass_place_sessions_current where session_id = $1`, id).
		Scan(&pp.LayoutID, &measured, &reason, &pp.Passes, &pp.Placed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !measured {
		pp.Reason = &reason
	}
	turns := func(where string, args ...any) ([]PassPlaceTurn, error) {
		rows, err := s.pool.Query(ctx, `select p.turn, count(*) from analysis.pass_places_current p
			join analysis.pass_place_sessions_current s on s.session_id = p.session_id
			where p.turn is not null and `+where+` group by p.turn order by count(*) desc, p.turn`, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []PassPlaceTurn{}
		for rows.Next() {
			var t PassPlaceTurn
			if err := rows.Scan(&t.Turn, &t.Passes); err != nil {
				return nil, err
			}
			out = append(out, t)
		}
		return out, rows.Err()
	}
	if pp.Turns, err = turns(`s.session_id = $1`, id); err != nil {
		return nil, err
	}
	// as of this weekend: the layout's races (or sprints) up to and including this one
	const upTo = `s.layout_id = $1 and s.session = $2 and s.measured and s.event_key <= $3`
	err = s.pool.QueryRow(ctx, `select count(*), coalesce(min(s.season), 0), coalesce(sum(s.passes), 0), coalesce(sum(s.placed), 0)
		from analysis.pass_place_sessions_current s where `+upTo, pp.LayoutID, session, event).
		Scan(&pp.Layout.Races, &pp.Layout.First, &pp.Layout.Passes, &pp.Layout.Placed)
	if err != nil {
		return nil, err
	}
	if pp.Layout.Turns, err = turns(upTo, pp.LayoutID, session, event); err != nil {
		return nil, err
	}
	return &pp, nil
}

// SeasonRace is one race (or sprint) of the season: passes on track, neutralisations and cars that did not finish.
type SeasonRace struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Session  string `json:"session"`
	Passes   int    `json:"passes"`
	SC       int    `json:"sc"`
	VSC      int    `json:"vsc"`
	Red      int    `json:"red"`
	DNF      int    `json:"dnf"`
}

// SeasonEventsDriver: a driver's season in races (sprints left out): places gained at the start, passes on track,
// retirements.
type SeasonEventsDriver struct {
	Driver      LapDriver `json:"driver"`
	Races       int       `json:"races"`
	StartGained int       `json:"start_gained"`
	PassesMade  int       `json:"passes_made"`
	PassesLost  int       `json:"passes_lost"`
	DNF         int       `json:"dnf"`
}

// SeasonReliability: a team's race starts in the season and its cars that did not finish, by cause group.
type SeasonReliability struct {
	Team     TeamRef `json:"team"`
	Starts   int     `json:"starts"`
	Incident int     `json:"incident"`
	Car      int     `json:"car"`
	Other    int     `json:"other"`
}

// CircuitNeutral: the races (not sprints) at a circuit from 2018 up to this season, and in how many there was a safety
// car, a virtual safety car, a red flag, or any of them.
type CircuitNeutral struct {
	CircuitID string `json:"circuit_id"`
	Name      string `json:"name"`
	Races     int    `json:"races"`
	SC        int    `json:"sc"`
	VSC       int    `json:"vsc"`
	Red       int    `json:"red"`
	Any       int    `json:"any"`
}

type SeasonRaceEventsResponse struct {
	Season      int                  `json:"season"`
	Races       []SeasonRace         `json:"races"`
	Drivers     []SeasonEventsDriver `json:"drivers"`
	Reliability []SeasonReliability  `json:"reliability"`
	Circuits    []CircuitNeutral     `json:"circuits"`
}

func (s *Store) SeasonRaceEvents(ctx context.Context, season int) (SeasonRaceEventsResponse, error) {
	out := SeasonRaceEventsResponse{Season: season, Races: []SeasonRace{}, Drivers: []SeasonEventsDriver{}, Reliability: []SeasonReliability{}, Circuits: []CircuitNeutral{}}
	rows, err := s.pool.Query(ctx, `select s.event_key, s.round, s.session, s.passes,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'sc')::int,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'vsc')::int,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'red')::int,
			(select count(*) from analysis.race_event_drivers_current d where d.session_id = s.session_id and d.cause is not null)::int
		from analysis.race_event_sessions_current s where s.season = $1 and not (s.event_key = any($2)) order by s.round, s.session desc`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r SeasonRace
		if err := rows.Scan(&r.EventKey, &r.Round, &r.Session, &r.Passes, &r.SC, &r.VSC, &r.Red, &r.DNF); err != nil {
			rows.Close()
			return out, err
		}
		out.Races = append(out.Races, r)
	}
	rows.Close()
	if len(out.Races) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no races measured for %d", season)
	}
	rows, err = s.pool.Query(ctx, `select coalesce(d.driver_id, d.driver_code), (array_agg(d.driver_code order by s.round desc))[1],
			(array_agg(d.driver_number order by s.round desc))[1], (array_agg(coalesce(d.team_id, '') order by s.round desc))[1],
			(array_agg(d.team_name order by s.round desc))[1], count(*)::int,
			coalesce(sum(coalesce(d.grid, s.starters) - d.lap1) filter (where d.lap1 is not null), 0)::int,
			sum(d.passes_made)::int, sum(d.passes_lost)::int, count(*) filter (where d.cause is not null and d.status <> 'Did not start')::int
		from analysis.race_event_drivers_current d join analysis.race_event_sessions_current s using (session_id)
		where s.season = $1 and s.session = 'race' and not (s.event_key = any($2)) and d.status <> 'Did not start'
		group by 1 order by 8 desc`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var d SeasonEventsDriver
		if err := rows.Scan(&d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name, &d.Races, &d.StartGained,
			&d.PassesMade, &d.PassesLost, &d.DNF); err != nil {
			rows.Close()
			return out, err
		}
		out.Drivers = append(out.Drivers, d)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `select d.team_name, coalesce(d.team_id, ''), d.cause
		from analysis.race_event_drivers_current d join analysis.race_event_sessions_current s using (session_id)
		where s.season = $1 and s.session = 'race' and not (s.event_key = any($2)) and d.status <> 'Did not start' order by s.round`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	teams := map[string]*SeasonReliability{}
	var order []string
	for rows.Next() {
		var name, id string
		var cause *string
		if err := rows.Scan(&name, &id, &cause); err != nil {
			rows.Close()
			return out, err
		}
		t, ok := teams[name]
		if !ok {
			t = &SeasonReliability{Team: TeamRef{ID: id, Name: name}}
			teams[name] = t
			order = append(order, name)
		}
		t.Starts++
		if cause != nil {
			switch causeGroup(*cause) {
			case "incident":
				t.Incident++
			case "car":
				t.Car++
			case "dns":
			default:
				t.Other++
			}
		}
	}
	rows.Close()
	for _, n := range order {
		out.Reliability = append(out.Reliability, *teams[n])
	}
	rows, err = s.pool.Query(ctx, `with r as (
			select s.session_id, c.circuit_id from analysis.race_event_sessions_current s
			join analysis.event_circuits_current c on c.event_key = s.event_key
			where s.session = 'race' and s.season <= $1 and not (s.event_key = any($2))),
		here as (select distinct c.circuit_id from analysis.race_event_sessions_current s join analysis.event_circuits_current c on c.event_key = s.event_key
			where s.season = $1 and not (s.event_key = any($2)))
		select r.circuit_id, coalesce((select name from ref.circuits c where c.id = r.circuit_id), r.circuit_id), count(*)::int,
			count(*) filter (where exists (select 1 from analysis.race_neutral_current n where n.session_id = r.session_id and n.kind = 'sc'))::int,
			count(*) filter (where exists (select 1 from analysis.race_neutral_current n where n.session_id = r.session_id and n.kind = 'vsc'))::int,
			count(*) filter (where exists (select 1 from analysis.race_neutral_current n where n.session_id = r.session_id and n.kind = 'red'))::int,
			count(*) filter (where exists (select 1 from analysis.race_neutral_current n where n.session_id = r.session_id))::int
		from r where r.circuit_id in (select circuit_id from here) group by 1, 2 order by 1`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var c CircuitNeutral
		if err := rows.Scan(&c.CircuitID, &c.Name, &c.Races, &c.SC, &c.VSC, &c.Red, &c.Any); err != nil {
			return out, err
		}
		out.Circuits = append(out.Circuits, c)
	}
	// most often neutralised first (share of races), then the most races
	sort.SliceStable(out.Circuits, func(i, j int) bool {
		a, b := out.Circuits[i], out.Circuits[j]
		if a.Any*b.Races != b.Any*a.Races {
			return a.Any*b.Races > b.Any*a.Races
		}
		return a.Races > b.Races
	})
	return out, rows.Err()
}
