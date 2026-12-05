-- Car-only race pace (measurement 3), one output per race from 2018: each team's race pace with its drivers' skills removed,
-- quickest car = 0, 80 % range and P(quickest) from joint draws. Inputs pinned: the exact team race pace output of the race and
-- the exact unified teammate-table outputs (every season up to the race's, and 2018-2025 for the historical variance calibration).
create table analysis.car_race_pace (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    season             int not null,
    team_id            text not null,
    counted_race       boolean not null,
    unmeasured         text,
    car_gap_pct        double precision,
    car_gap_s          double precision,
    lo80               double precision,
    hi80               double precision,
    p_quickest         double precision,
    drivers            text not null,
    flags              text not null,
    -- strongly linked: every driver used is in the main teammate grid, off any bridge side, dry-skill SD <= 0.25 %
    strongly_linked    boolean not null,
    -- the publication rule (C): as above, but a bridge-side driver passes when its SD relative to the weekend's non-bridge
    -- main-grid drivers (skill prior removed) is <= 0.25 %
    strongly_linked_c  boolean not null
);
create index car_race_pace_output on analysis.car_race_pace (output_id);
create index car_race_pace_event on analysis.car_race_pace (event_key);

create table analysis.car_race_pace_drivers (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    team_id            text not null,
    driver_id          text not null,
    seen               boolean not null,
    wet_share          double precision not null,
    skill_term         double precision not null,
    dry_skill_sd       double precision not null,
    in_main            boolean not null,
    bridge_side        boolean not null,
    rel_sd             double precision,
    strongly_linked    boolean not null,
    strongly_linked_c  boolean not null
);
create index car_race_pace_drivers_output on analysis.car_race_pace_drivers (output_id);

create view analysis.car_race_pace_current as
select c.* from analysis.car_race_pace c join analysis.outputs o on o.id = c.output_id where o.current;
create view analysis.car_race_pace_drivers_current as
select d.* from analysis.car_race_pace_drivers d join analysis.outputs o on o.id = d.output_id where o.current;
