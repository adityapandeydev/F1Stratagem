-- Car-only qualifying pace (measurement 4), one output per season from 1996. Inputs pinned: the exact teammate qualifying
-- (B6) and team qualifying pace (E15) outputs of every season of the era up to this one (the earlier comparable sessions of
-- the segment calibration), the unified teammate-table outputs up to this season (skills, pre-weekend only).
create table analysis.car_quali_pace (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    season             int not null,
    round              int not null,
    session            text not null,
    team_id            text not null,
    class              text not null,
    basis              text,
    unmeasured         text,
    car_gap_pct        double precision,
    car_gap_s          double precision,
    lo80               double precision,
    hi80               double precision,
    p_quickest         double precision,
    rank_lo80          int,
    rank_hi80          int,
    drivers            text not null,
    flags              text not null,
    -- publication rule C (main grid, skill SD <= 0.25 %, bridge exception)
    strongly_linked_c  boolean not null
);
create index car_quali_pace_output on analysis.car_quali_pace (output_id);
create index car_quali_pace_event on analysis.car_quali_pace (event_key);

-- Each knockout session's segment improvements: from its own bubble drivers ('session'), the era's earlier dry sessions
-- ('calibration') or unknown ('unavailable'); building = the documented default spread was used (< 5 earlier sessions).
create table analysis.car_quali_adjustments (
    output_id             bigint not null references analysis.outputs(id) on delete cascade,
    event_key             text not null,
    session               text not null,
    transition            text not null,
    improvement_pct       double precision,
    se_pct                double precision not null,
    source                text not null check (source in ('session', 'calibration', 'unavailable')),
    own_drivers           int not null,
    calibration_sessions  int not null,
    calibration_building  boolean not null
);
create index car_quali_adjustments_output on analysis.car_quali_adjustments (output_id);

create table analysis.car_quali_drivers (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    event_key     text not null,
    session       text not null,
    team_id       text not null,
    driver_id     text not null,
    segment       text not null,
    actual_ms     double precision not null,
    projected_ms  double precision not null,
    gap_pct       double precision not null,
    skill_term    double precision not null,
    car_estimate  double precision not null,
    projected     boolean not null,
    strongly_linked_c boolean not null
);
create index car_quali_drivers_output on analysis.car_quali_drivers (output_id);

create table analysis.car_quali_season (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    season              int not null,
    as_of_event         text not null,
    view                text not null check (view in ('all sessions', 'common sessions')),
    team_id             text not null,
    sessions            int not null,
    mean_pct            double precision not null,
    median_pct          double precision not null,
    mean_s              double precision not null,
    median_s            double precision not null,
    rebased_mean_pct    double precision not null,
    rebased_median_pct  double precision not null,
    rebased_mean_s      double precision not null,
    rebased_median_s    double precision not null
);
create index car_quali_season_output on analysis.car_quali_season (output_id);

-- Publication coverage (rule C): strongly linked team-sessions of the season's dry sessions over their entered teams.
create table analysis.car_quali_publication (
    output_id        bigint not null references analysis.outputs(id) on delete cascade,
    season           int not null,
    team_sessions    int not null,
    strongly_linked  int not null,
    share            double precision,
    publishable      boolean not null
);
create index car_quali_publication_output on analysis.car_quali_publication (output_id);

create view analysis.car_quali_pace_current as
select r.* from analysis.car_quali_pace r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.car_quali_adjustments_current as
select r.* from analysis.car_quali_adjustments r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.car_quali_drivers_current as
select r.* from analysis.car_quali_drivers r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.car_quali_season_current as
select r.* from analysis.car_quali_season r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.car_quali_publication_current as
select r.* from analysis.car_quali_publication r join analysis.outputs o on o.id = r.output_id where o.current;
