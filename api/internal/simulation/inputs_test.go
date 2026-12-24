package simulation

import "testing"

func TestCause(t *testing.T) {
	for _, c := range []struct{ group, words, want string }{
		{"broke", "Engine", "mechanical"}, {"crash", "Collision damage", "collision"}, {"crash", "Spun off", "crash alone"},
		{"other", "Puncture", "other"}, {"other", "", "other"},
	} {
		if got := cause(c.group, c.words); got != c.want {
			t.Errorf("%s/%s: %s, want %s", c.group, c.words, got, c.want)
		}
	}
}

func TestTheSameRowsHaveTheSameFingerprint(t *testing.T) {
	a, _ := file("x/1", "2026-19", []Penalty{{Event: "2020-01"}})
	b, _ := file("x/1", "2026-20", []Penalty{{Event: "2020-01"}})
	c, _ := file("x/1", "2026-20", []Penalty{{Event: "2020-02"}})
	if a.Fingerprint != b.Fingerprint || b.Fingerprint == c.Fingerprint {
		t.Error("the fingerprint is that of the rows")
	}
}
