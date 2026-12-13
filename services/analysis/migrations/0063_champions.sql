-- Champions and their cars: every season's cars from 1950 on one-lap pace with the driver taken out, how close the field
-- was, each title and its runner-up, and every driver's seasons and counting figures over four spans. One output as of the
-- latest race; ranges are 80 % (10th to 90th percentile of joint draws).

-- per season: the gap of the 2nd, 3rd, middle and last regular car to the quickest
create table analysis.champion_field (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    season        int not null,
    events        int not null,
    teams         int not null,
    second_pct    double precision, second_lo double precision, second_hi double precision,
    third_pct     double precision, third_lo double precision, third_hi double precision,
    middle_pct    double precision not null, middle_lo double precision not null, middle_hi double precision not null,
    last_pct      double precision not null, last_lo double precision not null, last_hi double precision not null,
    -- 2003-2005: one-lap qualifying in running order, a weaker measure
    weak          boolean not null,
    -- 1950-1995: no weather record, every session counted
    conditions    text not null
);
create index champion_field_output on analysis.champion_field (output_id);

-- per season and car: its gap to the quickest car (season median of its events), rank, and gap to the quickest other car
create table analysis.champion_cars (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    season        int not null,
    team_id       text not null,
    team_name     text not null,
    events        int not null,
    -- measured in at least half of the season's events; only regular cars are ranked
    regular       boolean not null,
    gap_pct       double precision not null, gap_lo double precision not null, gap_hi double precision not null,
    rank          int, rank_lo int, rank_hi int, of_teams int,
    p_fastest     double precision,
    vs_next_pct   double precision, vs_next_lo double precision, vs_next_hi double precision
);
create index champion_cars_output on analysis.champion_cars (output_id);

-- per driver and season: their main car, championship place and points
create table analysis.champion_driver_seasons (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    driver_id     text not null,
    driver_name   text not null,
    season        int not null,
    team_id       text not null,
    starts        int not null,
    place         int,
    points        double precision,
    champion      boolean not null
);
create index champion_driver_seasons_output on analysis.champion_driver_seasons (output_id, driver_id);

-- per title: the runner-up and the runner-up's car against the champion's (minus: the runner-up's car was quicker)
create table analysis.champion_titles (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    season          int not null,
    driver_id       text not null,
    team_id         text not null,
    runner_id       text not null,
    runner_name     text not null,
    runner_team_id  text not null,
    runner_team_name text not null,
    margin_points   double precision not null,
    same_team       boolean not null,
    car_diff_pct    double precision, car_diff_lo double precision, car_diff_hi double precision
);
create index champion_titles_output on analysis.champion_titles (output_id);

-- per driver and span (career, first12, titles, other): counting figures, their cars and the field over those seasons
create table analysis.champion_driver_spans (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    driver_id          text not null,
    span               text not null check (span in ('career', 'first12', 'titles', 'other')),
    first_season       int, last_season int,
    seasons            int not null,
    starts             int not null,
    titles             int not null,
    wins               int not null,
    podiums            int not null,
    fastest_laps       int not null,
    retirements        int not null,
    poles              int not null,
    pole_wins          int not null,
    front_rows         int not null,
    front_row_wins     int not null,
    back_starts        int not null,
    back_wins          int not null,
    -- seasons whose car was measured and ranked, and of those in the quickest car
    car_seasons        int not null,
    fastest_car_seasons int not null,
    -- averages over measured seasons, 2003-2005 left out
    avg_gap_pct        double precision,
    vs_next_titles_pct double precision,
    vs_next_other_pct  double precision,
    field_middle_pct   double precision,
    field_third_pct    double precision,
    best50_from        text, best50_to text,
    best50_wins        int, best50_podiums int, best50_poles int
);
create index champion_driver_spans_output on analysis.champion_driver_spans (output_id, driver_id);

create view analysis.champion_field_current as
select t.* from analysis.champion_field t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.champion_cars_current as
select t.* from analysis.champion_cars t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.champion_driver_seasons_current as
select t.* from analysis.champion_driver_seasons t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.champion_titles_current as
select t.* from analysis.champion_titles t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;
