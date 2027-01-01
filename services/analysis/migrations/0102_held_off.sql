-- Every fight on track of every Grand Prix since 2018, from the side of the car in front: one car within three seconds behind another, lap
-- after lap, until it is past or no longer there.
create table analysis.race_fights (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    event_key    text not null,
    defender_id  text not null,
    attacker_id  text not null,
    -- its laps, and how far behind (s) the attacker was at the line before each of them
    laps         smallint[] not null,
    gaps         real[] not null,
    -- the chance that such a fight ends with a pass
    likely       double precision not null,
    -- the place the defender had after losing it on the last of the laps; null: held off
    lost_to      smallint
);
create index race_fights_event on analysis.race_fights (output_id, event_key);

-- Every starter of those races: the last lap in the data, and for a car that broke down the lap from which it was too slow to defend
-- (from there on nothing counts).
create table analysis.race_fight_cars (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    event_key    text not null,
    driver_id    text not null,
    last_lap     smallint,
    slowed_from  smallint
);
create index race_fight_cars_event on analysis.race_fight_cars (output_id, event_key);

create view analysis.race_fights_current as
select t.* from analysis.race_fights t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.race_fight_cars_current as
select t.* from analysis.race_fight_cars t join analysis.outputs o on o.id = t.output_id where o.current;
