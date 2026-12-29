package weekend

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// A result can change weeks after its race. Twice a year every race of the season so far is fetched again: in the middle of the
// summer break and on 31 December. Then everything made from the results is computed again, and the check is recorded.

const (
	Summer  = "summer"
	YearEnd = "year_end"
	// the first season with these checks
	firstChecked = 2027
	// a race's data is there about this long after its start
	raceData = 6 * time.Hour
	// before the race that ends the break, its weekend's own jobs begin
	weekendBegins = 6 * 24 * time.Hour
	// a check of 31 December the computer slept through is made up until the end of January
	yearEndOpen = 31 * 24 * time.Hour
	// a check that failed is tried again after this long
	checkAgain = 12 * time.Hour
	// a sweep this recent is not made again when a later job of its check failed
	sweepFresh = 48 * time.Hour
)

type race struct {
	key   string
	start time.Time
}

// ran are the races whose data is there at this time; races are in the order of their dates.
func ran(races []race, now time.Time) []race {
	n := slices.IndexFunc(races, func(r race) bool { return r.start.Add(raceData).After(now) })
	if n < 0 {
		return races
	}
	return races[:n]
}

// Check is one of a season's two checks of its results.
type Check struct {
	Season int    `json:"season"`
	Kind   string `json:"kind"`
	// it starts by itself from Due on, never from Closes on
	Due    time.Time `json:"due"`
	Closes time.Time `json:"closes"`
	// the last race it covers now; empty when it cannot be made: no race has been run, or for the year-end check not all of them
	Through  string     `json:"through"`
	Recorded *time.Time `json:"recorded_at"`
	// waiting, running, failed or done
	State string `json:"state"`
}

// checksOf are a season's checks. The summer break is the longest gap between two races whose middle is in July or August.
func checksOf(season int, races []race, now time.Time) []Check {
	if len(races) == 0 {
		return nil
	}
	var out []Check
	done := ran(races, now)
	through := ""
	if len(done) > 0 {
		through = done[len(done)-1].key
	}
	var middle, next time.Time
	var longest time.Duration
	for i := 1; i < len(races); i++ {
		a, b := races[i-1].start, races[i].start
		mid := a.Add(b.Sub(a) / 2)
		if m := mid.Month(); (m == time.July || m == time.August) && b.Sub(a) > longest {
			middle, next, longest = mid.Truncate(24*time.Hour), b, b.Sub(a)
		}
	}
	whole := len(done) == len(races)
	if longest > 0 {
		c := Check{Season: season, Kind: Summer, Due: middle, Closes: next.Add(-weekendBegins), Through: through}
		if whole {
			c.Through = ""
		}
		out = append(out, c)
	}
	end := Check{Season: season, Kind: YearEnd, Due: time.Date(season, time.December, 31, 0, 0, 0, 0, time.UTC)}
	end.Closes = end.Due.Add(yearEndOpen)
	if whole {
		end.Through = through
	}
	return append(out, end)
}

func (c Check) step() string { return c.Kind + " check" }

func (s *Service) races(ctx context.Context, season int) ([]race, error) {
	rows, err := s.pool.Query(ctx, `
		select season || '-' || lpad(round::text, 2, '0'),
		       coalesce((select (x->>'start_utc')::timestamptz from jsonb_array_elements(sessions) x where x->>'name' = 'Race'), race_date + interval '1 day')
		from ref.calendar_events where season = $1 and round is not null and on_schedule order by race_date`, season)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (race, error) {
		var x race
		return x, r.Scan(&x.key, &x.start)
	})
}

