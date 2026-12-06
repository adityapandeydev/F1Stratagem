package analysis

import (
	"reflect"
	"testing"
)

func TestSplitFlags(t *testing.T) {
	cases := map[string][]string{
		"": {},
		"; before 2006: different qualifying format": {"before 2006: different qualifying format"},
		"projected lap; segment calibration still building (Q1-Q2: 1 earlier sessions; Q2-Q3: 1 earlier sessions); uncertain": {
			"projected lap", "segment calibration still building (Q1-Q2: 1 earlier sessions; Q2-Q3: 1 earlier sessions)", "uncertain"},
	}
	for in, want := range cases {
		if got := splitFlags(in); !reflect.DeepEqual(got, want) {
			t.Errorf("%q: got %q want %q", in, got, want)
		}
	}
}

func TestReasonText(t *testing.T) {
	texts := map[string]string{
		"not_strongly_linked":          "Not shown.",
		"not_strongly_linked.skill_sd": "{driver}'s level is too uncertain ({value} %, the limit is {limit} %).",
		"single_input":                 "Only its {input} could be measured.",
		"single_input.wet":             "Race only. Wet qualifying is shown separately.",
		"other":                        "This could not be measured.",
	}
	names := map[string]string{"lawson": "Liam Lawson"}
	check := func(code, detail, want string) {
		t.Helper()
		g := parseDetail(detail)
		if len(g) == 0 {
			g = []map[string]string{{}}
		}
		if got := reasonText(texts, code, g[0], names); got != want {
			t.Errorf("%s %q: got %q want %q", code, detail, got, want)
		}
	}
	check("not_strongly_linked", "driver=lawson; check=skill_sd; value=0.391; limit=0.25", "Liam Lawson's level is too uncertain (0.391 %, the limit is 0.25 %).")
	check("not_strongly_linked", "driver=gene; check=main_grid", "Not shown.")
	check("single_input", "input=race only; qualifying_class=wet", "Race only. Wet qualifying is shown separately.")
	check("single_input", "input=race only", "Only its race only could be measured.")
	check("brand_new_code", "", "This could not be measured.")
	if g := parseDetail("driver=a; check=x | driver=b; check=y"); len(g) != 2 || g[1]["driver"] != "b" {
		t.Errorf("groups: %v", g)
	}
}
