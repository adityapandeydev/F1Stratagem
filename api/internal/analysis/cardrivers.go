package analysis

import (
	"context"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// CarAndDriversResponse: what each car could do with an average driver, and what its own drivers made of it, at one weekend or
// over a season.
type CarAndDriversResponse struct {
	Session string `json:"session"`
	Season  int    `json:"season"`
	// Event: the weekend, or null for the season.
	Event *history.Event `json:"event"`
	// SkillsBefore: the weekend the drivers' figures were taken before (a season's latest).
	SkillsBefore *history.Event  `json:"skills_before"`
	Teams        []CarAndDrivers `json:"teams"`
}

// CarAndDrivers is one team: its pace as the gap to the quickest team, and that of its car with an average driver as the gap
// to the quickest car. Over a season the two are compared at the races where both were measured, so a team whose car could not
// be judged at some races is not set against other races.
type CarAndDrivers struct {
	Team TeamRef `json:"team"`
	// Races: weekends its pace was measured at; Shared: those of them where its car was measured as well.
	Races   int      `json:"races"`
	Shared  int      `json:"shared"`
	TeamPct float64  `json:"team_pct"`
	TeamS   *float64 `json:"team_s"`
	// CarPct is null when the car was measured at fewer than half of the team's races.
	CarPct *float64 `json:"car_pct"`
	CarS   *float64 `json:"car_s"`
	// Gained: places among the teams its drivers gained (or lost, below nought) against the order of the cars.
	Gained  *int           `json:"gained"`
	Drivers []CarDriverRow `json:"drivers"`
}

// CarDriverRow is one of a team's drivers against the average driver, most races for the team first.
type CarDriverRow struct {
	Driver     DriverRef `json:"driver"`
	Races      int       `json:"races"`
	SkillPct   *float64  `json:"skill_pct"`
	SkillSDPct *float64  `json:"skill_sd_pct"`
	SkillS     *float64  `json:"skill_s"`
}

type carGap struct{ pct, s, diffPct, diffS float64 }

// carAndDrivers compares the two figures of every team over the weekends given (one weekend: every figure, counted or not).
func carAndDrivers(team, car []PaceSeasonEvent, all bool) []CarAndDrivers {
	type key struct{ event, team string }
	cars := map[key]PaceRow{}
	for _, e := range car {
		for _, r := range e.Rows {
			if r.GapPct != nil && (all || r.Counted) {
				cars[key{e.Event.EventKey, r.Team.ID}] = r.PaceRow
			}
		}
	}
	sums, rows := map[string]*carGap{}, map[string]*CarAndDrivers{}
	seconds := map[string]bool{}
	for _, e := range team {
		for _, r := range e.Rows {
			if r.GapPct == nil || !(all || r.Counted) {
				continue
			}
			t := rows[r.Team.ID]
			if t == nil {
				t = &CarAndDrivers{Team: r.Team, Drivers: []CarDriverRow{}}
				rows[r.Team.ID], sums[r.Team.ID], seconds[r.Team.ID] = t, &carGap{}, true
			}
			g := sums[r.Team.ID]
			t.Races++
			g.pct += *r.GapPct
			if r.GapS != nil {
				g.s += *r.GapS
			} else {
				seconds[r.Team.ID] = false
			}
			c, ok := cars[key{e.Event.EventKey, r.Team.ID}]
			if !ok {
				continue
			}
			t.Shared++
			g.diffPct += *r.GapPct - *c.GapPct
			if r.GapS != nil && c.GapS != nil {
				g.diffS += *r.GapS - *c.GapS
			} else {
				seconds[r.Team.ID] = false
			}
		}
	}
	out := []CarAndDrivers{}
	for id, t := range rows {
		g, n := sums[id], float64(t.Races)
		t.TeamPct = g.pct / n
		if seconds[id] {
			v := g.s / n
			t.TeamS = &v
		}
		if t.Shared*2 >= t.Races && t.Shared > 0 {
			v := t.TeamPct - g.diffPct/float64(t.Shared)
			t.CarPct = &v
			if seconds[id] {
				s := *t.TeamS - g.diffS/float64(t.Shared)
				t.CarS = &s
			}
		}
		out = append(out, *t)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].TeamPct != out[j].TeamPct {
			return out[i].TeamPct < out[j].TeamPct
		}
		return out[i].Team.ID < out[j].Team.ID
	})
	// places among the teams whose car was measured too
	var both []int
	for i := range out {
		if out[i].CarPct != nil {
			both = append(both, i)
		}
	}
	for place, i := range both {
		ahead := 0
		for _, j := range both {
			if *out[j].CarPct < *out[i].CarPct {
				ahead++
			}
		}
		gained := ahead - place
		out[i].Gained = &gained
	}
	return out
}

