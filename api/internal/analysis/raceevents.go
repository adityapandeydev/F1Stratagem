package analysis

import (
	"cmp"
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

// withdrew: the car never started, whatever stopped it (it broke on the way to the grid, or after qualifying).
func withdrew(d RaceEventDriver) bool {
	return d.PositionText != nil && *d.PositionText == "W" && (d.Laps == nil || *d.Laps == 0)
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
	Event    history.Event     `json:"event"`
	Session  string            `json:"session"`
	Laps     *int              `json:"laps"`
	Starters int               `json:"starters"`
	Neutral  []Neutralisation  `json:"neutral"`
	Drivers  []RaceEventDriver `json:"drivers"`
	Passes   []RacePass        `json:"passes"`
	Tally    PassTally         `json:"tally"`
	Plans    RacePlans         `json:"plans"`
	// null when not measured for this session
	Places *PassPlaces `json:"places"`
}

func (s *Store) EventRaceEvents(ctx context.Context, event, session string) (EventRaceEventsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventRaceEventsResponse{}, err
	}
	out := EventRaceEventsResponse{Event: ev, Session: session, Neutral: []Neutralisation{}, Drivers: []RaceEventDriver{}, Passes: []RacePass{}}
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
			if withdrew(d) {
				g = "dns"
			}
			d.CauseGroup = &g
		}
		out.Drivers = append(out.Drivers, d)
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
	laps := 0
	if out.Laps != nil {
		laps = *out.Laps
	}
	out.Tally = passTally(out.Passes, out.Neutral, laps, pointsPlaces(ev.Season, session))
	runs, err := s.stintRuns(ctx, event, session)
	if err != nil {
		return out, err
	}
	out.Plans = racePlans(runs, out.Drivers, out.Starters)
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
	// the layout raced on
	Drawing string `json:"drawing"`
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

// SeasonReliability: a team's race starts in the season and its cars that did not finish, by cause group (All of them together).
type SeasonReliability struct {
	Team     TeamRef `json:"team"`
	Starts   int     `json:"starts"`
	Incident int     `json:"incident"`
	Car      int     `json:"car"`
	Other    int     `json:"other"`
	All      int     `json:"all"`
	// share of the starts that finished
	Finished float64 `json:"finished"`
}

// BrokenPart: what stopped a car in how many cars, as recorded. Parts: what the last line, "Others", is made of.
type BrokenPart struct {
	Name  string       `json:"name"`
	Cars  int          `json:"cars"`
	Parts []BrokenPart `json:"parts"`
}

// SeasonNotFinished: every team together, and what broke on the cars that failed, the most frequent first.
type SeasonNotFinished struct {
	Starts   int          `json:"starts"`
	Incident int          `json:"incident"`
	Car      int          `json:"car"`
	Other    int          `json:"other"`
	All      int          `json:"all"`
	Broke    []BrokenPart `json:"broke"`
}

// brokeListed: the parts listed by name; the rest go together as "Others".
const brokeListed = 5

func brokenParts(cars map[string]int) []BrokenPart {
	out := []BrokenPart{}
	for name, n := range cars {
		out = append(out, BrokenPart{Name: name, Cars: n, Parts: []BrokenPart{}})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Cars != out[j].Cars {
			return out[i].Cars > out[j].Cars
		}
		return out[i].Name < out[j].Name
	})
	if len(out) <= brokeListed+1 {
		return out
	}
	others := BrokenPart{Name: "Others", Parts: append([]BrokenPart{}, out[brokeListed:]...)}
	for _, p := range others.Parts {
		others.Cars += p.Cars
	}
	return append(out[:brokeListed:brokeListed], others)
}

// CircuitRace: one past race at a circuit and its safety cars, virtual safety cars and red flags in time order. Measured: false for
// a race without timing data, which counts nowhere.
type CircuitRace struct {
	Season   int              `json:"season"`
	Round    int              `json:"round"`
	Measured bool             `json:"measured"`
	Neutral  []Neutralisation `json:"neutral"`
}

