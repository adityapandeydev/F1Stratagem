package analysis

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// The control panel's ratings (admin only): every rated race of a season with its approval and what is left to review, each drive
// computed and as shown (the owner's reviews applied), and the routes that set or clear a review and approve a race.

type ControlRatingsSeasons struct {
	Seasons              []int `json:"seasons"`
	AutoPublishedThrough int   `json:"auto_published_through"`
}

type ControlRaceRow struct {
	RatingRace
	// Published: the site shows this race (every race through auto_published_through; after it once approved, or by itself five
	// days after the race).
	Published    bool       `json:"published"`
	ApprovedAt   *time.Time `json:"approved_at"`
	ApprovalNote string     `json:"approval_note"`
	Rated        int        `json:"rated"`
	NotRated     int        `json:"not_rated"`
	Reviews      int        `json:"reviews"`
	// ToReview: scores only the owner can explain (no qualifying time) without a reason yet.
	ToReview int `json:"to_review"`
}

type ControlRatingsSeason struct {
	Season int              `json:"season"`
	Races  []ControlRaceRow `json:"races"`
	// Standings: the season as the site shows it (published races, reviews applied).
	Standings []RatingSeasonDriver `json:"standings"`
}

// ControlComputed: what the rating job computed for this drive, before any review.
type ControlComputed struct {
	Overall    *float64            `json:"overall"`
	Categories map[string]*float64 `json:"categories"`
}

type ControlDrive struct {
	RatingRaceDriver
	Computed ControlComputed `json:"computed"`
	Reviews  []RatingReview  `json:"reviews"`
}

type ControlRatingsRace struct {
	Season  int            `json:"season"`
	Race    ControlRaceRow `json:"race"`
	Rules   []RatingRule   `json:"rules"`
	Drivers []ControlDrive `json:"drivers"`
}

func (s *Store) controlSeasons(ctx context.Context) (ControlRatingsSeasons, error) {
	out := ControlRatingsSeasons{Seasons: []int{}, AutoPublishedThrough: AutoPublishedThrough}
	rows, err := s.pool.Query(ctx, `select distinct season from analysis.driver_ratings_current where season >= $1 order by 1 desc`, FirstRatingsSeason)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var y int
		if err := rows.Scan(&y); err != nil {
			return out, err
		}
		out.Seasons = append(out.Seasons, y)
	}
	return out, rows.Err()
}

// noTime is the rating job's account of a qualifying without a time and without a known reason.
const noTime = "no time set"

func (s *Store) controlRows(ctx context.Context, season int, races []controlRace) ([]ControlRaceRow, error) {
	out := []ControlRaceRow{}
	counts := map[string][4]int{}
	rows, err := s.pool.Query(ctx, `select r.event_key, count(*) filter (where r.rated), count(*) filter (where not r.rated),
			(select count(*) from app.rating_reviews o where o.event_key = r.event_key),
			(select count(*) from analysis.driver_rating_evidence_current e where e.event_key = r.event_key and e.category = 'qualifying' and e.detail = $2
				and not exists (select 1 from app.rating_reviews o where o.event_key = e.event_key and o.driver_id = e.driver_id and o.category = 'qualifying'))
		from analysis.driver_ratings_current r where r.season = $1 group by r.event_key`, season, noTime)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var ev string
		var a, b, c, d int
		if err := rows.Scan(&ev, &a, &b, &c, &d); err != nil {
			rows.Close()
			return nil, err
		}
		counts[ev] = [4]int{a, b, c, d}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, r := range races {
		c := counts[r.EventKey]
		out = append(out, ControlRaceRow{RatingRace: r.RatingRace, Published: r.Published, ApprovedAt: r.ApprovedAt, ApprovalNote: r.ApprovalNote,
			Rated: c[0], NotRated: c[1], Reviews: c[2], ToReview: c[3]})
	}
	return out, nil
}

