-- Team qualifying pace (measurement 2), one output per season from 1996, from the exact teammate qualifying output (valid
-- times and segment conditions) of the season. Per session: class, comparison window and why a session is unmeasured; per
-- team: achieved pace P (quickest valid lap of either driver in the window) and segment-adjusted pace S; season tables of P
-- (with seconds) and S (percent only) as of every event.
create table analysis.team_quali_sessions (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    season             int not null,
    round              int not null,
    session            text not null,
    segments           text not null,
    entered_teams      int not null,
    -- dry / uncertain / unknown / wet / mixed / no valid laps
    class              text not null,
    comparison_window  text,
    unmeasured         text,
    -- "Q1-Q2:15,Q2-Q3:10": teams with a lap in both segments of each consecutive window pair
    segment_links      text,
    s_status           text
);
create index team_quali_sessions_output on analysis.team_quali_sessions (output_id);
create index team_quali_sessions_event on analysis.team_quali_sessions (event_key);

create table analysis.team_quali_pace (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    season             int not null,
    round              int not null,
    session            text not null,
    team_id            text not null,
    class              text not null,
    comparison_window  text,
    era                text not null,
    -- in the season tables: a dry session and a measured team
    counted            boolean not null,
    unmeasured         text,
    p_gap_pct          double precision,
    p_gap_s            double precision,
    p_time_ms          double precision,
    p_driver_id        text,
    p_segment          text,
    s_gap_pct          double precision
);
create index team_quali_pace_output on analysis.team_quali_pace (output_id);
create index team_quali_pace_event on analysis.team_quali_pace (event_key);

create table analysis.team_quali_season (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    season              int not null,
    measure             text not null check (measure in ('P', 'S')),
    as_of_event         text not null,
    view                text not null check (view in ('all events', 'common events')),
    team_id             text not null,
    events              int not null,
    mean_pct            double precision not null,
    median_pct          double precision not null,
    mean_s              double precision,
    median_s            double precision,
    rebased_mean_pct    double precision not null,
    rebased_median_pct  double precision not null,
    rebased_mean_s      double precision,
    rebased_median_s    double precision,
    events_in_view      int not null
);
create index team_quali_season_output on analysis.team_quali_season (output_id);

create view analysis.team_quali_sessions_current as
select r.* from analysis.team_quali_sessions r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.team_quali_pace_current as
select r.* from analysis.team_quali_pace r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.team_quali_season_current as
select r.* from analysis.team_quali_season r join analysis.outputs o on o.id = r.output_id where o.current;
