-- Team race pace (the adopted method) of every race from 2018, and the season tables as of
-- every event. Gaps are to the quickest team (or driver) of the race; intervals are the
-- 10th and 90th percentiles over stint resamples.
create table analysis.race_pace (
    output_id             bigint not null references analysis.outputs(id) on delete cascade,
    session_id            text not null,
    event_key             text not null,
    season                int not null,
    round                 int not null,
    measured              boolean not null,
    counted               boolean not null,
    reason                text,
    tyre_corrected        boolean,
    base_lap_s            double precision,
    percent_base_s        double precision,
    laps_candidates       int,
    laps_unknown_traffic  int,
    laps_kept             int,
    teams_in_race         int,
    teams_measured        int not null,
    resamples             int not null,
    resamples_used        int
);
create index race_pace_output on analysis.race_pace (output_id);
create index race_pace_event on analysis.race_pace (season, round);

create table analysis.race_pace_teams (
    output_id        bigint not null references analysis.outputs(id) on delete cascade,
    session_id       text not null,
    event_key        text not null,
    season           int not null,
    round            int not null,
    position         int not null,
    team_name        text not null,
    team_id          text,
    driver_code      text not null,
    driver_number    text,
    driver_id        text,
    gap_pct          double precision not null,
    gap_s            double precision not null,
    interval_pct_lo  double precision,
    interval_pct_hi  double precision,
    interval_s_lo    double precision,
    interval_s_hi    double precision,
    p_quickest       double precision
);
create index race_pace_teams_output on analysis.race_pace_teams (output_id);
create index race_pace_teams_event on analysis.race_pace_teams (season, round);

create table analysis.race_pace_drivers (
    output_id        bigint not null references analysis.outputs(id) on delete cascade,
    session_id       text not null,
    event_key        text not null,
    season           int not null,
    round            int not null,
    position         int not null,
    driver_code      text not null,
    driver_number    text,
    driver_id        text,
    team_name        text not null,
    team_id          text,
    gap_pct          double precision not null,
    gap_s            double precision not null,
    interval_pct_lo  double precision,
    interval_pct_hi  double precision,
    interval_s_lo    double precision,
    interval_s_hi    double precision,
    laps             int not null,
    stints           int not null,
    overlap_laps     int not null
);
create index race_pace_drivers_output on analysis.race_pace_drivers (output_id);
create index race_pace_drivers_event on analysis.race_pace_drivers (season, round);

-- races = 'all' (every race that counts) or 'common' (races where every team was measured).
create table analysis.season_pace (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    season              int not null,
    as_of_event         text not null,
    as_of_round         int not null,
    races               text not null check (races in ('all', 'common')),
    position            int not null,
    team_name           text not null,
    team_id             text,
    races_measured      int not null,
    races_in_table      int not null,
    pct_mean            double precision not null,
    pct_median          double precision not null,
    pct_mean_rebased    double precision not null,
    pct_median_rebased  double precision not null,
    s_mean              double precision not null,
    s_median            double precision not null,
    s_mean_rebased      double precision not null,
    s_median_rebased    double precision not null
);
create index season_pace_output on analysis.season_pace (output_id);
create index season_pace_season on analysis.season_pace (season, as_of_round, races);

create table analysis.season_pace_races (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    season          int not null,
    as_of_event     text not null,
    as_of_round     int not null,
    event_key       text not null,
    session_id      text not null,
    round           int not null,
    counted         boolean not null,
    reason          text,
    in_common       boolean not null,
    teams_measured  int not null
);
create index season_pace_races_output on analysis.season_pace_races (output_id);
create index season_pace_races_season on analysis.season_pace_races (season, as_of_round);

create view analysis.race_pace_current as
select r.* from analysis.race_pace r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.race_pace_teams_current as
select r.* from analysis.race_pace_teams r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.race_pace_drivers_current as
select r.* from analysis.race_pace_drivers r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.season_pace_current as
select s.* from analysis.season_pace s join analysis.outputs o on o.id = s.output_id where o.current;
create view analysis.season_pace_races_current as
select s.* from analysis.season_pace_races s join analysis.outputs o on o.id = s.output_id where o.current;
