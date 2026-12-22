package analysis

import (
	"context"
	"math/rand"
	"sort"
)

// The best drives of every season: the same race ratings as everywhere, ranked before they become a rating out of 10. Only drives
// with three quarters of the weight measured count: a race that was hardly run says too little.
const (
	bestDrives   = 10
	driveMinimum = 0.75
	// how sure the first place is: the weights moved at random by up to a quarter, this many times, always the same draws
	driveTrials = 2000
	driveShift  = 0.25
	driveClear  = 80.0
)

type RatingDrive struct {
	Race       RatingRace       `json:"race"`
	Driver     DriverRef        `json:"driver"`
	Team       TeamRef          `json:"team"`
	Overall    float64          `json:"overall"`
	Categories []RatingCategory `json:"categories"`
	Facts      RatingDriveFacts `json:"facts"`
}

// RatingDriveFacts: what happened, beside the scores (grid null: from the pit lane).
type RatingDriveFacts struct {
	Wet            bool     `json:"wet"`
	Grid           *int     `json:"grid"`
	Finish         int      `json:"finish"`
	ExpectedFinish float64  `json:"expected_finish"`
	PacePct        *float64 `json:"pace_pct"`
	Passes         int      `json:"passes"`
	PassesLikely   float64  `json:"passes_likely"`
	Lost           int      `json:"lost"`
	LostLikely     float64  `json:"lost_likely"`
	PressedLaps    int      `json:"pressed_laps"`
}

type RatingDriveSeason struct {
	Season int `json:"season"`
	// Running: races of the season are still to come, so the first place can change.
	Running bool `json:"running"`
	Races   int  `json:"races"`
	Rated   int  `json:"rated"`
	// Share: in how many of 100 trials with other weights the first drive stays first; Clear from 80.
	Share  float64       `json:"share"`
	Clear  bool          `json:"clear"`
	Drives []RatingDrive `json:"drives"`
}

type RatingDrivesResponse struct {
	Rules   []RatingRule        `json:"rules"`
	Seasons []RatingDriveSeason `json:"seasons"`
}

// BestDrives: the ten best drives of every season since FirstRatingsSeason, the newest season first.
func (s *Store) BestDrives(ctx context.Context) (RatingDrivesResponse, error) {
	out := RatingDrivesResponse{Rules: []RatingRule{}, Seasons: []RatingDriveSeason{}}
	rules, err := s.ratingRules(ctx)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select distinct season from analysis.driver_ratings_current where season >= $1 order by 1 desc`, FirstRatingsSeason)
	if err != nil {
		return out, err
	}
	var seasons []int
	for rows.Next() {
		var y int
		if err := rows.Scan(&y); err != nil {
			rows.Close()
			return out, err
		}
		seasons = append(seasons, y)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	races := map[int][]controlRace{}
	var events []string
	for _, y := range seasons {
		if races[y], err = s.ratedRaces(ctx, y, true); err != nil {
			return out, err
		}
		events = append(events, eventKeys(races[y])...)
	}
	return stored(ctx, s, "drives", events, func() (RatingDrivesResponse, error) {
		out.Rules = rules.list()
		for _, y := range seasons {
			if len(races[y]) == 0 {
				continue
			}
			x, err := s.driveSeason(ctx, y, races[y], rules)
			if err != nil {
				return out, err
			}
			out.Seasons = append(out.Seasons, x)
		}
		return out, nil
	})
}

func (s *Store) driveSeason(ctx context.Context, season int, races []controlRace, rules ratingRules) (RatingDriveSeason, error) {
	out := RatingDriveSeason{Season: season, Races: len(races), Drives: []RatingDrive{}}
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	// the season runs on while the calendar has a later race than the last one rated
	if err := s.pool.QueryRow(ctx, `select exists (select 1 from ref.calendar_events where season = $1 and round > $2)`, season, races[len(races)-1].Round).Scan(&out.Running); err != nil {
		return out, err
	}
	all, err := s.loadDrives(ctx, eventKeys(races), func(string) *seasonPeople { return p }, rules)
	if err != nil {
		return out, err
	}
	of := map[*drive]RatingRace{}
	var list []*drive
	for _, r := range races {
		for _, d := range all[r.EventKey] {
			if d.Rated && d.Overall != nil {
				out.Rated++
				if d.known >= driveMinimum-1e-9 && d.Status == "" { // he finished
					list = append(list, d)
					of[d] = r.RatingRace
				}
			}
		}
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].value > list[j].value })
	if len(list) == 0 {
		return out, nil
	}
	out.Share = firstShare(list, rules)
	out.Clear = out.Share >= driveClear
	if len(list) > bestDrives {
		list = list[:bestDrives]
	}
	facts, err := s.driveFacts(ctx, eventKeys(races))
	if err != nil {
		return out, err
	}
	for _, d := range list {
		out.Drives = append(out.Drives, RatingDrive{Race: of[d], Driver: d.Driver, Team: d.Team, Overall: *d.Overall, Categories: d.Categories,
			Facts: facts[[2]string{of[d].EventKey, d.Driver.ID}]})
	}
	return out, nil
}

// firstShare: in how many of 100 trials the first drive of the list stays first when every weight moves at random.
func firstShare(list []*drive, rules ratingRules) float64 {
	rng := rand.New(rand.NewSource(1))
	scores := make([][]*float64, len(list))
	for i, d := range list {
		for _, c := range RatingCategories {
			scores[i] = append(scores[i], d.category(c))
		}
	}
	w := make([]float64, len(RatingCategories))
	first := 0
	for range driveTrials {
		for k, c := range RatingCategories {
			w[k] = rules[c].Weight * (1 - driveShift + 2*driveShift*rng.Float64())
		}
		best, at := 0.0, -1
		for i := range scores {
			sum, known := 0.0, 0.0
			for k, v := range scores[i] {
				if v != nil {
					sum += w[k] * *v
					known += w[k]
				}
			}
			if v := sum / known; at < 0 || v > best {
				best, at = v, i
			}
		}
		if at == 0 {
			first++
		}
	}
	return 100 * float64(first) / driveTrials
}

func (s *Store) driveFacts(ctx context.Context, events []string) (map[[2]string]RatingDriveFacts, error) {
	rows, err := s.pool.Query(ctx, `select event_key, driver_id, wet, grid, finish, expected_finish, pace_pct, passes, passes_likely, lost, lost_likely, pressed_laps
		from analysis.driver_rating_facts_current where event_key = any($1) and finish is not null`, events)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[[2]string]RatingDriveFacts{}
	for rows.Next() {
		var ev, d string
		var f RatingDriveFacts
		if err := rows.Scan(&ev, &d, &f.Wet, &f.Grid, &f.Finish, &f.ExpectedFinish, &f.PacePct, &f.Passes, &f.PassesLikely, &f.Lost, &f.LostLikely, &f.PressedLaps); err != nil {
			return nil, err
		}
		out[[2]string{ev, d}] = f
	}
	return out, rows.Err()
}
