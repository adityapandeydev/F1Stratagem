-- The long-run weather of every week of the year at every circuit (job calendar.climate), from 30 years of daily
-- Open-Meteo history. Shares are of years (weekly risks) or of days (rain). Week w = days 7(w-1)+1..7w of the year
-- (week 52 takes the year's last 8 or 9 days).
create table analysis.circuit_climate (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    circuit_id         text not null,
    week               int not null,
    years              int not null,
    snow_share         double precision not null,
    freeze_share       double precision not null,
    cold_share         double precision not null,
    heat_share         double precision not null,
    extreme_heat_share double precision not null,
    rain_day_share     double precision not null,
    tmax_p10           double precision not null,
    tmax_median        double precision not null,
    tmax_p90           double precision not null,
    tmin_median        double precision not null,
    timezone           text not null
);
create index circuit_climate_output on analysis.circuit_climate (output_id);
create view analysis.circuit_climate_current as
select t.* from analysis.circuit_climate t join analysis.outputs o on o.id = t.output_id where o.current;
