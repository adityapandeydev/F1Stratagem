package analysis

import "testing"

func TestCarPart(t *testing.T) {
	for component, want := range map[string]string{
		"Front Wing Endplate": "front_wing", "Rear Wing / Beam Wing": "rear_wing", "Rear Beam Wing": "beam_wing", "Coke/Engine Cover": "engine_cover",
		"Floor Body": "floor", "Floor Edge & Diffuser": "floor_edge", "Floor Fences": "floor_fences", "Diffuser / Rear Crash Structure": "diffuser",
		"Forward Floorboard": "floor", "Sidepod / Coke": "sidepod", "Bodywork - Engine Cover / Coke / Cooling Exits": "engine_cover", "Mirror Stay": "", "Exhaust Tailpipe": "",
	} {
		if got := carPart(component); got != want {
			t.Errorf("%s: %q, want %q", component, got, want)
		}
	}
}
