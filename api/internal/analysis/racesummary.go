package analysis

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// PassSpan: a run of laps, both ends included, and the passes made on them.
type PassSpan struct {
	FromLap int `json:"from_lap"`
	ToLap   int `json:"to_lap"`
	Passes  int `json:"passes"`
}

// PassTally: what a session's passes add up to. Busiest: the Window laps in a row with the most of them; Quiet: the longest run of
// green laps after the first without one; Points: those that took one of the PointsPlaces places that score; Lead: the laps on which
// the lead changed hands by a pass.
type PassTally struct {
	Window       int       `json:"window"`
	Busiest      *PassSpan `json:"busiest"`
	Quiet        *PassSpan `json:"quiet"`
	Points       int       `json:"points"`
	PointsPlaces int       `json:"points_places"`
	Lead         []int     `json:"lead"`
}

// pointsPlaces: how many places scored from 2018 on. A sprint paid the first three in 2021 and the first eight since.
func pointsPlaces(season int, session string) int {
	switch {
	case session != "sprint":
		return 10
	case season == 2021:
		return 3
	}
	return 8
}

func passTally(passes []RacePass, neutral []Neutralisation, laps, places int) PassTally {
	out := PassTally{Window: 10, PointsPlaces: places, Lead: []int{}}
	if laps < 30 { // a sprint, or a race cut short
		out.Window = 5
	}
	for _, p := range passes {
		laps = max(laps, p.Lap)
	}
	on, closed := make([]int, laps+1), make([]bool, laps+1)
	for _, p := range passes {
		on[p.Lap]++
		if p.Position <= places {
			out.Points++
		}
		if p.Position == 1 {
			out.Lead = append(out.Lead, p.Lap)
		}
	}
	for _, n := range neutral {
		if n.FromLap == nil {
			continue
		}
		to := *n.FromLap
		if n.ToLap != nil {
			to = *n.ToLap
		}
		for l := max(1, *n.FromLap); l <= min(to, laps); l++ {
			closed[l] = true
		}
	}
	for l := 2; l <= laps; l++ { // a window starts on a lap with a pass, unless the flag comes first
		if on[l] == 0 {
			continue
		}
		from := max(2, min(l, laps-out.Window+1))
		w := PassSpan{FromLap: from, ToLap: min(from+out.Window-1, laps)}
		for k := w.FromLap; k <= w.ToLap; k++ {
			w.Passes += on[k]
		}
		if out.Busiest == nil || w.Passes > out.Busiest.Passes {
			out.Busiest = &w
		}
	}
	for l, from := 2, 2; l <= laps; l++ {
		if on[l] > 0 || closed[l] {
			from = l + 1
		} else if out.Quiet == nil || l-from > out.Quiet.ToLap-out.Quiet.FromLap {
			out.Quiet = &PassSpan{FromLap: from, ToLap: l}
		}
	}
	return out
}

// StopTiming: when the stops of a session were made. Cars: how many stopped, each between Least and Most times; First: the first stop
// of the race, with Also others on the same lap; Longest: the longest first stint among the cars that stopped; Neutral: the stops
// under each kind of neutralisation; Rounds: the first stops, the second stops and so on.
type StopTiming struct {
	Cars    int         `json:"cars"`
	Least   int         `json:"least"`
	Most    int         `json:"most"`
	First   FirstStop   `json:"first"`
	Longest FirstStop   `json:"longest"`
	Neutral []StopsMade `json:"neutral"`
	Rounds  []StopRound `json:"rounds"`
}

// FirstStop: a car's first stop, so Lap is also the length of its first stint; From and To: the tyres taken off and fitted.
type FirstStop struct {
	Driver LapDriver `json:"driver"`
	Lap    int       `json:"lap"`
	From   *string   `json:"from"`
	To     *string   `json:"to"`
	Also   int       `json:"also"`
}

type StopsMade struct {
	Kind    string `json:"kind"`
	Stops   int    `json:"stops"`
	FromLap int    `json:"from_lap"`
	ToLap   int    `json:"to_lap"`
}

// StopRound: every car's stop of this number. FromLap and ToLap: the shortest run of laps with four in five of them, null with fewer
// than five cars.
type StopRound struct {
	Stop    int  `json:"stop"`
	Cars    int  `json:"cars"`
	FromLap *int `json:"from_lap"`
	ToLap   *int `json:"to_lap"`
}