// turn is how often a check was started, when last, and how its jobs are doing: running, failed, done, or empty when it never was.
func (s *Service) turn(ctx context.Context, c Check) (turns int, last time.Time, doing string, err error) {
	var ids []int64
	err = s.pool.QueryRow(ctx, `select turn, clock, jobs from ops.weekend_steps where event_key = $1 and step = $2 order by turn desc limit 1`,
		fmt.Sprint(c.Season), c.step()).Scan(&turns, &last, &ids)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, last, "", nil
	}
	if err != nil {
		return 0, last, "", err
	}
	var open, going, broken int
	err = s.pool.QueryRow(ctx, `select count(*) filter (where status in ('queued', 'running')), count(*) filter (where status = 'running'),
		count(*) filter (where status in ('failed', 'cancelled')) from ops.jobs where id = any($1)`, ids).Scan(&open, &going, &broken)
	switch {
	case err != nil:
		return 0, last, "", err
	case going > 0 || open > 0 && broken == 0:
		doing = "running"
	case broken > 0 || len(ids) == 0:
		doing = "failed" // what waited for the failed job never starts
	default:
		doing = "done"
	}
	return turns, last, doing, nil
}

// Checks are the checks of a season with their state.
func (s *Service) Checks(ctx context.Context, season int, now time.Time) ([]Check, error) {
	races, err := s.races(ctx, season)
	if err != nil {
		return nil, err
	}
	out := checksOf(season, races, now)
	for i := range out {
		c := &out[i]
		if err := s.pool.QueryRow(ctx, `select max(recorded_at) from analysis.data_sweeps where season = $1 and kind = $2`, c.Season, c.Kind).Scan(&c.Recorded); err != nil {
			return nil, err
		}
		_, last, doing, err := s.turn(ctx, *c)
		if err != nil {
			return nil, err
		}
		switch {
		case doing == "running" || doing == "failed" && (c.Recorded == nil || c.Recorded.Before(last)):
			c.State = doing
		case c.Recorded != nil:
			c.State = "done"
		default:
			c.State = "waiting"
		}
	}
	return out, nil
}

// StartCheck asks for a check's jobs, each after the one before it: the races again, the forecasts of races whose result changed
// scored again, everything made from the results, the races of fan calendars, the record. Nothing waits for the scores: they change
// no figure of the others. It says false when the jobs are going already.
func (s *Service) StartCheck(ctx context.Context, c Check, now time.Time) (bool, error) {
	if c.Through == "" {
		return false, web.Errorf(http.StatusConflict, "too_early", "the %s check of %d has no races to cover yet", map[string]string{Summer: "summer", YearEnd: "year-end"}[c.Kind], c.Season)
	}
	turns, _, doing, err := s.turn(ctx, c)
	if err != nil || doing == "running" {
		return false, err
	}
	season, tag := fmt.Sprint(c.Season), fmt.Sprintf("check:%d-%s", c.Season, c.Kind)
	// only one of two programs that see the check due starts it
	entered, err := s.pool.Exec(ctx, `insert into ops.weekend_steps(event_key, step, turn, clock) values ($1, $2, $3, $4) on conflict do nothing`, season, c.step(), turns+1, now)
	if err != nil || entered.RowsAffected() == 0 {
		return false, err
	}
	// jobs of a failed turn still wait for the job that failed
	rows, err := s.pool.Query(ctx, `select id from ops.jobs where requested_by = $1 and status = 'queued'`, tag)
	if err != nil {
		return false, err
	}
	left, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return false, err
	}
	for _, id := range left {
		if _, err := s.jobs.Cancel(ctx, id); err != nil {
			return false, err
		}
	}
	// the races were fetched a short time ago and only something after them failed
	var swept bool
	if err := s.pool.QueryRow(ctx, `select exists (select 1 from ops.jobs j where j.command = 'f1data.season-sweep' and j.args->>'season' = $1 and j.requested_by = $2
			and j.status = 'succeeded' and j.finished_at > $3 and not exists (
				select 1 from analysis.data_sweeps d where d.season = $4 and d.kind = $5 and d.recorded_at > j.finished_at))`,
		season, tag, now.Add(-sweepFresh), c.Season, c.Kind).Scan(&swept); err != nil {
		return false, err
	}
	steps := []jobs.Request{
		{Command: "f1data.season-sweep", Args: map[string]string{"season": season}},
		{Command: "predictor.score", Args: map[string]string{"event": c.Through}},
		{Command: "analysis.generate"},
		{Command: "predictor.calendar", Args: map[string]string{"event": c.Through}},
		{Command: "analysis.record-check", Args: map[string]string{"season": season, "kind": c.Kind}},
	}
	if swept {
		steps = steps[1:]
	}
	ids, before := []int64{}, []int64{}
	for _, r := range steps {
		r.RequestedBy, r.DependsOn = tag, slices.Clone(before)
		job, _, e := s.jobs.Enqueue(ctx, r)
		if e != nil {
			err = e
			break
		}
		ids = append(ids, job.ID)
		if r.Command != "predictor.score" {
			before = append(before, job.ID)
		}
	}
	if err != nil {
		for _, id := range ids {
			_, _ = s.jobs.Cancel(ctx, id)
		}
	}
	_, e := s.pool.Exec(ctx, `update ops.weekend_steps set jobs = $4 where event_key = $1 and step = $2 and turn = $3`, season, c.step(), turns+1, ids)
	return err == nil && e == nil, errors.Join(err, e)
}

