-- Clear air and traffic per driver of every race and sprint from 2018. Racing laps: green, after lap 1, no pit laps.
-- Clear air: more than 2 s behind the car ahead at all three timing lines; traffic: within 2 s at any; close: within 1 s.
-- Lost: traffic laps' times minus the race pace fit's clear-air time for that driver, lap and tyres (measured laps only).
create table analysis.traffic_drivers (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    session_id          text not null,
    event_key           text not null,
    season              int not null,
    round               int not null,
    session             text not null check (session in ('race', 'sprint')),
    driver_number       text not null,
    driver_code         text not null,
    driver_id           text,
    team_name           text not null,
    team_id             text,
    racing_laps         int not null,
    clear_laps          int not null,
    traffic_laps        int not null,
    close_laps          int not null,
    measured_laps       int not null,
    lost_s              double precision not null,
    measured_close_laps int not null,
    lost_close_s        double precision not null
);
create index traffic_drivers_output on analysis.traffic_drivers (output_id);
create view analysis.traffic_drivers_current as
select t.* from analysis.traffic_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
