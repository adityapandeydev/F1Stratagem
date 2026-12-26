package analysis

import (
	"context"
	"errors"
	"math"
	"net/http"
	"sort"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/circuits"
	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Circuit fit: what each car (and driver) is good at on the lap, which circuits that suits on paper, and what happened
// there. The strengths come from the dry qualifying laps by section kind (corners.go); the results from the car-only
// qualifying and race pace. Every time and percentage here reads as a lap time does: minus is quicker.

const (
	// fitMinSessions: the dry qualifying sessions (or races, for a car's own average) a season figure needs.
	fitMinSessions = 3
	// a fit is a call from this many seconds a lap
	fitClearS = 0.08
	// fitMinCars: the cars a race's midfield figure needs.
	fitMinCars = 5
)

// Circuit types by the lap's mix (shares of the quickest lap's time), tried in this order; any other circuit is "stop"
// (slow corners joined by long straights).
const (
	slowLapSlow     = 0.50 // "slow": at least this in slow corners
	slowLapStraight = 0.42 // and at most this on straights
	flowLapCorners  = 0.24 // "flow": at least this in medium and fast corners
	flatLapStraight = 0.55 // "flat": at least this on straights
)

func circuitType(share map[string]float64) string {
	switch {
	case share["slow"] >= slowLapSlow && share["straight"] <= slowLapStraight:
		return "slow"
	case share["medium"]+share["fast"] >= flowLapCorners:
		return "flow"
	case share["straight"] >= flatLapStraight:
		return "flat"
	default:
		return "stop"
	}
}

// FitCircuit is one race weekend's circuit: its drawing and what its lap is made of (shares of the quickest qualifying
// lap's time). Not measured: no strengths from it, and no fit for it (Reason says why).
type FitCircuit struct {
	Event    history.Event      `json:"event"`
	Code     string             `json:"code"`
	Place    string             `json:"place"`
	Drawing  string             `json:"drawing"`
	Measured bool               `json:"measured"`
	Reason   string             `json:"reason"`
	Type     string             `json:"type"`
	Share    map[string]float64 `json:"share"`
}

// FitStrength is a car's or driver's season in one kind of section. VsFieldPct: time against the session's median car
// (driver), mean over the sessions, with its rank. OwnPct: the same once the overall lap gap is taken out, with the 80 %
// range of the mean.
type FitStrength struct {
	VsFieldPct float64  `json:"vs_field_pct"`
	Rank       int      `json:"rank"`
	OwnPct     float64  `json:"own_pct"`
	Lo80Pct    *float64 `json:"lo80_pct"`
	Hi80Pct    *float64 `json:"hi80_pct"`
	Sessions   int      `json:"sessions"`
}

// FitRound is a car at one circuit, in seconds a lap against its own average: FitS on paper, from its strengths at the
// other circuits; QualifyingS and RaceS as measured (car-only). Null when there is no such figure.
type FitRound struct {
	EventKey    string   `json:"event_key"`
	FitS        *float64 `json:"fit_s"`
	QualifyingS *float64 `json:"qualifying_s"`
	RaceS       *float64 `json:"race_s"`
}

// FitEntry is a car (Driver null) or a driver. SpreadS: the fit at the circuit that suits it least minus the one that
// suits it best. Rounds: cars only.
type FitEntry struct {
	Team      TeamRef                 `json:"team"`
	Driver    *LapDriver              `json:"driver"`
	Sessions  int                     `json:"sessions"`
	Strengths map[string]*FitStrength `json:"strengths"`
	Verdict   string                  `json:"verdict"`
	SpreadS   *float64                `json:"spread_s"`
	Rounds    []FitRound              `json:"rounds"`
}

// CircuitFitResponse is a season, or the season up to AsOf: then that race's fit uses only the sessions before it.
type CircuitFitResponse struct {
	Season int     `json:"season"`
	AsOf   *string `json:"as_of"`
	// Sessions: the dry qualifying sessions measured; MinSessions: the fewest a figure needs.
	Sessions    int `json:"sessions"`
	MinSessions int `json:"min_sessions"`
	// MeanShare: the average measured circuit's lap.
	MeanShare map[string]float64 `json:"mean_share"`
	// KindS: the seconds the season's average lap spends in each kind, on which a kind's % can be read in seconds a lap.
	KindS map[string]float64 `json:"kind_s"`
	// ClearS: a fit is a call from this many seconds a lap; a smaller one says too little.
	ClearS   float64            `json:"clear_s"`
	Circuits []FitCircuit       `json:"circuits"`
	Cars     []FitEntry         `json:"cars"`
	Drivers  []FitEntry         `json:"drivers"`
}

// fitSession is one measured session for the arithmetic: the lap's mix and time, and per car or driver the time against
// the session's median by kind (%) and over the lap.
type fitSession struct {
	event string
	lapS  float64
	share map[string]float64
	units map[string]fitGaps
}

type fitGaps struct {
	kind map[string]float64
	lap  float64
}

// sessionGaps: each unit's section-kind and lap times against the session's median unit, in %.
func sessionGaps(kinds map[string]map[string]float64, laps map[string]float64) map[string]fitGaps {
	out := map[string]fitGaps{}
	var all []float64
	by := map[string][]float64{}
	for u, l := range laps {
		all = append(all, l)
		for k, v := range kinds[u] {
			by[k] = append(by[k], v)
		}
	}
	if len(all) == 0 {
		return out
	}
	mid := median(all)
	for u, l := range laps {
		g := fitGaps{kind: map[string]float64{}, lap: (l/mid - 1) * 100}
		for k, v := range kinds[u] {
			g.kind[k] = (v/median(by[k]) - 1) * 100
		}
		out[u] = g
	}
	return out
}

func meanShare(sessions []fitSession) map[string]float64 {
	out := map[string]float64{}
	for _, k := range sectionKinds {
		for _, s := range sessions {
			out[k] += s.share[k] / float64(len(sessions))
		}
	}
	return out
}

// own: a unit's gaps in a kind with its overall lap gap taken out, over the sessions except one.
func own(sessions []fitSession, unit, kind, except string) []float64 {
	var v []float64
	for _, s := range sessions {
		if g, ok := s.units[unit]; ok && s.event != except {
			if x, ok := g.kind[kind]; ok {
				v = append(v, x-g.lap)
			}
		}
	}
	return v
}

func meanOf(v []float64) float64 {
	t := 0.0
	for _, x := range v {
		t += x
	}
	return t / float64(len(v))
}

// fitAt: the seconds a lap a circuit suits a unit by, against the average circuit: its strength in each kind of section at
// the other circuits, times how much more or less of the lap that kind takes here. Nil under fitMinSessions other sessions.
func fitAt(at fitSession, sessions []fitSession, mean map[string]float64, unit string) *float64 {
	n := 0
	for _, s := range sessions {
		if _, ok := s.units[unit]; ok && s.event != at.event {
			n++
		}
	}
	if n < fitMinSessions {
		return nil
	}
	pct := 0.0
	for _, k := range sectionKinds {
		if v := own(sessions, unit, k, at.event); len(v) > 0 {
			pct += (at.share[k] - mean[k]) * meanOf(v)
		}
	}
	s := pct / 100 * at.lapS
	return &s
}

// strengths: a unit's season by section kind (ranks are filled once every unit is known).
func strengths(sessions []fitSession, unit string) (map[string]*FitStrength, int) {
	out := map[string]*FitStrength{}
	n := 0
	for _, s := range sessions {
		if _, ok := s.units[unit]; ok {
			n++
		}
	}
	for _, k := range sectionKinds {
		out[k] = nil
		v := own(sessions, unit, k, "")
		if len(v) == 0 {
			continue
		}
		var field []float64
		for _, s := range sessions {
			if x, ok := s.units[unit].kind[k]; ok {
				field = append(field, x)
			}
		}
		f := FitStrength{VsFieldPct: meanOf(field), OwnPct: meanOf(v), Sessions: len(v)}
		if len(v) >= fitMinSessions {
			ss := 0.0
			for _, x := range v {
				ss += (x - f.OwnPct) * (x - f.OwnPct)
			}
			half := 1.2816 * math.Sqrt(ss/float64(len(v)-1)/float64(len(v)))
			lo, hi := f.OwnPct-half, f.OwnPct+half
			f.Lo80Pct, f.Hi80Pct = &lo, &hi
		}
		out[k] = &f
	}
	return out, n
}

var kindWords = map[string]string{"slow": "slow corners", "medium": "medium corners"}

// fitVerdict: a car's or driver's season in a few words, from its times against the field (%; minus is quicker). Fast
// corners are few and swing from race to race, so they only tell apart an otherwise average one.
func fitVerdict(s map[string]*FitStrength) string {
	if s["straight"] == nil || s["slow"] == nil || s["medium"] == nil {
		return "Too few sessions"
	}
	straight, slow, medium := s["straight"].VsFieldPct, s["slow"].VsFieldPct, s["medium"].VsFieldPct
	fast := 0.0
	if s["fast"] != nil {
		fast = s["fast"].VsFieldPct
	}
	abs := math.Abs
	switch {
	case straight <= -0.3 && slow <= -0.3 && medium <= -0.3:
		return "Strong everywhere"
	case slow <= -0.5 && medium <= -0.5:
		if straight <= 0.5 {
			return "Wins in the corners, average on the straights"
		}
		return "Wins in the corners, slow on the straights"
	case slow >= 2 && medium >= 2:
		return "Loses in every corner"
	case straight <= -0.3 && slow > -0.3 && medium > -0.3:
		if slow >= 1 || medium >= 1 {
			return "Quick on the straights, loses in the corners"
		}
		return "Quick on the straights"
	case abs(straight) <= 0.6 && abs(slow) <= 0.6 && abs(medium) <= 0.6:
		if fast >= 1.5 {
			return "Average, weak in fast corners"
		}
		if fast <= -1.5 {
			return "Average, strong in fast corners"
		}
		return "Even: no clear strength or weakness"
	}
	worst, best := "straight", "straight"
	for _, k := range []string{"slow", "medium"} {
		if s[k].OwnPct > s[worst].OwnPct {
			worst = k
		}
		if s[k].VsFieldPct < s[best].VsFieldPct {
			best = k
		}
	}
	if s[worst].VsFieldPct < 0.3 { // its weakest is still about average
		switch {
		case s[best].VsFieldPct > -0.5:
			return "Even: no clear strength or weakness"
		case best == "straight":
			return "Quick on the straights, average in the corners"
		default:
			return "Strong in " + kindWords[best] + ", average elsewhere"
		}
	}
	if s[best].VsFieldPct <= -0.5 {
		out := "Strong in " + kindWords[best]
		if best == "straight" {
			out = "Quick on the straights"
		}
		if worst == "straight" {
			return out + ", slow on the straights"
		}
		return out + ", weak in " + kindWords[worst]
	}
	if worst == "straight" {
		return "Slow on the straights"
	}
	return "Loses most in " + kindWords[worst]
}

// ownResults: each car's gap at every event less its own average gap, with the shift the whole field shares at that event
// (the median of those differences: a closer or wider field, another car quickest) taken out, in %. The two are removed in
// turn until they settle, so a car that missed races does not bend the others.
func ownResults(gaps map[string]map[string]float64) map[string]map[string]float64 {
	out, seasons := map[string]map[string]float64{}, map[string]int{}
	var events, cars []string
	for e, g := range gaps {
		if len(g) < fitMinCars {
			continue
		}
		events = append(events, e)
		out[e] = map[string]float64{}
		for t, v := range g {
			out[e][t] = v
			if seasons[t]++; seasons[t] == 1 {
				cars = append(cars, t)
			}
		}
	}
	sort.Strings(events)
	sort.Strings(cars)
	shift := func(over, of []string, at func(x, y string) (map[string]float64, string), centre func([]float64) float64) {
		for _, x := range over {
			var v []float64
			for _, y := range of {
				m, k := at(x, y)
				if g, ok := m[k]; ok {
					v = append(v, g)
				}
			}
			c := centre(v)
			for _, y := range of {
				m, k := at(x, y)
				if _, ok := m[k]; ok {
					m[k] -= c
				}
			}
		}
	}
	for range 30 {
		shift(events, cars, func(e, t string) (map[string]float64, string) { return out[e], t }, median)
		shift(cars, events, func(t, e string) (map[string]float64, string) { return out[e], t }, meanOf)
	}
	for _, cs := range out {
		for t := range cs {
			if seasons[t] < fitMinSessions {
				delete(cs, t)
			}
		}
	}
	return out
}

// carResults: a season's car-only pace up to asOf as each car's seconds a lap against its own average, by event and team.
func (s *Store) carResults(ctx context.Context, st site, key string, season int, asOf *string) (map[string]map[string]float64, error) {
	m, err := st.measure(key)
	if err != nil {
		return nil, err
	}
	d, err := s.PaceSeasonEvents(ctx, m, season)
	if err != nil {
		var e *web.Error
		if errors.As(err, &e) && e.Status == http.StatusNotFound {
			return nil, nil // nothing published for the season: no results beside the fit
		}
		return nil, err
	}
	gaps, lap := map[string]map[string]float64{}, map[string]float64{}
	for _, e := range d.Events {
		if asOf != nil && e.Event.EventKey > *asOf {
			continue
		}
		g := map[string]float64{}
		var secs []float64
		for _, r := range e.Rows {
			if r.GapPct == nil || !r.Counted {
				continue // not in the season's table either (a wet or managed weekend)
			}
			g[r.Team.ID] = *r.GapPct
			if r.GapS != nil && *r.GapPct > 0.05 {
				secs = append(secs, *r.GapS / *r.GapPct)
			}
		}
		if len(secs) == 0 {
			continue
		}
		gaps[e.Event.EventKey], lap[e.Event.EventKey] = g, median(secs)
	}
	out := ownResults(gaps)
	for e, cars := range out {
		for t := range cars {
			cars[t] *= lap[e]
		}
	}
	return out, nil
}

// CircuitFit: a season's circuit fit, or (asOf) the season as it stood at that race.
func (s *Store) CircuitFit(ctx context.Context, season int, asOf *string) (CircuitFitResponse, error) {
	out := CircuitFitResponse{Season: season, AsOf: asOf, MinSessions: fitMinSessions, ClearS: fitClearS, MeanShare: map[string]float64{}, KindS: map[string]float64{},
		Circuits: []FitCircuit{}, Cars: []FitEntry{}, Drivers: []FitEntry{}}
	rows, err := s.pool.Query(ctx, `select c.session_id, c.event_key, c.measured, c.reason, coalesce(e.f1db_layout, ''), coalesce(r.locality, '')
		from analysis.corner_sessions_current c left join analysis.event_circuits_current e using (event_key)
		left join ref.circuits r on r.id = e.circuit_id
		where c.season = $1 and c.session = 'qualifying' and not (c.event_key = any($2)) and ($3::text is null or c.event_key <= $3)
		order by c.event_key`, season, sealed.Events(), asOf)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var ids, keys []string
	for rows.Next() {
		var id string
		c := FitCircuit{Share: map[string]float64{}}
		if err := rows.Scan(&id, &c.Event.EventKey, &c.Measured, &c.Reason, &c.Drawing, &c.Place); err != nil {
			return out, err
		}
		ids, keys, out.Circuits = append(ids, id), append(keys, c.Event.EventKey), append(out.Circuits, c)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(ids) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no corners for %d", season)
	}
	events, err := s.history.PublishedEvents(ctx, keys)
	if err != nil {
		return out, err
	}
	secs, err := cornerSections(ctx, s, ids)
	if err != nil {
		return out, err
	}
	laps, err := cornerLaps(ctx, s, ids)
	if err != nil {
		return out, err
	}
	type unit struct {
		team   TeamRef
		driver *LapDriver
	}
	cars, drivers := map[string]unit{}, map[string]unit{}
	var carS, driverS []fitSession
	for i, id := range ids {
		c := &out.Circuits[i]
		c.Event = events[keys[i]]
		c.Code = circuits.Code(c.Event.CircuitID)
		ls := laps[id]
		if !c.Measured || len(ls) == 0 {
			c.Measured = false
			continue
		}
		for k, v := range kindTimes(secs[id], ls[0].times) {
			c.Share[k] = v / ls[0].lapS
		}
		c.Type = circuitType(c.Share)
		// a car's lap: the average of its drivers'
		ck, cl, n := map[string]map[string]float64{}, map[string]float64{}, map[string]float64{}
		dk, dl := map[string]map[string]float64{}, map[string]float64{}
		for _, l := range ls {
			n[cornerTeamKey(l.driver.Team)]++
		}
		for _, l := range ls {
			t, kt := cornerTeamKey(l.driver.Team), kindTimes(secs[id], l.times)
			dk[l.driver.ID], dl[l.driver.ID] = kt, l.lapS
			if ck[t] == nil {
				ck[t] = map[string]float64{}
			}
			for k, v := range kt {
				ck[t][k] += v / n[t]
			}
			cl[t] += l.lapS / n[t]
			d := l.driver
			cars[t], drivers[d.ID] = unit{team: d.Team}, unit{d.Team, &d} // the latest session's names
		}
		base := fitSession{event: keys[i], lapS: ls[0].lapS, share: c.Share}
		a, b := base, base
		a.units, b.units = sessionGaps(ck, cl), sessionGaps(dk, dl)
		carS, driverS = append(carS, a), append(driverS, b)
	}
	out.Sessions = len(carS)
	if len(carS) == 0 {
		return out, nil
	}
	out.MeanShare = meanShare(carS)
	for k, v := range out.MeanShare {
		for _, x := range carS {
			out.KindS[k] += v * x.lapS / float64(len(carS))
		}
	}
	st, err := s.site(ctx)
	if err != nil {
		return out, err
	}
	quali, err := s.carResults(ctx, st, "car-qualifying-pace", season, asOf)
	if err != nil {
		return out, err
	}
	race, err := s.carResults(ctx, st, "car-race-pace", season, asOf)
	if err != nil {
		return out, err
	}
	at := map[string]fitSession{}
	for _, x := range carS {
		at[x.event] = x
	}
	build := func(units map[string]unit, sessions []fitSession, rounds bool) []FitEntry {
		list := []FitEntry{}
		lapGap := map[string]float64{}
		for id, u := range units {
			e := FitEntry{Team: u.team, Driver: u.driver, Rounds: []FitRound{}}
			e.Strengths, e.Sessions = strengths(sessions, id)
			if u.driver != nil && e.Sessions < fitMinSessions {
				continue // a stand-in's one or two sessions say nothing of him
			}
			e.Verdict = fitVerdict(e.Strengths)
			if e.Sessions < fitMinSessions {
				e.Verdict = "Too few sessions"
			}
			lo, hi := math.Inf(1), math.Inf(-1)
			for _, x := range sessions {
				if f := fitAt(x, sessions, out.MeanShare, id); f != nil {
					lo, hi = math.Min(lo, *f), math.Max(hi, *f)
				}
			}
			if hi >= lo {
				v := hi - lo
				e.SpreadS = &v
			}
			var gaps []float64
			for _, x := range sessions {
				if g, ok := x.units[id]; ok {
					gaps = append(gaps, g.lap)
				}
			}
			key := id
			if rounds {
				for _, c := range out.Circuits {
					r := FitRound{EventKey: c.Event.EventKey}
					if x, ok := at[r.EventKey]; ok {
						r.FitS = fitAt(x, sessions, out.MeanShare, id)
					}
					if v, ok := quali[r.EventKey][u.team.ID]; ok {
						r.QualifyingS = &v
					}
					if v, ok := race[r.EventKey][u.team.ID]; ok {
						r.RaceS = &v
					}
					e.Rounds = append(e.Rounds, r)
				}
			} else {
				key = u.driver.ID
			}
			lapGap[key] = meanOf(gaps)
			list = append(list, e)
		}
		for _, k := range sectionKinds {
			for i := range list {
				f := list[i].Strengths[k]
				if f == nil {
					continue
				}
				f.Rank = 1
				for j := range list {
					if o := list[j].Strengths[k]; o != nil && o.VsFieldPct < f.VsFieldPct {
						f.Rank++
					}
				}
			}
		}
		name := func(e FitEntry) string {
			if e.Driver != nil {
				return e.Driver.ID
			}
			return cornerTeamKey(e.Team)
		}
		// quickest over the lap first
		sort.Slice(list, func(i, j int) bool {
			a, b := lapGap[name(list[i])], lapGap[name(list[j])]
			return a < b || a == b && strings.Compare(name(list[i]), name(list[j])) < 0
		})
		return list
	}
	out.Cars, out.Drivers = build(cars, carS, true), build(drivers, driverS, false)
	return out, nil
}