// tickChecks starts every check whose time has come and says which.
func (s *Service) tickChecks(ctx context.Context, now time.Time) ([]string, error) {
	var started []string
	for season := max(now.Year()-1, firstChecked); season <= now.Year(); season++ {
		checks, err := s.Checks(ctx, season, now)
		if err != nil {
			return started, err
		}
		for _, c := range checks {
			if now.Before(c.Due) || !now.Before(c.Closes) || c.Through == "" || c.State == "running" || c.State == "done" {
				continue
			}
			if _, last, _, err := s.turn(ctx, c); err != nil {
				return started, err
			} else if now.Before(last.Add(checkAgain)) {
				continue
			}
			ok, err := s.StartCheck(ctx, c, now)
			if err != nil {
				return started, fmt.Errorf("%d %s: %w", c.Season, c.step(), err)
			}
			if ok {
				started = append(started, fmt.Sprintf("%d %s", c.Season, c.step()))
			}
		}
	}
	return started, nil
}

// finished is the last season whose every race has been run; 0 when there is none.
func (s *Service) finished(ctx context.Context, now time.Time) (int, error) {
	for season := now.Year(); season >= now.Year()-1; season-- {
		races, err := s.races(ctx, season)
		if err != nil {
			return 0, err
		}
		if len(races) > 0 && len(ran(races, now)) == len(races) {
			return season, nil
		}
	}
	return 0, nil
}

// Routes are the owner's: the checks of the seasons with their state, and starting one now.
func (s *Service) Routes(mux *http.ServeMux, automatic bool) {
	read := func(ctx context.Context, now time.Time) ([]Check, error) {
		all := []Check{}
		for season := max(now.Year()-1, firstChecked); season <= max(now.Year(), firstChecked); season++ {
			checks, err := s.Checks(ctx, season, now)
			if err != nil {
				return nil, err
			}
			all = append(all, checks...)
		}
		return all, nil
	}
	answer := func(w http.ResponseWriter, r *http.Request, now time.Time) {
		checks, err := read(r.Context(), now)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		season, err := s.finished(r.Context(), now)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, map[string]any{"checks": checks, "automatic": automatic, "finished_season": season})
	}
	mux.Handle("GET /api/v1/admin/season-checks", web.NoStore(auth.RequireAdmin(func(w http.ResponseWriter, r *http.Request) { answer(w, r, time.Now().UTC()) })))
	mux.Handle("POST /api/v1/admin/season-checks", web.NoStore(auth.RequireAdmin(func(w http.ResponseWriter, r *http.Request) {
		var ask struct {
			Season int    `json:"season"`
			Kind   string `json:"kind"`
		}
		if err := web.Decode(w, r, &ask); err != nil {
			web.Fail(w, r, err)
			return
		}
		now := time.Now().UTC()
		checks, err := read(r.Context(), now)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		i := slices.IndexFunc(checks, func(c Check) bool { return c.Season == ask.Season && c.Kind == ask.Kind })
		if i < 0 {
			web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "unknown_check", "no such check"))
			return
		}
		if _, err := s.StartCheck(r.Context(), checks[i], now); err != nil {
			web.Fail(w, r, err)
			return
		}
		answer(w, r, now)
	})))
}
