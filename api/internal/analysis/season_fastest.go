package analysis

import (
	"context"
	"math"
	"net/http"
	"sort"
	"strconv"
	"sync"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// SeasonFastestResponse says who was quickest over the lap, in each sector and at the speed trap of every race of a season.
type SeasonFastestResponse struct {
	Season  int           `json:"season"`
	Session string        `json:"session"`
	Races   []FastestRace `json:"races"`
	Drivers FastestTally  `json:"drivers"`
	Teams   FastestTally  `json:"teams"`
}

// FastestRace is one race: the quickest of each part, more than one when they were level, and the gap from the quickest lap to
// the next driver and to the next team.
type FastestRace struct {
	Event      history.Event `json:"event"`
	Drawing    string        `json:"drawing"`
	Lap        PartOwner     `json:"lap"`
	S1         PartOwner     `json:"s1"`
	S2         PartOwner     `json:"s2"`
	S3         PartOwner     `json:"s3"`
	Trap       PartOwner     `json:"trap"`
	NextDriver *NextBest     `json:"next_driver"`
	NextTeam   *NextBest     `json:"next_team"`
	// the driver of the quickest lap was disqualified from the race, so the lap is the official one, another driver's
	Disqualified *LapDriver `json:"disqualified"`
}

// PartOwner: the best time (s) or speed (km/h) and whose it is; empty when nothing was measured there.
type PartOwner struct {
	Value   *float64   `json:"value"`
	Drivers []Teammate `json:"drivers"`
}

// Teammate is a driver and the place among the drivers of the team by car number, 0 first: it tells the two cars apart.
type Teammate struct {
	Driver LapDriver `json:"driver"`
	Place  int       `json:"place"`
}

type NextBest struct {
	Driver LapDriver `json:"driver"`
	GapS   float64   `json:"gap_s"`
}

// FastestTally counts the season: how often each was quickest, the most quickest laps first, and the closest race.
type FastestTally struct {
	Rows []FastestCount `json:"rows"`
	// the most sector bests of anybody
	MostSectors int `json:"most_sectors"`
	// races and sectors with a time, the counts are out of
	Laps    int `json:"laps"`
	Sectors int `json:"sectors"`
	// how often one of them was best in all three sectors and over the lap
	AllFour int          `json:"all_four"`
	Closest *ClosestRace `json:"closest"`
}

type FastestCount struct {
	// null in the tally of the teams
	Driver *Teammate `json:"driver"`
	// the driver's family name, or the team's name
	Name    string  `json:"name"`
	Team    TeamRef `json:"team"`
	Lap     int     `json:"lap"`
	S1      int     `json:"s1"`
	S2      int     `json:"s2"`
	S3      int     `json:"s3"`
	Trap    int     `json:"trap"`
	Sectors int     `json:"sectors"`
}

type ClosestRace struct {
	EventKey string    `json:"event_key"`
	First    LapDriver `json:"first"`
	Next     LapDriver `json:"next"`
	GapS     float64   `json:"gap_s"`
}

const level = 1e-6

// placeOf counts the teammates of a driver with a lower car number.
func placeOf(d LapDriver, all []FastLapDriver) int {
	n, own := 0, carNumber(d)
	for _, x := range all {
		if x.Driver.Team == d.Team && x.Driver.ID != d.ID && carNumber(x.Driver) < own {
			n++
		}
	}
	return n
}

func carNumber(d LapDriver) int {
	n, err := strconv.Atoi(d.Number)
	if err != nil {
		return math.MaxInt
	}
	return n
}

func owners(drivers, all []FastLapDriver, best *float64, of func(FastLapDriver) *float64) PartOwner {
	out := PartOwner{Value: best, Drivers: []Teammate{}}
	if best == nil {
		return out
	}
	for _, d := range drivers {
		if v := of(d); v != nil && *v > *best-level && *v < *best+level {
			out.Drivers = append(out.Drivers, Teammate{Driver: d.Driver, Place: placeOf(d.Driver, all)})
		}
	}
	return out
}

// fastestRace reads the owners of each part from one session's laps. The drivers come quickest lap first.
func fastestRace(d FastestLapsResponse) FastestRace {
	out := FastestRace{Event: d.Event}
	timed := []FastLapDriver{}
	for _, x := range d.Drivers {
		if x.Best != nil && (d.Disqualified == nil || x.Driver.ID != d.Disqualified.Driver.ID) {
			timed = append(timed, x)
		}
	}
	if d.Disqualified != nil {
		out.Disqualified = &d.Disqualified.Driver
	}
	out.Lap = PartOwner{Drivers: []Teammate{}}
	if len(timed) > 0 {
		out.Lap = owners(timed, d.Drivers, &timed[0].Best.TimeS, func(x FastLapDriver) *float64 { return &x.Best.TimeS })
		first := timed[0]
		for _, x := range timed[1:] {
			next := &NextBest{Driver: x.Driver, GapS: x.Best.TimeS - first.Best.TimeS}
			if out.NextDriver == nil {
				out.NextDriver = next
			}
			if x.Driver.Team != first.Driver.Team {
				out.NextTeam = next
				break
			}
		}
	}
	out.S1 = owners(d.Drivers, d.Drivers, d.Best.S1, func(x FastLapDriver) *float64 { return x.S1 })
	out.S2 = owners(d.Drivers, d.Drivers, d.Best.S2, func(x FastLapDriver) *float64 { return x.S2 })
	out.S3 = owners(d.Drivers, d.Drivers, d.Best.S3, func(x FastLapDriver) *float64 { return x.S3 })
	out.Trap = owners(d.Drivers, d.Drivers, d.Best.ST, func(x FastLapDriver) *float64 { return x.ST })
	return out
}

// tally counts the races by driver or by team. Level drivers count each; two level cars of one team count once for the team.
func tally(races []FastestRace, names map[string]string, byTeam bool) FastestTally {
	out := FastestTally{Rows: []FastestCount{}}
	at := map[string]int{}
	name := func(d LapDriver) string {
		if byTeam {
			return d.Team.ID + "/" + d.Team.Name
		}
		return d.ID
	}
	for _, r := range races {
		all := map[string]int{}
		for k, part := range []PartOwner{r.Lap, r.S1, r.S2, r.S3, r.Trap} {
			if part.Value != nil && k == 0 {
				out.Laps++
			} else if part.Value != nil && k < 4 {
				out.Sectors++
			}
			seen := map[string]bool{}
			for _, d := range part.Drivers {
				id := name(d.Driver)
				if seen[id] {
					continue
				}
				seen[id] = true
				i, ok := at[id]
				if !ok {
					i = len(out.Rows)
					at[id], out.Rows = i, append(out.Rows, FastestCount{})
				}
				c := &out.Rows[i]
				c.Team, c.Name = d.Driver.Team, d.Driver.Team.Name
				if !byTeam {
					driver := d
					c.Driver, c.Name = &driver, names[d.Driver.ID]
					if c.Name == "" {
						c.Name = d.Driver.Code
					}
				}
				*[]*int{&c.Lap, &c.S1, &c.S2, &c.S3, &c.Trap}[k]++
				if k > 0 && k < 4 {
					c.Sectors++
				}
				if k < 4 {
					if all[id]++; all[id] == 4 {
						out.AllFour++
					}
				}
			}
		}
		next := r.NextDriver
		if byTeam {
			next = r.NextTeam
		}
		if next != nil && len(r.Lap.Drivers) > 0 && (out.Closest == nil || next.GapS < out.Closest.GapS) {
			out.Closest = &ClosestRace{EventKey: r.Event.EventKey, First: r.Lap.Drivers[0].Driver, Next: next.Driver, GapS: next.GapS}
		}
	}
	sort.SliceStable(out.Rows, func(i, j int) bool {
		a, b := out.Rows[i], out.Rows[j]
		if a.Lap != b.Lap {
			return a.Lap > b.Lap
		}
		if a.Sectors != b.Sectors {
			return a.Sectors > b.Sectors
		}
		return a.Trap > b.Trap
	})
	for _, c := range out.Rows {
		out.MostSectors = max(out.MostSectors, c.Sectors)
	}
	return out
}

// fastestAtOnce: how many races of a season are read side by side.
const fastestAtOnce = 4

// SeasonFastest reads every race of the season the way the page of one race does, so both show the same figures.
func (s *Store) SeasonFastest(ctx context.Context, season int, session string) (SeasonFastestResponse, error) {
	out := SeasonFastestResponse{Season: season, Session: session, Races: []FastestRace{}}
	rows, err := s.pool.Query(ctx, `select distinct l.event_key, coalesce(e.f1db_layout, '') from analysis.laps_current l
		left join analysis.event_circuits_current e using (event_key)
		where l.event_key like $1 and l.session = $2 and not (l.event_key = any($3)) order by 1`, itoa(season)+"-%", session, sealed.Events())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	type at struct{ key, drawing string }
	events := []at{}
	for rows.Next() {
		var e at
		if err := rows.Scan(&e.key, &e.drawing); err != nil {
			return out, err
		}
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(events) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s laps for %d", session, season)
	}
	races, errs := make([]FastestRace, len(events)), make([]error, len(events))
	free := make(chan struct{}, fastestAtOnce)
	var wait sync.WaitGroup
	for i, e := range events {
		wait.Add(1)
		free <- struct{}{}
		go func() {
			defer func() { <-free; wait.Done() }()
			d, err := s.FastestLaps(ctx, e.key, session)
			if err != nil {
				errs[i] = err
				return
			}
			races[i] = fastestRace(d)
			races[i].Drawing = e.drawing
		}()
	}
	wait.Wait()
	for _, err := range errs {
		if err != nil {
			return out, err
		}
	}
	names := map[string]string{}
	who, err := s.pool.Query(ctx, `select distinct driver_id, coalesce(driver_family_name, '') from analysis.event_results_current where season = $1`, season)
	if err != nil {
		return out, err
	}
	defer who.Close()
	for who.Next() {
		var id, name string
		if err := who.Scan(&id, &name); err != nil {
			return out, err
		}
		names[id] = name
	}
	if err := who.Err(); err != nil {
		return out, err
	}
	out.Races, out.Drivers, out.Teams = races, tally(races, names, false), tally(races, names, true)
	return out, nil
}
