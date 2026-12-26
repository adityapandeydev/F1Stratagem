package analysis

import (
	"context"
	"fmt"
	"math"
	"math/rand/v2"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Following: how much lap time a car loses close behind another, season by season from 2018, from the race sums of
// laps.following. A figure is the laps' total time lost over their number; its range the 10th to 90th percentile of the
// same figure over the season's races drawn again at random with replacement (followDraws times, fixed seed: the same
// data give the same range).

const (
	followFrom = 2018
	// followDraws: the redraws of the races for a range.
	followDraws = 2000
	// followMinRaces, followMinLaps: what a figure needs.
	followMinRaces = 3
	followMinLaps  = 40
	// followPartRaces: races a corner kind or the top speed needs, each with at least one lap read.
	followPartRaces = 8
	// followClose: close behind, the headline figure and where the time goes: within 1 s, as for the tow and traffic.
	followCloseFrom, followCloseTo = 0.0, 1.0
	// followLastBand: the bands up to here are drawn; beyond it is the far reference.
	followLastBand = 3.0
)

// followRules: the sets of rules the seasons fall in.
var followRules = []FollowingRules{
	{From: 2018, To: 2021, Label: "2018 to 2021 rules"},
	{From: 2022, To: 2025, Label: "Ground effect, 2022 to 2025"},
	{From: 2026, To: 2029, Label: "2026 rules"},
}

// FollowingRules is a set of rules: its first and last season and its name.
type FollowingRules struct {
	From  int    `json:"from"`
	To    int    `json:"to"`
	Label string `json:"label"`
}

// FollowingFigure is time lost per lap as % of a lap (Pct, range Lo to Hi) and in s (S, LoS to HiS), over Laps laps in Races races. Null
// figures: too few laps or races (Reason).
type FollowingFigure struct {
	Laps   int      `json:"laps"`
	Races  int      `json:"races"`
	Pct    *float64 `json:"pct"`
	Lo     *float64 `json:"lo"`
	Hi     *float64 `json:"hi"`
	S      *float64 `json:"s"`
	LoS    *float64 `json:"lo_s"`
	HiS    *float64 `json:"hi_s"`
	Reason string   `json:"reason"`
}

// FollowingSeason is one season's figure within 1 s of the car ahead. Held: its races so far (sealed rounds aside).
type FollowingSeason struct {
	Season int `json:"season"`
	Held   int `json:"held"`
	FollowingFigure
}

// FollowingBand is a band of the gap to the car ahead (From exclusive, To inclusive, s).
type FollowingBand struct {
	From float64 `json:"from"`
	To   float64 `json:"to"`
	FollowingFigure
}

// FollowingCurve is the loss by gap for the picked season (Picked) or for the seasons of a set of rules before it.
type FollowingCurve struct {
	Label  string          `json:"label"`
	From   int             `json:"from"`
	To     int             `json:"to"`
	Picked bool            `json:"picked"`
	Bands  []FollowingBand `json:"bands"`
}

// FollowingPartValue is one season's figure for a part of the lap: % at the slowest point of a kind of corner, or km/h of
// top speed, against the same driver's clear laps.
type FollowingPartValue struct {
	Season int      `json:"season"`
	Laps   int      `json:"laps"`
	Races  int      `json:"races"`
	Value  *float64 `json:"value"`
	Lo     *float64 `json:"lo"`
	Hi     *float64 `json:"hi"`
	Reason string   `json:"reason"`
}

// FollowingPart is where the time goes within 1 s of the car ahead: "slow", "medium", "fast" (corners, unit "%") or "top" ("km/h"),
// in the picked season and the season before (null before 2019).
type FollowingPart struct {
	Part   string              `json:"part"`
	Unit   string              `json:"unit"`
	This   FollowingPartValue  `json:"this"`
	Before *FollowingPartValue `json:"before"`
}

// FollowingUnmeasured is a race of the picked season left out, or whose car traces were not read.
type FollowingUnmeasured struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Reason   string `json:"reason"`
}

// SeasonFollowingResponse: every season from 2018 to the picked one, the loss by gap, where it goes. Change: the picked
// season less the one before (% of a lap; ChangeS in s); Clear: whether their ranges do not overlap. NoLossFrom: the gap (s) from which
// every band's range reaches nought (0: none at any gap; null: still a loss at 3 s). Rounds: the picked season's races
// with lap timing (measured or left out with a reason); a race not among them has no lap timing.
type SeasonFollowingResponse struct {
	Season     int                   `json:"season"`
	CloseFrom  float64               `json:"close_from"`
	CloseTo    float64               `json:"close_to"`
	Rules      []FollowingRules      `json:"rules"`
	Seasons    []FollowingSeason     `json:"seasons"`
	Change     *float64              `json:"change"`
	ChangeS    *float64              `json:"change_s"`
	Clear      bool                  `json:"clear"`
	NoLossFrom *float64              `json:"no_loss_from"`
	Curves     []FollowingCurve      `json:"curves"`
	Parts      []FollowingPart       `json:"parts"`
	Unmeasured []FollowingUnmeasured `json:"unmeasured"`
	Untraced   []FollowingUnmeasured `json:"untraced"`
	Rounds     []int                 `json:"rounds"`
}

