package analysis

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Development: how each car's race pace moved through a season, as its gap to the quickest car of each race averaged over
// the first and the last third of the races measured. The range is the 80 % t range of the difference of two averages
// (unequal spread): with six to eight races a third, races drawn again at random give ranges that are too narrow.

const (
	developFrom = 2018
	// developMin: the races of a third a team needs a figure for.
	developMin = 4
	// developPartsFrom: the first season the FIA published what each team brought.
	developPartsFrom = 2024
)

// developViews: what the card can show and the published measurement behind it.
var developViews = []struct{ key, stored string }{{"car", "3 car-only race pace"}, {"team", "1 team race pace"}}

// DevelopmentThird is a team's average gap to the quickest car (% of a lap) over the Races of a third it has a figure for;
// null: none, or in the first and the last third fewer than the response's MinRaces.
type DevelopmentThird struct {
	Gap   *float64 `json:"gap"`
	Races int      `json:"races"`
}

// DevelopmentRace is a team's gap to the quickest car at one race (% of a lap; 0: it was the quickest).
type DevelopmentRace struct {
	Round int     `json:"round"`
	Gap   float64 `json:"gap"`
}

// DevelopmentTeam is one team's season. Change: the last third less the first (minus: closer to the quickest car), with its
// 80 % range; Clear: the range does not reach nought. No change: Reason. Parts: performance parts declared to the FIA over
// the season (null: no documents).
type DevelopmentTeam struct {
	Team   TeamRef           `json:"team"`
	First  DevelopmentThird  `json:"first"`
	Middle DevelopmentThird  `json:"middle"`
	Last   DevelopmentThird  `json:"last"`
	Change *float64          `json:"change"`
	Lo     *float64          `json:"lo"`
	Hi     *float64          `json:"hi"`
	Clear  bool              `json:"clear"`
	Reason string            `json:"reason"`
	Parts  *int              `json:"parts"`
	Races  []DevelopmentRace `json:"races"`
}

// DevelopmentRound is one measured race: the third it falls in (1 to 3) and its quickest car (null: that car's figure is
// not published).
type DevelopmentRound struct {
	EventKey string   `json:"event_key"`
	Round    int      `json:"round"`
	Third    int      `json:"third"`
	Quickest *TeamRef `json:"quickest"`
}

// DevelopmentView is the season in one measure: "car" (the driver taken out) or "team". Teams: the most gained first, then
// those without a change. Gained, Lost: the teams that closed in most and fell back most (null: none did). Clear of Shown:
// the changes whose range is clear of nought. LapS: the season's average lap (s) over the measured races, on which every %
// can be read in seconds; one lap for all of them, so that a long circuit does not count for more.
type DevelopmentView struct {
	View   string             `json:"view"`
	Rounds []DevelopmentRound `json:"rounds"`
	Teams  []DevelopmentTeam  `json:"teams"`
	Gained *string            `json:"gained"`
	Lost   *string            `json:"lost"`
	Clear  int                `json:"clear"`
	Shown  int                `json:"shown"`
	LapS   float64            `json:"lap_s"`
}

// SeasonDevelopmentResponse: who developed their car. PartsReason: why there are no declared parts (empty: there are).
type SeasonDevelopmentResponse struct {
	Season      int               `json:"season"`
	MinRaces    int               `json:"min_races"`
	Views       []DevelopmentView `json:"views"`
	PartsReason string            `json:"parts_reason"`
}

// t80 is the 90th percentile of Student's t for 1, 2, ... degrees of freedom, the half width of an 80 % range.
var t80 = []float64{3.078, 1.886, 1.638, 1.533, 1.476, 1.440, 1.415, 1.397, 1.383, 1.372, 1.363, 1.356, 1.350, 1.345, 1.341,
	1.337, 1.333, 1.330, 1.328, 1.325}