// CircuitNeutral: the races (not sprints) at a circuit from 2018 up to this season, and in how many there was a safety
// car, a virtual safety car, a red flag, or any of them (Share: of its races). Rounds: this season's races there. History: every
// race counted, the oldest first.
type CircuitNeutral struct {
	CircuitID string `json:"circuit_id"`
	Name      string `json:"name"`
	Races     int    `json:"races"`
	SC        int    `json:"sc"`
	VSC       int    `json:"vsc"`
	Red       int    `json:"red"`
	Any       int    `json:"any"`

	Share   float64       `json:"share"`
	Drawing string        `json:"drawing"`
	Rounds  []int         `json:"rounds"`
	History []CircuitRace `json:"history"`
}

// NeutralShare: in how many races, and what share of them.
type NeutralShare struct {
	Races int     `json:"races"`
	Share float64 `json:"share"`
}

// NeutralTotals: the races of every circuit listed, taken together.
type NeutralTotals struct {
	Races int          `json:"races"`
	Any   NeutralShare `json:"any"`
	SC    NeutralShare `json:"sc"`
	VSC   NeutralShare `json:"vsc"`
	Red   NeutralShare `json:"red"`
}

// countNeutral fills a circuit's counts from its history and adds them to the totals.
func countNeutral(circuits []CircuitNeutral) NeutralTotals {
	var t NeutralTotals
	for i := range circuits {
		c := &circuits[i]
		for _, r := range c.History {
			if !r.Measured {
				continue
			}
			had := map[string]bool{}
			for _, n := range r.Neutral {
				had[n.Kind] = true
			}
			c.Races++
			for kind, count := range map[string]*int{"sc": &c.SC, "vsc": &c.VSC, "red": &c.Red} {
				if had[kind] {
					*count++
				}
			}
			if len(r.Neutral) > 0 {
				c.Any++
			}
		}
		if c.Races > 0 {
			c.Share = float64(c.Any) / float64(c.Races)
		}
		t.Races, t.Any.Races = t.Races+c.Races, t.Any.Races+c.Any
		t.SC.Races, t.VSC.Races, t.Red.Races = t.SC.Races+c.SC, t.VSC.Races+c.VSC, t.Red.Races+c.Red
	}
	for _, x := range []*NeutralShare{&t.Any, &t.SC, &t.VSC, &t.Red} {
		if t.Races > 0 {
			x.Share = float64(x.Races) / float64(t.Races)
		}
	}
	return t
}

// PassLeaders: the drivers at the head of a season's passing. Net: passes made minus times passed. Hardest: passed the fewest
// times, among the drivers of at least half of the races; nil when nobody is.
type PassLeaders struct {
	Net     SeasonEventsDriver  `json:"net"`
	Made    SeasonEventsDriver  `json:"made"`
	PerRace float64             `json:"made_per_race"`
	Hardest *SeasonEventsDriver `json:"hardest"`
}

// passLeaders: level drivers are split by the other figure (net by more passes made, made by fewer times passed, hardest by
// more races and then more passes made).
func passLeaders(drivers []SeasonEventsDriver, races int) *PassLeaders {
	if len(drivers) == 0 {
		return nil
	}
	l := PassLeaders{Net: drivers[0], Made: drivers[0]}
	for i, d := range drivers {
		if net, best := d.PassesMade-d.PassesLost, l.Net.PassesMade-l.Net.PassesLost; net > best || net == best && d.PassesMade > l.Net.PassesMade {
			l.Net = d
		}
		if d.PassesMade > l.Made.PassesMade || d.PassesMade == l.Made.PassesMade && d.PassesLost < l.Made.PassesLost {
			l.Made = d
		}
		if h := l.Hardest; 2*d.Races >= races && (h == nil || cmp.Or(cmp.Compare(d.PassesLost, h.PassesLost), cmp.Compare(h.Races, d.Races), cmp.Compare(h.PassesMade, d.PassesMade)) < 0) {
			l.Hardest = &drivers[i]
		}
	}
	l.PerRace = float64(l.Made.PassesMade) / float64(max(l.Made.Races, 1))
	return &l
}

