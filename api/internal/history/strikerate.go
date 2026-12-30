package history

import (
	"context"
	"slices"
	"sort"

	"github.com/jackc/pgx/v5"
)

// Strike rate: every driver since 1950 by what was won over the starts of a career, so that careers of different lengths can be
// compared: in total, as a share of the starts, and at the same start.

// StrikeCounts is one figure for each thing that is counted. Points: finishes in the points.
type StrikeCounts struct {
	Wins    int `json:"wins"`
	Podiums int `json:"podiums"`
	Poles   int `json:"poles"`
	Points  int `json:"points"`
}

// StrikeRateResponse is every career, and for one count the careers start by start.
type StrikeRateResponse struct {
	AsOf  Event  `json:"as_of"`
	Count string `json:"count"`
	// drivers with fewer starts have no place in the ranking
	From    int          `json:"from"`
	Drivers []StrikeSide `json:"drivers"`
	// by the share of the starts, highest first
	Ranking []StrikePlace `json:"ranking"`
	// everyone who did it three times or more
	Lines []StrikeLine `json:"lines"`
	// who had done it most often after as many starts, among all who started that often
	Leaders []StrikeLeader `json:"leaders"`
}

// StrikeSide is one career in figures.
type StrikeSide struct {
	Person RecordPerson `json:"person"`
	First  int          `json:"first"`
	Last   int          `json:"last"`
	Starts int          `json:"starts"`
	Totals StrikeCounts `json:"totals"`
}

type StrikePlace struct {
	Place int     `json:"place"`
	ID    string  `json:"id"`
	Share float64 `json:"share"`
}

// StrikeLine: at[n-1] is the start of the career that brought the n-th.
type StrikeLine struct {
	ID string `json:"id"`
	At []int  `json:"at"`
}

// StrikeLeader led from one start of a career to another.
type StrikeLeader struct {
	ID   string `json:"id"`
	From int    `json:"from"`
	To   int    `json:"to"`
}

// StrikeCareer is one career start by start: which start brought the n-th of everything counted, and the teams in order.
type StrikeCareer struct {
	StrikeSide
	At    StrikeStarts `json:"at"`
	Teams []StrikeTeam `json:"teams"`
}

type StrikeStarts struct {
	Wins    []int `json:"wins"`
	Podiums []int `json:"podiums"`
	Poles   []int `json:"poles"`
	Points  []int `json:"points"`
}

// StrikeTeam is a run of starts with one team in one season.
type StrikeTeam struct {
	Team   Ref `json:"team"`
	Season int `json:"season"`
	Starts int `json:"starts"`
}

const (
	// a share of fewer starts says little: one win in two races would lead the ranking
	strikeFrom = 30
	// careers with fewer are not drawn
	strikeLine = 3
)

var strikeCounts = []string{"wins", "podiums", "poles", "points"}

func (c StrikeStarts) of(count string) []int {
	return map[string][]int{"wins": c.Wins, "podiums": c.Podiums, "poles": c.Poles, "points": c.Points}[count]
}

// strikeSQL is a career in one row. Every figure stands at a start of the career; a pole of a driver who then did not start the
// race belongs to the career all the same, and stands at the start before it. In the order of the first starts, in one race the
// better place first: of two who are equal, the one who was there first is ahead.
const strikeSQL = `
	with e as (
		select entity_id id, event_key, season, starts, wins, podiums, poles, points_finishes points,
		       greatest(sum(starts) over (partition by entity_id order by event_key), 1)::int n
		from analysis.stats_current
		where scope = 'event' and entity_type = 'driver' and not (event_key = any($1)) and event_key <= $2 and ($3 = '' or entity_id = $3))
	select id, min(season) filter (where starts > 0), max(season) filter (where starts > 0), sum(starts)::int,
	       coalesce(array_agg(n order by event_key) filter (where wins > 0), '{}'), coalesce(array_agg(n order by event_key) filter (where podiums > 0), '{}'),
	       coalesce(array_agg(n order by event_key) filter (where poles > 0), '{}'), coalesce(array_agg(n order by event_key) filter (where points > 0), '{}')
	from e group by id having sum(starts) > 0
	order by min(event_key) filter (where starts > 0), (
		select min(r.position) from analysis.event_results_current r
		where r.session = 'race' and r.driver_id = e.id and r.event_key = min(e.event_key) filter (where e.starts > 0)) nulls last, id`

// strikes reads every career, or the one of `id`.
func (s *Store) strikes(ctx context.Context, b *recordBook, id string) ([]StrikeCareer, error) {
	rows, err := s.pool.Query(ctx, strikeSQL, sealed(), b.latest, id)
	if err != nil {
		return nil, err
	}
	out := []StrikeCareer{}
	var x StrikeCareer
	var driver string
	_, err = pgx.ForEachRow(rows, []any{&driver, &x.First, &x.Last, &x.Starts, &x.At.Wins, &x.At.Podiums, &x.At.Poles, &x.At.Points}, func() error {
		c := x
		c.Person, c.Teams = b.people[driver], []StrikeTeam{}
		c.Totals = StrikeCounts{Wins: len(x.At.Wins), Podiums: len(x.At.Podiums), Poles: len(x.At.Poles), Points: len(x.At.Points)}
		out = append(out, c)
		x = StrikeCareer{}
		return nil
	})
	return out, err
}

