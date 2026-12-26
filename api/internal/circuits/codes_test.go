package circuits

import "testing"

func TestCodesAreUniqueThreeLetters(t *testing.T) {
	seen := map[string]string{}
	for id, c := range codes() {
		if len(c) != 3 {
			t.Errorf("%s: code %q is not three letters", id, c)
		}
		if other, dup := seen[c]; dup {
			t.Errorf("%s and %s share code %s", id, other, c)
		}
		seen[c] = id
	}
	if len(codes()) < 78 {
		t.Errorf("only %d circuits have codes", len(codes()))
	}
	if Code("silverstone") != "SIL" || Code("vegas") != "LVG" || Code("new_venue") != "NEW" {
		t.Error("lookup or fallback broken")
	}
}
