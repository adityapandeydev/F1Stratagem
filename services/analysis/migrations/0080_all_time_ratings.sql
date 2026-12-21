-- The all-time rating: every driver since 1950 with the rating after the last race and, from 25 races, the highest one held after a
-- race (from the 20th on), each with its likely range; how the races ended; and every change with the parts it is made of.
create table analysis.all_time_ratings (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    driver_id    text not null,
    races        int not null,
    first_season int not null,
    last_season  int not null,
    finished     int not null,
    own_mistakes int not null,
    collisions   int not null,
    -- stops that were not the driver's doing
    not_own      int not null,
    peak         double precision,
    peak_lo      double precision,
    peak_hi      double precision,
    peak_event   text,
    peak_team    text,
    final        double precision not null,
    final_lo     double precision not null,
    final_hi     double precision not null,
    final_event  text not null,
    final_team   text not null,
    primary key (output_id, driver_id),
    check (finished + own_mistakes + collisions + not_own = races),
    check ((peak is null) = (races < 25) and (peak is null) = (peak_event is null)),
    check (peak >= final)
);
create view analysis.all_time_ratings_current as
select t.* from analysis.all_time_ratings t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.all_time_changes (
    output_id           bigint not null references analysis.outputs(id) on delete cascade,
    event_key           text not null,
    session             text not null check (session in ('race', 'sprint')),
    driver_id           text not null,
    -- after the contest
    rating              double precision not null,
    change              double precision not null,
    race_teammate       double precision not null,
    race_field          double precision not null,
    gap_teammate        double precision not null,
    gap_field           double precision not null,
    qualifying_teammate double precision not null,
    qualifying_field    double precision not null,
    newcomer_limit      double precision not null,
    teammate_rule       double precision not null,
    primary key (output_id, event_key, session, driver_id)
);
create view analysis.all_time_changes_current as
select t.* from analysis.all_time_changes t join analysis.outputs o on o.id = t.output_id where o.current;
