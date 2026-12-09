-- Driver ratings (job ratings.drivers): every Grand Prix from 2018 rated in race order (priors and models from earlier races
-- only), per driver the seven category scores (0-100) and the overall (0-10), the evidence behind each category, the battles
-- behind overtaking and defending, the season means and the run's constants. Only 2026 is published.
create table analysis.driver_ratings (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    event_key   text not null,
    season      int not null,
    round       int not null,
    driver_id   text not null,
    driver_code text not null,
    team_id     text,
    overall     double precision not null,
    qualifying  double precision not null,
    race_pace   double precision not null,
    racecraft   double precision not null,
    consistency double precision not null,
    result      double precision not null,
    overtaking  double precision not null,
    defending   double precision not null
);
create index driver_ratings_output on analysis.driver_ratings (output_id, season);
create view analysis.driver_ratings_current as
select t.* from analysis.driver_ratings t join analysis.outputs o on o.id = t.output_id where o.current;

-- Per driver, Grand Prix and category: the race's evidence (m, v; null = none), the prior, the posterior, the score, and
-- what the evidence was made of (plain text).
create table analysis.driver_rating_evidence (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    event_key  text not null,
    driver_id  text not null,
    category   text not null,
    m          double precision,
    v          double precision,
    prior_mean double precision not null,
    prior_var  double precision not null,
    post_mean  double precision not null,
    score      double precision not null,
    detail     text not null
);
create index driver_rating_evidence_output on analysis.driver_rating_evidence (output_id, event_key);
create view analysis.driver_rating_evidence_current as
select t.* from analysis.driver_rating_evidence t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_rating_battles (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    event_key text not null,
    attacker  text not null,
    defender  text not null,
    first_lap int not null,
    laps      int not null,
    pace_diff double precision not null,
    tyre_diff double precision not null,
    p         double precision not null,
    passed    boolean not null
);
create index driver_rating_battles_output on analysis.driver_rating_battles (output_id, event_key);
create view analysis.driver_rating_battles_current as
select t.* from analysis.driver_rating_battles t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_rating_seasons (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    season      int not null,
    driver_id   text not null,
    driver_code text not null,
    team_id     text,
    races       int not null,
    overall     double precision not null,
    qualifying  double precision not null,
    race_pace   double precision not null,
    racecraft   double precision not null,
    consistency double precision not null,
    result      double precision not null,
    overtaking  double precision not null,
    defending   double precision not null
);
create index driver_rating_seasons_output on analysis.driver_rating_seasons (output_id, season);
create view analysis.driver_rating_seasons_current as
select t.* from analysis.driver_rating_seasons t join analysis.outputs o on o.id = t.output_id where o.current;

-- The run's fixed numbers: per category c0, tau and weight; per season the fitted models (plain text).
create table analysis.driver_rating_constants (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    name      text not null,
    season    int,
    value     text not null
);
create view analysis.driver_rating_constants_current as
select t.* from analysis.driver_rating_constants t join analysis.outputs o on o.id = t.output_id where o.current;
