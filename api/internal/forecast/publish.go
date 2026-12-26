package forecast

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/clock"
)

func replaying() bool { return clock.Replay() }

// Publish asks the predictor for everything it has published of a weekend and its season, and stores it.
func Publish(ctx context.Context, pool *pgxpool.Pool, python, event string) (string, error) {
	if !eventKeyRe.MatchString(event) {
		return "", fmt.Errorf("%q is not an event like 2027-05", event)
	}
	asks := [][]string{{"publish", event}, {"publish-scores", event}, {"publish-titles", event}, {"publish-head", event[:4]}}
	out, errs := make([][]byte, len(asks)), make([]error, len(asks))
	var all sync.WaitGroup
	for i, ask := range asks {
		all.Go(func() {
			cmd := exec.CommandContext(ctx, python, append([]string{"-m", "predictor", "weekend"}, ask...)...)
			cmd.Env = append(os.Environ(), "PYTHONUTF8=1")
			var trouble bytes.Buffer
			cmd.Stderr = &trouble
			if out[i], errs[i] = cmd.Output(); errs[i] != nil {
				errs[i] = fmt.Errorf("%s: %w: %s", strings.Join(ask, " "), errs[i], bytes.TrimSpace(trouble.Bytes()))
			}
		})
	}
	all.Wait()
	for _, err := range errs {
		if err != nil {
			return "", err
		}
	}
	return Import(ctx, pool, bytes.NewReader(bytes.Join(out, []byte("\n"))))
}
