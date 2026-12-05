-- Race teammate gaps from 2018: Grand Prix pairs from the exact stored team race pace output (pace.race) the target was
-- fingerprinted on, sprint pairs from the car-only sprint path. Availability = the session's last lap end (null when unknown).
create table analysis.teammate_race_gaps (
    output_id                bigint not null references analysis.outputs(id) on delete cascade,
    event_key                text not null,
    season                   int not null,
    round                    int not null,
    session                  text not null check (session in ('race', 'sprint')),
    session_id               text not null,
    available_utc            text,
    available_source         text not null,
    team_id                  text not null,
    driver_a                 text not null,
    driver_b                 text not null,
    gap_pct                  double precision not null,
    gap_s                    double precision not null,
    laps_a                   int not null,
    laps_b                   int not null,
    range_a_pct              double precision,
    range_b_pct              double precision,
    precision                text not null,
    session_condition        text not null,
    fit_condition            text not null,
    run                      text not null,
    tyre_corrected           boolean not null,
    historical_wear          boolean not null,
    season_table_eligible    boolean not null,
    skill_training_eligible  boolean not null,
    eligibility_note         text not null
);
create index teammate_race_gaps_output on analysis.teammate_race_gaps (output_id);
create index teammate_race_gaps_event on analysis.teammate_race_gaps (event_key);
create view analysis.teammate_race_gaps_current as
select r.* from analysis.teammate_race_gaps r join analysis.outputs o on o.id = r.output_id where o.current;
