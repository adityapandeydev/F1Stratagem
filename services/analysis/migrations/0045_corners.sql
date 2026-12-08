-- Straights and corners of every dry qualifying and sprint qualifying session from 2018: each driver's fastest clean lap
-- in free air, laid on the session's reference lap (median of the five quickest). Straight: at least 200 m at full
-- throttle on the reference; corner section: everything between two straights, named by the numbered turns in it.
create table analysis.corner_sessions (
    output_id         bigint not null references analysis.outputs(id) on delete cascade,
    session_id        text not null,
    event_key         text not null,
    season            int not null,
    round             int not null,
    session           text not null check (session in ('qualifying', 'sprint_qualifying')),
    layout_id         text not null,
    measured          boolean not null default false,
    reason            text not null default '',
    length_m          double precision,
    reference_drivers int
);
create index corner_sessions_output on analysis.corner_sessions (output_id);
create view analysis.corner_sessions_current as
select t.* from analysis.corner_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.corner_sections (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    section    int not null,
    straight   boolean not null,
    start_m    double precision not null,
    end_m      double precision not null,
    turns      text[] not null,
    -- the reference lap's lowest and highest speed in the section (km/h)
    min_speed  double precision not null,
    max_speed  double precision not null
);
create index corner_sections_output on analysis.corner_sections (output_id);
create view analysis.corner_sections_current as
select t.* from analysis.corner_sections t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.corner_driver_sections (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    lap_time_s    double precision not null,
    section       int not null,
    time_s        double precision not null,
    min_speed     double precision not null,
    max_speed     double precision not null
);
create index corner_driver_sections_output on analysis.corner_driver_sections (output_id);
create view analysis.corner_driver_sections_current as
select t.* from analysis.corner_driver_sections t join analysis.outputs o on o.id = t.output_id where o.current;

-- lowest speed within 60 m of each numbered turn (at most halfway to the next turn): the apex speed
create table analysis.corner_driver_turns (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    turn          text not null,
    turn_order    int not null,
    distance_m    double precision not null,
    apex_speed    double precision not null
);
create index corner_driver_turns_output on analysis.corner_driver_turns (output_id);
create view analysis.corner_driver_turns_current as
select t.* from analysis.corner_driver_turns t join analysis.outputs o on o.id = t.output_id where o.current;