// RacePasses: a season's Grands Prix by their passes on track: the average race, and those with the most and the fewest (the earlier
// one of a tie).
type RacePasses struct {
	Average float64    `json:"average"`
	Most    SeasonRace `json:"most"`
	Fewest  SeasonRace `json:"fewest"`
}

// RaceRecords: the race or sprint with the most safety cars, virtual safety cars and red flags together, and the one most cars did
// not finish (the earlier of a tie). Null when no race had one.
type RaceRecords struct {
	Interrupted *SeasonRace `json:"interrupted"`
	Out         *SeasonRace `json:"out"`
}

func raceRecords(races []SeasonRace) RaceRecords {
	top := func(of func(SeasonRace) int) *SeasonRace {
		var best *SeasonRace
		for i := range races {
			if n := of(races[i]); n > 0 && (best == nil || n > of(*best)) {
				best = &races[i]
			}
		}
		return best
	}
	return RaceRecords{Interrupted: top(func(r SeasonRace) int { return r.SC + r.VSC + r.Red }), Out: top(func(r SeasonRace) int { return r.DNF })}
}

// racePasses: sprints left out; nil without a Grand Prix.
func racePasses(races []SeasonRace) *RacePasses {
	var p *RacePasses
	n, total := 0, 0
	for _, r := range races {
		if r.Session != "race" {
			continue
		}
		n, total = n+1, total+r.Passes
		if p == nil {
			p = &RacePasses{Most: r, Fewest: r}
		}
		if r.Passes > p.Most.Passes {
			p.Most = r
		}
		if r.Passes < p.Fewest.Passes {
			p.Fewest = r
		}
	}
	if p != nil {
		p.Average = float64(total) / float64(n)
	}
	return p
}

type SeasonRaceEventsResponse struct {
	Season      int                  `json:"season"`
	Races       []SeasonRace         `json:"races"`
	RacePasses  *RacePasses          `json:"race_passes"`
	Records     RaceRecords          `json:"records"`
	Drivers     []SeasonEventsDriver `json:"drivers"`
	Leaders     *PassLeaders         `json:"pass_leaders"`
	Reliability []SeasonReliability  `json:"reliability"`
	NotFinished SeasonNotFinished    `json:"not_finished"`
	Circuits    []CircuitNeutral     `json:"circuits"`
	// the first season counted at the circuits
	Since   int           `json:"since"`
	Neutral NeutralTotals `json:"neutral"`
}

