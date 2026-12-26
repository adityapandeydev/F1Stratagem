package history

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// Points systems: every season's drivers' championship under the points rules of every other era, each with its whole
// rulebook: the points, how many results counted, the fastest-lap point, shared cars and shortened races. The era a season
// belongs to is never re-scored: it is the championship as it was, from the published standings.

// PointsSystem is one era's rules. Counted: the best results that counted of a calendar of that length (0 of 0: every
// race); on another calendar the same share counts.
type PointsSystem struct {
	ID         string    `json:"id"`
	Label      string    `json:"label"`
	Points     []float64 `json:"points"`
	FastestLap bool      `json:"fastest_lap"`
	Best       int       `json:"best"`
	Of         int       `json:"of"`
}

const todayID = "2010"

// pointsSystems, newest first. Their counting rules: 1961-90 from its last years (1981-90, the best 11 of 16), 1950-59
// from its middle ones (1956-57, the best 5 of 8).
var pointsSystems = []PointsSystem{
	{ID: todayID, Label: "2010–today", Points: []float64{25, 18, 15, 12, 10, 8, 6, 4, 2, 1}},
	{ID: "2003", Label: "2003–09", Points: []float64{10, 8, 6, 5, 4, 3, 2, 1}},
	{ID: "1991", Label: "1991–2002", Points: []float64{10, 6, 4, 3, 2, 1}},
	{ID: "1961", Label: "1961–90", Points: []float64{9, 6, 4, 3, 2, 1}, Best: 11, Of: 16},
	{ID: "1950", Label: "1950–59", Points: []float64{8, 6, 4, 3, 2}, FastestLap: true, Best: 5, Of: 8},
}

// only1960: the points of the 1960 season alone, shown on that season only.
var only1960 = PointsSystem{ID: "1960", Label: "1960", Points: []float64{8, 6, 4, 3, 2, 1}}

// eraOf is the points system a season was scored with.
func eraOf(season int) PointsSystem {
	switch {
	case season >= 2010:
		return pointsSystems[0]
	case season >= 2003:
		return pointsSystems[1]
	case season >= 1991:
		return pointsSystems[2]
	case season >= 1961:
		return pointsSystems[3]
	case season == 1960:
		return only1960
	}
	return pointsSystems[4]
}

// paidFastestLap: the seasons with a point for the fastest lap.
func paidFastestLap(season int) bool { return season <= 1959 || season >= 2019 && season <= 2024 }

// counted is how many results count over a calendar of n races.
func (p PointsSystem) counted(n int) int {
	if p.Of == 0 {
		return n
	}
	return (2*n*p.Best + p.Of) / (2 * p.Of) // to the nearest
}

// Today's points for a race that could not be resumed, by the share of the distance run: under a quarter, under a half,
// under three quarters.
var shortPoints = [][]float64{{6, 4, 3, 2, 1}, {13, 10, 8, 6, 5, 4, 3, 2, 1}, {19, 14, 12, 9, 8, 6, 5, 3, 2, 1}}

// shortRaces: the races before 2010 that paid half points, with their shortPoints row (laps run of laps planned: 29 of 75,
// 29 of 54, 31 of 76, 14 of 81, 31 of 56).
var shortRaces = map[string]int{"1975-04": 1, "1975-12": 2, "1984-06": 1, "1991-16": 0, "2009-02": 2}

// psResult is one driver's race result.
type psResult struct {
	driver   Ref
	family   string
	team     Ref
	position int // 0: not classified in a place
	paid     float64
}

type psRace struct {
	key, code, name string
	round           int
	results         []psResult
	fastest         []string // drivers credited with the fastest lap
}

// psOfficial is a driver's published standing: as it was after the season's latest race, and the points after each round.
type psOfficial struct {
	position      *int
	points, gross float64
	byRound       map[int]float64
}

type psSeason struct {
	season   int
	races    []psRace
	official map[string]*psOfficial
	rules    string
}

// placed is a result with the place it was paid for and the drivers who shared that car.
type placed struct {
	r      *psResult
	place  int
	shared int
}

// paidShare: what the race paid of its season's points, read off the win: half for a shortened race, double at the 2014
// finale, otherwise all of them.
func (s *psSeason) paidShare(r *psRace) float64 {
	won := 0.0
	for _, x := range r.results {
		if x.position == 1 {
			won += x.paid
		}
	}
	switch full := eraOf(s.season).Points[0]; {
	case won > 0 && won < full*.75:
		return .5
	case won > full*1.5:
		return 2
	}
	return 1
}

