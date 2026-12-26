package analysis

import (
	"context"
	"sort"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Circuit races: what a circuit has done to its races. Where the winners started, the passes, the safety cars and what a stop costs.

const (
	// hereWinners: the latest races whose winners are listed.
	hereWinners = 10
	// herePit: the latest races the cost of a stop rests on.
	herePit = 3
)

// CircuitRacesResponse is one circuit. Won: how many of the winners started first, of the Known whose place on the grid is known.
// Measured: its races since 2018 with every pass counted (races stopped before ten laps are left out), and SafetyCar: how many
// of its races had one, of Neutral measured. Passes: the average of a race; Place: its place among Circuits raced in the latest two
// seasons and this one, the most passes first. Turns: where most passes are made on the latest layout, at most two. PitLossS: the
// middle time lost at a stop under green over its latest PitRaces races. Usual: the tyres most cars used in its latest dry race.
type CircuitRacesResponse struct {
	CircuitID string       `json:"circuit_id"`
	Winners   []WinnerHere `json:"winners"`
	Won       int          `json:"won"`
	Known     int          `json:"known"`
	Measured  int          `json:"measured"`
	Passes    *float64     `json:"passes"`
	Place     int          `json:"place"`
	Circuits  int          `json:"circuits"`
	Turns     []string     `json:"turns"`
	SafetyCar int          `json:"safety_car"`
	Neutral   int          `json:"neutral"`
	PitLossS  *float64     `json:"pit_loss_s"`
	PitRaces  int          `json:"pit_races"`
	Usual     *UsualTyres  `json:"usual"`
}

// UsualTyres: the order of tyres most of the classified cars used, Cars of Of.
type UsualTyres struct {
	Season    int      `json:"season"`
	Compounds []string `json:"compounds"`
	Cars      int      `json:"cars"`
	Of        int      `json:"of"`
}

// usualTyres: nil when a wet tyre was used, or when no order of tyres was used by more than planEnough cars.
func usualTyres(runs []stintRun, classified map[string]bool) *UsualTyres {
	plans, order := map[string][]string{}, []string{}
	for _, r := range runs {
		if !classified[r.code] {
			continue
		}
		if r.compound == nil || *r.compound != "SOFT" && *r.compound != "MEDIUM" && *r.compound != "HARD" {
			return nil
		}
		if plans[r.code] == nil {
			order = append(order, r.code)
		}
		plans[r.code] = append(plans[r.code], *r.compound)
	}
	cars := map[string]int{}
	var best *UsualTyres
	for _, code := range order {
		key := strings.Join(plans[code], ">")
		cars[key]++
		if best == nil || cars[key] > best.Cars {
			best = &UsualTyres{Compounds: plans[code], Cars: cars[key], Of: len(order)}
		}
	}
	if best != nil && best.Cars <= planEnough {
		return nil
	}
	return best
}

// WinnerHere is the winner of one race. Grid: null from the pit lane or when it is not known.
type WinnerHere struct {
	EventKey string `json:"event_key"`
	Season   int    `json:"season"`
	Driver   string `json:"driver"`
	Team     string `json:"team"`
	Grid     *int   `json:"grid"`
}

type herePasses struct {
	circuit string
	season  int
	passes  int
}

// passesHere: a circuit's average and its place among the circuits still raced.
func passesHere(circuit string, races []herePasses) (mean *float64, measured, place, circuits int) {
	latest, by, recent := 0, map[string][]float64{}, map[string]bool{circuit: true}
	for _, r := range races {
		latest = max(latest, r.season)
	}
	for _, r := range races {
		by[r.circuit] = append(by[r.circuit], float64(r.passes))
		if r.season >= latest-1 {
			recent[r.circuit] = true
		}
	}
	if len(by[circuit]) == 0 {
		return nil, 0, 0, 0
	}
	mine := meanOf(by[circuit])
	place = 1
	for c := range recent {
		circuits++
		if c != circuit && meanOf(by[c]) > mine {
			place++
		}
	}
	return &mine, len(by[circuit]), place, circuits
}

func (s *Store) CircuitRaces(ctx context.Context, circuit string) (CircuitRacesResponse, error) {
	out := CircuitRacesResponse{CircuitID: circuit, Winners: []WinnerHere{}, Turns: []string{}}
	var known bool
	if err := s.pool.QueryRow(ctx, `select exists (select 1 from ref.circuits where id = $1)`, circuit).Scan(&known); err != nil {
		return out, err
	}
	if !known {
		return out, notFound("no circuit %s", circuit)
	}
	rows, err := s.pool.Query(ctx, `select distinct on (r.event_key) r.event_key, r.season, coalesce(r.driver_family_name, r.driver_id), coalesce(r.constructor_name, ''), nullif(r.grid, 0)
		from analysis.event_results_current r join analysis.event_circuits_current e using (event_key)
		where e.circuit_id = $1 and r.session = 'race' and r.position = 1 and not (r.event_key = any($2)) order by r.event_key desc limit $3`, circuit, sealed.Events(), hereWinners)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var w WinnerHere
		if err := rows.Scan(&w.EventKey, &w.Season, &w.Driver, &w.Team, &w.Grid); err != nil {
			return out, err
		}
		out.Winners = append(out.Winners, w)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	sort.Slice(out.Winners, func(i, j int) bool { return out.Winners[i].EventKey < out.Winners[j].EventKey })
	for _, w := range out.Winners {
		if w.Grid != nil {
			out.Known++
			if *w.Grid == 1 {
				out.Won++
			}
		}
	}
	passes, err := s.pool.Query(ctx, `select e.circuit_id, r.season, r.passes from analysis.race_event_sessions_current r join analysis.event_circuits_current e using (event_key)
		where r.session = 'race' and not (r.event_key = any($1)) and coalesce(r.laps, $2) >= $2`, sealed.Events(), passMinLaps)
	if err != nil {
		return out, err
	}
	defer passes.Close()
	var races []herePasses
	for passes.Next() {
		var p herePasses
		if err := passes.Scan(&p.circuit, &p.season, &p.passes); err != nil {
			return out, err
		}
		races = append(races, p)
	}
	if err := passes.Err(); err != nil {
		return out, err
	}
	out.Passes, out.Measured, out.Place, out.Circuits = passesHere(circuit, races)
	turns, err := s.pool.Query(ctx, `with s as (
			select p.session_id, p.layout_id, r.event_key from analysis.pass_place_sessions_current p
			join analysis.race_event_sessions_current r using (session_id) join analysis.event_circuits_current e on e.event_key = r.event_key
			where e.circuit_id = $1 and r.session = 'race' and p.measured and not (r.event_key = any($2)))
		select pl.turn from analysis.pass_places_current pl join s using (session_id)
		where pl.turn is not null and s.layout_id = (select layout_id from s order by event_key desc limit 1)
		group by pl.turn order by count(*) desc, pl.turn limit 2`, circuit, sealed.Events())
	if err != nil {
		return out, err
	}
	defer turns.Close()
	for turns.Next() {
		var t string
		if err := turns.Scan(&t); err != nil {
			return out, err
		}
		out.Turns = append(out.Turns, t)
	}
	if err := turns.Err(); err != nil {
		return out, err
	}
	if err := s.pool.QueryRow(ctx, `select count(*)::int, count(*) filter (where exists (
			select 1 from analysis.race_neutral_current n where n.session_id = r.session_id and n.kind = 'sc'))::int
		from analysis.race_event_sessions_current r join analysis.event_circuits_current e using (event_key)
		where e.circuit_id = $1 and r.session = 'race' and not (r.event_key = any($2))`, circuit, sealed.Events()).Scan(&out.Neutral, &out.SafetyCar); err != nil {
		return out, err
	}
	stops, err := s.pool.Query(ctx, `select distinct p.event_key from analysis.pit_stops_current p join analysis.event_circuits_current e using (event_key)
		where e.circuit_id = $1 and p.session = 'race' and not (p.event_key = any($2)) order by 1 desc limit $3`, circuit, sealed.Events(), herePit)
	if err != nil {
		return out, err
	}
	defer stops.Close()
	var keys []string
	for stops.Next() {
		var k string
		if err := stops.Scan(&k); err != nil {
			return out, err
		}
		keys = append(keys, k)
	}
	if err := stops.Err(); err != nil {
		return out, err
	}
	var losses []float64
	for _, k := range keys {
		m, err := s.pitMedians(ctx, `event_key = $1 and session = 'race'`, k)
		if err != nil {
			return out, err
		}
		if v := (SeasonPitRace{Medians: m}).loss("green"); v != nil {
			losses = append(losses, *v)
		}
	}
	if out.PitRaces = len(losses); out.PitRaces > 0 {
		v := median(losses)
		out.PitLossS = &v
	}
	for _, k := range keys {
		runs, err := s.stintRuns(ctx, k, "race")
		if err != nil {
			return out, err
		}
		classified, err := s.classified(ctx, k)
		if err != nil {
			return out, err
		}
		if out.Usual = usualTyres(runs, classified); out.Usual != nil {
			out.Usual.Season, _ = strconv.Atoi(k[:4])
			break
		}
	}
	return out, nil
}

// classified: the codes of a race's classified drivers.
func (s *Store) classified(ctx context.Context, event string) (map[string]bool, error) {
	rows, err := s.pool.Query(ctx, `select driver_code from analysis.event_results_current
		where event_key = $1 and session = 'race' and driver_code is not null and position_text ~ '^[0-9]+$'`, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			return nil, err
		}
		out[code] = true
	}
	return out, rows.Err()
}