func (s *Store) ControlSeason(ctx context.Context, season int) (ControlRatingsSeason, error) {
	out := ControlRatingsSeason{Season: season, Races: []ControlRaceRow{}, Standings: []RatingSeasonDriver{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season, false)
	if err != nil {
		return out, err
	}
	if out.Races, err = s.controlRows(ctx, season, races); err != nil {
		return out, err
	}
	var published []controlRace
	for _, r := range races {
		if r.Published {
			published = append(published, r)
		}
	}
	if len(published) > 0 {
		rules, err := s.ratingRules(ctx)
		if err != nil {
			return out, err
		}
		if out.Standings, err = s.seasonRatings(ctx, season, published, rules); err != nil {
			return out, err
		}
	}
	return out, nil
}

func (s *Store) ControlRace(ctx context.Context, season, round int) (ControlRatingsRace, error) {
	out := ControlRatingsRace{Season: season, Rules: []RatingRule{}, Drivers: []ControlDrive{}}
	if err := ratingsPublished(season); err != nil {
		return out, err
	}
	races, err := s.ratedRaces(ctx, season, false)
	if err != nil {
		return out, err
	}
	race, ok := findRace(races, round)
	if !ok {
		return out, notFound("Round %d of %d is not rated.", round, season)
	}
	rows, err := s.controlRows(ctx, season, []controlRace{race})
	if err != nil {
		return out, err
	}
	out.Race = rows[0]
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
		ov := x.reviews
		if ov == nil {
			ov = []RatingReview{}
		}
		out.Drivers = append(out.Drivers, ControlDrive{RatingRaceDriver: x.RatingRaceDriver, Computed: ControlComputed{Overall: x.computedOverall, Categories: x.computed},
			Reviews: ov})
	}
	return out, nil
}

// customNoteMin: a custom score needs its reason in words.
const customNoteMin = 20

// checkReview: a reason gives a category its fixed score; his own mistake counts as last place and exists for qualifying only (in
// the race a mistake already costs him the places and the laps); only a custom review has a score, and it must say why.
func checkReview(v RatingReview) error {
	bad := func(code, format string, a ...any) error {
		return web.Errorf(http.StatusBadRequest, code, format, a...)
	}
	valid := v.Category == "overall"
	for _, c := range RatingCategories {
		valid = valid || c == v.Category
	}
	if !valid {
		return bad("bad_category", "no rating category %q", v.Category)
	}
	if len(v.Note) > 500 {
		return bad("bad_note", "the note is longer than 500 characters")
	}
	if v.Reason != reasonCustom {
		switch {
		case v.Reason != reasonCar && v.Reason != reasonOthers && v.Reason != reasonNothing && v.Reason != reasonOwn:
			return bad("bad_reason", "no review reason %q", v.Reason)
		case v.Category == "overall":
			return bad("bad_reason", "a race rating takes a custom review only")
		case v.Reason == reasonOwn && v.Category != "qualifying":
			return bad("bad_reason", "a mistake in the race already counts in its result: only qualifying takes this reason")
		case v.Score != nil:
			return bad("bad_score", "a reason has its fixed score")
		}
		return nil
	}
	if len(strings.TrimSpace(v.Note)) < customNoteMin {
		return bad("bad_note", "a custom score needs its reason in words (at least %d characters)", customNoteMin)
	}
	most := 150.0
	if v.Category == "overall" {
		most = 9.9
	}
	if v.Score == nil || *v.Score < 0 || *v.Score > most {
		return bad("bad_score", "%s takes a score from 0 to %g", v.Category, most)
	}
	return nil
}

// SetReview sets a review of one category of a drive in a rated race, or clears it (reason empty).
func (s *Store) SetReview(ctx context.Context, season, round int, driver string, v RatingReview) error {
	if err := ratingsPublished(season); err != nil {
		return err
	}
	if v.Reason != "" {
		if err := checkReview(v); err != nil {
			return err
		}
	}
	races, err := s.ratedRaces(ctx, season, false)
	if err != nil {
		return err
	}
	race, ok := findRace(races, round)
	if !ok {
		return notFound("Round %d of %d is not rated.", round, season)
	}
	var n int
	if err := s.pool.QueryRow(ctx, `select count(*) from analysis.driver_ratings_current where event_key = $1 and driver_id = $2`,
		race.EventKey, driver).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return notFound("%s did not start round %d of %d", driver, round, season)
	}
	if v.Reason == "" {
		_, err = s.pool.Exec(ctx, `delete from app.rating_reviews where event_key = $1 and driver_id = $2 and category = $3`, race.EventKey, driver, v.Category)
		return err
	}
	_, err = s.pool.Exec(ctx, `insert into app.rating_reviews (event_key, driver_id, category, reason, score, note) values ($1, $2, $3, $4, $5, $6)
		on conflict (event_key, driver_id, category) do update set reason = excluded.reason, score = excluded.score, note = excluded.note, updated_at = now()`,
		race.EventKey, driver, v.Category, v.Reason, v.Score, strings.TrimSpace(v.Note))
	return err
}

