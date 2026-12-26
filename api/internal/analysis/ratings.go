package analysis

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/circuits"
	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// reviewedBasis marks a category the owner reviewed in the control panel (with the reason).
const reviewedBasis = "reviewed"

// Driver ratings (analysis product ratings.drivers): every Grand Prix from 2018, each drive in six categories against what was to be
// expected of that car from that place, all on one scale (an average drive is worth the same in each), and a race rating out of 10. The
// owner's reviews from the control panel (app.rating_reviews) apply here: a reason, which has its fixed effect, or a custom score.
// The season is worked out again from the category scores of every published race and stored in place of the one before.

const (
	FirstRatingsSeason = 2018
	// PublishAfter: how long after the race day a race is published by itself (autoPublishedThrough).
	PublishAfter = 5 * 24 * time.Hour
)

// autoPublishedThrough: races of the seasons after it are published once the owner approves them, or by themselves PublishAfter
// after the race day. A replay of a weekend of 2026 waits as a weekend of 2027 does.
func autoPublishedThrough() int {
	if clock.Replay() {
		return 2025
	}
	return 2026
}

// Review reasons and what each does to the category. The same reason always has the same effect.
const (
	reasonCar     = "car_failure"       // neutral: the average drive
	reasonOthers  = "stopped_by_others" // neutral
	reasonNothing = "nothing_to_gain"   // neutral
	reasonOwn     = "own_mistake"       // what his own mistake is worth there
	reasonCustom  = "custom"            // a score, with a reason in words
)

// ratingTieOrder (owner 2026-12-10: consistency first): drivers on the same rating as shown (two decimals) are
// ranked by these categories in turn, then by driver id; a category not rated ranks last.
var ratingTieOrder = []string{"consistency", "racecraft", "race_pace", "result", "mistakes", "qualifying"}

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
	case "mistakes":
		return s.Mistakes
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
var RatingCategories = []string{"qualifying", "race_pace", "racecraft", "consistency", "result", "mistakes"}

// RatingRule is a category's fixed figures, as the current output was computed with them.
type RatingRule struct {
	Key    string  `json:"key"`
	Weight float64 `json:"weight"`
	// Neutral: what the category counts as when it says nothing about the driver.
	Neutral float64 `json:"neutral"`
	// OwnMistake: what it counts as when his own mistake is all there is to say of it.
	OwnMistake float64 `json:"own_mistake"`
	// SeasonRaces and Average: a season's score is (n x his mean + season_races x average) / (n + season_races).
	SeasonRaces float64 `json:"season_races"`
	Average     float64 `json:"average"`
}

type ratingRules map[string]RatingRule

func (rs ratingRules) list() []RatingRule {
	out := make([]RatingRule, 0, len(RatingCategories))
	for _, c := range RatingCategories {
		out = append(out, rs[c])
	}
	return out
}

// season is a category's season score from its scores of the season so far (nil: never rated).
func (r RatingRule) season(scores []float64) *float64 {
	if len(scores) == 0 {
		return nil
	}
	sum := 0.0
	for _, v := range scores {
		sum += v
	}
	v := (sum + r.SeasonRaces*r.Average) / (float64(len(scores)) + r.SeasonRaces)
	return &v
}

