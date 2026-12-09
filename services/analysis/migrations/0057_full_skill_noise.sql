-- The race-day spreads in force each season (calibration.rs), so a reader can combine a car's drivers exactly as the car-only
-- pace does: race noise per driver = c x (stated range variance) + tau^2 / 2, qualifying noise = tau_q^2 / 2 (dry or wet).
create table analysis.full_skill_noise (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    season    int not null,
    c         double precision not null,
    tau       double precision not null,
    tau_q_dry double precision not null,
    tau_q_wet double precision not null
);
create index full_skill_noise_output on analysis.full_skill_noise (output_id);
create view analysis.full_skill_noise_current as
select t.* from analysis.full_skill_noise t join analysis.outputs o on o.id = t.output_id where o.current;
