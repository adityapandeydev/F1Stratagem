-- The published measurement tables, one output per season: one uniform event table for the six measurements (with the
-- team-level publication decision), season tables from published team-events as of every calendar round, publication status.
create table analysis.measure_events (
    output_id             bigint not null references analysis.outputs(id) on delete cascade,
    measure               text not null,
    event_key             text not null,
    season                int not null,
    round                 int not null,
    team_id               text not null,
    input                 text not null,
    counted               boolean not null,
    gap_pct               double precision not null,
    gap_s                 double precision,
    lo80_pct              double precision,
    hi80_pct              double precision,
    interval_reference    text,
    p_quickest            double precision,
    rank_lo80             int,
    rank_hi80             int,
    strongly_linked       boolean,
    flags                 text not null,
    drivers               text,
    segment_or_basis      text,
    w_qualifying          double precision,
    source                text,
    source_session        text,
    source_gap_pct        double precision,
    source_lo80_pct       double precision,
    source_hi80_pct       double precision,
    diagnostic_s_gap_pct  double precision,
    published             boolean not null,
    -- live rows start provisional (data-refresh policy); research tables are final
    status                text not null check (status in ('provisional', 'swept', 'final'))
);
create index measure_events_output on analysis.measure_events (output_id);
create index measure_events_event on analysis.measure_events (event_key);

create table analysis.measure_season (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    measure             text not null,
    season              int not null,
    as_of_event         text not null,
    view                text not null,
    team_id             text not null,
    events              int not null,
    events_in_view      int not null,
    mean_pct            double precision not null,
    median_pct          double precision not null,
    mean_s              double precision,
    median_s            double precision,
    rebased_mean_pct    double precision not null,
    rebased_median_pct  double precision not null,
    rebased_mean_s      double precision,
    rebased_median_s    double precision
);
create index measure_season_output on analysis.measure_season (output_id);

create table analysis.measure_publication (
    output_id              bigint not null references analysis.outputs(id) on delete cascade,
    measure                text not null,
    season                 int not null,
    publishable            boolean not null,
    rule                   text not null,
    share                  double precision,
    team_events            int not null,
    published_team_events  int not null,
    teams                  int not null,
    teams_published        int not null
);
create index measure_publication_output on analysis.measure_publication (output_id);

create view analysis.measure_events_current as
select r.* from analysis.measure_events r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.measure_season_current as
select r.* from analysis.measure_season r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.measure_publication_current as
select r.* from analysis.measure_publication r join analysis.outputs o on o.id = r.output_id where o.current;
