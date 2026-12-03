-- Every lap of every race and sprint from 2018, with the team race pace method's lap rules
-- applied to each lap (clean, or the first rule it fails).
create table analysis.laps (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    session_id      text not null,
    event_key       text not null,
    season          int not null,
    round           int not null,
    session         text not null check (session in ('race', 'sprint')),
    driver_number   text not null,
    driver_code     text not null,
    driver_id       text,
    team_name       text not null,
    team_id         text,
    lap_number      int not null,
    lap_time_s      double precision,
    sector1_s       double precision,
    sector2_s       double precision,
    sector3_s       double precision,
    lap_end_s       double precision,
    position        int,
    pit_in          boolean not null,
    pit_out         boolean not null,
    stint           int,
    compound        text,
    tyre_age        double precision,
    fresh_tyre      boolean,
    track_status    text,
    deleted         boolean not null,
    deleted_reason  text,
    accurate        boolean not null,
    generated       boolean,
    speed_i1        double precision,
    speed_i2        double precision,
    speed_fl        double precision,
    speed_st        double precision,
    gap_s1          double precision,
    gap_s2          double precision,
    gap_finish      double precision,
    clean           boolean not null,
    excluded        text
);
create index laps_output on analysis.laps (output_id);
create index laps_session on analysis.laps (session_id, driver_number, lap_number);
create index laps_event on analysis.laps (season, round, session);

create view analysis.laps_current as
select l.* from analysis.laps l join analysis.outputs o on o.id = l.output_id where o.current;
