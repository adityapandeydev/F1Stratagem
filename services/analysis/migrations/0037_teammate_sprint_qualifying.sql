-- Sprint qualifying teammate gaps (2023 on), by the qualifying rules: the furthest comparable segment (SQ3, SQ2, SQ1) both
-- drivers set a valid time in, a dry one preferred. Kept apart from the qualifying gaps, which feed the driver skills.
create table analysis.teammate_sprint_qualifying_gaps (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    event_key  text not null,
    season     int not null,
    team_id    text not null,
    -- the pair, in id order; gap_pct = (time_b - time_a) / time_a x 100
    driver_a   text not null,
    driver_b   text not null,
    segment    text not null,
    time_a_ms  double precision not null,
    time_b_ms  double precision not null,
    gap_pct    double precision not null,
    condition  text not null,
    -- times not used and why (not competitive, no matching lap, wet segment)
    rejected   text not null default ''
);
create index teammate_sprint_qualifying_gaps_output on analysis.teammate_sprint_qualifying_gaps (output_id);
create view analysis.teammate_sprint_qualifying_gaps_current as
select r.* from analysis.teammate_sprint_qualifying_gaps r join analysis.outputs o on o.id = r.output_id where o.current;