// SetApproval approves a race's ratings (from 2027 the site then publishes them at once) or withdraws the approval.
func (s *Store) SetApproval(ctx context.Context, season, round int, approve bool, note string) error {
	if err := ratingsPublished(season); err != nil {
		return err
	}
	races, err := s.ratedRaces(ctx, season, false)
	if err != nil {
		return err
	}
	race, ok := findRace(races, round)
	if !ok {
		return notFound("Round %d of %d is not rated.", round, season)
	}
	if !approve {
		_, err = s.pool.Exec(ctx, `delete from app.rating_approvals where event_key = $1`, race.EventKey)
		return err
	}
	_, err = s.pool.Exec(ctx, `insert into app.rating_approvals (event_key, note) values ($1, $2)
		on conflict (event_key) do update set approved_at = now(), note = excluded.note`, race.EventKey, note)
	return err
}

func (s *Store) controlRatingsRoutes(mux *http.ServeMux, reply func(http.ResponseWriter, *http.Request, any, error)) {
	admin := func(pattern string, h http.HandlerFunc) { mux.Handle(pattern, web.NoStore(auth.RequireAdmin(h))) }
	ints := func(r *http.Request, names ...string) ([]int, error) {
		out := make([]int, len(names))
		for i, n := range names {
			v, err := strconv.Atoi(r.PathValue(n))
			if err != nil {
				return nil, notFound("no %s %q", n, r.PathValue(n))
			}
			out[i] = v
		}
		return out, nil
	}
	admin("GET /api/v1/control/ratings", func(w http.ResponseWriter, r *http.Request) {
		out, err := s.controlSeasons(r.Context())
		reply(w, r, out, err)
	})
	admin("GET /api/v1/control/ratings/{season}", func(w http.ResponseWriter, r *http.Request) {
		v, err := ints(r, "season")
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := s.ControlSeason(r.Context(), v[0])
		reply(w, r, out, err)
	})
	admin("GET /api/v1/control/ratings/{season}/{round}", func(w http.ResponseWriter, r *http.Request) {
		v, err := ints(r, "season", "round")
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := s.ControlRace(r.Context(), v[0], v[1])
		reply(w, r, out, err)
	})
	admin("PUT /api/v1/control/ratings/{season}/{round}/{driver}", func(w http.ResponseWriter, r *http.Request) {
		v, err := ints(r, "season", "round")
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		var body struct {
			Category string   `json:"category"`
			Reason   string   `json:"reason"`
			Score    *float64 `json:"score"`
			Note     string   `json:"note"`
		}
		if err := web.DecodeLimit(w, r, &body, 8<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		if err := s.SetReview(r.Context(), v[0], v[1], r.PathValue("driver"), RatingReview{Category: body.Category, Reason: body.Reason, Score: body.Score, Note: body.Note}); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := s.ControlRace(r.Context(), v[0], v[1])
		reply(w, r, out, err)
	})
	approval := func(approve bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			v, err := ints(r, "season", "round")
			if err != nil {
				web.Fail(w, r, err)
				return
			}
			var body struct {
				Note string `json:"note"`
			}
			if approve && r.ContentLength > 0 {
				if err := web.DecodeLimit(w, r, &body, 4<<10); err != nil {
					web.Fail(w, r, err)
					return
				}
			}
			if err := s.SetApproval(r.Context(), v[0], v[1], approve, body.Note); err != nil {
				web.Fail(w, r, err)
				return
			}
			out, err := s.ControlRace(r.Context(), v[0], v[1])
			reply(w, r, out, err)
		}
	}
	admin("POST /api/v1/control/ratings/{season}/{round}/approval", approval(true))
	admin("DELETE /api/v1/control/ratings/{season}/{round}/approval", approval(false))
}
