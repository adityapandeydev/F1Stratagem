-- Qualifying teammate gaps 1996 on (furthest comparable segment both drivers set a valid time in, dry preferred), every
-- segment's condition, and every driver's time with its validity and tyre. Team ids are the source's (F1DB ids before 2018
-- and for F1DB-sourced events; mapped to Jolpica ids in the unified teammate table).
create table analysis.teammate_qualifying_gaps (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    event_key       text not null,
    season          int not null,
    team_source_id  text not null,
    driver_a        text not null,
    driver_b        text not null,
    session         text not null,
    segment         text not null,
    time_a_ms       double precision not null,
    time_b_ms       double precision not null,
    gap_pct         double precision not null,
    condition       text not null,
    rejected        text not null,
    source          text not null
);
create index teammate_qualifying_gaps_output on analysis.teammate_qualifying_gaps (output_id);
create index teammate_qualifying_gaps_event on analysis.teammate_qualifying_gaps (event_key);

create table analysis.qualifying_segment_conditions (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    event_key   text not null,
    season      int not null,
    session     text not null,
    segment     text not null,
    session_id  text,
    condition   text not null,
    uniform     boolean
);
create index qualifying_segment_conditions_output on analysis.qualifying_segment_conditions (output_id);

create table analysis.qualifying_valid_times (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    event_key       text not null,
    season          int not null,
    session         text not null,
    segment         text not null,
    driver_id       text not null,
    team_source_id  text not null,
    team_id_kind    text not null,
    time_ms         double precision,
    reason          text not null,
    source          text not null,
    compound        text
);
create index qualifying_valid_times_output on analysis.qualifying_valid_times (output_id);

create view analysis.teammate_qualifying_gaps_current as
select r.* from analysis.teammate_qualifying_gaps r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.qualifying_segment_conditions_current as
select r.* from analysis.qualifying_segment_conditions r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.qualifying_valid_times_current as
select r.* from analysis.qualifying_valid_times r join analysis.outputs o on o.id = r.output_id where o.current;
