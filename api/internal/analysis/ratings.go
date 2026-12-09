package analysis

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// reviewedBasis marks a score the owner set in the control panel.
const reviewedBasis = "reviewed"

// Driver ratings (analysis product ratings.drivers): every Grand Prix rated against what the car allowed, seven categories
// out of 100 and an overall out of 10, with the owner's overrides from the control panel (app.rating_overrides) applied.
// Published: every race of 2026 (as computed, plus overrides); from 2027 only the races the owner approved
// (app.rating_approvals). Earlier seasons are computed but never published.

// FirstRatingsSeason is the first season whose ratings are published; seasons after AutoPublishedThrough publish a race
// only once it is approved.
const (
	FirstRatingsSeason   = 2026
	AutoPublishedThrough = 2026
)

// ratingTieOrder (owner 2026-12-10: consistency first): drivers on the same rating as shown (one decimal for a race, two for a season) are
// ranked by these categories in turn, then by driver id; a category not rated ranks last.
var ratingTieOrder = []string{"consistency", "racecraft", "race_pace", "result", "overtaking", "defending", "qualifying"}

// ratedAhead says whether drive a ranks ahead of drive b: the rating rounded to the shown decimals (nil: not rated, last),
// then the tie order, then the driver id.
func ratedAhead(a, b *float64, decimals int, catA, catB func(string) *float64, idA, idB string) bool {
	shown := func(v *float64) float64 {
		if v == nil {
			return math.Inf(-1)
		}
		f := math.Pow(10, float64(decimals))
		return math.Round(*v*f) / f
	}
	if x, y := shown(a), shown(b); x != y {
		return x > y
	}
	for _, c := range ratingTieOrder {
		x, y := catA(c), catB(c)
		switch {
		case x != nil && y == nil:
			return true
		case x == nil && y != nil:
			return false
		case x != nil && y != nil && *x != *y:
			return *x > *y
		}
	}
	return idA < idB
}

func (s RatingScores) category(c string) *float64 {
	switch c {
	case "qualifying":
		return s.Qualifying
	case "race_pace":
		return s.RacePace
	case "racecraft":
		return s.Racecraft
	case "consistency":
		return s.Consistency
	case "result":
		return s.Result
	case "overtaking":
		return s.Overtaking
	case "defending":
		return s.Defending
	}
	return nil
}

func (d *RatingRaceDriver) category(c string) *float64 {
	for _, x := range d.Categories {
		if x.Key == c {
			return x.Score
		}
	}
	return nil
}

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
	if season < FirstRatingsSeason {
		return notFound("Driver ratings are published from the %d season.", FirstRatingsSeason)
	}
	return nil
}

