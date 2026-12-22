package history

// Contracts are the published response schemas of the history routes.
var Contracts = map[string]any{
	"seasons":               SeasonsResponse{},
	"season":                SeasonResponse{},
	"season-standings":      StandingsResponse{},
	"season-stats":          SeasonStatsResponse{},
	"season-progression":    ProgressionResponse{},
	"season-races":          RacesResponse{},
	"history-directory":     DirectoryResponse{},
	"circuit-map":           CircuitMap{},
	"search-index":          SearchIndex{},
	"history-circuits":      CircuitsResponse{},
	"history-circuit":       CircuitDetail{},
	"circuit-leaderboard":   CircuitLeaderboard{},
	"season-teammates":      TeammatesResponse{},
	"season-driver-pace":    DriverPaceResponse{},
	"season-points-systems": SeasonPointsResponse{},
	"points-systems":        PointsSystemsResponse{},
	"season-reliability":    SeasonReliabilityResponse{},
	"reliability":           ReliabilityResponse{},
	"event":                 EventResponse{},
	"event-results":         ResultsResponse{},
	"event-qualifying":      QualifyingResponse{},
	"driver":                DriverResponse{},
	"driver-starts":         DriverStartsResponse{},
	"constructor":           ConstructorResponse{},
}
