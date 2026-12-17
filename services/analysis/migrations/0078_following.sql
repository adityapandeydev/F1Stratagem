-- How closely a car can follow another (job laps.following, every race from 2018). Per race: whether it was measured
-- (with the reason when not), and whether the car traces were read (with the reason when not).
create table analysis.following_races (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    event_key     text not null,
    season        int not null,
    round         int not null,
    measured      boolean not null,
    reason        text not null,
    traced        boolean not null,
    trace_reason  text not null
);
create index following_races_output on analysis.following_races (output_id);
create view analysis.following_races_current as
select t.* from analysis.following_races t join analysis.outputs o on o.id = t.output_id where o.current;

-- Per race and band of the gap to the car ahead (gap_from < smallest gap at the three timing lines <= gap_to, s): the laps
-- counted, and the sum of their time lost against the driver's clear-air time, as % of the race's median lap and in s.
create table analysis.following_gaps (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session_id  text not null,
    event_key   text not null,
    season      int not null,
    round       int not null,
    gap_from    double precision not null,
    gap_to      double precision not null,
    laps        int not null,
    sum_pct     double precision not null,
    sum_s       double precision not null
);
create index following_gaps_output on analysis.following_gaps (output_id);
create view analysis.following_gaps_current as
select t.* from analysis.following_gaps t join analysis.outputs o on o.id = t.output_id where o.current;

-- Per race, laps within 1 s of the car ahead: speed against the same driver's clear laps. part: 'slow', 'medium', 'fast' (corners
-- by the reference lap's lowest speed: under 120, 120-200, 200 km/h and over; % at the slowest point) or 'top' (the
-- lap's highest speed, km/h). corners: the circuit's corners of that kind (none for 'top').
create table analysis.following_speeds (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session_id  text not null,
    event_key   text not null,
    season      int not null,
    round       int not null,
    part        text not null check (part in ('slow', 'medium', 'fast', 'top')),
    corners     int not null,
    laps        int not null,
    sum_value   double precision not null
);
create index following_speeds_output on analysis.following_speeds (output_id);
create view analysis.following_speeds_current as
select t.* from analysis.following_speeds t join analysis.outputs o on o.id = t.output_id where o.current;
