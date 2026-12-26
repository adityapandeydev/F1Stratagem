package weekend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/commands"
	"github.com/aditya/f1stratagem/api/internal/forecast"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

func (s *Service) timetable(ctx context.Context, key string) ([]Step, error) {
	var body []byte
	err := s.pool.QueryRow(ctx, `select sessions from ref.calendar_events where season || '-' || lpad(round::text, 2, '0') = $1`, key).Scan(&body)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("no weekend %s", key)
	}
	if err != nil {
		return nil, err
	}
	var sessions []forecast.Session
	if err := json.Unmarshal(body, &sessions); err != nil {
		return nil, err
	}
	steps := Timetable(key, sessions, clock.Replay())
	if steps == nil {
		return nil, fmt.Errorf("%s has no timetable", key)
	}
	return steps, nil
}

// next is a weekend's next step and its time.
func (s *Service) next(ctx context.Context, key string, steps []Step, now time.Time) (Step, time.Time, bool, error) {
	var best Step
	var when time.Time
	found := false
	for _, step := range steps {
		if !now.Before(step.Closes) {
			continue
		}
		st, err := s.state(ctx, key, step)
		if err != nil {
			return best, when, false, err
		}
		if at, ok := step.due(st); ok && (!found || at.Before(when)) {
			best, when, found = step, at, true
		}
	}
	return best, when, found, nil
}

// Live is the step name that opens a weekend as soon as the one before it is over and sets the clock going, so its pages show the time
// between the two; the bar on the replay's pages does the rest.
const Live = "live"

// turned is how long after the start of a race the pages turn to the next weekend, and a few minutes.
const turned = 12*time.Hour + 5*time.Minute

// between is when the pages have turned to a weekend: after the race before it, or its first step for a season's first weekend.
func (s *Service) between(ctx context.Context, key string, first time.Time) (time.Time, error) {
	var race *time.Time
	err := s.pool.QueryRow(ctx, `select max((x->>'start_utc')::timestamptz) from ref.calendar_events c, jsonb_array_elements(c.sessions) x
		where c.season || '-' || lpad((c.round + 1)::text, 2, '0') = $1`, key).Scan(&race)
	if err != nil || race == nil || race.Add(turned).After(first) {
		return first, err
	}
	return race.Add(turned), nil
}

// Replay moves the clock of a replay from one step of a weekend to the next, waits for its jobs and prints how long they took. It stops
// after the step `until` ("" = the last), and at the first job that fails; started again it goes on with the next step. The replay's API and runner do the work: they must run.
func (s *Service) Replay(ctx context.Context, w io.Writer, key, until string) error {
	if !clock.Replay() {
		return fmt.Errorf("set %s to the replay's folder", clock.ReplayRoot)
	}
	if !sealed.Runs(key) {
		return fmt.Errorf("%s is sealed: it is opened first (predictor weekend rehearsal-open)", key)
	}
	steps, err := s.timetable(ctx, key)
	if err != nil {
		return err
	}
	if until != "" && until != Live && !slices.ContainsFunc(steps, func(x Step) bool { return x.Name == until }) {
		return fmt.Errorf("no step %q", until)
	}
	begin := steps[0].Due
	if until == Live {
		if begin, err = s.between(ctx, key, begin); err != nil {
			return err
		}
	}
	now, err := clock.Read()
	if err != nil || now.Before(begin) {
		if err := clock.Set(begin); err != nil {
			return err
		}
	}
	if _, err := s.pool.Exec(ctx, `insert into ops.weekend_steps(event_key, step, turn, clock) values ($1, $2, 1, $3) on conflict do nothing`, key, opened, clock.Now()); err != nil {
		return err
	}
	if until == Live {
		return clock.Run()
	}
	return s.advance(ctx, w, key, steps, until, time.Time{})
}

