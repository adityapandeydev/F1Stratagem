-- Car performance envelope per dry qualifying and sprint qualifying session (job telemetry.envelope).
create table analysis.envelope_sessions (
    output_id         bigint not null references analysis.outputs(id) on delete cascade,
    session_id        text not null,
    event_key         text not null,
    season            int not null,
    round             int not null,
    session           text not null,
    measured          boolean not null default false,
    reason            text,
    sample_hz         double precision,
    zones             int,
    corners           int,
    reference_drivers text[],
    -- circuit demand of the reference lap: full-throttle share of the lap time in the five speed bands,
    -- braking zones per km in the three entry bands, corners per km in the three apex bands
    demand            double precision[]
);
create index envelope_sessions_output on analysis.envelope_sessions (output_id);
create view analysis.envelope_sessions_current as
select t.* from analysis.envelope_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

-- Per driver (null = not measured): acceleration at full throttle (m/s^2) at 100-150, 150-200, 200-250, 250-300 and
-- 300+ km/h; braking (m/s^2) from 250+, 150-250, under 150 km/h; cornering (lateral m/s^2 at the apex) in corners taken
-- under 120, 120-200, 200+ km/h; fade: acceleration late in long full-throttle stretches minus early (m/s^2).
create table analysis.envelope_drivers (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    laps_used     int not null,
    accel         double precision[] not null,
    braking       double precision[] not null,
    cornering     double precision[] not null,
    fade          double precision
);
create index envelope_drivers_output on analysis.envelope_drivers (output_id);
create view analysis.envelope_drivers_current as
select t.* from analysis.envelope_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