// ratedRaces: the season's rated Grands Prix in order, with their names and approval; public = only the races the site
// publishes (every race through AutoPublishedThrough, approved races after it).
func (s *Store) ratedRaces(ctx context.Context, season int, public bool) ([]controlRace, error) {
	rows, err := s.pool.Query(ctx, `select distinct r.event_key, r.round, a.approved_at, coalesce(a.note, '')
		from analysis.driver_ratings_current r left join app.rating_approvals a on a.event_key = r.event_key
		where r.season = $1 and not (r.event_key = any($2)) order by r.round`, season, sealed.Events)
	if err != nil {
		return nil, err
	}
	var keys []controlRace
	for rows.Next() {
		var r controlRace
		if err := rows.Scan(&r.EventKey, &r.Round, &r.ApprovedAt, &r.ApprovalNote); err != nil {
			rows.Close()
			return nil, err
		}
		r.Published = season <= AutoPublishedThrough || r.ApprovedAt != nil
		if public && !r.Published {
			continue
		}
		keys = append(keys, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []controlRace{}
	for _, r := range keys {
		if ev, err := s.history.EventByKey(ctx, r.EventKey); err == nil {
			r.Name, r.Date = ev.Name, ev.Date
		}
		out = append(out, r)
	}
	return out, nil
}

// controlRace is a rated race with its approval state (the public routes use its RatingRace part).
type controlRace struct {
	RatingRace
	ApprovedAt   *time.Time
	ApprovalNote string
	Published    bool
}

func publicRaces(rs []controlRace) []RatingRace {
	out := make([]RatingRace, len(rs))
	for i, r := range rs {
		out[i] = r.RatingRace
	}
	return out
}

// RatingOverride is one value the owner set: a category score (0-100) or the race rating ("overall", 0-10).
type RatingOverride struct {
	Category  string    `json:"category"`
	Score     float64   `json:"score"`
	Note      string    `json:"note"`
	UpdatedAt time.Time `json:"updated_at"`
}

// drive is one driver's rating in one race: computed, then with the overrides applied.
type drive struct {
	RatingRaceDriver
	computedOverall *float64
	computed        map[string]*float64
	overrides       []RatingOverride
}

// loadDrives reads the computed ratings of these races and the owner's overrides, and applies them.
func (s *Store) loadDrives(ctx context.Context, events []string, p *seasonPeople, weights map[string]float64) (map[string][]*drive, error) {
	out := map[string][]*drive{}
	if len(events) == 0 {
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `select r.event_key, r.driver_id, coalesce(r.team_id, ''), r.rated, r.status, r.overall, e.category, e.score, e.basis, e.detail
		from analysis.driver_ratings_current r
		left join analysis.driver_rating_evidence_current e on e.event_key = r.event_key and e.driver_id = r.driver_id
		where r.event_key = any($1) order by r.event_key, r.driver_id`, events)
	if err != nil {
		return nil, err
	}
	by := map[[2]string]*drive{}
	cats := map[[2]string]map[string]RatingCategory{}
	for rows.Next() {
		var ev, d, t, status string
		var rated bool
		var overall, score *float64
		var cat, basis, detail *string
		if err := rows.Scan(&ev, &d, &t, &rated, &status, &overall, &cat, &score, &basis, &detail); err != nil {
			rows.Close()
			return nil, err
		}
		k := [2]string{ev, d}
		if by[k] == nil {
			by[k] = &drive{RatingRaceDriver: RatingRaceDriver{Driver: p.ref(d), Team: TeamRef{ID: t, Name: p.teams[t]}, Rated: rated, Status: status,
				Overall: overall, Categories: []RatingCategory{}}, computedOverall: overall, computed: map[string]*float64{}}
			cats[k] = map[string]RatingCategory{}
			out[ev] = append(out[ev], by[k])
		}
		if cat != nil {
			cats[k][*cat] = RatingCategory{Key: *cat, Score: score, Basis: *basis, Detail: *detail}
			by[k].computed[*cat] = score
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select event_key, driver_id, category, score, note, updated_at from app.rating_overrides
		where event_key = any($1) order by event_key, driver_id, category`, events)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var ev, d string
		var o RatingOverride
		if err := rows.Scan(&ev, &d, &o.Category, &o.Score, &o.Note, &o.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		if x := by[[2]string{ev, d}]; x != nil {
			x.overrides = append(x.overrides, o)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for k, x := range by {
		applyOverrides(x, cats[k], weights)
	}
	return out, nil
}

// applyOverrides: a category override replaces that score (basis "reviewed") and the race rating is recomputed from the
// categories with the output's weights; an "overall" override sets the race rating itself and rates a driver who did not
// finish. Without overrides the computed values stand unchanged.
func applyOverrides(x *drive, cats map[string]RatingCategory, weights map[string]float64) {
	var overall *RatingOverride
	changed := false
	for i, o := range x.overrides {
		if o.Category == "overall" {
			overall = &x.overrides[i]
			continue
		}
		c := cats[o.Category]
		v := o.Score
		c.Key, c.Score, c.Basis, c.Detail = o.Category, &v, reviewedBasis, reviewDetail(o.Note)
		cats[o.Category] = c
		changed = true
	}
	for _, c := range RatingCategories {
		if v, ok := cats[c]; ok {
			v.Weight = weights[c]
			x.Categories = append(x.Categories, v)
		}
	}
	switch {
	case overall != nil:
		v := overall.Score
		x.Overall, x.Rated = &v, true
	case changed && x.Rated:
		sum, w := 0.0, 0.0
		for _, c := range x.Categories {
			if c.Score != nil {
				sum += c.Weight * *c.Score
				w += c.Weight
			}
		}
		if w > 0 {
			v := sum / w / 10
			x.Overall = &v
		}
	}
}

func reviewDetail(note string) string {
	if note == "" {
		return "set in review"
	}
	return "set in review: " + note
}

func (s *Store) RatingsSeason(ctx context.Context, season int) (RatingsSeasonResponse, error) {
	out := RatingsSeasonResponse{Season: season, Races: []RatingRace{}, Drivers: []RatingSeasonDriver{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season, true)
	if err != nil {
		return out, err
	}
	if len(races) == 0 {
		return out, notFound("No Grand Prix of %d is rated yet.", season)
	}
	out.Races, out.AsOf = publicRaces(races), races[len(races)-1].EventKey
	drivers, err := s.seasonRatings(ctx, season, races)
	if err != nil {
		return out, err
	}
	out.Drivers = drivers
	return out, nil
}

// seasonRatings: each driver's mean over his rated races (overrides applied) at full precision; a category's mean over the
// races it was rated in; his team = the one he raced most for (ties: the first by id).
func (s *Store) seasonRatings(ctx context.Context, season int, races []controlRace) ([]RatingSeasonDriver, error) {
	p, err := s.people(ctx, season)
	if err != nil {
		return nil, err
	}
	weights, err := s.ratingWeights(ctx)
	if err != nil {
		return nil, err
	}
	events := make([]string, len(races))
	for i, r := range races {
		events[i] = r.EventKey
	}
	drives, err := s.loadDrives(ctx, events, p, weights)
	if err != nil {
		return nil, err
	}
	type acc struct {
		ref   DriverRef
		teams map[string]int
		n     int
		sum   float64
		cats  map[string][2]float64
	}
	by := map[string]*acc{}
	var order []string
	for _, ev := range events {
		for _, x := range drives[ev] {
			if !x.Rated || x.Overall == nil {
				continue
			}
			a := by[x.Driver.ID]
			if a == nil {
				a = &acc{ref: x.Driver, teams: map[string]int{}, cats: map[string][2]float64{}}
				by[x.Driver.ID] = a
				order = append(order, x.Driver.ID)
			}
			a.n++
			a.sum += *x.Overall
			a.teams[x.Team.ID]++
			for _, c := range x.Categories {
				if c.Score != nil {
					v := a.cats[c.Key]
					a.cats[c.Key] = [2]float64{v[0] + *c.Score, v[1] + 1}
				}
			}
		}
	}
	out := []RatingSeasonDriver{}
	for _, d := range order {
		a := by[d]
		team := ""
		for t, n := range a.teams {
			if team == "" || n > a.teams[team] || n == a.teams[team] && t < team {
				team = t
			}
		}
		mean := func(c string) *float64 {
			v, ok := a.cats[c]
			if !ok || v[1] == 0 {
				return nil
			}
			m := v[0] / v[1]
			return &m
		}
		out = append(out, RatingSeasonDriver{Driver: a.ref, Team: TeamRef{ID: team, Name: p.teams[team]}, Races: a.n,
			Scores: RatingScores{Overall: a.sum / float64(a.n), Qualifying: mean("qualifying"), RacePace: mean("race_pace"), Racecraft: mean("racecraft"),
				Consistency: mean("consistency"), Result: mean("result"), Overtaking: mean("overtaking"), Defending: mean("defending")}})
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		return ratedAhead(&a.Scores.Overall, &b.Scores.Overall, 2, a.Scores.category, b.Scores.category, a.Driver.ID, b.Driver.ID)
	})
	return out, nil
}

func (s *Store) RatingsRace(ctx context.Context, season, round int) (RatingsRaceResponse, error) {
	out := RatingsRaceResponse{Season: season, Races: []RatingRace{}, Drivers: []RatingRaceDriver{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season, true)
	if err != nil {
		return out, err
	}
	out.Races = publicRaces(races)
	race, ok := findRace(races, round)
	if !ok {
		return out, notFound("Round %d of %d is not rated.", round, season)
	}
	out.Race = race.RatingRace
	drives, err := s.raceDrives(ctx, season, race.EventKey)
	if err != nil {
		return out, err
	}
	for _, x := range drives {
		out.Drivers = append(out.Drivers, x.RatingRaceDriver)
	}
	return out, nil
}

func findRace(races []controlRace, round int) (controlRace, bool) {
	for _, r := range races {
		if r.Round == round {
			return r, true
		}
	}
	return controlRace{}, false
}

// raceDrives: one race's drives with overrides applied, rated drives by their rating, then the drivers not rated.
func (s *Store) raceDrives(ctx context.Context, season int, event string) ([]*drive, error) {
	p, err := s.people(ctx, season)
	if err != nil {
		return nil, err
	}
	weights, err := s.ratingWeights(ctx)
	if err != nil {
		return nil, err
	}
	all, err := s.loadDrives(ctx, []string{event}, p, weights)
	if err != nil {
		return nil, err
	}
	ds := all[event]
	val := func(d *drive) *float64 {
		if !d.Rated {
			return nil
		}
		return d.Overall
	}
	sort.SliceStable(ds, func(i, j int) bool {
		a, b := ds[i], ds[j]
		return ratedAhead(val(a), val(b), 1, a.category, b.category, a.Driver.ID, b.Driver.ID)
	})
	return ds, nil
}

// RatingsRoutes: the public ratings (not cached: an override changes them at once) and the control panel's ratings.
func (s *Store) RatingsRoutes(mux *http.ServeMux) {
	reply := func(w http.ResponseWriter, r *http.Request, v any, err error) {
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, v)
	}
	mux.Handle("GET /api/v1/ratings/{season}", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		season, err := strconv.Atoi(r.PathValue("season"))
		if err != nil {
			web.Fail(w, r, notFound("no season %q", r.PathValue("season")))
			return
		}
		out, err := s.RatingsSeason(r.Context(), season)
		reply(w, r, out, err)
	})))
	mux.Handle("GET /api/v1/ratings/{season}/{round}", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		season, err1 := strconv.Atoi(r.PathValue("season"))
		round, err2 := strconv.Atoi(r.PathValue("round"))
		if err1 != nil || err2 != nil {
			web.Fail(w, r, notFound("no race %s/%s", r.PathValue("season"), r.PathValue("round")))
			return
		}
		out, err := s.RatingsRace(r.Context(), season, round)
		reply(w, r, out, err)
	})))
	s.controlRatingsRoutes(mux, reply)
}
