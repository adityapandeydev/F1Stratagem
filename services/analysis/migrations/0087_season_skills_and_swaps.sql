-- Driver skills as everything up to the end of a season says, and nothing after it (job skills.season_end); one output per season.
create table analysis.season_skill_fits (
    output_id        bigint primary key references analysis.outputs(id) on delete cascade,
    season           int not null,
    as_of_event      text not null,
    race_comparisons int not null,
    quali_comparisons int not null,
    -- the correlation of drivers' true race and qualifying skills and their spreads, from teammate differences
    teammate_pairs   int not null,
    rho              double precision not null,
    tau_race_pct     double precision not null,
    tau_quali_pct    double precision not null
);
create view analysis.season_skill_fits_current as
select t.* from analysis.season_skill_fits t join analysis.outputs o on o.id = t.output_id where o.current;

-- the skills and wet adjustments of the season's drivers; cov: the covariance with every row of the same kind, by pos
create table analysis.season_skills (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    season      int not null,
    kind        text not null check (kind in ('race', 'qualifying')),
    pos         int not null,
    param       text not null check (param in ('skill', 'wet')),
    driver_id   text not null,
    comparisons int not null,
    mean_pct    double precision not null,
    sd_pct      double precision not null,
    cov         double precision[] not null,
    primary key (output_id, kind, pos)
);
create view analysis.season_skills_current as
select t.* from analysis.season_skills t join analysis.outputs o on o.id = t.output_id where o.current;

-- the mean skill of the field of each season so far in this fit: two fits have different middles
create table analysis.season_skill_levels (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    season       int not null,
    field_season int not null,
    kind         text not null check (kind in ('race', 'qualifying')),
    mean_pct     double precision not null,
    primary key (output_id, field_season, kind)
);
create view analysis.season_skill_levels_current as
select t.* from analysis.season_skill_levels t join analysis.outputs o on o.id = t.output_id where o.current;

-- A season simulated lap by lap with a driver in another car (job swap.season); one output per season since 2018.
create table analysis.driver_swap_seasons (
    output_id   bigint primary key references analysis.outputs(id) on delete cascade,
    season      int not null,
    as_of_event text not null,
    draws       int not null,
    content     text not null     -- what the simulations were made from and with
);
create view analysis.driver_swap_seasons_current as
select t.* from analysis.driver_swap_seasons t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_swaps (
    output_id      bigint not null references analysis.driver_swap_seasons(output_id) on delete cascade,
    season         int not null,
    team_id        text not null,     -- the car
    replaced_id    text not null,     -- the driver who was in it; the driver themself: their season as it was
    driver_id      text not null,
    driver_season  int not null,      -- the driver is as good as in this season
    -- a driver of another season: the skills they were taken from
    skills_output  bigint references analysis.outputs(id) on delete cascade,
    asked_at       timestamptz,       -- worked out because somebody asked for it; null: part of the season's table
    races          int not null,      -- Grands Prix in the seat
    average_finish double precision,  -- over the Grands Prix the car was classified in
    retired_rate   double precision not null,
    place_probs    real[] not null,   -- chance of each place in a Grand Prix, P1 first; with retired_rate they add up to 1
    points_p10     double precision not null,  -- the driver's whole season
    points_p50     double precision not null,
    points_p90     double precision not null,
    title_probs    real[] not null,   -- chance of each championship place
    primary key (output_id, team_id, replaced_id, driver_id, driver_season)
);
create index driver_swaps_skills on analysis.driver_swaps (skills_output);
create index driver_swaps_asked on analysis.driver_swaps (asked_at);
create view analysis.driver_swaps_current as
select t.* from analysis.driver_swaps t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_swap_races (
    output_id     bigint not null,
    team_id       text not null,
    replaced_id   text not null,
    driver_id     text not null,
    driver_season int not null,
    event_key     text not null,
    place_probs   real[] not null,
    retired_prob  real not null,      -- 1 where the car really broke down or was disqualified
    average_finish real,
    points        real not null,      -- the Grand Prix only, no sprint
    primary key (output_id, event_key, team_id, replaced_id, driver_id, driver_season),
    foreign key (output_id, team_id, replaced_id, driver_id, driver_season) references analysis.driver_swaps on delete cascade
);
create index driver_swap_races_swap on analysis.driver_swap_races (output_id, team_id, replaced_id, driver_id, driver_season);
