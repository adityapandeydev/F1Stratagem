package calendar

// The calendar builder's rules (owner, 2026-12-09): the same for every user, never broken by the route search or by hand.
const (
	// first race not before the first weekend of March; last race not after the second weekend of December
	FirstWeekendMonth = 3
	LastWeekendMonth  = 12
	LastWeekendOfThat = 2
	// at most 3 races on consecutive weekends
	MaxInARow = 3
	// free weekends after a triple-header, and after a double-header or a single race
	RestAfterTriple = 2
	RestAfterOther  = 1
	// a summer break of at least this many consecutive free weekends in July-August
	SummerBreakWeekends = 4
	MaxRacesPerSeason   = 24
	MinRacesPerSeason   = 16
	// venues a rotation slot holds
	// at most half the races of a season (rounded down) are rotation slots
	MaxRotationSlotShare = 0.5
	MinRotation          = 2
	MaxRotation          = 3
	// "raced in the last 20 years"
	RecentYears = 20
	// climate limits: share of years with the event on the race weekend (Friday to Sunday) of that week of the year
	BlockedColdShare     = 0.30 // snow (0.5 cm or more) or a freezing day (top 3 C or less): the venue-week is blocked
	WarnHeatShare        = 0.50 // a day of 31 C or more (the FIA's driver heat rule is likely)
	WarnExtremeHeatShare = 0.30 // a day of 40 C or more
)

// Rules is the rule list the builder shows.
type Rules struct {
	FirstWeekend        string `json:"first_weekend"`
	LastWeekend         string `json:"last_weekend"`
	MaxInARow           int    `json:"max_in_a_row"`
	RestAfterTriple     int    `json:"rest_after_triple"`
	RestAfterOther      int    `json:"rest_after_other"`
	SummerBreakWeekends int    `json:"summer_break_weekends"`
	MaxRaces            int    `json:"max_races"`
	MinRaces            int    `json:"min_races"`
	// a venue appears once in a calendar (permanent or in one rotation slot)
	UniqueVenues bool `json:"unique_venues"`
	MinRotation  int  `json:"min_rotation"`
	MaxRotation  int  `json:"max_rotation"`
	// rotation slots: at most this share of a season's races, rounded down (12 of 24, 11 of 23)
	MaxRotationSlotShare float64 `json:"max_rotation_slot_share"`
	RecentYears          int     `json:"recent_years"`
	BlockedCold          float64 `json:"blocked_cold_share"`
	WarnHeat             float64 `json:"warn_heat_share"`
	WarnExtremeHeat      float64 `json:"warn_extreme_heat_share"`
}

func rules() Rules {
	return Rules{FirstWeekend: "first weekend of March", LastWeekend: "second weekend of December", MaxInARow: MaxInARow,
		RestAfterTriple: RestAfterTriple, RestAfterOther: RestAfterOther, SummerBreakWeekends: SummerBreakWeekends,
		MaxRaces: MaxRacesPerSeason, MinRaces: MinRacesPerSeason, UniqueVenues: true, MinRotation: MinRotation, MaxRotation: MaxRotation, MaxRotationSlotShare: MaxRotationSlotShare, RecentYears: RecentYears,
		BlockedCold: BlockedColdShare, WarnHeat: WarnHeatShare, WarnExtremeHeat: WarnExtremeHeatShare}
}
