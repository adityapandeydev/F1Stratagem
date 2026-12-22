// Package history serves the championship history the analysis service publishes:
// seasons, events, results, standings and statistics, each viewable as of any event.
//
// It reads only the published versions (the analysis.*_current views). An event key is
// "YYYY-RR" (season and two-digit round), so keys sort in race order.
package history

// Ref names a driver or constructor.
type Ref struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Event identifies one championship event (a Grand Prix weekend).
type Event struct {
	EventKey  string `json:"event_key"`
	Season    int    `json:"season"`
	Round     int    `json:"round"`
	Name      string `json:"name"`
	CircuitID string `json:"circuit_id"`
	// race date, YYYY-MM-DD
	Date string `json:"date"`
}

// ---- seasons -----------------------------------------------------------------------

type SeasonsResponse struct {
	Seasons []SeasonSummary `json:"seasons"`
}

// Leader is a driver at the top of a season's standings, with the team of their
// latest race in that season.
type Leader struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Constructor Ref    `json:"constructor"`
}

type SeasonSummary struct {
	Season  int `json:"season"`
	Rounds  int `json:"rounds"`
	Sprints int `json:"sprints"`
	// null until the season's title is decided (credited at the scheduled finale)
	DriversChampion      *Ref `json:"drivers_champion"`
	ConstructorsChampion *Ref `json:"constructors_champion"`
	// first in the standings after the season's latest published round (the champions'
	// own rows once the season is over); the driver with the team of their latest race
	DriversLeader      *Leader `json:"drivers_leader"`
	ConstructorsLeader *Ref    `json:"constructors_leader"`
	// their points, as that season's rules counted them
	DriversPoints      *float64 `json:"drivers_points"`
	ConstructorsPoints *float64 `json:"constructors_points"`
	// true when the season's standings carry a note, a difference from the results
	// source or a penalty (the "?" on the season card)
	HasNotes bool `json:"has_notes"`
}

type SeasonResponse struct {
	Season        int            `json:"season"`
	Events        []SeasonEvent  `json:"events"`
	Championships []Championship `json:"championships"`
}

type SeasonEvent struct {
	Event
	// the circuit's country code (GBR), the round's label on charts; empty when unknown
	CountryCode string `json:"country_code"`
	// the circuit's three-letter code (SIL), the round's label on charts and race cards
	CircuitCode   string `json:"circuit_code"`
	HasSprint     bool   `json:"has_sprint"`
	HasQualifying bool   `json:"has_qualifying"`
	// more than one only when a winning car was shared (1950s)
	Winners []EventWinner `json:"winners"`
}

type EventWinner struct {
	Driver      Ref `json:"driver"`
	Constructor Ref `json:"constructor"`
}

// Championship describes how a season's championship was scored and where our
// standings differ from the results source's own table, with sources.
type Championship struct {
	Championship string       `json:"championship"`
	Rules        string       `json:"rules"`
	Note         *string      `json:"note"`
	Sources      []string     `json:"sources"`
	Differences  []Difference `json:"differences"`
	Penalties    []Penalty    `json:"penalties"`
	Champion     *Ref         `json:"champion"`
}

type Difference struct {
	ID            string  `json:"id"`
	Ours          float64 `json:"ours"`
	ResultsSource float64 `json:"results_source"`
}

type Penalty struct {
	ID           string `json:"id"`
	Championship string `json:"championship"`
	// exclude, deduct or void_round
	Action        string   `json:"action"`
	FromRound     int      `json:"from_round"`
	Points        float64  `json:"points"`
	PointsRemoved bool     `json:"points_removed"`
	Note          string   `json:"note"`
	Sources       []string `json:"sources"`
}

// ---- standings ---------------------------------------------------------------------

type StandingsResponse struct {
	Season       int    `json:"season"`
	Championship string `json:"championship"`
	AsOf         Event  `json:"as_of"`
	// the season's latest published event
	LatestEventKey string     `json:"latest_event_key"`
	Standings      []Standing `json:"standings"`
}

type Standing struct {
	// null when excluded; equal for entries sharing a position after a full tie
	Position     *int    `json:"position"`
	PositionText string  `json:"position_text"`
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Points       float64 `json:"points"`
	// before dropped results (best-n and split-season rules) and penalties
	GrossPoints float64 `json:"gross_points"`
	Wins        int     `json:"wins"`
}

// ---- statistics --------------------------------------------------------------------