func t80At(df float64) float64 {
	if df <= 1 {
		return t80[0]
	}
	if df >= float64(len(t80)) {
		return 1.2816 + (t80[len(t80)-1]-1.2816)*float64(len(t80))/df
	}
	i := int(df)
	return t80[i-1] + (df-float64(i))*(t80[i]-t80[i-1])
}

// developChange: the average of b less that of a, and the half width of its 80 % range (Welch).
func developChange(a, b []float64) (change, half float64) {
	part := func(v []float64) (m, e float64) {
		m = mean(v)
		for _, x := range v {
			e += (x - m) * (x - m)
		}
		return m, e / float64(len(v)-1) / float64(len(v))
	}
	ma, ea := part(a)
	mb, eb := part(b)
	change = mb - ma
	if ea+eb == 0 {
		return change, 0
	}
	df := (ea + eb) * (ea + eb) / (ea*ea/float64(len(a)-1) + eb*eb/float64(len(b)-1))
	return change, math.Sqrt(ea+eb) * t80At(df)
}

// developThirds: the third each of n races falls in; the first and the last are equally long, the middle takes the rest.
func developThirds(n int) []int {
	out := make([]int, n)
	k := n / 3
	for i := range out {
		switch {
		case i < k:
			out[i] = 1
		case i >= n-k:
			out[i] = 3
		default:
			out[i] = 2
		}
	}
	return out
}

// developTeam works a team's thirds and change out from its races. inThird: the races held in each third.
func developTeam(races []DevelopmentRace, third map[int]int, inThird [4]int, view string) DevelopmentTeam {
	t := DevelopmentTeam{Races: races}
	var g [4][]float64
	for _, r := range races {
		g[third[r.Round]] = append(g[third[r.Round]], r.Gap)
	}
	sum := func(k, least int) DevelopmentThird {
		d := DevelopmentThird{Races: len(g[k])}
		if len(g[k]) >= least {
			d.Gap = ptr(mean(g[k]))
		}
		return d
	}
	t.First, t.Middle, t.Last = sum(1, developMin), sum(2, 1), sum(3, developMin)
	if t.First.Gap != nil && t.Last.Gap != nil {
		c, h := developChange(g[1], g[3])
		t.Change, t.Lo, t.Hi = ptr(c), ptr(c-h), ptr(c+h)
		t.Clear = c-h > 0 || c+h < 0
		return t
	}
	if min(inThird[1], inThird[3]) < developMin {
		t.Reason = fmt.Sprintf("Shown once %d races are measured.", 3*developMin)
		return t
	}
	k, name := 1, "first"
	if t.First.Gap != nil {
		k, name = 3, "last"
	}
	what := "race pace"
	if view == "car" {
		what = "car-only race pace"
	}
	t.Reason = fmt.Sprintf("Its %s is known for %d of the %d races of the %s third; %d are needed.", what, len(g[k]), inThird[k], name, developMin)
	return t
}

// SeasonDevelopment: how each car's gap to the quickest car moved from the first to the last third of a season.
func (s *Store) SeasonDevelopment(ctx context.Context, season int) (SeasonDevelopmentResponse, error) {
	out := SeasonDevelopmentResponse{Season: season, MinRaces: developMin, Views: []DevelopmentView{}}
	if season < developFrom {
		return out, web.Errorf(http.StatusNotFound, "not_found", "race pace is measured from %d", developFrom)
	}
	names, err := s.teamNames(ctx, "", season)
	if err != nil {
		return out, err
	}
	parts, err := s.declaredParts(ctx, season)
	if err != nil {
		return out, err
	}
	if len(parts) == 0 {
		out.PartsReason = "No team has declared its parts yet this season."
		if season < developPartsFrom {
			out.PartsReason = fmt.Sprintf("The FIA publishes what each team brought from %d.", developPartsFrom)
		}
	}
	for _, v := range developViews {
		view, err := s.developView(ctx, season, v.key, v.stored, names, parts)
		if err != nil {
			return out, err
		}
		if len(view.Rounds) > 0 {
			out.Views = append(out.Views, view)
		}
	}
	if len(out.Views) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no races measured for %d yet", season)
	}
	return out, nil
}

