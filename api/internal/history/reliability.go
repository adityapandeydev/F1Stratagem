package history

import (
	"context"
	"math"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// Reliability: how often each car broke down in the Grands Prix, what failed and whose engine it had, from the analysis job
// results.reliability (one row per car). Crashes, punctures and the like are not breakdowns; a car that broke before the
// start is one, and counts as a start.

// carsFrom is the first season of the Analysis pages, where the seasons are compared.
const carsFrom = 2018

// ReliabilityCount: the starts and the breakdowns by what failed. NoCause: retirements the results give no cause for, never
// counted as a breakdown.
type ReliabilityCount struct {
	Starts  int `json:"starts"`
	Broke   int `json:"broke"`
	Engine  int `json:"engine"`
	Systems int `json:"systems"`
	Drive   int `json:"drive"`
	Chassis int `json:"chassis"`
	Unnamed int `json:"unnamed"`
	NoCause int `json:"no_cause"`
}

func (c *ReliabilityCount) add(x relRow) {
	c.Starts++
	switch x.group {
	case "engine":
		c.Engine++
	case "systems":
		c.Systems++
	case "drive":
		c.Drive++
	case "chassis":
		c.Chassis++
	case "unnamed":
		c.Unnamed++
	}
	if x.outcome == "broke" {
		c.Broke++
	}
	if x.outcome == "no_cause" {
		c.NoCause++
	}
}

// share of the starts that ended in a breakdown.
func (c ReliabilityCount) share() float64 {
	if c.Starts == 0 {
		return 0
	}
	return float64(c.Broke) / float64(c.Starts)
}

type ReliabilitySeason struct {
	Season int              `json:"season"`
	Count  ReliabilityCount `json:"count"`
}

// ReliabilityCar is one car's race. Outcome: ran, broke, crash, other (fuel, tyres, the driver) or no_cause. Group and Part:
// what failed (empty unless it broke). Cause: the source's words. Laps: completed.
type ReliabilityCar struct {
	Driver  Ref    `json:"driver"`
	Started bool   `json:"started"`
	Outcome string `json:"outcome"`
	Group   string `json:"group"`
	Part    string `json:"part"`
	Cause   string `json:"cause"`
	Laps    int    `json:"laps"`
}

type ReliabilityTeam struct {
	Team  Ref              `json:"team"`
	Count ReliabilityCount `json:"count"`
	// every round in the order of Rounds; a car keeps its line through the season, and is null where it did not take part
	Rounds [][]*ReliabilityCar `json:"rounds"`
}

// ReliabilityMaker is a company that builds engines, with the teams it powered.
type ReliabilityMaker struct {
	Engine Ref               `json:"engine"`
	Count  ReliabilityCount  `json:"count"`
	Teams  []ReliabilityTeam `json:"teams"`
}

// ReliabilityPart: the cars a part stopped, and how many the season before.
type ReliabilityPart struct {
	Part   string `json:"part"`
	Group  string `json:"group"`
	Cars   int    `json:"cars"`
	Before int    `json:"before"`
}

// SeasonReliabilityResponse is one season. Rank: "most" or "fewest" when the share of breakdowns is the highest or lowest
// since an earlier season (RankSince; null: than in any season before), empty when it is neither for three seasons.
type SeasonReliabilityResponse struct {
	Season    int                 `json:"season"`
	Count     ReliabilityCount    `json:"count"`
	Rank      string              `json:"rank"`
	RankSince *int                `json:"rank_since"`
	Rounds    []PointsRound       `json:"rounds"`
	Makers    []ReliabilityMaker  `json:"makers"`
	Parts     []ReliabilityPart   `json:"parts"`
	Seasons   []ReliabilitySeason `json:"seasons"`
	// cars that broke before the start, counted as starts
	BeforeStart int `json:"before_start"`
}

// EngineRun: an engine maker's starts in a row without an engine failure, over whole races. Current: still going.
type EngineRun struct {
	Engine  Ref      `json:"engine"`
	Starts  int      `json:"starts"`
	From    EventRef `json:"from"`
	To      EventRef `json:"to"`
	Current bool     `json:"current"`
}

type EventRef struct {
	Season int    `json:"season"`
	Round  int    `json:"round"`
	Name   string `json:"name"`
}

type EngineHistory struct {
	Engine  Ref                 `json:"engine"`
	Active  bool                `json:"active"`
	Count   ReliabilityCount    `json:"count"`
	Seasons []ReliabilitySeason `json:"seasons"`
}

// ReliabilityResponse: every season since 1950, the engine makers with the most starts (those still racing first) and the
// longest runs without an engine failure.
type ReliabilityResponse struct {
	Seasons []ReliabilitySeason `json:"seasons"`
	Makers  []EngineHistory     `json:"makers"`
	Runs    []EngineRun         `json:"runs"`
}

type relRow struct {
	season, round        int
	race, circuit        string
	engine, team, driver Ref
	number               string
	started              bool
	outcome, group       string
	part, cause          string
	laps                 int
}

// reliability reads the cars of one season and the one before (season 0: of every season), oldest first.
func (s *Store) reliability(ctx context.Context, season int) ([]relRow, error) {
	rows, err := s.pool.Query(ctx, `
		select b.season, b.round, coalesce(r.race_name, ''), coalesce(r.circuit_id, ''), b.engine_id, b.engine_builder,
		       b.constructor_id, coalesce(r.constructor_name, ''), b.driver_id, coalesce(r.driver_given_name, ''), coalesce(r.driver_family_name, ''),
		       coalesce(b.car_number, ''), b.started, b.outcome, coalesce(b.part_group, ''), coalesce(b.part, ''), coalesce(b.cause, ''),
		       coalesce(r.laps, 0)
		from analysis.reliability_current b
		join analysis.event_results_current r on r.event_key = b.event_key and r.session = 'race' and r.driver_id = b.driver_id
			and r.constructor_id = b.constructor_id and r.car_number is not distinct from b.car_number
		where not (b.event_key = any($1)) and ($2 = 0 or b.season in ($2, $2 - 1))
		order by b.season, b.round, b.constructor_id, b.car_number, b.driver_id`, sealed(), season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []relRow
	for rows.Next() {
		var x relRow
		var given, family string
		if err := rows.Scan(&x.season, &x.round, &x.race, &x.circuit, &x.engine.ID, &x.engine.Name, &x.team.ID, &x.team.Name, &x.driver.ID, &given, &family,
			&x.number, &x.started, &x.outcome, &x.group, &x.part, &x.cause, &x.laps); err != nil {
			return nil, err
		}
		x.driver.Name = fullName(given, family)
		out = append(out, x)
	}
	return out, rows.Err()
}

// reliabilitySeasons counts every season, without reading the cars.
func (s *Store) reliabilitySeasons(ctx context.Context) ([]ReliabilitySeason, error) {
	rows, err := s.pool.Query(ctx, `
		select season, count(*), count(*) filter (where outcome = 'broke'), count(*) filter (where part_group = 'engine'),
		       count(*) filter (where part_group = 'systems'), count(*) filter (where part_group = 'drive'),
		       count(*) filter (where part_group = 'chassis'), count(*) filter (where part_group = 'unnamed'),
		       count(*) filter (where outcome = 'no_cause')
		from analysis.reliability_current where `+notSealed+` group by season order by season`, sealed())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ReliabilitySeason
	for rows.Next() {
		var x ReliabilitySeason
		c := &x.Count
		if err := rows.Scan(&x.Season, &c.Starts, &c.Broke, &c.Engine, &c.Systems, &c.Drive, &c.Chassis, &c.Unnamed, &c.NoCause); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// reliabilityRank compares a season with the ones before it: the last earlier season with at least (most) or at most
// (fewest) its share, whichever lies further back; nothing under three seasons.
func reliabilityRank(seasons []ReliabilitySeason, season int) (string, *int) {
	at := -1
	for i, x := range seasons {
		if x.Season == season {
			at = i
		}
	}
	if at < 3 {
		return "", nil
	}
	share := seasons[at].Count.share()
	back := func(meets func(float64) bool) int {
		for i := at - 1; i >= 0; i-- {
			if meets(seasons[i].Count.share()) {
				return i
			}
		}
		return -1
	}
	most, fewest := back(func(v float64) bool { return v >= share }), back(func(v float64) bool { return v <= share })
	word, i := "most", most
	if fewest < most {
		word, i = "fewest", fewest
	}
	if i < 0 {
		return word, nil
	}
	if at-i < 3 {
		return "", nil
	}
	return word, &seasons[i].Season
}

// SeasonReliability: one season's breakdowns by engine maker, team, race and part.
func (s *Store) SeasonReliability(ctx context.Context, season int) (SeasonReliabilityResponse, error) {
	rows, err := s.reliability(ctx, season)
	if err != nil {
		return SeasonReliabilityResponse{}, err
	}
	all, err := s.reliabilitySeasons(ctx)
	if err != nil {
		return SeasonReliabilityResponse{}, err
	}
	out := seasonReliability(rows, season)
	if len(out.Rounds) == 0 {
		return out, notFound("no races of %d", season)
	}
	out.Rank, out.RankSince = reliabilityRank(all, season)
	for _, x := range all {
		if x.Season >= carsFrom {
			out.Seasons = append(out.Seasons, x)
		}
	}
	return out, nil
}

func seasonReliability(rows []relRow, season int) SeasonReliabilityResponse {
	out := SeasonReliabilityResponse{Season: season, Rounds: []PointsRound{}, Makers: []ReliabilityMaker{}, Parts: []ReliabilityPart{}, Seasons: []ReliabilitySeason{}}
	type teamKey struct{ engine, team string }
	type seatKey struct {
		teamKey
		driver string
	}
	at, starts := map[int]int{}, map[seatKey]int{}
	parts := map[string]*ReliabilityPart{}
	for _, x := range rows {
		if x.outcome == "broke" {
			p := parts[x.part]
			if p == nil {
				p = &ReliabilityPart{Part: x.part, Group: x.group}
				parts[x.part] = p
			}
			if x.season == season {
				p.Cars++
			} else {
				p.Before++
			}
		}
		if x.season != season {
			continue
		}
		if _, ok := at[x.round]; !ok {
			at[x.round] = len(out.Rounds)
			out.Rounds = append(out.Rounds, PointsRound{Round: x.round, Code: circuits.Code(x.circuit), Name: x.race})
		}
		starts[seatKey{teamKey{x.engine.ID, x.team.ID}, x.driver.ID}]++
		out.Count.add(x)
		if !x.started {
			out.BeforeStart++
		}
	}
	for _, p := range parts {
		if p.Cars > 0 {
			out.Parts = append(out.Parts, *p)
		}
	}
	sort.Slice(out.Parts, func(i, j int) bool {
		a, b := out.Parts[i], out.Parts[j]
		if a.Cars != b.Cars {
			return a.Cars > b.Cars
		}
		return a.Part < b.Part
	})
	makers, teams := map[string]*ReliabilityMaker{}, map[teamKey]*ReliabilityTeam{}
	cars := map[teamKey]map[int][]relRow{}
	for _, x := range rows {
		if x.season != season {
			continue
		}
		k := teamKey{x.engine.ID, x.team.ID}
		if makers[x.engine.ID] == nil {
			makers[x.engine.ID] = &ReliabilityMaker{Engine: x.engine}
		}
		if teams[k] == nil {
			teams[k], cars[k] = &ReliabilityTeam{Team: x.team, Rounds: make([][]*ReliabilityCar, len(out.Rounds))}, map[int][]relRow{}
		}
		makers[x.engine.ID].Count.add(x)
		teams[k].Count.add(x)
		cars[k][at[x.round]] = append(cars[k][at[x.round]], x)
	}
	for k, t := range teams {
		lines, line := 0, map[string]int{}
		for _, list := range cars[k] {
			lines = max(lines, len(list))
		}
		for i := range t.Rounds {
			// a driver keeps the line of the race before; the line of a car that is new takes the first one free, the
			// regular drivers first
			list := cars[k][i]
			sort.Slice(list, func(a, b int) bool {
				x, y := starts[seatKey{k, list[a].driver.ID}], starts[seatKey{k, list[b].driver.ID}]
				if x != y {
					return x > y
				}
				return list[a].driver.ID < list[b].driver.ID
			})
			row := make([]*ReliabilityCar, lines)
			var rest []relRow
			put := func(x relRow, n int) {
				row[n] = &ReliabilityCar{Driver: x.driver, Started: x.started, Outcome: x.outcome, Group: x.group, Part: x.part, Cause: x.cause, Laps: x.laps}
				line[x.driver.ID] = n
			}
			for _, x := range list {
				if n, ok := line[x.driver.ID]; ok && row[n] == nil {
					put(x, n)
				} else {
					rest = append(rest, x)
				}
			}
			for _, x := range rest {
				for n := range row {
					if row[n] == nil {
						put(x, n)
						break
					}
				}
			}
			t.Rounds[i] = row
		}
		makers[k.engine].Teams = append(makers[k.engine].Teams, *t)
	}
	for _, m := range makers {
		sort.Slice(m.Teams, func(i, j int) bool {
			return lessReliable(m.Teams[i].Count, m.Teams[j].Count, m.Teams[i].Team.Name, m.Teams[j].Team.Name, false)
		})
		out.Makers = append(out.Makers, *m)
	}
	sort.Slice(out.Makers, func(i, j int) bool {
		return lessReliable(out.Makers[i].Count, out.Makers[j].Count, out.Makers[i].Engine.Name, out.Makers[j].Engine.Name, true)
	})
	return out
}

// lessReliable orders the most reliable first: by engine failures (then all breakdowns) per start, or by breakdowns alone.
func lessReliable(a, b ReliabilityCount, x, y string, engine bool) bool {
	if engine && a.Engine*b.Starts != b.Engine*a.Starts {
		return a.Engine*b.Starts < b.Engine*a.Starts
	}
	if math.Abs(a.share()-b.share()) > 1e-9 {
		return a.share() < b.share()
	}
	return x < y
}

// Reliability: every season since 1950.
func (s *Store) Reliability(ctx context.Context) (ReliabilityResponse, error) {
	rows, err := s.reliability(ctx, 0)
	if err != nil {
		return ReliabilityResponse{}, err
	}
	return allReliability(rows), nil
}

const (
	shownMakers = 5
	shownRuns   = 8
)

func allReliability(rows []relRow) ReliabilityResponse {
	out := ReliabilityResponse{Seasons: []ReliabilitySeason{}, Makers: []EngineHistory{}, Runs: []EngineRun{}}
	count := func(list *[]ReliabilitySeason, x relRow) {
		if n := len(*list); n == 0 || (*list)[n-1].Season != x.season {
			*list = append(*list, ReliabilitySeason{Season: x.season})
		}
		(*list)[len(*list)-1].Count.add(x)
	}
	makers := map[string]*EngineHistory{}
	races := map[string][]EngineRun{} // each maker's races: starts in Starts, Current marks an engine failure
	for _, x := range rows {
		count(&out.Seasons, x)
		m := makers[x.engine.ID]
		if m == nil {
			m = &EngineHistory{Engine: x.engine}
			makers[x.engine.ID] = m
		}
		m.Count.add(x)
		count(&m.Seasons, x)
		at := EventRef{Season: x.season, Round: x.round, Name: x.race}
		list := races[x.engine.ID]
		if n := len(list); n == 0 || list[n-1].To != at {
			list = append(list, EngineRun{Engine: x.engine, From: at, To: at})
		}
		r := &list[len(list)-1]
		r.Starts++
		r.Current = r.Current || x.group == "engine"
		races[x.engine.ID] = list
	}
	if len(rows) == 0 {
		return out
	}
	last := rows[len(rows)-1].season
	for id, m := range makers {
		m.Active = m.Seasons[len(m.Seasons)-1].Season == last
		out.Makers = append(out.Makers, *m)
		best := longestRun(races[id])
		best.Current = best.Current && m.Active
		if best.Starts > 0 {
			out.Runs = append(out.Runs, best)
		}
	}
	// the makers with the most starts, and of those the ones still racing first
	sort.Slice(out.Makers, func(i, j int) bool { return out.Makers[i].Count.Starts > out.Makers[j].Count.Starts })
	out.Makers = out.Makers[:min(len(out.Makers), shownMakers)]
	sort.SliceStable(out.Makers, func(i, j int) bool { return out.Makers[i].Active && !out.Makers[j].Active })
	sort.Slice(out.Runs, func(i, j int) bool {
		a, b := out.Runs[i], out.Runs[j]
		if a.Starts != b.Starts {
			return a.Starts > b.Starts
		}
		return a.Engine.Name < b.Engine.Name
	})
	out.Runs = out.Runs[:min(len(out.Runs), shownRuns)]
	return out
}

// longestRun: the most starts in a row over races without an engine failure. Current in the races marks a failure, in the
// answer a run that reaches the maker's last race.
func longestRun(races []EngineRun) EngineRun {
	var best, run EngineRun
	for i, r := range races {
		if r.Current {
			run = EngineRun{}
			continue
		}
		if run.Starts == 0 {
			run = EngineRun{Engine: r.Engine, From: r.From}
		}
		run.Starts, run.To = run.Starts+r.Starts, r.To
		run.Current = i == len(races)-1
		if run.Starts > best.Starts {
			best = run
		}
	}
	return best
}
