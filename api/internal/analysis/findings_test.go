package analysis

import "testing"

func TestFindingFigures(t *testing.T) {
	var f FindingFigures
	if err := f.read([]byte(`{"passes": null, "gaps": [0.5, 0.4], "left": 0}`)); err != nil {
		t.Fatal(err)
	}
	if len(f.Gaps) != 2 || *f.Left != 0 || f.Passes != nil || f.Cause != nil {
		t.Errorf("%+v", f)
	}
	if err := f.read([]byte(`{"something_new": 1}`)); err == nil {
		t.Error("a figure the API does not know must not be dropped silently")
	}
}
