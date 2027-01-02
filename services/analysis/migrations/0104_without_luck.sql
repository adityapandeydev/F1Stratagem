-- The championships without luck: every season since 1996 run again with breakdowns, spoiled qualifyings, slow stops and safety cars undone.
create table analysis.luckless_standings (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    season       integer not null,
    championship text not null check (championship in ('drivers', 'constructors')),
    -- what is undone, added up: 1 breakdowns, 2 qualifyings the car spoiled, 4 slow stops, 8 safety cars
    undone       smallint not null,
    entity_id    text not null,
    -- by the mean points, the title decided by how often it is won
    place        smallint not null,
    points       double precision not null,
    low          double precision not null,
    high         double precision not null,
    -- the share of the reruns in which the title is won
    titles       real not null,
    -- points against the real race, one for each Grand Prix of the season in order
    races        real[] not null
);
create index luckless_standings_season on analysis.luckless_standings (output_id, season, undone);

create table analysis.luckless_events (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    event_key text not null,
    driver_id text not null,
    kind      smallint not null,
    -- the part that failed, or how the field was slowed
    what      text not null,
    lap       smallint not null,
    laps      smallint not null,
    -- the place before it and, for a stop or a safety car, after it
    before    smallint,
    after     smallint,
    seconds   real,
    -- points of the driver when only this is undone
    gain      real not null
);
create index luckless_events_event on analysis.luckless_events (output_id, event_key);

create view analysis.luckless_standings_current as
select t.* from analysis.luckless_standings t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.luckless_events_current as
select t.* from analysis.luckless_events t join analysis.outputs o on o.id = t.output_id where o.current;
