-- Every turn of every dry qualifying as each driver takes it (job telemetry.corner_speeds): the mean lowest speed there over the laps
-- within 1 % of their best, as the track was in the last part of the session.
create table analysis.corner_turn_speeds (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session_id  text not null,
    driver_id   text,
    driver_code text not null,
    team_id     text,
    team_name   text not null,
    turn        text not null,
    kind        text not null,             -- slow, medium or fast by the field's own speed; flat on a flat-out stretch
    laps        int not null,
    speed       double precision not null  -- km/h
);
create index corner_turn_speeds_output on analysis.corner_turn_speeds (output_id);
create index corner_turn_speeds_session on analysis.corner_turn_speeds (session_id);
create view analysis.corner_turn_speeds_current as
select t.* from analysis.corner_turn_speeds t join analysis.outputs o on o.id = t.output_id where o.current;