// advance does a weekend's steps in turn, up to and with the step `until` ("" = all) and those due by `target` (zero = all). On the way
// to a target the clock goes on while a step is worked on, as on a real weekend; without one it stands still at each step.
func (s *Service) advance(ctx context.Context, w io.Writer, key string, steps []Step, until string, target time.Time) error {
	if err := clock.Stop(); err != nil {
		return err
	}
	// what an earlier start of this replay left: its jobs are waited for, and a job that failed then does not stop it now
	if err := s.idle(ctx, w, key); err != nil {
		fmt.Fprintf(w, "    %v; going on\n", err)
	}
	for {
		now, err := clock.Read()
		if err != nil {
			return err
		}
		step, at, ok, err := s.next(ctx, key, steps, now)
		if err != nil {
			return err
		}
		if !target.IsZero() && (!ok || at.After(target)) {
			if target.After(now) {
				return clock.Set(target)
			}
			return nil
		}
		if !ok {
			fmt.Fprintln(w, "the weekend is over")
			return nil
		}
		if at.After(now) {
			if err := clock.Set(at); err != nil {
				return err
			}
			now = at.UTC()
		}
		st, err := s.state(ctx, key, step)
		if err != nil {
			return err
		}
		fmt.Fprintf(w, "%s  %s\n", now.Format("Mon 2 Jan 15:04"), step.Name)
		// the API sees the new time and starts the step
		if err := s.wait(ctx, 2*time.Minute, func() (bool, error) {
			x, err := s.state(ctx, key, step)
			return x.turns > st.turns && len(x.jobs) > 0, err
		}); err != nil {
			return fmt.Errorf("%s was not started; does the replay's API run? %w", step.Name, err)
		}
		if !target.IsZero() {
			if err := clock.Run(); err != nil {
				return err
			}
		}
		if err := s.idle(ctx, w, key); err != nil {
			return err
		}
		if step.Name == until {
			if _, at, ok, err := s.next(ctx, key, []Step{step}, now); err != nil || !ok || !at.Before(step.Closes) {
				return err
			}
		}
	}
}

func (s *Service) wait(ctx context.Context, limit time.Duration, ready func() (bool, error)) error {
	until := time.Now().Add(limit)
	for {
		ok, err := ready()
		if err != nil || ok {
			return err
		}
		if limit > 0 && time.Now().After(until) {
			return errors.New("nothing happened")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Second):
		}
	}
}

// idle waits until no job of the weekend is waiting or running and prints each as it ends; an error when one failed.
func (s *Service) idle(ctx context.Context, w io.Writer, key string) error {
	var ids []int64
	if err := s.pool.QueryRow(ctx, `select coalesce(array_agg(j), '{}') from ops.weekend_steps, unnest(jobs) j
		where event_key = $1 and started_at = (select max(started_at) from ops.weekend_steps where event_key = $1)`, key).Scan(&ids); err != nil {
		return err
	}
	printed := map[int64]bool{}
	var failed error
	err := s.wait(ctx, 0, func() (bool, error) {
		all, err := s.family(ctx, ids)
		if err != nil {
			return false, err
		}
		going := false
		for _, j := range all {
			if j.Status == "queued" || j.Status == "running" {
				going = true
				continue
			}
			if printed[j.ID] {
				continue
			}
			printed[j.ID] = true
			fmt.Fprintf(w, "    %-22s %8s  %s\n", j.Command, took(j), outcome(j))
			if j.Status != "succeeded" && (j.Exit == nil || *j.Exit != commands.TryLater) {
				failed = fmt.Errorf("job %d (%s) %s", j.ID, j.Command, outcome(j))
			}
		}
		return !going, nil
	})
	return errors.Join(err, failed)
}

func took(j Job) string {
	if j.Started == nil || j.Finished == nil {
		return "-"
	}
	d := j.Finished.Sub(*j.Started).Round(time.Second)
	return fmt.Sprintf("%d:%02d", int(d.Minutes()), int(d.Seconds())%60)
}

func outcome(j Job) string {
	switch {
	case j.Status == "succeeded":
		return "done"
	case j.Exit != nil && *j.Exit == commands.TryLater:
		return "part of it, the rest later"
	case j.Error != nil:
		return j.Status + ": " + *j.Error
	}
	return j.Status
}

// Report prints a weekend's steps with the time each of their jobs took.
func (s *Service) Report(ctx context.Context, w io.Writer, key string) error {
	rows, err := s.pool.Query(ctx, `select step, turn, clock, jobs from ops.weekend_steps where event_key = $1 and step <> $2 order by clock, started_at`, key, opened)
	if err != nil {
		return err
	}
	type entry struct {
		step  string
		turn  int
		clock time.Time
		jobs  []int64
	}
	steps, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (entry, error) {
		var e entry
		err := r.Scan(&e.step, &e.turn, &e.clock, &e.jobs)
		return e, err
	})
	if err != nil {
		return err
	}
	var whole time.Duration
	for _, e := range steps {
		all, err := s.family(ctx, e.jobs)
		if err != nil {
			return err
		}
		var sum time.Duration
		for _, j := range all {
			if j.Started != nil && j.Finished != nil {
				sum += j.Finished.Sub(*j.Started)
			}
		}
		whole += sum
		again := ""
		if e.turn > 1 {
			again = fmt.Sprintf(" (try %d)", e.turn)
		}
		fmt.Fprintf(w, "%s  %-34s %s\n", e.clock.UTC().Format("Mon 2 Jan 15:04"), e.step+again, sum.Round(time.Second))
		for _, j := range all {
			fmt.Fprintf(w, "%s%-22s %8s  %s\n", strings.Repeat(" ", 6), j.Command, took(j), outcome(j))
		}
	}
	fmt.Fprintf(w, "all together: %s\n", whole.Round(time.Second))
	return nil
}