// CarAndDrivers: the card for one season, or one of its weekends when event is given.
func (s *Store) CarAndDrivers(ctx context.Context, st site, session string, season int, event string) (CarAndDriversResponse, error) {
	out := CarAndDriversResponse{Session: session, Season: season, Teams: []CarAndDrivers{}}
	teamM, err := st.measure("team-" + session + "-pace")
	if err != nil {
		return out, err
	}
	carM, err := st.measure("car-" + session + "-pace")
	if err != nil {
		return out, err
	}
	skillM, err := st.measure("driver-" + session + "-skill")
	if err != nil {
		return out, err
	}
	team, err := s.PaceSeasonEvents(ctx, teamM, season)
	if err != nil {
		return out, err
	}
	car, err := s.PaceSeasonEvents(ctx, carM, season)
	if err != nil {
		return out, err
	}
	events := team.Events
	if event != "" {
		events = nil
		for _, e := range team.Events {
			if e.Event.EventKey == event {
				ev := e.Event
				events, out.Event = append(events, e), &ev
			}
		}
		if out.Event == nil {
			return out, notFound("no %s for %s", teamM.Key, event)
		}
	}
	out.Teams = carAndDrivers(events, car.Events, event != "")

	rows, err := s.pool.Query(ctx, `select `+skillCols+` `+skillJoin+`
		where s.kind = $1 and s.season = $2 and not (s.event_key = any($3))
		order by s.event_key, s.driver_id`, skillM.stored, season, sealed.Events())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	type entry struct{ team, driver string }
	last, races, order, ids := map[entry]SkillPoint{}, map[entry]int{}, []entry{}, []string{}
	latest := ""
	for rows.Next() {
		var k skillScan
		if err := rows.Scan(k.dest()...); err != nil {
			return out, err
		}
		p := k.point()
		if p.Team == nil {
			continue
		}
		e := entry{p.Team.ID, k.driverID}
		if races[e] == 0 {
			order, ids = append(order, e), append(ids, k.driverID)
		}
		// in the order of the races driven over the season, also for one weekend: a driver keeps their colour
		races[e]++
		if event == "" || p.Event == event {
			last[e], latest = p, max(latest, p.Event)
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if latest != "" {
		ev, err := s.history.EventByKey(ctx, latest)
		if err != nil {
			return out, err
		}
		out.SkillsBefore = &ev
	}
	names, err := s.driverNames(ctx, ids)
	if err != nil {
		return out, err
	}
	sort.SliceStable(order, func(i, j int) bool { return races[order[i]] > races[order[j]] })
	// seconds for one percent of a lap, the same for every driver
	var pct, sec float64
	for _, t := range out.Teams {
		if t.TeamS != nil {
			pct, sec = pct+t.TeamPct, sec+*t.TeamS
		}
	}
	for i := range out.Teams {
		t := &out.Teams[i]
		for _, e := range order {
			if e.team != t.Team.ID {
				continue
			}
			p, here := last[e]
			if !here {
				continue
			}
			d := CarDriverRow{Driver: driver(names, e.driver), Races: races[e], SkillPct: p.SkillPct, SkillSDPct: p.SkillSDPct}
			if p.SkillPct != nil && pct > 0 {
				v := *p.SkillPct * sec / pct
				d.SkillS = &v
			}
			t.Drivers = append(t.Drivers, d)
		}
	}
	return out, nil
}