const roundNeeded = 5

// stopTiming reads the stops in lap order.
func stopTiming(stops []PitStop) StopTiming {
	out := StopTiming{Neutral: []StopsMade{}, Rounds: []StopRound{}}
	times, laps := map[string]int{}, map[int][]int{}
	firsts := []FirstStop{}
	for _, p := range stops {
		times[p.Driver.ID] = max(times[p.Driver.ID], p.Stop)
		laps[p.Stop] = append(laps[p.Stop], p.Lap)
		if p.Stop == 1 {
			firsts = append(firsts, FirstStop{Driver: p.Driver, Lap: p.Lap, From: p.CompoundFrom, To: p.CompoundTo})
		}
		if p.Condition == "green" {
			continue
		}
		i := 0
		for ; i < len(out.Neutral) && out.Neutral[i].Kind != p.Condition; i++ {
		}
		if i == len(out.Neutral) {
			out.Neutral = append(out.Neutral, StopsMade{Kind: p.Condition, FromLap: p.Lap})
		}
		out.Neutral[i].Stops++
		out.Neutral[i].ToLap = p.Lap
	}
	sort.SliceStable(out.Neutral, func(a, b int) bool { return out.Neutral[a].Stops > out.Neutral[b].Stops })
	for _, n := range times {
		if out.Cars == 0 || n < out.Least {
			out.Least = n
		}
		out.Cars++
		out.Most = max(out.Most, n)
	}
	for i, f := range firsts {
		if i == 0 {
			out.First, out.Longest = f, f
			continue
		}
		if f.Lap == out.First.Lap {
			out.First.Also++
		}
		if f.Lap > out.Longest.Lap {
			out.Longest = f
		} else if f.Lap == out.Longest.Lap {
			out.Longest.Also++
		}
	}
	for n := 1; n <= out.Most; n++ {
		r, at := StopRound{Stop: n, Cars: len(laps[n])}, laps[n]
		if len(at) >= roundNeeded {
			sort.Ints(at)
			need := (4*len(at) + 4) / 5
			for i := 0; i+need <= len(at); i++ {
				if from, to := at[i], at[i+need-1]; r.FromLap == nil || to-from < *r.ToLap-*r.FromLap {
					r.FromLap, r.ToLap = &from, &to
				}
			}
		}
		out.Rounds = append(out.Rounds, r)
	}
	return out
}

// RacePlans: the orders of tyres the cars ran, the most used first. Winner and Gained are places in that list: the winner's plan, and
// the one that gained the most places a car of those with Enough finishers (null when none gained any).
type RacePlans struct {
	Plans  []RacePlan `json:"plans"`
	Cars   int        `json:"cars"`
	Enough int        `json:"enough"`
	Winner *int       `json:"winner"`
	Gained *int       `json:"gained"`
}

// RacePlan: one order of tyres. Stints: its tyres and their usual laps (the middle of the cars that reached the flag, or of all when
// none did); Best: the best finish; Gained: the middle of the places from the grid to the flag, of the Finished cars.
type RacePlan struct {
	Stints   []PlanStint `json:"stints"`
	Stops    int         `json:"stops"`
	Cars     []PlanCar   `json:"cars"`
	Finished int         `json:"finished"`
	Best     *int        `json:"best"`
	Gained   *float64    `json:"gained"`
}

type PlanStint struct {
	Compound *string `json:"compound"`
	Laps     float64 `json:"laps"`
}

// PlanCar: Place in the final order; Out: the car did not reach the flag or was taken out of the result.
type PlanCar struct {
	Driver LapDriver `json:"driver"`
	Place  *int      `json:"place"`
	Out    bool      `json:"out"`
	Gained *int      `json:"gained"`
	Laps   []int     `json:"laps"`
}

const planEnough = 3

// stintRun is one car's laps on one set.
type stintRun struct {
	code     string
	compound *string
	laps     int
}

