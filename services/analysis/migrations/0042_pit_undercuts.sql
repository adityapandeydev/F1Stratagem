-- Undercuts and overcuts of every race and sprint from 2018: two cars within 3 s, the second stopping 1 to 5 laps after
-- the first, all green, no long stops. Gaps: first car's lap end minus the other's (positive: the first car behind),
-- at the end of the lap before the first in-lap and at the end of the second car's out-lap.
create table analysis.pit_undercuts (
    output_id         bigint not null references analysis.outputs(id) on delete cascade,
    session_id        text not null,
    event_key         text not null,
    season            int not null,
    round             int not null,
    session           text not null check (session in ('race', 'sprint')),
    first_number      text not null,
    first_code        text not null,
    first_id          text,
    first_team_name   text not null,
    first_team_id     text,
    first_lap         int not null,
    first_compound    text,
    first_fresh       boolean,
    first_pit_lane_s  double precision,
    second_number     text not null,
    second_code       text not null,
    second_id         text,
    second_team_name  text not null,
    second_team_id    text,
    second_lap        int not null,
    second_compound   text,
    second_fresh      boolean,
    second_pit_lane_s double precision,
    gap_before_s      double precision not null,
    gap_after_s       double precision not null
);
create index pit_undercuts_output on analysis.pit_undercuts (output_id);
create view analysis.pit_undercuts_current as
select u.* from analysis.pit_undercuts u join analysis.outputs o on o.id = u.output_id where o.current;
