-- The most dominant cars: for every finished season since 1950 its cars with the drivers taken out, how far ahead the best one was, and
-- the season Grand Prix by Grand Prix. Distances are in usual gaps between two teammates of the time (1 = one such gap).

-- one row per season: its best car
create table analysis.dominant_seasons (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    season          int not null,
    races           int not null,
    team_id         text not null,
    second_id       text not null,
    -- ahead of the second best car and of the middle car, with the 80 % range
    lead            double precision not null, lead_lo double precision not null, lead_hi double precision not null,
    middle          double precision not null, middle_lo double precision not null, middle_hi double precision not null,
    -- share of the draws in which it was the best car
    p_best          double precision not null,
    -- some of the season's figures are as driven: too few drivers were linked through teammates to take them out
    as_driven       boolean not null,
    -- the lead over the best other car in one session, in usual gaps and in % of a lap; null: the session is not used
    qualifying_lead double precision, qualifying_pct double precision,
    race_lead       double precision, race_pct double precision,
    -- the average share of races won by the seasons' best cars with the closest lead
    alike_wins      double precision not null
);
create index dominant_seasons_output on analysis.dominant_seasons (output_id);

-- one row per season and car measured in every session used
create table analysis.dominant_cars (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    season     int not null,
    team_id    text not null,
    team_name  text not null,
    place      int not null,
    -- behind the season's best car
    behind     double precision not null,
    wins       int not null,
    -- starts that ended in a breakdown
    breakdowns int not null,
    starts     int not null
);
create index dominant_cars_output on analysis.dominant_cars (output_id, season);

-- one row per Grand Prix, session (both: the two together) and car: behind the weekend's best car as measured, and on the line through the season
create table analysis.dominant_races (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    season    int not null,
    event_key text not null,
    session   text not null check (session in ('both', 'qualifying', 'race')),
    team_id   text not null,
    behind    double precision,
    line      double precision
);
create index dominant_races_output on analysis.dominant_races (output_id, season, session);

create view analysis.dominant_seasons_current as
select t.* from analysis.dominant_seasons t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.dominant_cars_current as
select t.* from analysis.dominant_cars t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.dominant_races_current as
select t.* from analysis.dominant_races t join analysis.outputs o on o.id = t.output_id where o.current;