// followSum is one race's laps and sums.
type followSum struct {
	laps   int
	sum, s float64
}

// followFigure: the figure of a set of races with its range.
func followFigure(races []followSum, minRaces, minLaps int, few string) FollowingFigure {
	var f FollowingFigure
	var n int
	var sum, s float64
	var used []followSum
	for _, r := range races {
		if r.laps > 0 {
			used = append(used, r)
			n += r.laps
			sum += r.sum
			s += r.s
		}
	}
	f.Laps, f.Races = n, len(used)
	if len(used) < minRaces || n < minLaps {
		f.Reason = few
		return f
	}
	pct, sec := sum/float64(n), s/float64(n)
	lo, hi, loS, hiS := followRange(used)
	f.Pct, f.S, f.Lo, f.Hi, f.LoS, f.HiS = &pct, &sec, &lo, &hi, &loS, &hiS
	return f
}

// followRange: 10th and 90th percentile of the figure over the races drawn again with replacement, in %
// and in s.
func followRange(races []followSum) (lo, hi, loS, hiS float64) {
	rng := rand.New(rand.NewPCG(2018, 1))
	vals, secs := make([]float64, 0, followDraws), make([]float64, 0, followDraws)
	for d := 0; d < followDraws; d++ {
		var n int
		var sum, s float64
		for range races {
			r := races[rng.IntN(len(races))]
			n += r.laps
			sum += r.sum
			s += r.s
		}
		if n > 0 {
			vals = append(vals, sum/float64(n))
			secs = append(secs, s/float64(n))
		}
	}
	sort.Float64s(vals)
	sort.Float64s(secs)
	return quantileSorted(vals, 0.1), quantileSorted(vals, 0.9), quantileSorted(secs, 0.1), quantileSorted(secs, 0.9)
}

func quantileSorted(v []float64, q float64) float64 {
	if len(v) == 0 {
		return math.NaN()
	}
	x := q * float64(len(v)-1)
	i := int(x)
	if i+1 >= len(v) {
		return v[len(v)-1]
	}
	return v[i] + (x-float64(i))*(v[i+1]-v[i])
}

type followRace struct {
	season, round int
	event         string
}

