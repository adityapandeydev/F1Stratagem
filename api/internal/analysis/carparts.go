package analysis

import "strings"

// partNames: words of a declared component and the place on the car they stand for. The component is the team's own
// wording, so one part has several names; the first one named decides.
var partNames = []struct{ word, part string }{
	{"front wing", "front_wing"}, {"rear wing", "rear_wing"}, {"beam wing", "beam_wing"}, {"nose", "nose"}, {"halo", "halo"},
	{"front corner", "front_corner"}, {"front drum", "front_corner"}, {"rear corner", "rear_corner"}, {"rear wheel", "rear_corner"},
	{"front suspension", "front_suspension"}, {"rear suspension", "rear_suspension"},
	{"floor edge", "floor_edge"}, {"edge wing", "floor_edge"}, {"floor fence", "floor_fences"}, {"diffuser", "diffuser"},
	{"engine cover", "engine_cover"}, {"coke", "engine_cover"}, {"rear bodywork", "engine_cover"},
	{"cooling louvre", "cooling_louvres"}, {"sidepod", "sidepod"},
	{"floor", "floor"},
}

// carPart is where on the car a declared component sits; empty for one with no place of its own (mirrors, exhaust).
func carPart(component string) string {
	c := strings.ToLower(component)
	best, at := "", len(c)
	for _, n := range partNames {
		// at the same place the longer name stands first in the list
		if i := strings.Index(c, n.word); i >= 0 && i < at {
			best, at = n.part, i
		}
	}
	return best
}