// declaredParts: each team's performance parts over the season's FIA documents.
func (s *Store) declaredParts(ctx context.Context, season int) (map[string]int, error) {
	rows, err := s.pool.Query(ctx, `select e.team_id, count(u.*) filter (where u.reason_group = 'performance')::int
		from analysis.car_update_events_current e
		left join analysis.car_updates_current u on u.event_key = e.event_key and u.team_id = e.team_id
		where e.season = $1 and not (e.event_key = any($2)) group by 1`, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

func (s *Store) developView(ctx context.Context, season int, key, stored string, names map[string]string, parts map[string]int) (DevelopmentView, error) {
	view := DevelopmentView{View: key, Rounds: []DevelopmentRound{}, Teams: []DevelopmentTeam{}}
	// every figure behind the current card of each race; one not published only says that the team raced
	rows, err := s.pool.Query(ctx, `
		select e.event_key, e.round, e.team_id, e.gap_pct, e.gap_s, e.published from analysis.cards_current c
		join analysis.measure_events e on e.measure = c.measure and e.event_key = c.event_key and e.output_id = c.output_id
		where c.measure = $1 and e.season = $2 and e.counted and not (e.event_key = any($3))
		order by e.round, e.gap_pct, e.team_id`, stored, season, sealed.Events())
	if err != nil {
		return view, err
	}
	defer rows.Close()
	races := map[string][]DevelopmentRace{}
	laps := map[string]float64{} // each race's lap: what its percentages are of
	for rows.Next() {
		var ev, id string
		var r DevelopmentRace
		var published bool
		var gapS *float64
		if err := rows.Scan(&ev, &r.Round, &id, &r.Gap, &gapS, &published); err != nil {
			return view, err
		}
		if gapS != nil && r.Gap > 0 {
			laps[ev] = *gapS / r.Gap * 100
		}
		if n := len(view.Rounds); n == 0 || view.Rounds[n-1].EventKey != ev {
			view.Rounds = append(view.Rounds, DevelopmentRound{EventKey: ev, Round: r.Round})
		}
		if races[id] == nil {
			races[id] = []DevelopmentRace{}
		}
		if !published {
			continue
		}
		races[id] = append(races[id], r)
		if at := &view.Rounds[len(view.Rounds)-1]; r.Gap == 0 && at.Quickest == nil {
			t := team(names, id)
			at.Quickest = &t
		}
	}
	if err := rows.Err(); err != nil {
		return view, err
	}
	for _, r := range view.Rounds {
		view.LapS += laps[r.EventKey] / float64(len(laps))
	}
	third := map[int]int{}
	var inThird [4]int
	for i, k := range developThirds(len(view.Rounds)) {
		view.Rounds[i].Third = k
		third[view.Rounds[i].Round] = k
		inThird[k]++
	}
	for id, r := range races {
		t := developTeam(r, third, inThird, key)
		t.Team = team(names, id)
		if n, ok := parts[id]; ok {
			t.Parts = &n
		}
		view.Teams = append(view.Teams, t)
	}
	sort.Slice(view.Teams, func(i, j int) bool {
		a, b := view.Teams[i], view.Teams[j]
		if (a.Change == nil) != (b.Change == nil) {
			return a.Change != nil
		}
		if a.Change != nil && *a.Change != *b.Change {
			return *a.Change < *b.Change
		}
		return a.Team.Name < b.Team.Name
	})
	for i := range view.Teams {
		t := &view.Teams[i]
		if t.Change == nil {
			continue
		}
		view.Shown++
		if t.Clear {
			view.Clear++
		}
		if *t.Change < 0 && view.Gained == nil {
			view.Gained = &t.Team.ID
		}
		if *t.Change > 0 {
			view.Lost = &t.Team.ID
		}
	}
	return view, nil
}
