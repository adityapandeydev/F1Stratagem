-- The measured speeds behind the driver skill: per season, Grand Prix and source every driver's gap to the quickest (% of a lap); in the
-- rain only the gap between two teammates. And how wet each Grand Prix was.
create table analysis.driver_speeds (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    season    int not null,
    event_key text not null,
    source    text not null check (source in ('one lap', 'finish', 'race laps', 'wet one lap', 'wet race')),
    driver_id text not null,
    team_id   text not null,
    -- before 1996 private teams ran a make's cars too; empty from then on
    entrant   text not null,
    gap_pct   double precision not null
);
create index driver_speeds_output on analysis.driver_speeds (output_id);

-- one row per Grand Prix with rain: 0 (dry) to 1
create table analysis.weekend_rain (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    season     int not null,
    event_key  text not null,
    race       double precision not null,
    qualifying double precision not null
);
create index weekend_rain_output on analysis.weekend_rain (output_id);