// Counts are statistics over a scope (an event, a season to date, a career to date).
// Fastest laps are counted from 2004; null when the scope starts earlier.
type Counts struct {
	Entries           int     `json:"entries"`
	Starts            int     `json:"starts"`
	Wins              int     `json:"wins"`
	Podiums           int     `json:"podiums"`
	Poles             int     `json:"poles"`
	FastestLaps       *int    `json:"fastest_laps"`
	Points            float64 `json:"points"`
	PointsFinishes    int     `json:"points_finishes"`
	Classified        int     `json:"classified"`
	Retirements       int     `json:"retirements"`
	Disqualifications int     `json:"disqualifications"`
	Laps              int64   `json:"laps"`
	SprintStarts      int     `json:"sprint_starts"`
	SprintWins        int     `json:"sprint_wins"`
	SprintPodiums     int     `json:"sprint_podiums"`
	OneTwos           int     `json:"one_twos"`
	Titles            int     `json:"titles"`
	RunnerUps         int     `json:"runner_ups"`
	BestFinish        *int    `json:"best_finish"`
	BestGrid          *int    `json:"best_grid"`
	// classified finishes in the top ten
	Top10s int `json:"top10s"`
	// sums and counts for averages: classified finishes, grid slots (pit-lane starts out),
	// qualifying positions, places gained (grid minus finish)
	FinishSum   int64 `json:"finish_sum"`
	FinishN     int   `json:"finish_n"`
	GridSum     int64 `json:"grid_sum"`
	GridN       int   `json:"grid_n"`
	QualiSum    int64 `json:"quali_sum"`
	QualiN      int   `json:"quali_n"`
	GainedSum   int64 `json:"gained_sum"`
	GainedN     int   `json:"gained_n"`
	WorstFinish *int  `json:"worst_finish"`
	// cars started: every car of a constructor, engine or nation; a driver's one start
	CarStarts int `json:"car_starts"`
}

type SeasonStatsResponse struct {
	Season int          `json:"season"`
	Entity string       `json:"entity"`
	AsOf   Event        `json:"as_of"`
	Rows   []EntityStat `json:"rows"`
}

type EntityStat struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// the event of the row these figures come from (their latest at or before as_of)
	EventKey string `json:"event_key"`
	Counts   Counts `json:"counts"`
	// average qualifying position over its last five races with one, up to as_of (drivers and
	// constructors); null without any
	QualiForm *float64 `json:"quali_form"`
	// the races counted in quali_form (up to 5)
	QualiFormN int `json:"quali_form_n"`
}

// ---- events ------------------------------------------------------------------------

type EventResponse struct {
	Event
	// race, sprint, qualifying: the classifications published for this event
	Sessions []string      `json:"sessions"`
	Winners  []EventWinner `json:"winners"`
	Previous *string       `json:"previous"`
	Next     *string       `json:"next"`
}

type ResultsResponse struct {
	Event   Event       `json:"event"`
	Session string      `json:"session"`
	Results []ResultRow `json:"results"`
}

type Driver struct {
	ID          string  `json:"id"`
	Code        *string `json:"code"`
	GivenName   string  `json:"given_name"`
	FamilyName  string  `json:"family_name"`
	Nationality *string `json:"nationality"`
	Number      *string `json:"number"`
}

type ResultRow struct {
	// null when not classified
	Position     *int        `json:"position"`
	PositionText string      `json:"position_text"`
	Driver       Driver      `json:"driver"`
	Constructor  Ref         `json:"constructor"`
	Grid         *int        `json:"grid"`
	Laps         *int        `json:"laps"`
	Status       *string     `json:"status"`
	Time         *string     `json:"time"`
	TimeMS       *int64      `json:"time_ms"`
	Points       *float64    `json:"points"`
	FastestLap   *FastestLap `json:"fastest_lap"`
}

type FastestLap struct {
	Rank *int    `json:"rank"`
	Lap  *int    `json:"lap"`
	Time *string `json:"time"`
}

type QualifyingResponse struct {
	Event   Event           `json:"event"`
	Results []QualifyingRow `json:"results"`
}

type QualifyingRow struct {
	Position    *int    `json:"position"`
	Driver      Driver  `json:"driver"`
	Constructor Ref     `json:"constructor"`
	Q1          *string `json:"q1"`
	Q2          *string `json:"q2"`
	Q3          *string `json:"q3"`
}

// ---- drivers and constructors ------------------------------------------------------

type DriverResponse struct {
	Driver     DriverProfile  `json:"driver"`
	AsOf       Event          `json:"as_of"`
	FirstEvent Event          `json:"first_event"`
	LastEvent  Event          `json:"last_event"`
	Career     Counts         `json:"career"`
	Seasons    []DriverSeason `json:"seasons"`
}

type DriverProfile struct {
	ID          string  `json:"id"`
	Code        *string `json:"code"`
	GivenName   string  `json:"given_name"`
	FamilyName  string  `json:"family_name"`
	Nationality *string `json:"nationality"`
	// YYYY-MM-DD
	DateOfBirth *string `json:"date_of_birth"`
}

type DriverSeason struct {
	Season       int   `json:"season"`
	Constructors []Ref `json:"constructors"`
	// championship position after the season's last event at or before as_of
	Position           *int     `json:"position"`
	PositionText       *string  `json:"position_text"`
	ChampionshipPoints *float64 `json:"championship_points"`
	Counts             Counts   `json:"counts"`
}

type ConstructorResponse struct {
	Constructor ConstructorProfile  `json:"constructor"`
	AsOf        Event               `json:"as_of"`
	FirstEvent  Event               `json:"first_event"`
	LastEvent   Event               `json:"last_event"`
	Career      Counts              `json:"career"`
	Seasons     []ConstructorSeason `json:"seasons"`
}

type ConstructorProfile struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Nationality *string `json:"nationality"`
}

type ConstructorSeason struct {
	Season  int   `json:"season"`
	Drivers []Ref `json:"drivers"`
	// constructors' championship (from 1958); null before or when not classified
	Position           *int     `json:"position"`
	PositionText       *string  `json:"position_text"`
	ChampionshipPoints *float64 `json:"championship_points"`
	Counts             Counts   `json:"counts"`
}
