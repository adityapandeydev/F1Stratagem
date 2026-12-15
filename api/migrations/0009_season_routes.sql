-- Every real season's route against the shortest order of the same venues that keeps the calendar builder's rules.
-- Written only by the API (at every start, then hourly, for the seasons whose inputs changed).
create table ref.season_routes (
    season      int primary key,
    -- a hash of everything the result depends on: the season's races and dates, the venues' places and blocked
    -- weekends, the rules and the search version
    input_key   text not null,
    -- the season's SeasonRoute (api/internal/calendar/seasonroutes.go)
    result      jsonb not null,
    computed_at timestamptz not null default now()
);
