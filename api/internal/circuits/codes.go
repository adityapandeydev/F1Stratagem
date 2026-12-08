// Package circuits holds the three-letter circuit codes that label rounds on the site
// (SIL, MON, LVG): one per circuit, curated in codes.csv, unique.
package circuits

import (
	_ "embed"
	"strings"
	"unicode"
)

//go:embed codes.csv
var codesCSV string

var codes = parse(codesCSV)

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
	if c, ok := codes[circuitID]; ok {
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
