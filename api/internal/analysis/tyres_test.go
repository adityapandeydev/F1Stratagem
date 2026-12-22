package analysis

import (
	"math"
	"testing"
)

func TestSeasonWearRaceSum(t *testing.T) {
	r := SeasonWearRace{Compounds: []CompoundWear{{Compound: "SOFT", RateS: .02, Stints: 1}, {Compound: "HARD", RateS: .05, Stints: 3}, {Compound: "INTERMEDIATE", RateS: .6, Stints: 9}}}
	r.sum()
	if math.Abs(*r.DryS-.0425) > 1e-9 || math.Abs(*r.Lost20S-.85) > 1e-9 || *r.SoftestWorst {
		t.Errorf("got %v %v %v", *r.DryS, *r.Lost20S, *r.SoftestWorst)
	}
	wet := SeasonWearRace{Compounds: []CompoundWear{{Compound: "WET", RateS: .1, Stints: 2}}}
	if wet.sum(); wet.DryS != nil || wet.SoftestWorst != nil {
		t.Error("a race on wet tyres only has no dry figure")
	}
}
