-- Tyre wear of every race and sprint from 2018 under the adopted race pace fit: each compound's rate, and each stint's own
-- rate with the race's lap-by-lap effect (fuel burn and track conditions, shared by every car) taken off the clean laps.
create table analysis.tyre_wear_races (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    event_key  text not null,
    season     int not null,
    round      int not null,
    session    text not null check (session in ('race', 'sprint')),
    -- null with a reason when the race could not measure tyre wear
    compound   text,
    rate_s     double precision,
    stints     int not null default 0,
    reason     text not null default ''
);
create index tyre_wear_races_output on analysis.tyre_wear_races (output_id);
create view analysis.tyre_wear_races_current as
select r.* from analysis.tyre_wear_races r join analysis.outputs o on o.id = r.output_id where o.current;

create table analysis.tyre_wear_stints (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    event_key     text not null,
    season        int not null,
    round         int not null,
    session       text not null check (session in ('race', 'sprint')),
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    stint         int not null,
    compound      text not null,
    fresh_tyre    boolean,
    laps          int not null,
    first_lap     int not null,
    last_lap      int not null,
    age_from      double precision not null,
    age_to        double precision not null,
    -- seconds per lap of tyre age, its standard error, and the pooling weight (sum of squared tyre-age deviations)
    rate_s        double precision not null,
    se_s          double precision not null,
    sxx           double precision not null
);
create index tyre_wear_stints_output on analysis.tyre_wear_stints (output_id);
create view analysis.tyre_wear_stints_current as
select s.* from analysis.tyre_wear_stints s join analysis.outputs o on o.id = s.output_id where o.current;