func (s *psSeason) half(r *psRace) bool { return s.paidShare(r) == .5 }

// places reads each finisher's place off the points paid on the day, because the finishing position is not always it: a
// disqualified car's place can stay empty (Brazil 1983), and a car that could not score can hold a place or give it up.
func (s *psSeason) places(race *psRace) []placed {
	scale, factor := eraOf(s.season).Points, s.paidShare(race)
	by := map[int][]*psResult{}
	var order []int
	for i := range race.results {
		r := &race.results[i]
		if r.position == 0 {
			continue
		}
		if len(by[r.position]) == 0 {
			order = append(order, r.position)
		}
		by[r.position] = append(by[r.position], r)
	}
	sort.Ints(order)
	var out []placed
	shift := 0
	for _, p := range order {
		var scorers []*psResult
		total := 0.0
		for _, r := range by[p] {
			if r.paid > 0 {
				scorers = append(scorers, r)
				total += r.paid
			}
		}
		switch {
		case len(scorers) > 0:
			place, best := p+shift, math.MaxInt
			for i, v := range scale {
				paid := math.Abs(v*factor-total) < .06 || paidFastestLap(s.season) && math.Abs(v*factor+1-total) < .06
				if d := abs(i + 1 - p - shift); paid && d < best {
					place, best = i+1, d
				}
			}
			shift = place - p
			for _, r := range scorers {
				out = append(out, placed{r, place, len(scorers)})
			}
		case p+shift > len(scale):
			for _, r := range by[p] {
				out = append(out, placed{r, p + shift, len(by[p])})
			}
		}
	}
	return out
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// PointsEntry is a driver's championship under a points system. Gross: before the results that did not count. Position: null
// when excluded from the championship; Official: the position as it was.
type PointsEntry struct {
	Driver   Ref     `json:"driver"`
	Family   string  `json:"family"`
	Team     Ref     `json:"team"`
	Position *int    `json:"position"`
	Official *int    `json:"official"`
	Points   float64 `json:"points"`
	Gross    float64 `json:"gross"`
	Wins     int     `json:"wins"`
	Seconds  int     `json:"seconds"`
}

// PointsTable is a season under one system. Own: the season's own era, the championship as it was. Counting says which
// results counted ("every race", "best 11 of 16"). Gaps: the points between the first driver of the table and the Rival (the
// real champion, or the runner-up when that is the same driver) after each round.
type PointsTable struct {
	System   PointsSystem  `json:"system"`
	Own      bool          `json:"own"`
	Counting string        `json:"counting"`
	Entries  []PointsEntry `json:"entries"`
	Rival    string        `json:"rival"`
	Gaps     []float64     `json:"gaps"`
}

type PointsRound struct {
	Round int    `json:"round"`
	Code  string `json:"code"`
	Name  string `json:"name"`
}

// SeasonPointsResponse is a season's drivers' championship under every system, newest system first. Finished: the title is
// decided; otherwise the tables run to the latest published race. SharedCars and HalfPoints: the season had races with
// shared cars in the points, or paid at half.
type SeasonPointsResponse struct {
	Season     int           `json:"season"`
	Finished   bool          `json:"finished"`
	SharedCars bool          `json:"shared_cars"`
	HalfPoints bool          `json:"half_points"`
	Excluded   []Ref         `json:"excluded"`
	Rounds     []PointsRound `json:"rounds"`
	Systems    []PointsTable `json:"systems"`
}

// TitleDriver is a driver with the team and points of a season.
type TitleDriver struct {
	Driver Ref     `json:"driver"`
	Team   Ref     `json:"team"`
	Points float64 `json:"points"`
}

// TitleChange is a season whose champion a system changes: the new one and the real one with their points under it. OnWins:
// level on points, decided on the better results.
type TitleChange struct {
	Season   int         `json:"season"`
	Champion TitleDriver `json:"champion"`
	Real     TitleDriver `json:"real"`
	OnWins   bool        `json:"on_wins"`
}

type SystemTitles struct {
	System  PointsSystem  `json:"system"`
	Changes []TitleChange `json:"changes"`
}

// PointsSystemsResponse lists, per system, the titles of finished seasons that would change hands.
type PointsSystemsResponse struct {
	Seasons []int          `json:"seasons"`
	Systems []SystemTitles `json:"systems"`
}

type psTally struct {
	driver, team Ref
	family       string
	scores       map[int]float64
	finishes     map[int]int
}

// tally: every driver's points by round under a system other than the season's own. Half points stay half; double points were
// the 2014 season's own rule and count once.
func (s *psSeason) tally(sys PointsSystem) map[string]*psTally {
	out := s.drivers()
	for i := range s.races {
		race := &s.races[i]
		scale, factor := sys.Points, 1.0
		if s.half(race) {
			factor = .5
			if row, ok := shortRaces[race.key]; ok && sys.ID == todayID {
				scale, factor = shortPoints[row], 1
			}
		}
		for _, p := range s.places(race) {
			if p.place > len(scale) {
				continue
			}
			if p.shared > 1 && !sys.sharesPoints() {
				continue
			}
			out[p.r.driver.ID].scores[race.round] += scale[p.place-1] * factor / float64(p.shared)
		}
		if sys.FastestLap {
			for _, d := range race.fastest {
				if t := out[d]; t != nil {
					t.scores[race.round] += 1 / float64(len(race.fastest))
				}
			}
		}
	}
	return out
}

// sharesPoints: until 1957 the drivers who shared a car split its points; from 1958 it scored for none of them.
func (p PointsSystem) sharesPoints() bool { return p.ID == "1950" }

// drivers: everyone who raced, with their latest team and the number of finishes in each position.
func (s *psSeason) drivers() map[string]*psTally {
	out := map[string]*psTally{}
	for _, race := range s.races {
		for _, r := range race.results {
			t := out[r.driver.ID]
			if t == nil {
				t = &psTally{driver: r.driver, family: r.family, scores: map[int]float64{}, finishes: map[int]int{}}
				out[r.driver.ID] = t
			}
			t.team = r.team
			if r.position > 0 {
				t.finishes[r.position]++
			}
		}
	}
	return out
}

// total: the best n results of the rounds up to one, and all of them.
func total(scores map[int]float64, upTo, n int) (points, gross float64) {
	var v []float64
	for r, p := range scores {
		if r <= upTo {
			v = append(v, p)
		}
	}
	sort.Sort(sort.Reverse(sort.Float64Slice(v)))
	for i, p := range v {
		gross += p
		if i < n {
			points += p
		}
	}
	return math.Round(points*1e6) / 1e6, math.Round(gross*1e6) / 1e6
}

// table: the season under a system; its own era from the published standings.
func (s *psSeason) table(sys PointsSystem) PointsTable {
	own := sys.ID == eraOf(s.season).ID
	last, n := s.races[len(s.races)-1].round, len(s.races)
	best := sys.counted(n)
	out := PointsTable{System: sys, Own: own, Counting: "every race", Entries: []PointsEntry{}, Gaps: []float64{}}
	if best < n {
		out.Counting = fmt.Sprintf("best %d of %d", best, n)
	}
	var people map[string]*psTally
	if own {
		people = s.drivers()
		out.Counting = ownCounting(s.rules, n)
		out.System.FastestLap = paidFastestLap(s.season)
	} else {
		people = s.tally(sys)
	}
	ids := make([]string, 0, len(people))
	for id := range people {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		t, off := people[id], s.official[id]
		e := PointsEntry{Driver: t.driver, Family: t.family, Team: t.team, Wins: t.finishes[1], Seconds: t.finishes[2]}
		if off != nil {
			e.Official = off.position
		}
		if own {
			if off == nil {
				continue
			}
			e.Points, e.Gross = off.points, off.gross
		} else {
			e.Points, e.Gross = total(t.scores, last, best)
		}
		out.Entries = append(out.Entries, e)
	}
	excluded := func(e PointsEntry) bool { return e.Official == nil && s.official[e.Driver.ID] != nil }
	sort.SliceStable(out.Entries, func(i, j int) bool {
		a, b := out.Entries[i], out.Entries[j]
		if x, y := excluded(a), excluded(b); x != y {
			return y
		}
		if own {
			return a.Official != nil && b.Official != nil && *a.Official < *b.Official
		}
		if math.Abs(a.Points-b.Points) > 1e-4 {
			return a.Points > b.Points
		}
		fa, fb := people[a.Driver.ID].finishes, people[b.Driver.ID].finishes
		for p := 1; p <= 40; p++ {
			if fa[p] != fb[p] {
				return fa[p] > fb[p]
			}
		}
		return false
	})
	for i := range out.Entries {
		if e := &out.Entries[i]; own {
			e.Position = e.Official
		} else if !excluded(*e) {
			p := i + 1
			e.Position = &p
		}
	}
	if len(out.Entries) < 2 {
		return out
	}
	a, b := out.Entries[0].Driver.ID, out.Entries[1].Driver.ID
	if c := s.champion(); c != "" && c != a {
		b = c
	}
	out.Rival = b
	for _, race := range s.races {
		gap := 0.0
		if own {
			gap = s.official[a].byRound[race.round] - s.official[b].byRound[race.round]
		} else {
			x, _ := total(people[a].scores, race.round, best)
			y, _ := total(people[b].scores, race.round, best)
			gap = x - y
		}
		out.Gaps = append(out.Gaps, math.Round(gap*1e6)/1e6)
	}
	return out
}

// champion: first in the published standings.
func (s *psSeason) champion() string {
	for id, o := range s.official {
		if o.position != nil && *o.position == 1 {
			return id
		}
	}
	return ""
}

var (
	bestRe   = regexp.MustCompile(`best (\d+) results counted`)
	halvesRe = regexp.MustCompile(`best (\d+) results of rounds 1-(\d+) and the best (\d+)`)
)

// ownCounting: the season's counting rule in a few words, from the text of its standings.
func ownCounting(rules string, races int) string {
	if m := halvesRe.FindStringSubmatch(rules); m != nil {
		first, _ := strconv.Atoi(m[2])
		return fmt.Sprintf("best %s of %d + %s of %d", m[1], first, m[3], races-first)
	}
	if m := bestRe.FindStringSubmatch(rules); m != nil {
		return fmt.Sprintf("best %s of %d", m[1], races)
	}
	return "every race"
}

// pointsSeasons loads one season (or with 0 all of them) for the arithmetic, oldest first.
func (s *Store) pointsSeasons(ctx context.Context, season int) ([]*psSeason, error) {
	rows, err := s.pool.Query(ctx, `
		select season, event_key, round, race_name, circuit_id, driver_id, coalesce(driver_given_name, ''), coalesce(driver_family_name, ''),
		       coalesce(constructor_id, ''), coalesce(constructor_name, ''), position_text, coalesce(points, 0)::float8
		from analysis.event_results_current
		where `+notSealed+` and session = 'race' and ($2 = 0 or season = $2)
		order by event_key, position nulls last, driver_id`, sealed(), season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*psSeason
	idx := map[string][2]int{}
	for rows.Next() {
		var year, round int
		var key, name, circuit, given, family string
		var text *string
		var r psResult
		if err := rows.Scan(&year, &key, &round, &name, &circuit, &r.driver.ID, &given, &family, &r.team.ID, &r.team.Name, &text, &r.paid); err != nil {
			return nil, err
		}
		r.driver.Name, r.family = fullName(given, family), family
		if family == "" {
			r.family = given
		}
		if text != nil {
			r.position, _ = strconv.Atoi(*text)
		}
		if len(out) == 0 || out[len(out)-1].season != year {
			out = append(out, &psSeason{season: year, official: map[string]*psOfficial{}})
		}
		x := out[len(out)-1]
		if len(x.races) == 0 || x.races[len(x.races)-1].key != key {
			idx[key] = [2]int{len(out) - 1, len(x.races)}
			x.races = append(x.races, psRace{key: key, round: round, name: name, code: circuits.Code(circuit)})
		}
		race := &x.races[len(x.races)-1]
		race.results = append(race.results, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, notFound("no races of %d", season)
	}
	// the fastest lap: rank 1 in the results from 2004, before then credited in the event's statistics
	rows, err = s.pool.Query(ctx, `
		select event_key, driver_id from analysis.event_results_current
		where `+notSealed+` and session = 'race' and fastest_lap_rank = 1 and ($2 = 0 or season = $2)
		union
		select event_key, entity_id from analysis.stats_current
		where `+notSealed+` and entity_type = 'driver' and scope = 'event' and fastest_laps > 0 and season < 2004 and ($2 = 0 or season = $2)
		order by 1, 2`, sealed(), season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, driver string
		if err := rows.Scan(&key, &driver); err != nil {
			return nil, err
		}
		if at, ok := idx[key]; ok {
			race := &out[at[0]].races[at[1]]
			race.fastest = append(race.fastest, driver)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	by := map[int]*psSeason{}
	for _, x := range out {
		by[x.season] = x
	}
	rows, err = s.pool.Query(ctx, `
		select season, round, entity_id, position, points::float8, gross_points::float8 from analysis.standings_current
		where `+notSealed+` and championship = 'drivers' and ($2 = 0 or season = $2) order by season, round`, sealed(), season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var year, round int
		var id string
		var pos *int
		var points, gross float64
		if err := rows.Scan(&year, &round, &id, &pos, &points, &gross); err != nil {
			return nil, err
		}
		x := by[year]
		if x == nil {
			continue
		}
		o := x.official[id]
		if o == nil {
			o = &psOfficial{byRound: map[int]float64{}}
			x.official[id] = o
		}
		o.position, o.points, o.gross, o.byRound[round] = pos, points, gross, points // the latest round stays
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select season, rules_text from analysis.standings_notes_current
		where championship = 'drivers' and ($1 = 0 or season = $1)`, season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var year int
		var text string
		if err := rows.Scan(&year, &text); err != nil {
			return nil, err
		}
		if x := by[year]; x != nil {
			x.rules = text
		}
	}
	return out, rows.Err()
}

// SeasonPoints: one season's drivers' championship under every points system.
func (s *Store) SeasonPoints(ctx context.Context, season int) (SeasonPointsResponse, error) {
	out := SeasonPointsResponse{Season: season, Excluded: []Ref{}, Rounds: []PointsRound{}, Systems: []PointsTable{}}
	list, err := s.pointsSeasons(ctx, season)
	if err != nil {
		return out, err
	}
	x := list[0]
	if x.champion() == "" {
		return out, notFound("no drivers' standings of %d", season)
	}
	champs, err := s.champions(ctx, season, "driver")
	if err != nil {
		return out, err
	}
	_, out.Finished = champs[champKey{season, "drivers"}]
	for i := range x.races {
		race := &x.races[i]
		out.Rounds = append(out.Rounds, PointsRound{Round: race.round, Code: race.code, Name: race.name})
		out.HalfPoints = out.HalfPoints || x.half(race)
		for _, p := range x.places(race) {
			out.SharedCars = out.SharedCars || p.shared > 1 && p.r.paid > 0
		}
	}
	systems := append([]PointsSystem{}, pointsSystems...)
	if own := eraOf(season); own.ID == only1960.ID {
		systems = append(systems[:len(systems)-1], own, systems[len(systems)-1])
	}
	for _, sys := range systems {
		out.Systems = append(out.Systems, x.table(sys))
	}
	for _, e := range out.Systems[0].Entries {
		if e.Position == nil {
			out.Excluded = append(out.Excluded, e.Driver)
		}
	}
	return out, nil
}

// PointsSystems: every finished season's title under every system.
func (s *Store) PointsSystems(ctx context.Context) (PointsSystemsResponse, error) {
	out := PointsSystemsResponse{Seasons: []int{}, Systems: []SystemTitles{}}
	list, err := s.pointsSeasons(ctx, 0)
	if err != nil {
		return out, err
	}
	champs, err := s.champions(ctx, 0, "driver")
	if err != nil {
		return out, err
	}
	for _, sys := range pointsSystems {
		out.Systems = append(out.Systems, SystemTitles{System: sys, Changes: []TitleChange{}})
	}
	for _, x := range list {
		champ, ok := champs[champKey{x.season, "drivers"}]
		if !ok {
			continue
		}
		out.Seasons = append(out.Seasons, x.season)
		for i, sys := range pointsSystems {
			t := x.table(sys)
			if t.Own || t.Entries[0].Driver.ID == champ.ID {
				continue
			}
			c := TitleChange{Season: x.season}
			for k, e := range t.Entries {
				d := TitleDriver{Driver: e.Driver, Team: e.Team, Points: e.Points}
				if k == 0 {
					c.Champion = d
				} else if e.Driver.ID == champ.ID {
					c.Real = d
				}
			}
			c.OnWins = math.Abs(c.Champion.Points-c.Real.Points) < 1e-4
			out.Systems[i].Changes = append(out.Systems[i].Changes, c)
		}
	}
	return out, nil
}
