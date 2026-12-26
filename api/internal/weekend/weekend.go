// Package weekend is the timetable of a race weekend: what is fetched, forecast, scored and computed, and when, from the days before
// its first session to ten days after the race. The API starts each step's jobs as its time comes. A replay runs the same timetable
// at its own clock.
package weekend

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/forecast"
	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/jobs"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

const (
	// a session's data is there about this long after its start
	sessionData = 2 * time.Hour
	// a forecast that could not be made yet is tried again after this long
	again = 30 * time.Minute
	// a command that said "later" (a session is late, a source did not answer) is run again after this long, until its step closes
	waitingAgain = 10 * time.Minute
	// the final grid is published an hour before the race
	gridFrom, gridAgain = 55 * time.Minute, 10 * time.Minute
	scoreAfter          = 3*time.Hour + 30*time.Minute
	// the day after the race: the result and the championship table
	resultsAfter = 18 * time.Hour
	// three days after the race, its analysis
	analysisAfter = history.AnalysisAfter
	// corrected results and the settled weather
	finalAfter = 10 * 24 * time.Hour
)

// opened is the step that lets a replay work on a weekend.
const opened = "opened"

// Step is one entry of a weekend's timetable.
type Step struct {
	Name string
	// started from Due on, never from Closes on
	Due, Closes time.Time
	// tried again after this long while its forecasts (Want), its scores or the race's result are not there; 0 = once
	Every  time.Duration
	Want   []forecast.Due
	Score  bool
	Result bool
	Jobs   []jobs.Request
}

func request(command, event string, args ...string) jobs.Request {
	a := map[string]string{"event": event}
	for i := 0; i+1 < len(args); i += 2 {
		a[args[i]] = args[i+1]
	}
	return jobs.Request{Command: command, Args: a, RequestedBy: "weekend"}
}

// Timetable are a weekend's steps in the order of their time; empty when its race or qualifying is not known.
func Timetable(event string, sessions []forecast.Session, replay bool) []Step {
	at := slices.IndexFunc(sessions, func(s forecast.Session) bool { return s.Name == "Race" })
	plan := append(forecast.Plan(sessions, "Q"), forecast.Plan(sessions, "R")...)
	if at < 0 || len(plan) == 0 {
		return nil
	}
	first, race := sessions[0].Start, sessions[at].Start
	capture := []jobs.Request{request("predictor.capture", event)}
	download := request("f1data.race-download", event)
	// a session fetched on its own day has no official classification yet: fetched again
	official := request("f1data.race-download", event, "refresh_results", "yes")
	before := capture
	if replay {
		// a replay starts from an empty folder, and the races before it have no timetable of their own
		before = append([]jobs.Request{download}, capture...)
	}
	after := func(session string) (want []forecast.Due, closes time.Time) {
		for _, d := range plan {
			if d.After == session {
				want = append(want, d)
				if d.Closes.After(closes) {
					closes = d.Closes
				}
			}
		}
		return want, closes
	}
	want, _ := after("")
	out := []Step{
		{Name: "before", Due: first.Add(-72 * time.Hour), Closes: first, Every: 6 * time.Hour, Want: want, Jobs: append(slices.Clone(before), request("predictor.titles", event))},
		{Name: "first day", Due: first.Add(-6 * time.Hour), Closes: first, Jobs: before},
	}
	for _, s := range sessions[:at] {
		if want, closes := after(s.Name); len(want) > 0 {
			out = append(out, Step{Name: "after " + strings.ToLower(s.Name), Due: s.Start.Add(sessionData), Closes: closes, Every: again, Want: want, Jobs: capture})
		}
	}
	grid, _ := after("Race")
	out = append(out,
		Step{Name: "race day", Due: race.Add(-3 * time.Hour), Closes: race, Jobs: capture},
		Step{Name: "final grid", Due: race.Add(-gridFrom), Closes: race, Every: gridAgain, Want: grid, Jobs: capture},
		Step{Name: "score", Due: race.Add(scoreAfter), Closes: race.Add(analysisAfter), Every: 3 * time.Hour, Score: true,
			Jobs: []jobs.Request{request("predictor.score", event)}},
		Step{Name: "results", Due: race.Add(resultsAfter), Closes: race.Add(analysisAfter), Every: 6 * time.Hour, Result: true,
			Jobs: []jobs.Request{request("f1data.race-download", event, "sources", "jolpica", "previous", "no", "analysis", "results")}},
		Step{Name: "analysis", Due: race.Add(analysisAfter), Closes: race.Add(finalAfter), Jobs: []jobs.Request{official, request("predictor.calendar", event)}},
		Step{Name: "final", Due: race.Add(finalAfter), Closes: race.Add(finalAfter + 5*24*time.Hour), Jobs: []jobs.Request{
			official, request("predictor.score", event), request("predictor.calendar", event)}},
	)
	// a capture makes every forecast that is due, so a step ends where the next one that captures begins
	next := time.Time{}
	for i := len(out) - 1; i >= 0; i-- {
		if !slices.ContainsFunc(out[i].Jobs, func(r jobs.Request) bool { return r.Command == "predictor.capture" }) {
			continue
		}
		if !next.IsZero() && next.Before(out[i].Closes) {
			out[i].Closes = next
		}
		next = out[i].Due
	}
	return out
}

