package calendar

import (
	"bytes"
	"cmp"
	"compress/zlib"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"

	"github.com/jackc/pgx/v5"
)

// A fan calendar's season is never simulated on request. Every circuit was raced in advance on every weekend, 2,000 times, with the same
// 2,000 simulated seasons behind all of them (manage calendar-races). Season k of a calendar is the sum of season k of its races.

// simDriver is a driver of the simulated races and the team whose points they score; "" = no team.
type simDriver struct {
	Driver      string `json:"driver_id"`
	Constructor string `json:"constructor_id"`
}

// simField is what the simulated races have in common.
type simField struct {
	asOf         string
	draws        int
	drivers      []simDriver
	constructors []string
	points       []float64
}

// simRace is one circuit on one weekend.
type simRace struct {
	circuit   string
	weekend   int
	estimated bool
	wet       float64
	// draws after draws, a driver at a time: places[d*draws+k]; 0 = retired
	places []byte
}

// simStanding is a driver or a team over the simulated seasons.
type simStanding struct {
	// each season's points, and the average
	seasons []float64
	points  float64
	// how often champion, and races won in a season on average
	title, wins float64
}

type simSeason struct {
	drivers, constructors []simStanding
	// how often the drivers' title is out of reach for everyone else after each race, for the first time
	decided []float64
	// each race's winner: how often each driver
	winners [][]float64
}

// tally is a driver's or team's season so far: the points, and how often in each place.
type tally struct {
	points float64
	places []int
}

// ahead orders two tallies as the championship does: points, then wins, then second places and so on.
func ahead(a, b tally) int {
	if c := cmp.Compare(b.points, a.points); c != 0 {
		return c
	}
	for p := 1; p < len(a.places); p++ {
		if c := cmp.Compare(b.places[p], a.places[p]); c != 0 {
			return c
		}
	}
	return 0
}

// first is the leader; a full tie goes to the one listed first.
func first(t []tally) int {
	best := 0
	for i := range t {
		if ahead(t[i], t[best]) < 0 {
			best = i
		}
	}
	return best
}

// add sums the races, season by season.
func (f *simField) add(races []simRace) simSeason {
	nd, nc, places := len(f.drivers), len(f.constructors), len(f.drivers)+1
	team := make([]int, nd)
	for d, x := range f.drivers {
		team[d] = slices.Index(f.constructors, x.Constructor)
	}
	score := make([]float64, places)
	for p := 1; p < places && p <= len(f.points); p++ {
		score[p] = f.points[p-1]
	}
	fresh := func(n int) ([]simStanding, []tally) {
		s, t := make([]simStanding, n), make([]tally, n)
		for i := range s {
			s[i].seasons, t[i].places = make([]float64, f.draws), make([]int, places)
		}
		return s, t
	}
	out := simSeason{decided: make([]float64, len(races)), winners: make([][]float64, len(races))}
	drivers, dt := fresh(nd)
	constructors, ct := fresh(nc)
	for r := range races {
		out.winners[r] = make([]float64, nd)
	}
	each, most := 1/float64(f.draws), slices.Max(score)
	leads := make([]float64, len(races))
	for k := range f.draws {
		for _, t := range [][]tally{dt, ct} {
			for i := range t {
				t[i].points = 0
				clear(t[i].places)
			}
		}
		for r, race := range races {
			for d := range nd {
				p := race.places[d*f.draws+k]
				if p == 0 {
					continue
				}
				dt[d].points += score[p]
				dt[d].places[p]++
				if c := team[d]; c >= 0 {
					ct[c].points += score[p]
					ct[c].places[p]++
				}
				if p == 1 {
					out.winners[r][d] += each
				}
			}
			// the leader's margin in races, more than the wins left: nobody can catch them, whatever follows
			best, second := -1.0, -1.0
			for _, t := range dt {
				if t.points > best {
					best, second = t.points, best
				} else if t.points > second {
					second = t.points
				}
			}
			leads[r] = best - second - most*float64(len(races)-1-r)
		}
		for r, lead := range leads {
			if lead > 0 || r == len(races)-1 {
				out.decided[r] += each
				break
			}
		}
		for _, g := range []struct {
			s []simStanding
			t []tally
		}{{drivers, dt}, {constructors, ct}} {
			for i, t := range g.t {
				g.s[i].seasons[k] = t.points
				g.s[i].points += t.points * each
				g.s[i].wins += float64(t.places[1]) * each
			}
			if len(g.t) > 0 {
				g.s[first(g.t)].title += each
			}
		}
	}
	out.drivers, out.constructors = drivers, constructors
	return out
}

func pack(places []byte) ([]byte, error) {
	var b bytes.Buffer
	z := zlib.NewWriter(&b)
	if _, err := z.Write(places); err != nil {
		return nil, err
	}
	if err := z.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

func unpack(b []byte, size int) ([]byte, error) {
	z, err := zlib.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	defer z.Close()
	out := make([]byte, size)
	_, err = io.ReadFull(z, out)
	return out, err
}

// errNoRaces: nothing has been imported yet.
var errNoRaces = errors.New("no simulated races imported")

// simulatedRaces reads the races of a season; missing lists the ones that were not simulated because the climate rules them out.
func (c *Calendar) simulatedRaces(ctx context.Context, races []UserRace) (f simField, found []simRace, missing []UserRace, err error) {
	// one moment for both reads: an import may replace everything between them
	tx, err := c.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return f, nil, nil, err
	}
	defer tx.Rollback(ctx)
	var drivers, constructors, points []byte
	err = tx.QueryRow(ctx, `select as_of_event, draws, drivers, constructors, points from forecast.calendar_races_made`).Scan(&f.asOf, &f.draws, &drivers, &constructors, &points)
	if errors.Is(err, pgx.ErrNoRows) {
		return f, nil, nil, errNoRaces
	}
	if err != nil {
		return f, nil, nil, err
	}
	if err := errors.Join(json.Unmarshal(drivers, &f.drivers), json.Unmarshal(constructors, &f.constructors), json.Unmarshal(points, &f.points)); err != nil {
		return f, nil, nil, err
	}
	circuits, weekends := make([]string, len(races)), make([]int, len(races))
	for i, r := range races {
		circuits[i], weekends[i] = r.Circuit, r.Weekend
	}
	rows, err := tx.Query(ctx, `select circuit_id, weekend, estimated, wet_qualifying_chance, places from forecast.calendar_races
		where (circuit_id, weekend) in (select * from unnest($1::text[], $2::int[]))`, circuits, weekends)
	if err != nil {
		return f, nil, nil, err
	}
	defer rows.Close()
	have := map[UserRace]simRace{}
	for rows.Next() {
		var r simRace
		var packed []byte
		if err := rows.Scan(&r.circuit, &r.weekend, &r.estimated, &r.wet, &packed); err != nil {
			return f, nil, nil, err
		}
		if r.places, err = unpack(packed, f.draws*len(f.drivers)); err != nil {
			return f, nil, nil, fmt.Errorf("the places of %s on weekend %d: %w", r.circuit, r.weekend, err)
		}
		have[UserRace{r.circuit, r.weekend}] = r
	}
	if err := rows.Err(); err != nil {
		return f, nil, nil, err
	}
	for _, r := range races {
		if x, ok := have[r]; ok {
			found = append(found, x)
		} else {
			missing = append(missing, r)
		}
	}
	return f, found, missing, nil
}
