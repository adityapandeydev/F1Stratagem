package analysis

// Contracts are the published response schemas of the analysis routes (contracts/api/v1).
var Contracts = map[string]any{
	"analysis-catalog":            CatalogResponse{},
	"analysis-card-versions":      CardVersionsResponse{},
	"analysis-pace-event":         PaceEventResponse{},
	"analysis-pace-season":        PaceSeasonResponse{},
	"analysis-pace-season-events": PaceSeasonEventsResponse{},
	"analysis-skills-event":       SkillsEventResponse{},
	"analysis-skills-driver":      SkillsDriverResponse{},
	"event-lap-sessions":          LapSessionsResponse{},
	"event-laps":                  LapsResponse{},
	"event-fastest-laps":          FastestLapsResponse{},
	"event-pit-stops":             EventPitStopsResponse{},
	"event-tyre-wear":             EventTyreWearResponse{},
	"event-undercuts":             EventUndercutsResponse{},
	"event-traffic":               EventTrafficResponse{},
	"event-corners":               EventCornersResponse{},
	"season-corners":              SeasonCornersResponse{},
	"event-lap-traces":            LapTracesResponse{},
	"event-top-speeds":            EventTopSpeedsResponse{},
	"season-top-speeds":           SeasonTopSpeedsResponse{},
	"season-saturday-sunday":      SatSunResponse{},
	"season-traffic":              SeasonTrafficResponse{},
	"season-undercuts":            SeasonUndercutsResponse{},
	"season-tyre-wear":            SeasonTyreWearResponse{},
	"season-pit-stops":            SeasonPitStopsResponse{},
}