func (s *Store) stintRuns(ctx context.Context, event, session string) ([]stintRun, error) {
	rows, err := s.pool.Query(ctx, `select coalesce(driver_code, ''), (array_agg(compound order by lap_number))[1], count(*)::int
		from analysis.laps_current where event_key = $1 and session = $2 and stint is not null
		group by driver_number, driver_code, stint order by driver_number, min(lap_number)`, event, session)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []stintRun
	for rows.Next() {
		var r stintRun
		if err := rows.Scan(&r.code, &r.compound, &r.laps); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// startSlot: the grid slot, or the back of the field for a start from the pit lane.
func startSlot(d RaceEventDriver, starters int) int {
	if d.PitLaneStart || d.Grid == nil || *d.Grid == 0 {
		return starters
	}
	return *d.Grid
}

func racePlans(runs []stintRun, drivers []RaceEventDriver, starters int) RacePlans {
	out := RacePlans{Plans: []RacePlan{}, Enough: planEnough}
	stints := map[string][]stintRun{}
	for _, r := range runs {
		stints[r.code] = append(stints[r.code], r)
	}
	at := map[string]int{}
	for _, d := range drivers { // in finishing order
		own := stints[d.Driver.Code]
		if len(own) == 0 {
			continue
		}
		key, car := "", PlanCar{Driver: d.Driver, Place: d.Finish, Out: d.Cause != nil, Laps: []int{}}
		for _, r := range own {
			if r.compound != nil {
				key += *r.compound
			}
			key += ">"
			car.Laps = append(car.Laps, r.laps)
		}
		i, ok := at[key]
		if !ok {
			i = len(out.Plans)
			at[key] = i
			p := RacePlan{Stops: len(own) - 1}
			for _, r := range own {
				p.Stints = append(p.Stints, PlanStint{Compound: r.compound})
			}
			out.Plans = append(out.Plans, p)
		}
		p := &out.Plans[i]
		if !car.Out && d.Finish != nil {
			g := startSlot(d, starters) - *d.Finish
			car.Gained = &g
			p.Finished++
			if p.Best == nil {
				p.Best = d.Finish
			}
		}
		p.Cars = append(p.Cars, car)
		out.Cars++
	}
	for i := range out.Plans {
		p := &out.Plans[i]
		var gained []float64
		for k := range p.Stints {
			var laps []float64
			for _, c := range p.Cars {
				if c.Gained != nil || p.Finished == 0 {
					laps = append(laps, float64(c.Laps[k]))
				}
			}
			p.Stints[k].Laps = median(laps)
		}
		for _, c := range p.Cars {
			if c.Gained != nil {
				gained = append(gained, float64(*c.Gained))
			}
		}
		if len(gained) > 0 {
			g := median(gained)
			p.Gained = &g
		}
	}
	sort.SliceStable(out.Plans, func(a, b int) bool {
		x, y := out.Plans[a], out.Plans[b]
		if len(x.Cars) != len(y.Cars) {
			return len(x.Cars) > len(y.Cars)
		}
		if (x.Best == nil) != (y.Best == nil) {
			return x.Best != nil
		}
		return x.Best != nil && *x.Best < *y.Best
	})
	for i, p := range out.Plans {
		if p.Best != nil && *p.Best == 1 {
			out.Winner = &i
		}
		if p.Finished >= planEnough && *p.Gained > 0 && (out.Gained == nil || *p.Gained > *out.Plans[*out.Gained].Gained) {
			out.Gained = &i
		}
	}
	return out
}

// SummaryLine: a driver in a list of the first three. Value: the leader's figure; for a time, the others' gap to it.
type SummaryLine struct {
	Driver   LapDriver `json:"driver"`
	Value    *float64  `json:"value"`
	Lap      *int      `json:"lap"`
	Compound *string   `json:"compound"`
	Place    *int      `json:"place"`
}

// SummaryPole. Kind: "pole" (the three quickest of qualifying), "started first" (the quickest was moved back on the grid: the driver
// who started first with their place in qualifying, then the quickest with the time) or "grid" (a sprint: the first three slots).
type SummaryPole struct {
	Kind  string        `json:"kind"`
	Lines []SummaryLine `json:"lines"`
}

// StartGain: places won (minus: lost) from the grid to the end of lap 1.
type StartGain struct {
	Driver  LapDriver `json:"driver"`
	Grid    *int      `json:"grid"`
	PitLane bool      `json:"pit_lane"`
	Lap1    int       `json:"lap1"`
	Gained  int       `json:"gained"`
}

// SummaryPenalty: Lap is null for a grid penalty, served before the start.
type SummaryPenalty struct {
	Driver  LapDriver `json:"driver"`
	Lap     *int      `json:"lap"`
	Kind    string    `json:"kind"`
	Seconds *int      `json:"seconds"`
	Places  *int      `json:"places"`
	Reason  string    `json:"reason"`
}

// EventRaceSummaryResponse: one race or sprint in figures. Start: up to three who won the most places on lap 1 and three who lost the
// most; Out: the cars that did not finish, the first to stop first; Penalties without the Warnings.
type EventRaceSummaryResponse struct {
	Event     history.Event     `json:"event"`
	Session   string            `json:"session"`
	Laps      *int              `json:"laps"`
	Starters  int               `json:"starters"`
	Finished  int               `json:"finished"`
	Passes    int               `json:"passes"`
	Stops     int               `json:"stops"`
	SC        int               `json:"sc"`
	VSC       int               `json:"vsc"`
	Red       int               `json:"red"`
	Podium    []RaceEventDriver `json:"podium"`
	Pole      *SummaryPole      `json:"pole"`
	Fastest   []SummaryLine     `json:"fastest"`
	Led       []SummaryLine     `json:"led"`
	Stints    []SummaryLine     `json:"stints"`
	Moved     []SummaryLine     `json:"moved"`
	Passers   []SummaryLine     `json:"passers"`
	PitLane   []SummaryLine     `json:"pit_lane"`
	Start     []StartGain       `json:"start"`
	Out       []RaceEventDriver `json:"out"`
	Penalties []SummaryPenalty  `json:"penalties"`
	Warnings  int               `json:"warnings"`
}

const summaryLines = 3

// firstThree: the lines with the highest value (or the lowest: a time, the others then as gaps to the first); equal ones keep their order.
func firstThree(lines []SummaryLine, lowest bool) []SummaryLine {
	sort.SliceStable(lines, func(a, b int) bool {
		if lowest {
			return *lines[a].Value < *lines[b].Value
		}
		return *lines[a].Value > *lines[b].Value
	})
	out := append([]SummaryLine{}, lines[:min(summaryLines, len(lines))]...)
	if lowest {
		for i := len(out) - 1; i > 0; i-- {
			gap := *out[i].Value - *out[0].Value
			out[i].Value = &gap
		}
	}
	return out
}

// lapSeconds reads "1:15.372".
func lapSeconds(t *string) *float64 {
	if t == nil {
		return nil
	}
	m, sec, ok := strings.Cut(*t, ":")
	if !ok {
		m, sec = "0", *t
	}
	a, err1 := strconv.Atoi(m)
	b, err2 := strconv.ParseFloat(sec, 64)
	if err1 != nil || err2 != nil {
		return nil
	}
	v := math.Round((float64(a)*60+b)*1000) / 1000
	return &v
}

// summaryPole: pole is the driver credited with it, the car that started first.
func summaryPole(rows []history.QualifyingRow, credited string, driver func(code, id string, row *history.QualifyingRow) LapDriver) *SummaryPole {
	ranked := []history.QualifyingRow{}
	for _, r := range rows {
		if r.Position != nil {
			ranked = append(ranked, r)
		}
	}
	if len(ranked) == 0 {
		return nil
	}
	first := ranked[0]
	// the last part of qualifying the quickest driver has a time in
	part := func(r history.QualifyingRow) *string { return r.Q3 }
	switch {
	case first.Q3 == nil && first.Q2 != nil:
		part = func(r history.QualifyingRow) *string { return r.Q2 }
	case first.Q3 == nil:
		part = func(r history.QualifyingRow) *string { return r.Q1 }
	}
	line := func(r history.QualifyingRow) SummaryLine {
		code := ""
		if r.Driver.Code != nil {
			code = *r.Driver.Code
		}
		return SummaryLine{Driver: driver(code, r.Driver.ID, &r), Value: lapSeconds(part(r)), Place: r.Position}
	}
	if credited != "" && credited != first.Driver.ID {
		for _, r := range ranked {
			if r.Driver.ID == credited {
				l := line(r)
				l.Value = nil
				return &SummaryPole{Kind: "started first", Lines: []SummaryLine{l, line(first)}}
			}
		}
	}
	out := SummaryPole{Kind: "pole"}
	for i, r := range ranked[:min(summaryLines, len(ranked))] {
		l := line(r)
		if i > 0 && l.Value != nil {
			if out.Lines[0].Value == nil {
				l.Value = nil
			} else {
				gap := *l.Value - *out.Lines[0].Value
				l.Value = &gap
			}
		}
		out.Lines = append(out.Lines, l)
	}
	return &out
}

// startGains: the cars that won or lost places on lap 1, the biggest three each way, from the most won to the most lost.
func startGains(drivers []RaceEventDriver, starters int) []StartGain {
	all := []StartGain{}
	for _, d := range drivers {
		if d.Lap1 == nil || d.CauseGroup != nil && *d.CauseGroup == "dns" {
			continue
		}
		if g := startSlot(d, starters) - *d.Lap1; g != 0 {
			all = append(all, StartGain{Driver: d.Driver, Grid: d.Grid, PitLane: d.PitLaneStart, Lap1: *d.Lap1, Gained: g})
		}
	}
	sort.SliceStable(all, func(a, b int) bool { return all[a].Gained > all[b].Gained })
	won := sort.Search(len(all), func(i int) bool { return all[i].Gained < 0 })
	return append(append([]StartGain{}, all[:min(summaryLines, won)]...), all[max(won, len(all)-summaryLines):]...)
}

// missing: a part of the summary that was not measured for this session, which leaves its tile empty.
func missing(err error) bool {
	var e *web.Error
	return errors.As(err, &e) && e.Status == http.StatusNotFound
}

func (s *Store) EventRaceSummary(ctx context.Context, event, session string) (EventRaceSummaryResponse, error) {
	ev, err := s.EventRaceEvents(ctx, event, session)
	if err != nil {
		return EventRaceSummaryResponse{}, err
	}
	out := EventRaceSummaryResponse{Event: ev.Event, Session: session, Laps: ev.Laps, Passes: len(ev.Passes), Podium: []RaceEventDriver{},
		Fastest: []SummaryLine{}, PitLane: []SummaryLine{}, Out: []RaceEventDriver{}, Penalties: []SummaryPenalty{}, Start: startGains(ev.Drivers, ev.Starters)}
	known := map[string]LapDriver{}
	var moved, passers, grid []SummaryLine
	value := func(n int) *float64 { v := float64(n); return &v }
	for _, d := range ev.Drivers {
		known[d.Driver.Code] = d.Driver
		if d.CauseGroup == nil || *d.CauseGroup != "dns" {
			out.Starters++
		}
		if d.Cause == nil {
			out.Finished++
		} else {
			out.Out = append(out.Out, d)
		}
		if d.Cause == nil && d.Finish != nil {
			if *d.Finish <= 3 {
				out.Podium = append(out.Podium, d)
			}
			if g := startSlot(d, ev.Starters) - *d.Finish; g > 0 {
				moved = append(moved, SummaryLine{Driver: d.Driver, Value: value(g), Place: d.Finish})
			}
		}
		if d.PassesMade > 0 {
			passers = append(passers, SummaryLine{Driver: d.Driver, Value: value(d.PassesMade)})
		}
		if d.Grid != nil && *d.Grid > 0 && !d.PitLaneStart {
			grid = append(grid, SummaryLine{Driver: d.Driver, Place: d.Grid})
		}
	}
	sort.SliceStable(out.Out, func(a, b int) bool {
		x, y := out.Out[a].Laps, out.Out[b].Laps
		return (x == nil && y != nil) || x != nil && y != nil && *x < *y
	})
	out.Moved, out.Passers = firstThree(moved, false), firstThree(passers, false)
	for _, n := range ev.Neutral {
		switch n.Kind {
		case "sc":
			out.SC++
		case "vsc":
			out.VSC++
		case "red":
			out.Red++
		}
	}
	if err := s.summaryPenalties(ctx, &out, known); err != nil {
		return out, err
	}
	if session == "sprint" {
		sort.SliceStable(grid, func(a, b int) bool { return *grid[a].Place < *grid[b].Place })
		if len(grid) > 0 {
			out.Pole = &SummaryPole{Kind: "grid", Lines: grid[:min(summaryLines, len(grid))]}
		}
	} else if out.Pole, err = s.racePole(ctx, event, known); err != nil {
		return out, err
	}
	fast, err := s.FastestLaps(ctx, event, session)
	if err != nil && !missing(err) {
		return out, err
	}
	var best []SummaryLine
	for _, d := range fast.Drivers {
		if d.Best != nil {
			best = append(best, SummaryLine{Driver: d.Driver, Value: &d.Best.TimeS, Lap: &d.Best.Lap})
		}
	}
	out.Fastest = firstThree(best, true)
	if out.Led, out.Stints, err = s.lapsLed(ctx, event, session, known); err != nil {
		return out, err
	}
	pits, err := s.EventPitStops(ctx, event, session)
	if err != nil && !missing(err) {
		return out, err
	}
	out.Stops = len(pits.Stops)
	quickest := map[string]int{}
	var lanes []SummaryLine
	for _, p := range pits.Stops {
		if p.PitLaneS == nil || p.Long || p.Condition == "red" {
			continue
		}
		i, ok := quickest[p.Driver.ID]
		if !ok {
			quickest[p.Driver.ID] = len(lanes)
			lanes = append(lanes, SummaryLine{Driver: p.Driver, Value: p.PitLaneS, Lap: &p.Lap})
		} else if *p.PitLaneS < *lanes[i].Value {
			lanes[i].Value, lanes[i].Lap = p.PitLaneS, &p.Lap
		}
	}
	out.PitLane = firstThree(lanes, true)
	return out, nil
}

func (s *Store) summaryPenalties(ctx context.Context, out *EventRaceSummaryResponse, known map[string]LapDriver) error {
	rows, err := s.pool.Query(ctx, `select p.driver_code, p.lap, p.kind, p.seconds, p.places, p.reason from analysis.race_penalties_current p
		join analysis.race_event_sessions_current s using (session_id)
		where s.event_key = $1 and s.session = $2 order by p.lap nulls first, p.kind, p.driver_code`, out.Event.EventKey, out.Session)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p SummaryPenalty
		var code string
		if err := rows.Scan(&code, &p.Lap, &p.Kind, &p.Seconds, &p.Places, &p.Reason); err != nil {
			return err
		}
		if p.Kind == "warning" {
			out.Warnings++
			continue
		}
		p.Driver = LapDriver{Code: code}
		if d, ok := known[code]; ok {
			p.Driver = d
		}
		out.Penalties = append(out.Penalties, p)
	}
	return rows.Err()
}

func (s *Store) racePole(ctx context.Context, event string, known map[string]LapDriver) (*SummaryPole, error) {
	q, err := s.history.Qualifying(ctx, event)
	if missing(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var credited string
	if err := s.pool.QueryRow(ctx, `select coalesce((select entity_id from analysis.stats_current
		where event_key = $1 and entity_type = 'driver' and scope = 'event' and poles > 0 limit 1), '')`, event).Scan(&credited); err != nil {
		return nil, fmt.Errorf("pole of %s: %w", event, err)
	}
	return summaryPole(q.Results, credited, func(code, id string, r *history.QualifyingRow) LapDriver {
		if d, ok := known[code]; ok {
			return d
		}
		return LapDriver{ID: id, Code: code, Team: TeamRef{ID: r.Constructor.ID, Name: r.Constructor.Name}}
	}), nil
}

// lapsLed: the laps each driver ended in the lead, and the longest runs on one set of tyres.
func (s *Store) lapsLed(ctx context.Context, event, session string, known map[string]LapDriver) (led, stints []SummaryLine, err error) {
	rows, err := s.pool.Query(ctx, `select coalesce(driver_code, ''), count(*)::float8 from analysis.laps_current
		where event_key = $1 and session = $2 and position = 1 group by 1 order by 2 desc, 1`, event, session)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var code string
		var n float64
		if err := rows.Scan(&code, &n); err != nil {
			return nil, nil, err
		}
		if d, ok := known[code]; ok {
			led = append(led, SummaryLine{Driver: d, Value: &n})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	runs, err := s.stintRuns(ctx, event, session)
	if err != nil {
		return nil, nil, err
	}
	for _, r := range runs {
		if d, ok := known[r.code]; ok {
			n := float64(r.laps)
			stints = append(stints, SummaryLine{Driver: d, Value: &n, Compound: r.compound})
		}
	}
	return firstThree(led, false), firstThree(stints, false), nil
}
