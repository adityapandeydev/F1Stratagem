package analysis

import (
	"context"
	"math"
	"net/http"
	"slices"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// CompoundWear is a race's tyre wear on one compound (seconds per lap of tyre age) from the race pace fit.
type CompoundWear struct {
	Compound string  `json:"compound"`
	RateS    float64 `json:"rate_s"`
	Stints   int     `json:"stints"`
}

// RaceCompound is a race's wear on one compound with half the width of its 80 % range (seconds per lap of tyre age),
// from the scatter of the stints around the rate; null under three stints measured on their own.
type RaceCompound struct {
	Compound string   `json:"compound"`
	RateS    float64  `json:"rate_s"`
	Stints   int      `json:"stints"`
	RangeS   *float64 `json:"range_s"`
}

// StintWear is one stint's own wear: the slope of its clean laps against tyre age, the race's lap-by-lap effect (fuel
// burn and track conditions, shared by every car) taken off. VsCompoundS: against the race's rate on that compound.
type StintWear struct {
	Driver      LapDriver `json:"driver"`
	Stint       int       `json:"stint"`
	Compound    string    `json:"compound"`
	FreshTyre   *bool     `json:"fresh_tyre"`
	Laps        int       `json:"laps"`
	FirstLap    int       `json:"first_lap"`
	LastLap     int       `json:"last_lap"`
	AgeFrom     float64   `json:"age_from"`
	AgeTo       float64   `json:"age_to"`
	RateS       float64   `json:"rate_s"`
	SeS         float64   `json:"se_s"`
	VsCompoundS float64   `json:"vs_compound_s"`
}

type EventTyreWearResponse struct {
	Event     history.Event  `json:"event"`
	Session   string         `json:"session"`
	Reason    string         `json:"reason"`
	Compounds []RaceCompound `json:"compounds"`
	Stints    []StintWear    `json:"stints"`
}

// t90 is Student's t at 90 % (an 80 % range either side) for the given degrees of freedom.
func t90(df int) float64 {
	table := []float64{3.078, 1.886, 1.638, 1.533, 1.476, 1.440, 1.415, 1.397, 1.383, 1.372}
	if df <= len(table) {
		return table[df-1]
	}
	const z = 1.2816
	return z * (1 + (z*z+1)/(4*float64(df)))
}

// wearRange is half the 80 % range of a rate pooled from stints: each stint's distance from the rate, weighted by its
// tyre-age spread. Laps within a stint are not independent, so the scatter between stints decides, not the laps.
func wearRange(vs, sxx []float64) *float64 {
	n := len(vs)
	if n < 3 {
		return nil
	}
	var sum, weight float64
	for i := range vs {
		sum += sxx[i] * sxx[i] * vs[i] * vs[i]
		weight += sxx[i]
	}
	r := t90(n-1) * math.Sqrt(sum*float64(n)/float64(n-1)) / weight
	return &r
}

// SeasonWear is a team's or driver's tyre wear over a season against each race's rate on the same compound (dry
// tyres), stints pooled by their tyre-age spread; SeS its standard error from the scatter of the stints themselves (laps
// within a stint are not independent). Negative: easier on the tyres.
type SeasonWear struct {
	Team   TeamRef    `json:"team"`
	Driver *LapDriver `json:"driver,omitempty"`
	VsS    float64    `json:"vs_s"`
	SeS    float64    `json:"se_s"`
	Stints int        `json:"stints"`
	Races  int        `json:"races"`
	// measured in at least half as many races as the one measured most: only these are named the easiest or the hardest
	Regular bool `json:"regular"`
}

func markRegular(rows []SeasonWear) {
	most := 0
	for _, w := range rows {
		most = max(most, w.Races)
	}
	for i := range rows {
		rows[i].Regular = 2*rows[i].Races >= most
	}
}

// SeasonWearRace is one race's wear per compound, or why it was not measured.
type SeasonWearRace struct {
	EventKey  string         `json:"event_key"`
	Round     int            `json:"round"`
	Reason    string         `json:"reason"`
	Compounds []CompoundWear `json:"compounds"`
	// DryS: the dry compounds' rates averaged, each counting by its stints; Lost20S: what that makes after 20 laps.
	DryS    *float64 `json:"dry_s"`
	Lost20S *float64 `json:"lost_20_s"`
	// SoftestWorst: whether the softest dry compound raced had the highest rate; null with one dry compound.
	SoftestWorst *bool `json:"softest_worst"`
}

// sum fills the figures over all dry compounds of the race.
func (r *SeasonWearRace) sum() {
	var total, plain, stints, n float64
	softest, worst := -1, -1
	for i, c := range r.Compounds {
		hard := slices.Index([]string{"SOFT", "MEDIUM", "HARD"}, c.Compound)
		if hard < 0 {
			continue
		}
		total, plain, stints, n = total+c.RateS*float64(c.Stints), plain+c.RateS, stints+float64(c.Stints), n+1
		if softest < 0 || hard < slices.Index([]string{"SOFT", "MEDIUM", "HARD"}, r.Compounds[softest].Compound) {
			softest = i
		}
		if worst < 0 || c.RateS > r.Compounds[worst].RateS {
			worst = i
		}
	}
	if n == 0 {
		return
	}
	v := plain / n
	if stints > 0 {
		v = total / stints
	}
	lost := 20 * v
	r.DryS, r.Lost20S = &v, &lost
	if n > 1 {
		is := softest == worst
		r.SoftestWorst = &is
	}
}

type SeasonTyreWearResponse struct {
	Season  int              `json:"season"`
	Teams   []SeasonWear     `json:"teams"`
	Drivers []SeasonWear     `json:"drivers"`
	Races   []SeasonWearRace `json:"races"`
}

func (s *Store) EventTyreWear(ctx context.Context, event, session string) (EventTyreWearResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventTyreWearResponse{}, err
	}
	out := EventTyreWearResponse{Event: ev, Session: session, Compounds: []RaceCompound{}, Stints: []StintWear{}}
	rows, err := s.pool.Query(ctx, `select compound, rate_s, stints, reason from analysis.tyre_wear_races_current
		where event_key = $1 and session = $2 order by rate_s`, event, session)
	if err != nil {
		return out, err
	}
	found := false
	for rows.Next() {
		found = true
		var c RaceCompound
		var comp *string
		var rate *float64
		if err := rows.Scan(&comp, &rate, &c.Stints, &out.Reason); err != nil {
			rows.Close()
			return out, err
		}
		if comp != nil && rate != nil {
			c.Compound, c.RateS = *comp, *rate
			out.Compounds = append(out.Compounds, c)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if !found {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s tyre wear for %s", session, event)
	}
	st, err := s.pool.Query(ctx, `
		select coalesce(s.driver_id, s.driver_code), s.driver_code, s.driver_number, coalesce(s.team_id, ''), s.team_name, s.stint,
		       s.compound, s.fresh_tyre, s.laps, s.first_lap, s.last_lap, s.age_from, s.age_to, s.rate_s, s.se_s, s.rate_s - r.rate_s, s.sxx
		from analysis.tyre_wear_stints_current s
		join analysis.tyre_wear_races_current r using (session_id, compound)
		where s.event_key = $1 and s.session = $2 order by s.compound, s.rate_s`, event, session)
	if err != nil {
		return out, err
	}
	defer st.Close()
	vs, spread := map[string][]float64{}, map[string][]float64{}
	for st.Next() {
		var w StintWear
		var sxx float64
		if err := st.Scan(&w.Driver.ID, &w.Driver.Code, &w.Driver.Number, &w.Driver.Team.ID, &w.Driver.Team.Name, &w.Stint,
			&w.Compound, &w.FreshTyre, &w.Laps, &w.FirstLap, &w.LastLap, &w.AgeFrom, &w.AgeTo, &w.RateS, &w.SeS, &w.VsCompoundS, &sxx); err != nil {
			return out, err
		}
		out.Stints = append(out.Stints, w)
		vs[w.Compound], spread[w.Compound] = append(vs[w.Compound], w.VsCompoundS), append(spread[w.Compound], sxx)
	}
	for i, c := range out.Compounds {
		out.Compounds[i].RangeS = wearRange(vs[c.Compound], spread[c.Compound])
	}
	return out, st.Err()
}

// seasonStints: a season's dry stints against their race's rate on the same compound, sealed rounds left out.
const seasonStints = `(select s.*, s.rate_s - r.rate_s vs from analysis.tyre_wear_stints_current s
	join analysis.tyre_wear_races_current r using (session_id, compound)
	where s.season = $1 and s.session = 'race' and s.compound not in ('INTERMEDIATE', 'WET') and not (s.event_key = any($2))) s`

func (s *Store) SeasonTyreWear(ctx context.Context, season int) (SeasonTyreWearResponse, error) {
	out := SeasonTyreWearResponse{Season: season, Teams: []SeasonWear{}, Drivers: []SeasonWear{}, Races: []SeasonWearRace{}}
	pooled := `max(m), sqrt(sum(sxx * sxx * (vs - m) * (vs - m))) / sum(sxx), count(*)::int, count(distinct event_key)::int`
	teams, err := s.pool.Query(ctx, `select coalesce(team_id, ''), (array_agg(team_name order by event_key desc))[1], `+pooled+`
		from (select s.*, sum(vs * sxx) over w / sum(sxx) over w m from `+seasonStints+` window w as (partition by coalesce(team_id, ''))) s
		group by 1 order by 3`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for teams.Next() {
		var w SeasonWear
		if err := teams.Scan(&w.Team.ID, &w.Team.Name, &w.VsS, &w.SeS, &w.Stints, &w.Races); err != nil {
			teams.Close()
			return out, err
		}
		out.Teams = append(out.Teams, w)
	}
	teams.Close()
	drivers, err := s.pool.Query(ctx, `select coalesce(driver_id, driver_code), (array_agg(driver_code order by event_key desc))[1],
		(array_agg(driver_number order by event_key desc))[1], (array_agg(coalesce(team_id, '') order by event_key desc))[1],
		(array_agg(team_name order by event_key desc))[1], `+pooled+`
		from (select s.*, sum(vs * sxx) over w / sum(sxx) over w m from `+seasonStints+` window w as (partition by coalesce(driver_id, driver_code))) s
		group by 1 order by 6`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for drivers.Next() {
		var w SeasonWear
		d := LapDriver{}
		if err := drivers.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &w.VsS, &w.SeS, &w.Stints, &w.Races); err != nil {
			drivers.Close()
			return out, err
		}
		w.Driver, w.Team = &d, d.Team
		out.Drivers = append(out.Drivers, w)
	}
	drivers.Close()
	markRegular(out.Teams)
	markRegular(out.Drivers)
	races, err := s.pool.Query(ctx, `select event_key, round, max(reason), coalesce(array_agg(compound order by rate_s) filter (where compound is not null), '{}'),
		coalesce(array_agg(rate_s order by rate_s) filter (where compound is not null), '{}'), coalesce(array_agg(stints order by rate_s) filter (where compound is not null), '{}')
		from analysis.tyre_wear_races_current where season = $1 and session = 'race' and not (event_key = any($2))
		group by 1, 2 order by 2`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	defer races.Close()
	for races.Next() {
		var r SeasonWearRace
		var comps []string
		var rates []float64
		var n []int32
		if err := races.Scan(&r.EventKey, &r.Round, &r.Reason, &comps, &rates, &n); err != nil {
			return out, err
		}
		r.Compounds = []CompoundWear{}
		for i := range comps {
			r.Compounds = append(r.Compounds, CompoundWear{Compound: comps[i], RateS: rates[i], Stints: int(n[i])})
		}
		r.sum()
		out.Races = append(out.Races, r)
	}
	if err := races.Err(); err != nil {
		return out, err
	}
	if len(out.Races) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no tyre wear for %d", season)
	}
	return out, nil
}
