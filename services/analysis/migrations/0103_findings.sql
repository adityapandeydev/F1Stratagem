-- The five things every Grand Prix since 2018 showed: of every kind of finding the race's best, and of those the rarest.
create table analysis.race_findings (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    event_key  text not null,
    -- 1: the rarest
    place      smallint not null,
    kind       text not null check (kind in ('turn', 'pole', 'undercut', 'neutral', 'slump', 'held_off', 'traffic', 'start', 'climb', 'passes', 'pace', 'stop', 'stint', 'out')),
    -- whom it is about, and the other driver in it
    driver_id  text,
    other_id   text,
    -- the lap it happened on; none: over the whole race
    lap        smallint,
    -- so many of the races up to this one that can be compared had as much
    had        integer not null,
    races      integer not null,
    figures    jsonb not null
);
create index race_findings_event on analysis.race_findings (output_id, event_key);

create view analysis.race_findings_current as
select t.* from analysis.race_findings t join analysis.outputs o on o.id = t.output_id where o.current;