// state is what happened to a step so far.
type state struct {
	turns int
	last  time.Time
	jobs  []int64
	// its jobs or what follows them are still going; stuck: a forecast failed for a reason another try does not change
	busy, stuck bool
	done        bool
	// the step's commands that said "later" the last time: they alone run again
	later []string
}

// due is when a step is to be started (again); false when never.
func (s Step) due(st state) (time.Time, bool) {
	at := s.Due
	if st.turns > 0 {
		switch {
		case st.busy || st.stuck:
			return at, false
		case len(st.later) > 0:
			at = st.last.Add(waitingAgain)
		case s.Every == 0 || st.done:
			return at, false
		default:
			at = st.last.Add(s.Every)
		}
	}
	return at, at.Before(s.Closes)
}

type Service struct {
	moving moving
	pool   *pgxpool.Pool
	jobs   *jobs.Service
}

func New(pool *pgxpool.Pool, j *jobs.Service) *Service { return &Service{pool: pool, jobs: j} }

// Job is a job of a step, started by it or following one of its jobs.
type Job struct {
	ID       int64
	Command  string
	Status   string
	Exit     *int
	Error    *string
	Started  *time.Time
	Finished *time.Time
}

// family are the jobs and everything that followed them, in the order they were asked for.
func (s *Service) family(ctx context.Context, ids []int64) ([]Job, error) {
	rows, err := s.pool.Query(ctx, `
		with recursive f as (
			select id from ops.jobs where id = any($1)
			union select j.id from ops.jobs j join f on j.requested_by = 'job:' || f.id)
		select id, command, status, exit_code, error, started_at, finished_at from ops.jobs join f using (id) order by id`, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Job, error) {
		var j Job
		err := r.Scan(&j.ID, &j.Command, &j.Status, &j.Exit, &j.Error, &j.Started, &j.Finished)
		return j, err
	})
}

func (s *Service) state(ctx context.Context, event string, step Step) (state, error) {
	var st state
	err := s.pool.QueryRow(ctx, `select count(*), coalesce(max(clock), 'epoch'),
			coalesce((select jobs from ops.weekend_steps where event_key = $1 and step = $2 order by turn desc limit 1), '{}')
		from ops.weekend_steps where event_key = $1 and step = $2`, event, step.Name).Scan(&st.turns, &st.last, &st.jobs)
	if err != nil || st.turns == 0 {
		return st, err
	}
	all, err := s.family(ctx, st.jobs)
	if err != nil {
		return st, err
	}
	for _, j := range all {
		if j.Status == "queued" || j.Status == "running" {
			st.busy = true
		}
		if strings.HasPrefix(j.Command, "predictor.") && j.Status == "failed" {
			if j.Exit == nil || *j.Exit != commands.TryLater {
				st.stuck = true
			} else if slices.Contains(st.jobs, j.ID) {
				st.later = append(st.later, j.Command)
			}
		}
	}
	switch {
	case step.Score:
		err = s.pool.QueryRow(ctx, `select exists(select from forecast.scores where event_key = $1)`, event).Scan(&st.done)
	case step.Result:
		err = s.pool.QueryRow(ctx, `select exists(select from analysis.event_results_current where event_key = $1 and session = 'race')`, event).Scan(&st.done)
	default:
		st.done = true
		for _, d := range step.Want {
			var there bool
			if err = s.pool.QueryRow(ctx, `select exists(select from forecast.sessions where event_key = $1 and session_type = $2 and route = $3)`,
				event, d.Target, d.Route).Scan(&there); err != nil {
				return st, err
			}
			st.done = st.done && there
		}
	}
	return st, err
}

