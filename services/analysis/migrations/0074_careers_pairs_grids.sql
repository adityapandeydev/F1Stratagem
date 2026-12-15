-- Careers: every season a driver started, against the average driver of that season, with the typical career beside it; the best
-- three seasons and how sure they are; the typical driver by year in F1 and by age.
create table analysis.career_seasons (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session     text not null check (session in ('qualifying', 'race')),
    driver_id   text not null,
    season      int not null,
    year        int not null,
    comparisons int not null,
    -- % of lap time ahead of the average driver of the season; none with fewer than 5 comparisons (the reason says which)
    pct         double precision,
    pct_lo      double precision,
    pct_hi      double precision,
    typical_pct double precision,
    typical_lo  double precision,
    typical_hi  double precision,
    reason      text,
    check ((pct is null) = (reason is not null))
);
create index career_seasons_output on analysis.career_seasons (output_id, driver_id);
create view analysis.career_seasons_current as
select t.* from analysis.career_seasons t join analysis.outputs o on o.id = t.output_id where o.current;

-- the best three measured seasons in a row (the fastest drivers' rule), and the years in F1 they could lie in (80 %)
create table analysis.career_best (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    session      text not null check (session in ('qualifying', 'race')),
    driver_id    text not null,
    first_season int not null,
    last_season  int not null,
    first_year   int not null,
    last_year    int not null,
    year_lo      int not null,
    year_hi      int not null
);
create index career_best_output on analysis.career_best (output_id, driver_id);
create view analysis.career_best_current as
select t.* from analysis.career_best t join analysis.outputs o on o.id = t.output_id where o.current;

-- the typical driver: how far behind their own best at each year in F1 and at each age, % of lap time in the latest field
create table analysis.career_typical (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session    text not null check (session in ('qualifying', 'race')),
    axis       text not null check (axis in ('year', 'age')),
    at         int not null,
    behind_pct double precision not null,
    behind_lo  double precision not null,
    behind_hi  double precision not null
);
create index career_typical_output on analysis.career_typical (output_id);
create view analysis.career_typical_current as
select t.* from analysis.career_typical t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.career_peak (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    session   text not null check (session in ('qualifying', 'race')),
    axis      text not null check (axis in ('year', 'age')),
    peak      int not null,
    peak_lo   int not null,
    peak_hi   int not null,
    drivers   int not null
);
create index career_peak_output on analysis.career_peak (output_id);
create view analysis.career_peak_current as
select t.* from analysis.career_peak t join analysis.outputs o on o.id = t.output_id where o.current;

-- Teammate pairs with 15 sessions together or more: the quicker driver first, the gap pulled towards level by its uncertainty.
create table analysis.teammate_pairs (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    session        text not null check (session in ('qualifying', 'race')),
    driver_a       text not null,
    driver_b       text not null,
    first_season   int not null,
    last_season    int not null,
    -- the season and team of most sessions together (the page's comparison and colour)
    main_season    int not null,
    team_id        text not null,
    teams          text[] not null,
    sessions       int not null,
    ahead          int not null,
    gap_pct        double precision not null,
    gap_lo         double precision not null,
    gap_hi         double precision not null,
    one_sided_rank int not null,
    closest_rank   int not null
);
create index teammate_pairs_output on analysis.teammate_pairs (output_id);
create view analysis.teammate_pairs_current as
select t.* from analysis.teammate_pairs t join analysis.outputs o on o.id = t.output_id where o.current;

-- Champions: the season's place among every season by the middle and by the last car's gap (1 = closest), with its 80 % range.
alter table analysis.champion_field
    add column middle_rank int, add column middle_rank_lo int, add column middle_rank_hi int,
    add column last_rank int, add column last_rank_lo int, add column last_rank_hi int;
create or replace view analysis.champion_field_current as
select t.* from analysis.champion_field t join analysis.outputs o on o.id = t.output_id where o.current;