// ratingRules reads the figures from driver_rating_constants (weight/, neutral/, own_mistake/, season_races/ and average/ per category).
func (s *Store) ratingRules(ctx context.Context) (ratingRules, error) {
	rows, err := s.pool.Query(ctx, `select name, value from analysis.driver_rating_constants_current`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := ratingRules{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		what, c, ok := strings.Cut(k, "/")
		x, err := strconv.ParseFloat(v, 64)
		if !ok || err != nil {
			return nil, fmt.Errorf("rating figure %s: %q is not a number", k, v)
		}
		r := out[c]
		r.Key = c
		switch what {
		case "weight":
			r.Weight = x
		case "neutral":
			r.Neutral = x
		case "own_mistake":
			r.OwnMistake = x
		case "season_races":
			r.SeasonRaces = x
		case "average":
			r.Average = x
		}
		out[c] = r
	}
	return out, rows.Err()
}

// outOfTen: the rating from the weighted mean of the categories (out of 100). Above 9 it nears 10 and never reaches it, so the
// order stays; below it is the mean / 10.
func outOfTen(mean float64) float64 {
	if x := mean / 10; x > 9 {
		return 10 - math.Exp(9-x)
	}
	return mean / 10
}

// fullValue undoes outOfTen: the weighted mean a rating stands for.
func fullValue(rating float64) float64 {
	if rating > 9 {
		return 10 * (9 - math.Log(10-rating))
	}
	return 10 * rating
}

// weighted is the mean of the categories that have a score, their weights scaled to sum to one, and the share of the weight they
// have.
func weighted(rules ratingRules, score func(string) *float64) (mean, known float64, ok bool) {
	for _, c := range RatingCategories {
		if v := score(c); v != nil {
			mean += rules[c].Weight * *v
			known += rules[c].Weight
		}
	}
	if known == 0 {
		return 0, 0, false
	}
	return mean / known, known, true
}

type RatingScores struct {
	// Overall: 0-10, full precision. A category is 0-100 and more where he went beyond what was expected; null: never rated.
	Overall     float64  `json:"overall"`
	Qualifying  *float64 `json:"qualifying"`
	RacePace    *float64 `json:"race_pace"`
	Racecraft   *float64 `json:"racecraft"`
	Consistency *float64 `json:"consistency"`
	Result      *float64 `json:"result"`
	Mistakes    *float64 `json:"mistakes"`
}

type RatingRace struct {
	Round int `json:"round"`
	// the circuit's three letters
	Code     string `json:"circuit_code"`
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
	Rules   []RatingRule         `json:"rules"`
	Drivers []RatingSeasonDriver `json:"drivers"`
}

// RatingCategory is one category of one drive: its score (null: nothing to measure, its weight went to the others), its basis
// (measured; neutral: it says nothing about the driver and counts as the average drive; reviewed: the owner gave a reason; none)
// and what it rests on.
type RatingCategory struct {
	Key    string        `json:"key"`
	Weight float64       `json:"weight"`
	Score  *float64      `json:"score"`
	Basis  string        `json:"basis"`
	Detail string        `json:"detail"`
	Review *RatingReason `json:"review"`
}

// RatingReason: why the owner reviewed a score, and the words shown with it.
type RatingReason struct {
	Reason string `json:"reason"`
	Note   string `json:"note"`
}

// RatingRaceDriver: a rated drive (Status says how his own mistake ended his race; empty: he finished), or (rated false, overall null) a
// driver who did not finish, with why.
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
	Rules   []RatingRule       `json:"rules"`
	Drivers []RatingRaceDriver `json:"drivers"`
}

func ratingsPublished(season int) error {
	if season < FirstRatingsSeason {
		return notFound("Driver ratings are published from the %d season.", FirstRatingsSeason)
	}
	return nil
}

// published: whether the site shows a race: every race through autoPublishedThrough; after it once approved, or by itself
// PublishAfter after the race day.
func published(season int, approved *time.Time, date string, now time.Time) bool {
	if season <= autoPublishedThrough() || approved != nil {
		return true
	}
	day, err := time.Parse("2006-01-02", date)
	return err == nil && !now.Before(day.Add(PublishAfter))
}