type event struct {
	key      string
	sessions []forecast.Session
}

// events are the weekends the timetable covers at this time; in a replay only those opened for it.
func (s *Service) events(ctx context.Context, now time.Time) ([]event, error) {
	rows, err := s.pool.Query(ctx, `
		select season || '-' || lpad(round::text, 2, '0'), sessions from ref.calendar_events
		where round is not null and on_schedule and race_date between $1::date - 16 and $1::date + 6 and (not $2 or exists (
			select from ops.weekend_steps w where w.step = $3 and w.event_key = season || '-' || lpad(round::text, 2, '0')))
		order by race_date`, now, clock.Replay(), opened)
	if err != nil {
		return nil, err
	}
	var out []event
	defer rows.Close()
	for rows.Next() {
		var e event
		var body []byte
		if err := rows.Scan(&e.key, &body); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(body, &e.sessions); err != nil {
			return nil, fmt.Errorf("%s: %w", e.key, err)
		}
		if sealed.Runs(e.key) {
			out = append(out, e)
		}
	}
	return out, rows.Err()
}

// Tick starts every step whose time has come and says which.
func (s *Service) Tick(ctx context.Context, now time.Time) ([]string, error) {
	events, err := s.events(ctx, now)
	if err != nil {
		return nil, err
	}
	var started []string
	for _, e := range events {
		for _, step := range Timetable(e.key, e.sessions, clock.Replay()) {
			if now.Before(step.Due) || !now.Before(step.Closes) {
				continue
			}
			st, err := s.state(ctx, e.key, step)
			if err != nil {
				return started, err
			}
			if at, ok := step.due(st); !ok || now.Before(at) {
				continue
			}
			if len(st.later) > 0 {
				step.Jobs = slices.DeleteFunc(step.Jobs, func(r jobs.Request) bool { return !slices.Contains(st.later, r.Command) })
			}
			ok, err := s.start(ctx, e.key, step, st.turns+1, now)
			if err != nil {
				return started, fmt.Errorf("%s %s: %w", e.key, step.Name, err)
			}
			if ok {
				started = append(started, e.key+" "+step.Name)
			}
		}
	}
	return started, nil
}

// start enters the turn first: only one of two programs that see the step due starts it.
func (s *Service) start(ctx context.Context, key string, step Step, turn int, now time.Time) (bool, error) {
	tag, err := s.pool.Exec(ctx, `insert into ops.weekend_steps(event_key, step, turn, clock) values ($1, $2, $3, $4) on conflict do nothing`, key, step.Name, turn, now)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	ids := []int64{}
	for _, r := range step.Jobs {
		job, _, err := s.jobs.Enqueue(ctx, r)
		if err != nil {
			// none started: the step is due again; else those that did start are recorded below
			if len(ids) == 0 {
				_, _ = s.pool.Exec(ctx, `delete from ops.weekend_steps where event_key = $1 and step = $2 and turn = $3`, key, step.Name, turn)
				return false, err
			}
			break
		}
		ids = append(ids, job.ID)
	}
	_, err = s.pool.Exec(ctx, `update ops.weekend_steps set jobs = $4 where event_key = $1 and step = $2 and turn = $3`, key, step.Name, turn, ids)
	return err == nil, err
}

// Keep runs the timetable until ctx ends.
func (s *Service) Keep(ctx context.Context, log func(format string, args ...any)) {
	every := time.Minute
	if clock.Replay() {
		every = 2 * time.Second
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		if clock.Running() {
			if err := clock.Mark(); err != nil {
				log("weekend: %v", err)
			}
		}
		started, err := s.Tick(ctx, clock.Now())
		for _, name := range started {
			log("weekend: %s started", name)
		}
		if err != nil && ctx.Err() == nil {
			log("weekend: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
