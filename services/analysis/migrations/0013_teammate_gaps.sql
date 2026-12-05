-- One teammate-gap table 1996 on (race, sprint, qualifying), read from the exact upstream outputs it was fingerprinted on.
create table analysis.teammate_gaps (
    output_id                bigint not null references analysis.outputs(id) on delete cascade,
    event_key                text not null,
    season                   int not null,
    round                    int not null,
    session                  text not null,
    segment                  text not null,
    team_id                  text not null,
    driver_a                 text not null,
    driver_b                 text not null,
    gap_pct                  double precision not null,
    gap_s                    double precision not null,
    method                   text not null,
    source                   text not null,
    era                      text not null,
    session_condition        text not null,
    fit_condition            text not null,
    laps_a                   int,
    laps_b                   int,
    range_a_pct              double precision,
    range_b_pct              double precision,
    precision                text not null,
    season_table_eligible    boolean,
    skill_training_eligible  boolean not null,
    eligibility_note         text not null,
    available_utc            text,
    available_source         text not null,
    run                      text,
    tyre_corrected           boolean,
    historical_wear          boolean,
    session_id               text,
    team_source_id           text not null,
    time_a_ms                double precision,
    time_b_ms                double precision
);
create index teammate_gaps_output on analysis.teammate_gaps (output_id);
create index teammate_gaps_event on analysis.teammate_gaps (event_key);
create view analysis.teammate_gaps_current as
select r.* from analysis.teammate_gaps r join analysis.outputs o on o.id = r.output_id where o.current;
