-- Every driver's chance of winning after every lap since 1996: the races, their drivers, and the laps that moved the chances most.
create table analysis.win_chance_races (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    event_key      text not null,
    season         integer not null,
    round          integer not null,
    race_name      text not null,
    circuit_id     text not null,
    laps           integer not null,
    scheduled      integer not null,
    winner_id      text,
    -- laps the whole field ran slowly: a safety car or rain
    slow_laps      integer[] not null,
    -- the favourites in turn, and the lap each took over (0: the start)
    favourite_from integer[] not null,
    favourites     text[] not null,
    -- the lap from which the winner stayed the favourite, the favourite before, and what happened
    turn_lap       integer,
    turn_from      text,
    turn_cause     text check (turn_cause in ('never', 'out', 'stop', 'pass', 'slow', 'own_stop', 'stewards', 'pace')),
    -- the winner's lowest chance that held for three laps
    lowest         double precision,
    lowest_lap     integer,
    -- why the race has no chances
    reason         text
);
create index win_chance_races_output on analysis.win_chance_races (output_id, event_key);

create table analysis.win_chance_drivers (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    event_key   text not null,
    driver_id   text not null,
    driver_code text,
    name        text not null,
    team_id     text not null,
    team_name   text not null,
    grid        integer not null,
    finish      integer,
    -- the highest chance that held for three laps
    best        double precision not null,
    best_lap    integer not null,
    -- after lap 0 (the start), 1, ...; the last is the result; empty once the car was out
    chances     real[] not null,
    places      smallint[] not null,
    stops       integer[] not null
);
create index win_chance_drivers_output on analysis.win_chance_drivers (output_id, event_key);

create table analysis.win_chance_runs (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    event_key    text not null,
    from_lap     integer not null,
    to_lap       integer not null,
    driver_id    text not null,
    before       double precision not null,
    after        double precision not null,
    place_before integer,
    place_after  integer,
    stops        integer not null,
    slow         boolean not null,
    -- who moved most the other way
    other_id     text,
    other_stops  integer not null,
    -- drivers with a real chance who went out on these laps
    out_ids      text[] not null
);
create index win_chance_runs_output on analysis.win_chance_runs (output_id, event_key);

-- of the drivers given a chance below this (and above the row before), the sum of the chances and how many won
create table analysis.win_chance_checks (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    season    integer not null,
    below     double precision not null,
    said      double precision not null,
    won       integer not null,
    laps      integer not null,
    races     integer not null
);
create index win_chance_checks_output on analysis.win_chance_checks (output_id);

create view analysis.win_chance_races_current as
select t.* from analysis.win_chance_races t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.win_chance_drivers_current as
select t.* from analysis.win_chance_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.win_chance_runs_current as
select t.* from analysis.win_chance_runs t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.win_chance_checks_current as
select t.* from analysis.win_chance_checks t join analysis.outputs o on o.id = t.output_id where o.current;
