package analysis

import (
	"context"
	"fmt"
	"sort"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Driver ratings (analysis product ratings.drivers): every Grand Prix rated from what the driver did with the chances he
// had, seven categories scored 0-100 (as expected for a typical driver in that car = 75) and an overall out of 10.
// Published for 2026 only: per Grand Prix and the season (the mean of the rated Grands Prix).

// RatingsSeason is the only season whose ratings are published.
const RatingsSeason = 2026

// RatingCategories in display order (their weights come from the rating output itself: ratingWeights).
var RatingCategories = []string{"qualifying", "race_pace", "racecraft", "consistency", "result", "overtaking", "defending"}

// ratingWeights: the weights the current rating output was computed with (driver_rating_constants, weight/<category>).
func (s *Store) ratingWeights(ctx context.Context) (map[string]float64, error) {
	rows, err := s.pool.Query(ctx, `select substr(name, 8), value from analysis.driver_rating_constants_current where name like 'weight/%'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]float64{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		w, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return nil, fmt.Errorf("rating weight %s: %q is not a number", k, v)
		}
		out[k] = w
	}
	return out, rows.Err()
}

type RatingScores struct {
	// Overall: 0-10, full precision (the site rounds once, to one decimal). A category is null when it was never rated.
	Overall     float64  `json:"overall"`
	Qualifying  *float64 `json:"qualifying"`
	RacePace    *float64 `json:"race_pace"`
	Racecraft   *float64 `json:"racecraft"`
	Consistency *float64 `json:"consistency"`
	Result      *float64 `json:"result"`
	Overtaking  *float64 `json:"overtaking"`
	Defending   *float64 `json:"defending"`
}

type RatingRace struct {
	Round    int    `json:"round"`
	EventKey string `json:"event_key"`
	Name     string `json:"name"`
	Date     string `json:"date"`
}

type RatingSeasonDriver struct {
	Driver DriverRef    `json:"driver"`
	Team   TeamRef      `json:"team"`
	Races  int          `json:"races"`
	Scores RatingScores `json:"scores"`
}

type RatingsSeasonResponse struct {
	Season  int                  `json:"season"`
	AsOf    string               `json:"as_of_event"`
	Races   []RatingRace         `json:"races"`
	Drivers []RatingSeasonDriver `json:"drivers"`
}

// RatingCategory is one category of one drive: its score (null: not rated, its weight went to the others), its basis
// (measured this race; carried: a feature with no evidence, from his earlier races this season; none) and the evidence.
type RatingCategory struct {
	Key    string   `json:"key"`
	Weight float64  `json:"weight"`
	Score  *float64 `json:"score"`
	Basis  string   `json:"basis"`
	Detail string   `json:"detail"`
}

// RatingRaceDriver: a rated drive, or (rated false, overall null) a driver who did not finish, with why.
type RatingRaceDriver struct {
	Driver     DriverRef        `json:"driver"`
	Team       TeamRef          `json:"team"`
	Rated      bool             `json:"rated"`
	Status     string           `json:"status"`
	Overall    *float64         `json:"overall"`
	Categories []RatingCategory `json:"categories"`
}

type RatingsRaceResponse struct {
	Season  int                `json:"season"`
	Race    RatingRace         `json:"race"`
	Races   []RatingRace       `json:"races"`
	Drivers []RatingRaceDriver `json:"drivers"`
}

func ratingsPublished(season int) error {
	if season != RatingsSeason {
		return notFound("Driver ratings are published for the %d season only.", RatingsSeason)
	}
	return nil
}

// ratedRaces: the season's rated Grands Prix, in order, with their names.
func (s *Store) ratedRaces(ctx context.Context, season int) ([]RatingRace, error) {
	rows, err := s.pool.Query(ctx, `select distinct event_key, round from analysis.driver_ratings_current
		where season = $1 and not (event_key = any($2)) order by round`, season, sealed.Events)
	if err != nil {
		return nil, err
	}
	var keys []RatingRace
	for rows.Next() {
		var r RatingRace
		if err := rows.Scan(&r.EventKey, &r.Round); err != nil {
			rows.Close()
			return nil, err
		}
		keys = append(keys, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []RatingRace{}
	for _, r := range keys {
		ev, err := s.history.EventByKey(ctx, r.EventKey)
		if err == nil {
			r.Name, r.Date = ev.Name, ev.Date
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *Store) RatingsSeason(ctx context.Context, season int) (RatingsSeasonResponse, error) {
	out := RatingsSeasonResponse{Season: season, Races: []RatingRace{}, Drivers: []RatingSeasonDriver{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season)
	if err != nil {
		return out, err
	}
	if len(races) == 0 {
		return out, notFound("No Grand Prix of %d is rated yet.", season)
	}
	out.Races, out.AsOf = races, races[len(races)-1].EventKey
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select driver_id, coalesce(team_id, ''), races, overall, qualifying, race_pace, racecraft, consistency, result,
		overtaking, defending from analysis.driver_rating_seasons_current where season = $1 order by overall desc`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d, t string
		var r RatingSeasonDriver
		sc := &r.Scores
		if err := rows.Scan(&d, &t, &r.Races, &sc.Overall, &sc.Qualifying, &sc.RacePace, &sc.Racecraft, &sc.Consistency, &sc.Result,
			&sc.Overtaking, &sc.Defending); err != nil {
			return out, err
		}
		r.Driver, r.Team = p.ref(d), TeamRef{ID: t, Name: p.teams[t]}
		out.Drivers = append(out.Drivers, r)
	}
	return out, rows.Err()
}

func (s *Store) RatingsRace(ctx context.Context, season, round int) (RatingsRaceResponse, error) {
	out := RatingsRaceResponse{Season: season, Races: []RatingRace{}, Drivers: []RatingRaceDriver{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season)
	if err != nil {
		return out, err
	}
	out.Races = races
	found := false
	for _, r := range races {
		if r.Round == round {
			out.Race, found = r, true
		}
	}
	if !found {
		return out, notFound("Round %d of %d is not rated.", round, season)
	}
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select r.driver_id, coalesce(r.team_id, ''), r.rated, r.status, r.overall, e.category, e.score, e.basis, e.detail
		from analysis.driver_ratings_current r
		left join analysis.driver_rating_evidence_current e on e.event_key = r.event_key and e.driver_id = r.driver_id
		where r.event_key = $1`, out.Race.EventKey)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	by := map[string]*RatingRaceDriver{}
	cats := map[string]map[string]RatingCategory{}
	for rows.Next() {
		var d, t, status string
		var rated bool
		var overall, score *float64
		var cat, basis, detail *string
		if err := rows.Scan(&d, &t, &rated, &status, &overall, &cat, &score, &basis, &detail); err != nil {
			return out, err
		}
		if by[d] == nil {
			by[d] = &RatingRaceDriver{Driver: p.ref(d), Team: TeamRef{ID: t, Name: p.teams[t]}, Rated: rated, Status: status, Overall: overall, Categories: []RatingCategory{}}
			cats[d] = map[string]RatingCategory{}
		}
		if cat != nil {
			cats[d][*cat] = RatingCategory{Key: *cat, Score: score, Basis: *basis, Detail: *detail}
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	weights, err := s.ratingWeights(ctx)
	if err != nil {
		return out, err
	}
	for d, r := range by {
		for _, c := range RatingCategories {
			if v, ok := cats[d][c]; ok {
				v.Weight = weights[c]
				r.Categories = append(r.Categories, v)
			}
		}
		out.Drivers = append(out.Drivers, *r)
	}
	// rated drives by their rating, then the drivers who did not finish
	val := func(d RatingRaceDriver) float64 {
		if d.Overall == nil {
			return -1
		}
		return *d.Overall
	}
	sort.Slice(out.Drivers, func(i, j int) bool {
		a, b := out.Drivers[i], out.Drivers[j]
		return val(a) > val(b) || val(a) == val(b) && a.Driver.ID < b.Driver.ID
	})
	return out, nil
}