// StrikeRate is every career since 1950, with the ranking, the lines and the leaders of one count.
func (s *Store) StrikeRate(ctx context.Context, count string) (StrikeRateResponse, error) {
	out := StrikeRateResponse{Count: count, From: strikeFrom, Drivers: []StrikeSide{}, Lines: []StrikeLine{}}
	b, err := s.recordBook(ctx, "drivers")
	if err != nil {
		return out, err
	}
	if out.AsOf, err = b.event(b.latest); err != nil {
		return out, err
	}
	all, err := s.strikes(ctx, b, "")
	if err != nil {
		return out, err
	}
	for _, c := range all {
		out.Drivers = append(out.Drivers, c.StrikeSide)
		if at := c.At.of(count); len(at) >= strikeLine {
			out.Lines = append(out.Lines, StrikeLine{ID: c.Person.ID, At: at})
		}
	}
	out.Ranking, out.Leaders = strikeRanking(all, count), strikeLeaders(all, count)
	return out, nil
}

// strikeRanking orders the drivers by share. Of two with the same share the one with more podiums per start is ahead, then with
// more finishes in the points per start, then the longer career, then the earlier one.
func strikeRanking(all []StrikeCareer, count string) []StrikePlace {
	list := slices.DeleteFunc(slices.Clone(all), func(c StrikeCareer) bool { return c.Starts < strikeFrom })
	// a/b against c/d without rounding
	share := func(a, b StrikeCareer, of string) int { return len(b.At.of(of))*a.Starts - len(a.At.of(of))*b.Starts }
	sort.SliceStable(list, func(i, j int) bool {
		for _, of := range []string{count, "podiums", "points"} {
			if d := share(list[i], list[j], of); d != 0 {
				return d < 0
			}
		}
		return list[i].Starts > list[j].Starts
	})
	out := make([]StrikePlace, len(list))
	for i, c := range list {
		out[i] = StrikePlace{Place: i + 1, ID: c.Person.ID, Share: float64(len(c.At.of(count))) / float64(c.Starts)}
	}
	return out
}

// strikeLeaders finds, for every number of starts, who had done it most often by then. Whoever only equals the leader stands
// behind; when a leader's career ends, the one who reached the figure in fewer starts takes over, then the earlier career.
// `all` is in the order of the first starts.
func strikeLeaders(all []StrikeCareer, count string) []StrikeLeader {
	out, longest := []StrikeLeader{}, 0
	for _, c := range all {
		longest = max(longest, c.Starts)
	}
	for n := 1; n <= longest; n++ {
		best, done, reached := "", 0, 0
		for _, c := range all {
			at := c.At.of(count)
			k, _ := slices.BinarySearch(at, n+1)
			if c.Starts < n || k == 0 || k < done {
				continue
			}
			leads := len(out) > 0 && out[len(out)-1].ID == c.Person.ID && out[len(out)-1].To == n-1
			if k > done || leads || at[k-1] < reached && !(len(out) > 0 && out[len(out)-1].ID == best) {
				best, done, reached = c.Person.ID, k, at[k-1]
			}
		}
		if best == "" {
			continue
		}
		if l := len(out) - 1; l >= 0 && out[l].ID == best && out[l].To == n-1 {
			out[l].To = n
		} else {
			out = append(out, StrikeLeader{ID: best, From: n, To: n})
		}
	}
	return out
}

// StrikeCareer is one career start by start.
func (s *Store) StrikeCareer(ctx context.Context, id string) (StrikeCareer, error) {
	b, err := s.recordBook(ctx, "drivers")
	if err != nil {
		return StrikeCareer{}, err
	}
	found, err := s.strikes(ctx, b, id)
	if err != nil {
		return StrikeCareer{}, err
	}
	if len(found) == 0 {
		return StrikeCareer{}, notFound("no starts of driver %s", id)
	}
	starts, err := s.DriverStarts(ctx, id)
	if err != nil {
		return StrikeCareer{}, err
	}
	out := found[0]
	for _, x := range starts.Starts {
		if x.EventKey > b.latest {
			break
		}
		if l := len(out.Teams) - 1; l >= 0 && out.Teams[l].Team.ID == x.Team.ID && out.Teams[l].Season == x.Season {
			out.Teams[l].Starts++
		} else {
			out.Teams = append(out.Teams, StrikeTeam{Team: x.Team, Season: x.Season, Starts: 1})
		}
	}
	return out, nil
}
