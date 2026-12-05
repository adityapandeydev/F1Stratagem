-- Ingredients of the car-only race and qualifying measurements, stored exactly (JSON text) for the combined index, and the
-- combined weekend indexes (measurements 5 and 6), one output per season from 2018.
create table analysis.car_race_ingredients (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    event_key     text not null,
    counted_race  boolean not null,
    ingredients   text not null
);
create index car_race_ingredients_output on analysis.car_race_ingredients (output_id);

create table analysis.car_quali_ingredients (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    event_key    text not null,
    session      text not null,
    ingredients  text not null
);
create index car_quali_ingredients_output on analysis.car_quali_ingredients (output_id);

-- One row per team, weekend and measure. input = 'both' (in the combined ranking) or a single input beside it.
create table analysis.combined_pace (
    output_id                 bigint not null references analysis.outputs(id) on delete cascade,
    event_key                 text not null,
    season                    int not null,
    measure                   text not null check (measure in ('M5 team', 'M6 car-only')),
    team_id                   text not null,
    input                     text not null,
    gap_pct                   double precision not null,
    w_qualifying              double precision,
    q_ref                     double precision,
    r_ref                     double precision,
    contrib_qualifying        double precision,
    contrib_race              double precision,
    lo80                      double precision,
    hi80                      double precision,
    p_quickest                double precision,
    rank_lo80                 int,
    rank_hi80                 int,
    gap_equal_weight          double precision,
    gap_common_weight         double precision,
    vs_combined_leader_lo80   double precision,
    vs_combined_leader_hi80   double precision,
    both_rules_pass           boolean not null,
    source_gap_pct            double precision,
    source_lo80               double precision,
    source_hi80               double precision,
    source                    text
);
create index combined_pace_output on analysis.combined_pace (output_id);
create index combined_pace_event on analysis.combined_pace (event_key);

create table analysis.combined_season (
    output_id                     bigint not null references analysis.outputs(id) on delete cascade,
    season                        int not null,
    measure                       text not null,
    as_of_event                   text not null,
    view                          text not null check (view in ('both inputs', 'any input')),
    team_id                       text not null,
    weekends                      int not null,
    mean_pct                      double precision not null,
    median_pct                    double precision not null,
    median_equal_weight           double precision,
    median_common_weight          double precision,
    mean_w_qualifying             double precision,
    rebased_mean_pct              double precision not null,
    rebased_median_pct            double precision not null,
    rebased_median_equal_weight   double precision,
    rebased_median_common_weight  double precision
);
create index combined_season_output on analysis.combined_season (output_id);

create view analysis.combined_pace_current as
select r.* from analysis.combined_pace r join analysis.outputs o on o.id = r.output_id where o.current;
create view analysis.combined_season_current as
select r.* from analysis.combined_season r join analysis.outputs o on o.id = r.output_id where o.current;
