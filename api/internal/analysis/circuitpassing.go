package analysis

import (
	"context"
	"math"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/circuits"
	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Circuit passing: the passes on track at every race held at a season's circuits since 2018, which circuits are harder or
// easier to pass at than most, and whether there is more overtaking than in the season before. Every pass counts, those
// on a restart too: how often a circuit brings out the safety car or the red flag is part of what it is.

const (
	// passMinRaces: the races a circuit needs before it can be called harder or easier than most.
	passMinRaces = 3
	// passWetShare: a race is marked wet from this share of its laps on intermediates or wets.
	passWetShare = 0.10
	// passMinLaps: a race stopped before this many laps had no racing to count (Spa 2021, three laps behind the safety car).
	passMinLaps = 10
	// passOffset: added to a race's passes before the logarithm, so a race with none has one.
	passOffset = 3
	// passDrop: a car passed at least this often on one lap dropped back, and the race names it (the passes still count).
	passDrop = 5
)

// PassingDrop is a car passed many times on one lap. Turn: where most of those passes were made, AtTurn of them; null when
// no turn had at least half of them.
type PassingDrop struct {
	Driver string  `json:"driver"`
	Lap    int     `json:"lap"`
	Passes int     `json:"passes"`
	Turn   *string `json:"turn"`
	AtTurn int     `json:"at_turn"`
}

// PassingRace is one race at a circuit. Placed: the passes whose turn is known (Turns); null with the Reason when the
// cars' positions were not recorded. Drops: the cars that lost many places on one lap, the most first.
type PassingRace struct {
	EventKey string          `json:"event_key"`
	Season   int             `json:"season"`
	Round    int             `json:"round"`
	Passes   int             `json:"passes"`
	Wet      bool            `json:"wet"`
	LayoutID string          `json:"layout_id"`
	Placed   *int            `json:"placed"`
	Reason   *string         `json:"reason"`
	Turns    []PassPlaceTurn `json:"turns"`
	Drops    []PassingDrop   `json:"drops"`
}

// PassingCircuit is a circuit of the season with every race measured there since 2018, oldest first. Event: its (latest)
// race of the season. Group: "hard", "mid", "easy", or "few" when it has too few races to say. Passes, LastSeason and
// Before: passes per race there this season, the season before and over every season before this one (null: no race). Change:
// this season less the season before.
type PassingCircuit struct {
	Event       history.Event `json:"event"`
	Code        string        `json:"code"`
	Place       string        `json:"place"`
	Drawing     string        `json:"drawing"`
	Group       string        `json:"group"`
	Passes      float64       `json:"passes"`
	LastSeason  *float64      `json:"last_season"`
	Change      *float64      `json:"change"`
	Before      *float64      `json:"before"`
	BeforeRaces int           `json:"before_races"`
	Races       []PassingRace `json:"races"`
}

// PassingChange compares a season with the one before it at the circuits raced in both: passes per race, and at how many
// of them there were more, the same or fewer. Step: now less before. Record: "rise" or "fall" when no two seasons since 2018 differ by
// more in that direction (once there are two to compare).
type PassingChange struct {
	Season   int     `json:"season"`
	Circuits int     `json:"circuits"`
	Before   float64 `json:"before"`
	Now      float64 `json:"now"`
	More     int     `json:"more"`
	Same     int     `json:"same"`
	Fewer    int     `json:"fewer"`
	Step     float64 `json:"step"`
	Record   string  `json:"record"`
}

// PassingAgainst sets one race (the as-of one) against those held at its circuit before it: their Average, how far it is Above that, and how many of them had
// More or Fewer passes. Place: its place among all Races there, the most passes first; Tied: others have as many.
type PassingAgainst struct {
	EventKey string  `json:"event_key"`
	Passes   int     `json:"passes"`
	Average  float64 `json:"average"`
	Above    float64 `json:"above"`
	More     int     `json:"more"`
	Fewer    int     `json:"fewer"`
	Place    int     `json:"place"`
	Tied     bool    `json:"tied"`
	Races    int     `json:"races"`
}

// passAgainst: nil without an earlier race.
func passAgainst(races []PassingRace) *PassingAgainst {
	n := len(races)
	if n < 2 {
		return nil
	}
	r := races[n-1]
	a, total := PassingAgainst{EventKey: r.EventKey, Passes: r.Passes, Races: n}, 0
	for _, o := range races[:n-1] {
		total += o.Passes
		if o.Passes > r.Passes {
			a.More++
		} else if o.Passes < r.Passes {
			a.Fewer++
		}
	}
	a.Average = float64(total) / float64(n-1)
	a.Above = float64(r.Passes) - a.Average
	a.Place, a.Tied = a.More+1, a.More+a.Fewer < n-1
	return &a
}

// CircuitPassingResponse is a season, or the season up to AsOf: then only the races up to that one exist. Circuits are in
// order from the hardest to pass at to the easiest. CircuitShare: how much of the difference between races (each against
// its season) comes from the circuit, 0 to 1; null while no circuit has had two races. Race: the as-of race against the others at
// its circuit. Rise, Fall: the circuits with the biggest change on the season before (null: nowhere more, or fewer).
type CircuitPassingResponse struct {
	Season       int              `json:"season"`
	AsOf         *string          `json:"as_of"`
	MinRaces     int              `json:"min_races"`
	CircuitShare *float64         `json:"circuit_share"`
	Circuits     []PassingCircuit `json:"circuits"`
	Changes      []PassingChange  `json:"changes"`
	Rise         *PassingCircuit  `json:"rise"`
	Fall         *PassingCircuit  `json:"fall"`
	Race         *PassingAgainst  `json:"race"`
}

// passCount is one race for the arithmetic.
type passCount struct {
	season  int
	circuit string
	passes  int
}

// passLevel: a circuit's level against the median circuit (log passes, its races compared with their own seasons and the
// level drawn towards the average the fewer they are) and its standard error.
type passLevel struct {
	level, se float64
	races     int
}

func (l passLevel) group() string {
	switch half := 1.2816 * l.se; {
	case l.races < passMinRaces:
		return "few"
	case l.level < -half:
		return "hard"
	case l.level > half:
		return "easy"
	}
	return "mid"
}

// passLevels fits log(passes + passOffset) = season + circuit + race, the circuits as draws around zero, and returns the
// circuits' levels with the share of the variance that is theirs (nil, all levels zero, when no circuit has two races:
// then a circuit and its one race cannot be told apart).
func passLevels(races []passCount) (map[string]passLevel, *float64) {
	seasons, at := map[int][]passCount{}, map[string][]passCount{}
	var years []int
	var names []string
	for _, r := range races {
		if len(seasons[r.season]) == 0 {
			years = append(years, r.season)
		}
		if len(at[r.circuit]) == 0 {
			names = append(names, r.circuit)
		}
		seasons[r.season], at[r.circuit] = append(seasons[r.season], r), append(at[r.circuit], r)
	}
	out := map[string]passLevel{}
	for _, c := range names {
		out[c] = passLevel{races: len(at[c])}
	}
	if len(names) < 2 || len(races) <= len(names) || len(races) <= len(years) {
		return out, nil
	}
	y := func(r passCount) float64 { return math.Log(float64(r.passes) + passOffset) }
	between, within := 0.1, 0.2
	mean, level, spread := map[int]float64{}, map[string]float64{}, map[string]float64{}
	for range 600 {
		for _, s := range years {
			t := 0.0
			for _, r := range seasons[s] {
				t += y(r) - level[r.circuit]
			}
			mean[s] = t / float64(len(seasons[s]))
		}
		for _, c := range names {
			n, t := float64(len(at[c])), 0.0
			for _, r := range at[c] {
				t += y(r) - mean[r.season]
			}
			k := between / (between + within/n)
			level[c], spread[c] = k*t/n, between*(1-k)
		}
		b, w := 0.0, 0.0
		for _, c := range names {
			b += (level[c]*level[c] + spread[c]) / float64(len(names))
		}
		for _, r := range races {
			d := y(r) - mean[r.season] - level[r.circuit]
			w += (d*d + spread[r.circuit]) / float64(len(races)-len(years))
		}
		between, within = math.Max(b, 1e-9), math.Max(w, 1e-9)
	}
	// against the median circuit: one like Monaco must not make all the ordinary ones easier than "most"
	all := make([]float64, 0, len(names))
	for _, c := range names {
		all = append(all, level[c])
	}
	mid := median(all)
	for _, c := range names {
		out[c] = passLevel{level: level[c] - mid, se: math.Sqrt(spread[c]), races: len(at[c])}
	}
	share := between / (between + within)
	return out, &share
}

// passChanges: each season against the one before it, at the circuits raced in both (a circuit's season: its races' mean).
func passChanges(races []passCount) []PassingChange {
	by := map[int]map[string][]float64{}
	var years []int
	for _, r := range races {
		if by[r.season] == nil {
			by[r.season] = map[string][]float64{}
			years = append(years, r.season)
		}
		by[r.season][r.circuit] = append(by[r.season][r.circuit], float64(r.passes))
	}
	sort.Ints(years)
	out := []PassingChange{}
	for _, s := range years {
		c := PassingChange{Season: s}
		for name, now := range by[s] {
			old, ok := by[s-1][name]
			if !ok {
				continue
			}
			a, b := meanOf(old), meanOf(now)
			c.Circuits++
			c.Before += a
			c.Now += b
			if b > a {
				c.More++
			} else if b < a {
				c.Fewer++
			}
		}
		if c.Circuits > 0 {
			c.Before /= float64(c.Circuits)
			c.Now /= float64(c.Circuits)
			c.Step, c.Same = c.Now-c.Before, c.Circuits-c.More-c.Fewer
			out = append(out, c)
		}
	}
	for i := range out {
		c := &out[i]
		top, low := true, true
		for _, o := range out {
			top, low = top && c.Step >= o.Step, low && c.Step <= o.Step
		}
		switch {
		case len(out) < 2:
		case c.Step > 0 && top:
			c.Record = "rise"
		case c.Step < 0 && low:
			c.Record = "fall"
		}
	}
	return out
}

// CircuitPassing: the passing at a season's circuits, or (asOf) as it stood after that race.
func (s *Store) CircuitPassing(ctx context.Context, season int, asOf *string) (CircuitPassingResponse, error) {
	out := CircuitPassingResponse{Season: season, AsOf: asOf, MinRaces: passMinRaces, Circuits: []PassingCircuit{}, Changes: []PassingChange{}}
	rows, err := s.pool.Query(ctx, `with wet as (
			select session_id, avg((compound in ('INTERMEDIATE', 'WET'))::int) as share from analysis.laps_current where session = 'race' group by 1)
		select r.session_id, r.event_key, r.season, r.round, r.passes, coalesce(w.share, 0) >= $4, e.circuit_id, coalesce(p.layout_id, e.layout_id, ''),
			case when p.measured then p.placed end, case when not p.measured then p.reason end, coalesce(e.f1db_layout, ''), coalesce(c.locality, '')
		from analysis.race_event_sessions_current r join analysis.event_circuits_current e using (event_key)
		left join analysis.pass_place_sessions_current p on p.session_id = r.session_id
		left join wet w on w.session_id = r.session_id left join ref.circuits c on c.id = e.circuit_id
		where r.session = 'race' and r.season <= $1 and not (r.event_key = any($2)) and ($3::text is null or r.event_key <= $3)
			and coalesce(r.laps, $5) >= $5
		order by r.event_key`, season, sealed.Events(), asOf, passWetShare, passMinLaps)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	type site struct{ drawing, place string }
	var ids []string
	var counts []passCount
	at, latest, where := map[string][]PassingRace{}, map[string]string{}, map[string]site{}
	index := map[string][2]any{}
	for rows.Next() {
		var id, circuit string
		var x site
		r := PassingRace{Turns: []PassPlaceTurn{}, Drops: []PassingDrop{}}
		if err := rows.Scan(&id, &r.EventKey, &r.Season, &r.Round, &r.Passes, &r.Wet, &circuit, &r.LayoutID, &r.Placed, &r.Reason, &x.drawing, &x.place); err != nil {
			return out, err
		}
		index[id] = [2]any{circuit, len(at[circuit])}
		ids, at[circuit] = append(ids, id), append(at[circuit], r)
		counts = append(counts, passCount{r.Season, circuit, r.Passes})
		if r.Season == season {
			latest[circuit], where[circuit] = r.EventKey, x
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(latest) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no races measured for %d", season)
	}
	turns, err := s.pool.Query(ctx, `select session_id, turn, count(*)::int from analysis.pass_places_current
		where turn is not null and session_id = any($1) group by 1, 2 order by 1, 3 desc, 2`, ids)
	if err != nil {
		return out, err
	}
	defer turns.Close()
	for turns.Next() {
		var id string
		var t PassPlaceTurn
		if err := turns.Scan(&id, &t.Turn, &t.Passes); err != nil {
			return out, err
		}
		x := index[id]
		r := &at[x[0].(string)][x[1].(int)]
		r.Turns = append(r.Turns, t)
	}
	if err := turns.Err(); err != nil {
		return out, err
	}
	drops, err := s.pool.Query(ctx, `with d as (
			select session_id, lap, passed, count(*)::int as n from analysis.race_passes_current where session_id = any($1) group by 1, 2, 3 having count(*) >= $2)
		select d.session_id, coalesce(e.driver_family_name, d.passed), d.lap, d.n, t.turn, coalesce(t.n, 0)
		from d join analysis.race_event_sessions_current r using (session_id)
		left join analysis.event_results_current e on e.event_key = r.event_key and e.session = r.session and e.driver_code = d.passed
		left join lateral (select p.turn, count(*)::int as n from analysis.pass_places_current p
			where p.session_id = d.session_id and p.lap = d.lap and p.passed = d.passed and p.turn is not null
			group by 1 order by 2 desc, 1 limit 1) t on t.n * 2 >= d.n
		order by d.session_id, d.n desc, d.lap, d.passed`, ids, passDrop)
	if err != nil {
		return out, err
	}
	defer drops.Close()
	for drops.Next() {
		var id string
		var x PassingDrop
		if err := drops.Scan(&id, &x.Driver, &x.Lap, &x.Passes, &x.Turn, &x.AtTurn); err != nil {
			return out, err
		}
		i := index[id]
		r := &at[i[0].(string)][i[1].(int)]
		r.Drops = append(r.Drops, x)
	}
	if err := drops.Err(); err != nil {
		return out, err
	}
	keys := make([]string, 0, len(latest))
	for _, k := range latest {
		keys = append(keys, k)
	}
	events, err := s.history.PublishedEvents(ctx, keys)
	if err != nil {
		return out, err
	}
	levels, share := passLevels(counts)
	out.CircuitShare, out.Changes = share, passChanges(counts)
	for circuit, key := range latest {
		c := PassingCircuit{Event: events[key], Code: circuits.Code(circuit), Place: where[circuit].place, Drawing: where[circuit].drawing,
			Group: levels[circuit].group(), Races: at[circuit]}
		var now, last, before []float64
		for _, r := range c.Races {
			v := float64(r.Passes)
			if r.Season == season {
				now = append(now, v)
				continue
			}
			before = append(before, v)
			if r.Season == season-1 {
				last = append(last, v)
			}
		}
		c.Passes, c.BeforeRaces = meanOf(now), len(before)
		if len(before) > 0 {
			m := meanOf(before)
			c.Before = &m
		}
		if len(last) > 0 {
			m := meanOf(last)
			v := c.Passes - m
			c.LastSeason, c.Change = &m, &v
		}
		out.Circuits = append(out.Circuits, c)
	}
	sort.Slice(out.Circuits, func(i, j int) bool {
		a, b := out.Circuits[i], out.Circuits[j]
		if x, y := levels[a.Event.CircuitID].level, levels[b.Event.CircuitID].level; x != y {
			return x < y
		}
		if a.Passes != b.Passes {
			return a.Passes < b.Passes
		}
		return a.Event.EventKey < b.Event.EventKey
	})
	for i := range out.Circuits {
		c := &out.Circuits[i]
		if asOf != nil && c.Races[len(c.Races)-1].EventKey == *asOf {
			out.Race = passAgainst(c.Races)
		}
		if c.Change == nil {
			continue
		}
		if *c.Change > 0 && (out.Rise == nil || *c.Change > *out.Rise.Change) {
			out.Rise = c
		}
		if *c.Change < 0 && (out.Fall == nil || *c.Change < *out.Fall.Change) {
			out.Fall = c
		}
	}
	return out, nil
}