// ratedRaces: the season's rated Grands Prix in order, with their names and approval; public = only the races the site
// publishes.
func (s *Store) ratedRaces(ctx context.Context, season int, public bool) ([]controlRace, error) {
	rows, err := s.pool.Query(ctx, `select distinct r.event_key, r.round, a.approved_at, coalesce(a.note, '')
		from analysis.driver_ratings_current r left join app.rating_approvals a on a.event_key = r.event_key
		where r.season = $1 and not (r.event_key = any($2)) order by r.round`, season, sealed.Events())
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
		keys = append(keys, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []controlRace{}
	for _, r := range keys {
		if ev, err := s.history.EventByKey(ctx, r.EventKey); err == nil {
			r.Name, r.Date, r.Code = ev.Name, ev.Date, circuits.Code(ev.CircuitID)
		}
		if r.Published = published(season, r.ApprovedAt, r.Date, clock.Now()); r.Published || !public {
			out = append(out, r)
		}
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

// RatingReview is one thing the owner reviewed: a category with a reason, or with a custom score; "overall" rates the race
// itself, the only way to rate a driver who did not finish.
type RatingReview struct {
	Category  string    `json:"category"`
	Reason    string    `json:"reason"`
	Score     *float64  `json:"score"`
	Note      string    `json:"note"`
	UpdatedAt time.Time `json:"updated_at"`
}

// drive is one driver's rating in one race: computed, then with the reviews applied.
type drive struct {
	RatingRaceDriver
	computedOverall *float64
	computed        map[string]*float64
	reviews         []RatingReview
	// the weighted mean of the categories before it becomes a rating out of 10, and the share of the weight that had a score
	value, known float64
}

// loadDrives reads the computed ratings of these races and the owner's reviews, and applies them.
func (s *Store) loadDrives(ctx context.Context, events []string, people func(event string) *seasonPeople, rules ratingRules) (map[string][]*drive, error) {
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
			p := people(ev)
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
	rows, err = s.pool.Query(ctx, `select event_key, driver_id, category, reason, score, note, updated_at from app.rating_reviews
		where event_key = any($1) order by event_key, driver_id, category`, events)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var ev, d string
		var o RatingReview
		if err := rows.Scan(&ev, &d, &o.Category, &o.Reason, &o.Score, &o.Note, &o.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		if x := by[[2]string{ev, d}]; x != nil {
			x.reviews = append(x.reviews, o)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for k, x := range by {
		applyReviews(x, cats[k], rules)
	}
	return out, nil
}

// applyReviews: a reason gives a category its fixed score (neutral, or what his own mistake is worth), a custom review the score
// the owner set; the race rating then follows from the categories. A custom "overall" counts as that rating in every category,
// so that the season can use it, and rates a driver who did not finish.
func applyReviews(x *drive, cats map[string]RatingCategory, rules ratingRules) {
	var overall *RatingReview
	for i, o := range x.reviews {
		if o.Category == "overall" {
			overall = &x.reviews[i]
			continue
		}
		c, ok := cats[o.Category]
		if !ok {
			continue
		}
		v := rules[o.Category].Neutral
		switch o.Reason {
		case reasonOwn:
			v = rules[o.Category].OwnMistake
		case reasonCustom:
			if o.Score == nil {
				continue
			}
			v = *o.Score
		}
		c.Score, c.Basis, c.Review = &v, reviewedBasis, &RatingReason{Reason: o.Reason, Note: o.Note}
		cats[o.Category] = c
	}
	if overall != nil && overall.Score != nil {
		for _, c := range RatingCategories {
			v := fullValue(*overall.Score)
			cats[c] = RatingCategory{Key: c, Score: &v, Basis: reviewedBasis, Review: &RatingReason{Reason: overall.Reason, Note: overall.Note}}
		}
		x.Rated = true
	}
	for _, c := range RatingCategories {
		if v, ok := cats[c]; ok {
			v.Weight = rules[c].Weight
			x.Categories = append(x.Categories, v)
		}
	}
	if !x.Rated {
		return
	}
	if mean, known, ok := weighted(rules, x.category); ok {
		v := outOfTen(mean)
		x.value, x.known, x.Overall = mean, known, &v
	}
}

func (s *Store) RatingsSeason(ctx context.Context, season int) (RatingsSeasonResponse, error) {
	out := RatingsSeasonResponse{Season: season, Races: []RatingRace{}, Rules: []RatingRule{}, Drivers: []RatingSeasonDriver{}}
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
	rules, err := s.ratingRules(ctx)
	if err != nil {
		return out, err
	}
	out.Rules = rules.list()
	out.Drivers, err = s.seasonRatings(ctx, season, races, rules)
	return out, err
}

func eventKeys(races []controlRace) []string {
	out := make([]string, len(races))
	for i, r := range races {
		out[i] = r.EventKey
	}
	return out
}

// stored answers from app.rating_store, or works the value out and puts it in place of the one before: one value per key, no
// versions. It is worked out again when what it rests on has changed: the rating output, the owner's reviews or the races that
// are published, so a new race and the season it belongs to always change together.
func stored[T any](ctx context.Context, s *Store, key string, events []string, work func() (T, error)) (T, error) {
	var out T
	var basis string
	if err := s.pool.QueryRow(ctx, `select concat_ws('/', (select id from analysis.outputs where kind = 'ratings.drivers' and current),
			(select count(*) || '.' || coalesce(max(updated_at)::text, '') from app.rating_reviews), md5($1))`, strings.Join(events, ",")).Scan(&basis); err != nil {
		return out, err
	}
	var value []byte
	err := s.pool.QueryRow(ctx, `select value from app.rating_store where key = $1 and basis = $2`, key, basis).Scan(&value)
	if err == nil {
		return out, json.Unmarshal(value, &out)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return out, err
	}
	if out, err = work(); err != nil {
		return out, err
	}
	if value, err = json.Marshal(out); err != nil {
		return out, err
	}
	_, err = s.pool.Exec(ctx, `insert into app.rating_store (key, basis, value) values ($1, $2, $3)
		on conflict (key) do update set basis = excluded.basis, value = excluded.value, updated_at = now()`, key, basis, value)
	return out, err
}

// seasonRatings: the season of every driver over these races, worked out from their category scores (reviews applied, before any
// rating out of 10): per category the season rule, then the weights, then once out of 10. His team = the one he raced most for
// (ties: the first by id).
func (s *Store) seasonRatings(ctx context.Context, season int, races []controlRace, rules ratingRules) ([]RatingSeasonDriver, error) {
	events := eventKeys(races)
	return stored(ctx, s, fmt.Sprintf("season/%d", season), events, func() ([]RatingSeasonDriver, error) {
		p, err := s.people(ctx, season)
		if err != nil {
			return nil, err
		}
		drives, err := s.loadDrives(ctx, events, func(string) *seasonPeople { return p }, rules)
		if err != nil {
			return nil, err
		}
		var all []*drive
		for _, ev := range events {
			all = append(all, drives[ev]...)
		}
		return seasonOf(all, p.teams, rules), nil
	})
}

func seasonOf(drives []*drive, teams map[string]string, rules ratingRules) []RatingSeasonDriver {
	type acc struct {
		ref   DriverRef
		teams map[string]int
		n     int
		cats  map[string][]float64
	}
	by := map[string]*acc{}
	var order []string
	for _, x := range drives {
		if !x.Rated || x.Overall == nil {
			continue
		}
		a := by[x.Driver.ID]
		if a == nil {
			a = &acc{ref: x.Driver, teams: map[string]int{}, cats: map[string][]float64{}}
			by[x.Driver.ID] = a
			order = append(order, x.Driver.ID)
		}
		a.n++
		a.teams[x.Team.ID]++
		for _, c := range x.Categories {
			if c.Score != nil {
				a.cats[c.Key] = append(a.cats[c.Key], *c.Score)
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
		of := func(c string) *float64 { return rules[c].season(a.cats[c]) }
		mean, _, _ := weighted(rules, of)
		out = append(out, RatingSeasonDriver{Driver: a.ref, Team: TeamRef{ID: team, Name: teams[team]}, Races: a.n,
			Scores: RatingScores{Overall: outOfTen(mean), Qualifying: of("qualifying"), RacePace: of("race_pace"), Racecraft: of("racecraft"),
				Consistency: of("consistency"), Result: of("result"), Mistakes: of("mistakes")}})
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		return ratedAhead(&a.Scores.Overall, &b.Scores.Overall, 2, a.Scores.category, b.Scores.category, a.Driver.ID, b.Driver.ID)
	})
	return out
}

func (s *Store) RatingsRace(ctx context.Context, season, round int) (RatingsRaceResponse, error) {
	out := RatingsRaceResponse{Season: season, Races: []RatingRace{}, Rules: []RatingRule{}, Drivers: []RatingRaceDriver{}}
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
	rules, err := s.ratingRules(ctx)
	if err != nil {
		return out, err
	}
	out.Rules = rules.list()
	drives, err := s.raceDrives(ctx, season, race.EventKey, rules)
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

// raceDrives: one race's drives with the reviews applied, rated drives by their rating, then the drivers not rated.
func (s *Store) raceDrives(ctx context.Context, season int, event string, rules ratingRules) ([]*drive, error) {
	p, err := s.people(ctx, season)
	if err != nil {
		return nil, err
	}
	all, err := s.loadDrives(ctx, []string{event}, func(string) *seasonPeople { return p }, rules)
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
		return ratedAhead(val(a), val(b), 2, a.category, b.category, a.Driver.ID, b.Driver.ID)
	})
	return ds, nil
}

// RatingsRoutes: the public ratings (not cached: a review changes them at once) and the control panel's ratings.
func (s *Store) RatingsRoutes(mux *http.ServeMux) {
	reply := func(w http.ResponseWriter, r *http.Request, v any, err error) {
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, v)
	}
	mux.Handle("GET /api/v1/ratings/drives", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		out, err := s.BestDrives(r.Context())
		reply(w, r, out, err)
	})))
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