// SeasonFollowing: how closely cars could follow, every season from 2018 to the picked one.
func (s *Store) SeasonFollowing(ctx context.Context, season int) (SeasonFollowingResponse, error) {
	out := SeasonFollowingResponse{Season: season, CloseFrom: followCloseFrom, CloseTo: followCloseTo, Rules: []FollowingRules{},
		Seasons: []FollowingSeason{}, Curves: []FollowingCurve{}, Parts: []FollowingPart{}, Unmeasured: []FollowingUnmeasured{},
		Untraced: []FollowingUnmeasured{}, Rounds: []int{}}
	if season < followFrom {
		return out, web.Errorf(http.StatusNotFound, "not_found", "following is measured from %d", followFrom)
	}
	for _, r := range followRules {
		if r.From <= season {
			out.Rules = append(out.Rules, r)
		}
	}
	// races held, and why one was left out or not traced
	held := map[int]int{}
	rows, err := s.pool.Query(ctx, `select season, round, event_key, measured, reason, traced, trace_reason from analysis.following_races_current
		where season between $1 and $2 and not (event_key = any($3)) order by season, round`, followFrom, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r followRace
		var measured, traced bool
		var reason, traceReason string
		if err := rows.Scan(&r.season, &r.round, &r.event, &measured, &reason, &traced, &traceReason); err != nil {
			rows.Close()
			return out, err
		}
		held[r.season]++
		if r.season != season {
			continue
		}
		out.Rounds = append(out.Rounds, r.round)
		if !measured {
			out.Unmeasured = append(out.Unmeasured, FollowingUnmeasured{EventKey: r.event, Round: r.round, Reason: reason})
		} else if !traced {
			out.Untraced = append(out.Untraced, FollowingUnmeasured{EventKey: r.event, Round: r.round, Reason: traceReason})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if held[season] == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no races measured for %d yet", season)
	}
	// race sums by season and band
	type key struct {
		season   int
		from, to float64
	}
	bands := map[key][]followSum{}
	// the close figure: each race's bands within followCloseTo added up, in race order
	type rkey struct {
		season int
		event  string
	}
	near := map[rkey]*followSum{}
	var order []rkey
	var edges [][2]float64
	seen := map[[2]float64]bool{}
	rows, err = s.pool.Query(ctx, `select season, event_key, gap_from, gap_to, laps, sum_pct, sum_s from analysis.following_gaps_current
		where season between $1 and $2 and not (event_key = any($3)) order by season, round, gap_from`, followFrom, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var k key
		var event string
		var f followSum
		if err := rows.Scan(&k.season, &event, &k.from, &k.to, &f.laps, &f.sum, &f.s); err != nil {
			rows.Close()
			return out, err
		}
		bands[k] = append(bands[k], f)
		if k.from >= followCloseFrom && k.to <= followCloseTo {
			r := rkey{k.season, event}
			if near[r] == nil {
				near[r] = &followSum{}
				order = append(order, r)
			}
			near[r].laps += f.laps
			near[r].sum += f.sum
			near[r].s += f.s
		}
		if e := [2]float64{k.from, k.to}; !seen[e] {
			seen[e] = true
			edges = append(edges, e)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	sort.Slice(edges, func(i, j int) bool { return edges[i][0] < edges[j][0] })
	few := "Too few laps close behind another car."
	closeBy := map[int][]followSum{}
	for _, r := range order {
		closeBy[r.season] = append(closeBy[r.season], *near[r])
	}
	for y := followFrom; y <= season; y++ {
		if held[y] == 0 {
			continue
		}
		out.Seasons = append(out.Seasons, FollowingSeason{Season: y, Held: held[y],
			FollowingFigure: followFigure(closeBy[y], followMinRaces, followMinLaps, few)})
	}
	// against the season before
	if n := len(out.Seasons); n >= 2 && out.Seasons[n-1].Season == season && out.Seasons[n-2].Season == season-1 {
		a, b := out.Seasons[n-1], out.Seasons[n-2]
		if a.Pct != nil && b.Pct != nil {
			d, dS := *a.Pct-*b.Pct, *a.S-*b.S
			out.Change, out.ChangeS = &d, &dS
			out.Clear = *a.Lo > *b.Hi || *a.Hi < *b.Lo
		}
	}
	// the loss by gap: the picked season, then each set of rules' seasons before it
	curve := func(label string, from, to int, picked bool) FollowingCurve {
		c := FollowingCurve{Label: label, From: from, To: to, Picked: picked, Bands: []FollowingBand{}}
		for _, e := range edges {
			if e[1] > followLastBand {
				continue
			}
			var races []followSum
			for y := from; y <= to; y++ {
				races = append(races, bands[key{y, e[0], e[1]}]...)
			}
			c.Bands = append(c.Bands, FollowingBand{From: e[0], To: e[1], FollowingFigure: followFigure(races, followMinRaces, followMinLaps, few)})
		}
		return c
	}
	picked := curve(fmt.Sprint(season), season, season, true)
	out.Curves = append(out.Curves, picked)
	for _, r := range followRules {
		to := min(r.To, season-1)
		if r.From > to || r.From < followFrom {
			continue
		}
		label := fmt.Sprint(r.From)
		if to > r.From {
			label = fmt.Sprintf("%d to %d", r.From, to)
		}
		out.Curves = append(out.Curves, curve(label, r.From, to, false))
	}
	// the gap from which no loss is measured: every band from there on reaches nought
	for k := len(picked.Bands) - 1; k >= 0; k-- {
		b := picked.Bands[k]
		if b.Lo == nil || *b.Lo > 0 {
			break
		}
		from := b.From
		out.NoLossFrom = &from
	}
	// where it goes
	type pkey struct {
		season int
		part   string
	}
	parts := map[pkey][]followSum{}
	rows, err = s.pool.Query(ctx, `select season, part, laps, sum_value from analysis.following_speeds_current
		where season between $1 and $2 and not (event_key = any($3)) order by season, round`, season-1, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var k pkey
		var f followSum
		if err := rows.Scan(&k.season, &k.part, &f.laps, &f.sum); err != nil {
			rows.Close()
			return out, err
		}
		parts[k] = append(parts[k], f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	value := func(y int, part string) FollowingPartValue {
		why := "Too few races with the car traces read yet."
		if part == "fast" {
			why = "Not measured: too few races where a fast corner is taken close behind another car."
		}
		f := followFigure(parts[pkey{y, part}], followPartRaces, followMinLaps, why)
		return FollowingPartValue{Season: y, Laps: f.Laps, Races: f.Races, Value: f.Pct, Lo: f.Lo, Hi: f.Hi, Reason: f.Reason}
	}
	for _, p := range []string{"slow", "medium", "fast", "top"} {
		unit := "%"
		if p == "top" {
			unit = "km/h"
		}
		fp := FollowingPart{Part: p, Unit: unit, This: value(season, p)}
		if season > followFrom {
			b := value(season-1, p)
			fp.Before = &b
		}
		out.Parts = append(out.Parts, fp)
	}
	return out, nil
}
