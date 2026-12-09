-- The weather the timing feed reported during every race, sprint, qualifying and sprint qualifying from 2018: one row
-- per reading (about one a minute), at the session time it was taken (seconds, the same clock as analysis.laps.lap_end_s).
create table analysis.weather (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session_id  text not null,
    event_key   text not null,
    season      int not null,
    round       int not null,
    session     text not null check (session in ('race', 'sprint', 'qualifying', 'sprint_qualifying')),
    t_s         double precision not null,
    air_c       double precision,
    track_c     double precision,
    humidity    double precision,
    pressure    double precision,
    rain        boolean,
    wind_speed  double precision,
    wind_dir    int
);
create index weather_output on analysis.weather (output_id);
create index weather_session on analysis.weather (session_id, t_s);

create view analysis.weather_current as
select w.* from analysis.weather w join analysis.outputs o on o.id = w.output_id where o.current;
