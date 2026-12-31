-- How much every race since 1996 is worth watching again, in three lists, and what each place in them comes from. Scores and parts are
-- 0 to 100: the share of all races that have less of it.
create table analysis.rewatch_races (
    output_id        bigint not null references analysis.outputs(id) on delete cascade,
    event_key        text not null,
    -- the place over all three lists: the best of the race's places in them
    place            integer not null,
    kind             text not null check (kind in ('thriller', 'comeback', 'masterclass')),
    thriller         double precision not null,
    thriller_place   integer not null,
    comeback         double precision,
    comeback_place   integer,
    masterclass      double precision,
    masterclass_place integer,
    -- laps on which nobody had half a chance to win, and the last of them
    open_laps        integer not null,
    open_last        integer not null,
    open_part        double precision not null,
    -- how often the favourite changed
    changes          integer not null,
    changes_part     double precision not null,
    -- how small the winner's chance once was (the chance is in win_chance_races)
    lowest_part      double precision not null,
    -- the most cars one driver was behind and still beat, who, and the place that driver had fallen to
    climb            integer not null,
    climb_id         text,
    climb_place      integer,
    climb_part       double precision not null,
    -- rain in the race, and how often the whole field was slowed after the first lap
    rain             boolean not null,
    slowed           integer not null,
    slowed_part      double precision not null,
    -- passes on the track, known from 2018
    passes           integer,
    passes_part      double precision,
    -- the winner's lap times: ahead of the next driver and of the teammate (s a lap), laps quicker than everyone of those compared,
    -- and ahead of the next driver in the last third (s a lap)
    ahead            double precision,
    ahead_part       double precision,
    teammate         double precision,
    teammate_part    double precision,
    quickest         integer,
    compared         integer,
    quickest_part    double precision,
    ahead_late       double precision,
    ahead_late_part  double precision,
    -- how open the race was after every lap (100: nobody had a chance), and in a masterclass how far ahead the winner's pace was
    open_line        smallint[] not null,
    ahead_line       smallint[]
);
create index rewatch_races_output on analysis.rewatch_races (output_id, event_key);

create view analysis.rewatch_races_current as
select t.* from analysis.rewatch_races t join analysis.outputs o on o.id = t.output_id where o.current;