func (s *Store) SeasonRaceEvents(ctx context.Context, season int) (SeasonRaceEventsResponse, error) {
	out := SeasonRaceEventsResponse{Season: season, Since: crewsFrom, Races: []SeasonRace{}, Drivers: []SeasonEventsDriver{}, Reliability: []SeasonReliability{}, Circuits: []CircuitNeutral{}}
	rows, err := s.pool.Query(ctx, `select s.event_key, s.round, s.session, s.passes,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'sc')::int,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'vsc')::int,
			(select count(*) from analysis.race_neutral_current n where n.session_id = s.session_id and n.kind = 'red')::int,
			(select count(*) from analysis.race_event_drivers_current d where d.session_id = s.session_id and d.cause is not null)::int,
			coalesce(e.f1db_layout, '')
		from analysis.race_event_sessions_current s left join analysis.event_circuits_current e using (event_key) where s.season = $1 and not (s.event_key = any($2)) order by s.round, s.session desc`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r SeasonRace
		if err := rows.Scan(&r.EventKey, &r.Round, &r.Session, &r.Passes, &r.SC, &r.VSC, &r.Red, &r.DNF, &r.Drawing); err != nil {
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
		group by 1 order by 8 desc`, season, sealed.Events())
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
	measured := 0
	for _, r := range out.Races {
		if r.Session == "race" {
			measured++
		}
	}
	out.Leaders, out.RacePasses = passLeaders(out.Drivers, measured), racePasses(out.Races)
	out.Records = raceRecords(out.Races)
	rows, err = s.pool.Query(ctx, `select d.team_name, coalesce(d.team_id, ''), d.cause
		from analysis.race_event_drivers_current d join analysis.race_event_sessions_current s using (session_id)
		where s.season = $1 and s.session = 'race' and not (s.event_key = any($2)) and d.status <> 'Did not start' order by s.round`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	teams, broke := map[string]*SeasonReliability{}, map[string]int{}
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
				broke[*cause]++
			case "dns":
			default:
				t.Other++
			}
		}
	}
	rows.Close()
	for _, n := range order {
		t, all := teams[n], &out.NotFinished
		t.All = t.Incident + t.Car + t.Other
		t.Finished = float64(t.Starts-t.All) / float64(t.Starts)
		all.Starts, all.Incident, all.Car, all.Other, all.All = all.Starts+t.Starts, all.Incident+t.Incident, all.Car+t.Car, all.Other+t.Other, all.All+t.All
		out.Reliability = append(out.Reliability, *t)
	}
	out.NotFinished.Broke = brokenParts(broke)
	// every race at this season's circuits, one row for each time it was neutralised (or one without)
	rows, err = s.pool.Query(ctx, `with r as (
			select s.session_id, e.season, e.round, c.circuit_id, coalesce(c.f1db_layout, '') as drawing
			from (select distinct event_key, season, round from analysis.event_results_current where session = 'race' and season between $3 and $1) e
			join analysis.event_circuits_current c on c.event_key = e.event_key
			left join analysis.race_event_sessions_current s on s.event_key = e.event_key and s.session = 'race'
			where not (e.event_key = any($2)))
		select r.circuit_id, coalesce((select name from ref.circuits c where c.id = r.circuit_id), r.circuit_id), r.drawing, r.season, r.round, r.session_id is not null,
			n.kind, n.from_lap, n.to_lap
		from r left join analysis.race_neutral_current n on n.session_id = r.session_id
		where r.circuit_id in (select circuit_id from r where season = $1) order by r.circuit_id, r.season, r.round, n.start_s`, season, sealed.Events(), out.Since)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, name, drawing string
		var race CircuitRace
		var kind *string
		var n Neutralisation
		if err := rows.Scan(&id, &name, &drawing, &race.Season, &race.Round, &race.Measured, &kind, &n.FromLap, &n.ToLap); err != nil {
			return out, err
		}
		if k := len(out.Circuits); k == 0 || out.Circuits[k-1].CircuitID != id {
			out.Circuits = append(out.Circuits, CircuitNeutral{CircuitID: id, Name: name, Rounds: []int{}, History: []CircuitRace{}})
		}
		c := &out.Circuits[len(out.Circuits)-1]
		if k := len(c.History); k == 0 || c.History[k-1].Season != race.Season || c.History[k-1].Round != race.Round {
			race.Neutral = []Neutralisation{}
			c.History = append(c.History, race)
			if race.Season == season {
				c.Rounds, c.Drawing = append(c.Rounds, race.Round), drawing
			}
		}
		if kind != nil {
			n.Kind = *kind
			h := &c.History[len(c.History)-1]
			h.Neutral = append(h.Neutral, n)
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.Neutral = countNeutral(out.Circuits)
	// most often neutralised first (share of races), then the most races
	sort.SliceStable(out.Circuits, func(i, j int) bool {
		a, b := out.Circuits[i], out.Circuits[j]
		if a.Any*b.Races != b.Any*a.Races {
			return a.Any*b.Races > b.Any*a.Races
		}
		return a.Races > b.Races
	})
	return out, nil
}
