-- Where on the lap each pass counted by races.events was made (races and sprints from 2018), from the cars' positions.
create table analysis.pass_place_sessions (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    event_key  text not null,
    season     int not null,
    round      int not null,
    session    text not null check (session in ('race', 'sprint')),
    layout_id  text not null,
    measured   boolean not null,
    reason     text not null default '',
    -- passes counted, and placed on the lap
    passes     int not null,
    placed     int not null
);
create index pass_place_sessions_output on analysis.pass_place_sessions (output_id);
create view analysis.pass_place_sessions_current as
select t.* from analysis.pass_place_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.pass_places (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    lap        int not null,
    passer     text not null,
    passed     text not null,
    position   int not null,
    -- share of the lap from the line where the passer went ahead, and the numbered turn the pass belongs to
    lap_share  double precision,
    turn       text
);
create index pass_places_output on analysis.pass_places (output_id);
create view analysis.pass_places_current as
select t.* from analysis.pass_places t join analysis.outputs o on o.id = t.output_id where o.current;
