package simulation

import "testing"

func TestTheSameRowsHaveTheSameFingerprint(t *testing.T) {
	a, _ := file("x/1", "2026-19", []ClimateWeekend{{Circuit: "spa"}})
	b, _ := file("x/1", "2026-20", []ClimateWeekend{{Circuit: "spa"}})
	c, _ := file("x/1", "2026-20", []ClimateWeekend{{Circuit: "monza"}})
	if a.Fingerprint != b.Fingerprint || b.Fingerprint == c.Fingerprint {
		t.Error("the fingerprint is that of the rows")
	}
}
