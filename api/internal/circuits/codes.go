// Package circuits holds the three-letter circuit codes that label rounds on the site
// (SIL, MON, LVG): one per circuit, curated in f1data's circuits/codes.csv, unique.
package circuits

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"

	"github.com/aditya/f1stratagem/api/internal/config"
)

const file = "packages/f1data/src/f1data/config/circuits/codes.csv"

// codes are read once; without the repository's file the API cannot run.
var codes = sync.OnceValue(func() map[string]string {
	root, err := config.RepoRoot()
	if err == nil {
		var body []byte
		if body, err = os.ReadFile(filepath.Join(root, filepath.FromSlash(file))); err == nil {
			return parse(string(body))
		}
	}
	panic("circuit codes: " + err.Error())
})

func parse(s string) map[string]string {
	out := map[string]string{}
	for i, line := range strings.Split(strings.ReplaceAll(s, "\r", ""), "\n") {
		f := strings.Split(line, ",")
		if i == 0 || len(f) != 2 {
			continue
		}
		out[f[0]] = f[1]
	}
	return out
}

// Code is the circuit's code; a circuit without a curated code yet gets the first three
// letters of its id (a new venue reads sensibly until its row is added).
func Code(circuitID string) string {
	if c, ok := codes()[circuitID]; ok {
		return c
	}
	var b strings.Builder
	for _, r := range circuitID {
		if unicode.IsLetter(r) && b.Len() < 3 {
			b.WriteRune(unicode.ToUpper(r))
		}
	}
	return b.String()
}
