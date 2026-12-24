package analysis

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// SkillsBefore is the full-data fit as known before one weekend (`analysis skills-before`): for simulating a real change of seats
// without knowing what came after it.
type SkillsBefore struct {
	Event   string `json:"before_event"`
	Season  int    `json:"season"`
	Spreads struct {
		C    float64 `json:"c"`
		Tau  float64 `json:"tau"`
		QDry float64 `json:"tau_q_dry"`
		QWet float64 `json:"tau_q_wet"`
	} `json:"spreads"`
	Fits map[string]struct {
		Params    []SwapP              `json:"params"`
		Cov       [][]float64          `json:"cov"`
		Teammates [][3]json.RawMessage `json:"teammates"`
	} `json:"fits"`
}

// ReadSkillsBefore reads the file.
func ReadSkillsBefore(path string) (*SkillsBefore, error) {
	body, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var b SkillsBefore
	if err := json.Unmarshal(body, &b); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if b.Event == "" || len(b.Fits["race"].Params) == 0 || len(b.Fits["qualifying"].Params) == 0 {
		return nil, fmt.Errorf("%s: not a file of driver skills", path)
	}
	if sealed.Is(b.Event) {
		return nil, fmt.Errorf("%s is sealed", b.Event)
	}
	return &b, nil
}

// fit gives the file the form of the stored fit, whole: nothing is left to be read from the database.
func (b *SkillsBefore) fit() (*fullFit, []teammates, error) {
	f := &fullFit{asOf: fmt.Sprintf("before %s", b.Event), skill: map[string]map[dseason]fullParam{}, wet: map[string]map[string]fullParam{}, cov: map[string]map[int][]float64{}}
	for kind, k := range b.Fits {
		f.skill[kind], f.wet[kind], f.cov[kind] = map[dseason]fullParam{}, map[string]fullParam{}, map[int][]float64{}
		for i, p := range k.Params {
			q := fullParam{idx: p.Idx, mean: p.Mean, sd: p.SD, n: p.N}
			if p.Season == nil {
				f.wet[kind][p.Driver] = q
			} else {
				f.skill[kind][dseason{p.Driver, *p.Season}] = q
			}
			f.cov[kind][p.Idx] = k.Cov[i]
		}
	}
	pairs := []teammates{}
	for _, t := range b.Fits["race"].Teammates {
		var y int
		var a, c string
		for i, to := range []any{&y, &a, &c} {
			if err := json.Unmarshal(t[i], to); err != nil {
				return nil, nil, err
			}
		}
		pairs = append(pairs, teammates{dseason{a, y}, dseason{c, y}})
	}
	return f, pairs, nil
}

// withoutMoved leaves out, from that round on, the measured laps of every driver who is in another car than before it. The car they
// moved to is then measured by the driver who stayed: with their own laps in it, the simulation would know its own answer.
func withoutMoved(measured map[seatKey][]pacePoint, st map[seatKey][]int, from int) map[seatKey][]pacePoint {
	last := map[string]string{}
	at := map[string]int{}
	for k, rounds := range st {
		for _, r := range rounds {
			if r < from && r > at[k.driver] {
				at[k.driver], last[k.driver] = r, k.team
			}
		}
	}
	out := map[seatKey][]pacePoint{}
	for k, pts := range measured {
		if team, raced := last[k.driver]; raced && team != k.team {
			pts = slices.DeleteFunc(slices.Clone(pts), func(p pacePoint) bool { return p.round >= from })
		}
		if len(pts) > 0 {
			out[k] = pts
		}
	}
	return out
}
