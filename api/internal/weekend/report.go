package weekend

import (
	"context"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/commands"
)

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
	rows, err := s.pool.Query(ctx, `select step, turn, clock, jobs from ops.weekend_steps where event_key = $1 order by clock, started_at`, key)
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
