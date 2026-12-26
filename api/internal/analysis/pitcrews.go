package analysis

import (
	"context"
	"math"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/circuits"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Pit crews: every crew's stops under green against the typical stop of their race, since 2018. The time is the whole time
// in the pit lane, never the time standing still. Left out, because their time is not the crew's work: stops at which a
// penalty was served, stops in the first laps (damage from the start), the second car of a team stopping both on one lap,
// and stops so long that the car was being repaired.
//
// Undercut odds: how often an undercut came out ahead since 2018, by the gap, by how long the other car stayed out and by
// circuit.

const (
	crewsFrom = 2018
	// crewEarlyLaps: a stop in these laps is damage from the start, not a planned one.
	crewEarlyLaps = 3
	// crewSlowS: a stop this much (s) over its race's typical stop is a slow one; over crewRepairS it is a repair.
	crewSlowS, crewRepairS = 2.0, 10.0
	// crewMinStops: the stops a crew needs before its share of slow ones is placed among the others'.
	crewMinStops = 100
	// undercutMin: the undercuts a circuit needs to be listed.
	undercutMin = 10
)

// crewNow: the team a crew races as today, for the names it raced under since 2018.
var crewNow = map[string]string{
	"renault": "alpine", "force_india": "aston_martin", "racing_point": "aston_martin", "sauber": "audi", "alfa": "audi",
	"toro_rosso": "rb", "alphatauri": "rb",
}

func crewOf(team string) string {
	if now, ok := crewNow[team]; ok {
		return now
	}
	return team
}

// Share is how often something happened, K of N, with the 80 % range of the rate behind it.
type Share struct {
	K    int     `json:"k"`
	N    int     `json:"n"`
	Low  float64 `json:"low"`
	High float64 `json:"high"`
}

// newShare: the range is Wilson's, which stays sensible for small counts and for rates near 0 and 1.
func newShare(k, n int) Share {
	if n == 0 {
		return Share{High: 1}
	}
	const z = 1.2816
	p, m := float64(k)/float64(n), float64(n)
	mid, half := (p+z*z/(2*m))/(1+z*z/m), z/(1+z*z/m)*math.Sqrt(p*(1-p)/m+z*z/(4*m*m))
	return Share{K: k, N: n, Low: math.Max(0, mid-half), High: math.Min(1, mid+half)}
}

// CrewStop is one counted stop: seconds against the typical stop of its race.
type CrewStop struct {
	Driver string  `json:"driver"`
	Round  int     `json:"round"`
	Race   string  `json:"race"`
	Lap    int     `json:"lap"`
	VsS    float64 `json:"vs_s"`
	Slow   bool    `json:"slow"`
}

// CrewSeason is a crew's typical stop in one season, under the team's name of that season.
type CrewSeason struct {
	Season   int     `json:"season"`
	Team     TeamRef `json:"team"`
	Stops    int     `json:"stops"`
	TypicalS float64 `json:"typical_s"`
}

// PitCrew is one crew's season. TypicalS: the median of its stops. LostS: the seconds its slow stops took over the typical
// stop. Seasons: since 2018, under whatever name the team raced. SlowShare: its slow stops of all its stops over those.
type PitCrew struct {
	Team      TeamRef      `json:"team"`
	Stops     []CrewStop   `json:"stops"`
	TypicalS  float64      `json:"typical_s"`
	Slow      int          `json:"slow"`
	LostS     float64      `json:"lost_s"`
	Seasons   []CrewSeason `json:"seasons"`
	SlowShare Share        `json:"slow_share"`
}

// PitCrews: the crews from the quickest typical stop to the slowest. SlowShare: every crew's stops together. MinStops: the
// stops a crew needs before its share says something. The rest counts the season's green stops that are not the crew's work.
type PitCrews struct {
	Crews       []PitCrew `json:"crews"`
	SlowShare   Share     `json:"slow_share"`
	MinStops    int       `json:"min_stops"`
	Penalties   int       `json:"penalties"`
	Early       int       `json:"early"`
	SecondCars  int       `json:"second_cars"`
	Repairs     int       `json:"repairs"`
	SlowOver    float64   `json:"slow_over_s"`
	RepairsOver float64   `json:"repairs_over_s"`
}

type crewStop struct {
	event, race    string
	season, round  int
	lap            int
	driver         string
	team           TeamRef
	lane           float64
	green, penalty bool
}

func (s *Store) crewStops(ctx context.Context, season int) ([]crewStop, error) {
	rows, err := s.pool.Query(ctx, `
		select p.event_key, coalesce(r.name, ''),
		       p.season, p.round, p.lap, p.driver_code, coalesce(p.team_id, ''), p.team_name, p.pit_lane_s, p.condition = 'green', p.penalty
		from `+stopsWithLong+` left join (select event_key, min(race_name) as name from analysis.event_results_current
			where session = 'race' and season >= $1 group by 1) r on r.event_key = p.event_key
		where p.session = 'race' and p.season between $1 and $2 and p.pit_lane_s is not null and not (p.event_key = any($3))
		order by p.event_key, p.lap, p.pit_lane_s, p.driver_code`, crewsFrom, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []crewStop
	for rows.Next() {
		var x crewStop
		if err := rows.Scan(&x.event, &x.race, &x.season, &x.round, &x.lap, &x.driver, &x.team.ID, &x.team.Name, &x.lane, &x.green, &x.penalty); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func middle(v []float64) float64 {
	s := append([]float64{}, v...)
	sort.Float64s(s)
	if n := len(s); n%2 == 1 {
		return s[n/2]
	} else if n > 0 {
		return (s[n/2-1] + s[n/2]) / 2
	}
	return 0
}

// pitCrews works out the crews of a season from every stop up to it, in the order crewStops gives them.
func pitCrews(stops []crewStop, season int) PitCrews {
	out := PitCrews{Crews: []PitCrew{}, MinStops: crewMinStops, SlowOver: crewSlowS, RepairsOver: crewRepairS}
	green := map[string][]float64{}
	type visit struct {
		event, team string
		lap         int
	}
	first := map[visit]int{} // a team's quickest car through the pit lane on a lap: the one that did not wait
	for i, x := range stops {
		if x.green {
			green[x.event] = append(green[x.event], x.lane)
		}
		k := visit{x.event, x.team.ID, x.lap}
		if _, ok := first[k]; !ok {
			first[k] = i
		}
	}
	typical := map[string]float64{}
	for e, v := range green {
		typical[e] = middle(v)
	}
	type key struct {
		crew   string
		season int
	}
	crews, all := map[string]*PitCrew{}, map[key][]float64{}
	names := map[key]TeamRef{}
	tally := map[string]*[2]int{}
	slow, total := 0, 0
	for i, x := range stops {
		if !x.green {
			continue
		}
		vs, now := x.lane-typical[x.event], x.season == season
		left := (*int)(nil)
		switch {
		case x.penalty:
			left = &out.Penalties
		case x.lap <= crewEarlyLaps:
			left = &out.Early
		case first[visit{x.event, x.team.ID, x.lap}] != i:
			left = &out.SecondCars
		case vs > crewRepairS:
			left = &out.Repairs
		}
		if left != nil {
			if now {
				*left++
			}
			continue
		}
		crew := crewOf(x.team.ID)
		k := key{crew, x.season}
		all[k], names[k] = append(all[k], vs), x.team
		if tally[crew] == nil {
			tally[crew] = &[2]int{}
		}
		total, tally[crew][1] = total+1, tally[crew][1]+1
		isSlow := vs > crewSlowS
		if isSlow {
			slow, tally[crew][0] = slow+1, tally[crew][0]+1
		}
		if !now {
			continue
		}
		c := crews[crew]
		if c == nil {
			c = &PitCrew{Stops: []CrewStop{}, Seasons: []CrewSeason{}}
			crews[crew] = c
		}
		c.Team = x.team
		c.Stops = append(c.Stops, CrewStop{Driver: x.driver, Round: x.round, Race: x.race, Lap: x.lap, VsS: vs, Slow: isSlow})
		if isSlow {
			c.Slow++
			c.LostS += vs
		}
	}
	for crew, c := range crews {
		for y := crewsFrom; y <= season; y++ {
			if v := all[key{crew, y}]; len(v) > 0 {
				c.Seasons = append(c.Seasons, CrewSeason{Season: y, Team: names[key{crew, y}], Stops: len(v), TypicalS: middle(v)})
			}
		}
		c.TypicalS = middle(all[key{crew, season}])
		c.SlowShare = newShare(tally[crew][0], tally[crew][1])
		out.Crews = append(out.Crews, *c)
	}
	sort.Slice(out.Crews, func(i, j int) bool {
		a, b := out.Crews[i], out.Crews[j]
		if a.TypicalS != b.TypicalS {
			return a.TypicalS < b.TypicalS
		}
		return a.Team.Name < b.Team.Name
	})
	out.SlowShare = newShare(slow, total)
	return out
}

// UndercutBand is the undercuts with a gap over From and up to To seconds, or with the other car staying out From to To laps.
type UndercutBand struct {
	From   float64 `json:"from"`
	To     float64 `json:"to"`
	Worked Share   `json:"worked"`
}

type UndercutCircuit struct {
	Code    string `json:"code"`
	Place   string `json:"place"`
	Drawing string `json:"drawing"` // the layout of its latest race here
	Worked  Share  `json:"worked"`
}

// UndercutOdds: every undercut and overcut in a Grand Prix since 2018, up to the season. Circuits: from the one where
// undercuts work most often, those with under MinTried left out (Few of them).
type UndercutOdds struct {
	Since     int               `json:"since"`
	Undercuts Share             `json:"undercuts"`
	Overcuts  Share             `json:"overcuts"`
	Gaps      []UndercutBand    `json:"gaps"`
	Waits     []UndercutBand    `json:"waits"`
	Circuits  []UndercutCircuit `json:"circuits"`
	MinTried  int               `json:"min_tried"`
	Few       int               `json:"few"`
}

// triedPair is one pair for the arithmetic: the gaps as in UndercutPair, wait: laps between the two stops.
type triedPair struct {
	before, after float64
	wait          int
	circuit       string
	place, drawing string
}

func (s *Store) undercutOdds(ctx context.Context, season int) (UndercutOdds, error) {
	rows, err := s.pool.Query(ctx, `
		select u.gap_before_s, u.gap_after_s, u.second_lap - u.first_lap, e.circuit_id, coalesce(c.locality, ''), coalesce(e.f1db_layout, '')
		from `+fairPairs+` u join analysis.event_circuits_current e using (event_key) left join ref.circuits c on c.id = e.circuit_id
		where u.session = 'race' and u.season <= $1 and not (u.event_key = any($2)) order by u.season, u.event_key`, season, sealed.Events())
	if err != nil {
		return UndercutOdds{}, err
	}
	defer rows.Close()
	var pairs []triedPair
	for rows.Next() {
		var p triedPair
		if err := rows.Scan(&p.before, &p.after, &p.wait, &p.circuit, &p.place, &p.drawing); err != nil {
			return UndercutOdds{}, err
		}
		pairs = append(pairs, p)
	}
	return oddsOf(pairs), rows.Err()
}

func oddsOf(pairs []triedPair) UndercutOdds {
	out := UndercutOdds{Since: crewsFrom, MinTried: undercutMin, Gaps: []UndercutBand{}, Waits: []UndercutBand{}, Circuits: []UndercutCircuit{}}
	type tally struct{ k, n int }
	var under, over tally
	gaps, waits := [6]tally{}, [5]tally{} // half seconds up to 3, laps 1 to 5: the limits of a pair
	at, last := map[string]*tally{}, map[string]triedPair{}
	for _, p := range pairs {
		if p.before <= 0 {
			over.n++
			if p.after > 0 {
				over.k++
			}
			continue
		}
		if at[p.circuit] == nil {
			at[p.circuit] = &tally{}
		}
		last[p.circuit] = p
		for _, t := range []*tally{&under, &gaps[min(5, max(0, int(math.Ceil(p.before*2))-1))], &waits[min(4, max(0, p.wait-1))], at[p.circuit]} {
			t.n++
			if p.after < 0 {
				t.k++
			}
		}
	}
	out.Undercuts, out.Overcuts = newShare(under.k, under.n), newShare(over.k, over.n)
	for i, t := range gaps {
		out.Gaps = append(out.Gaps, UndercutBand{From: float64(i) / 2, To: float64(i+1) / 2, Worked: newShare(t.k, t.n)})
	}
	for i, t := range waits {
		out.Waits = append(out.Waits, UndercutBand{From: float64(i + 1), To: float64(i + 1), Worked: newShare(t.k, t.n)})
	}
	for c, t := range at {
		if t.n < undercutMin {
			out.Few++
			continue
		}
		out.Circuits = append(out.Circuits, UndercutCircuit{Code: circuits.Code(c), Place: last[c].place, Drawing: last[c].drawing, Worked: newShare(t.k, t.n)})
	}
	sort.Slice(out.Circuits, func(i, j int) bool {
		a, b := out.Circuits[i].Worked, out.Circuits[j].Worked
		if x, y := a.K*b.N, b.K*a.N; x != y {
			return x > y
		}
		return out.Circuits[i].Place < out.Circuits[j].Place
	})
	return out
}
