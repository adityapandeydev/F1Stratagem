-- The climate table by race weekend instead of week of the year (job calendar.climate, algorithm 3). Weekend 1 is the first of
-- March and weekend 42 the second of December: in each year the Sunday nearest to 1 March + 7(weekend-1) days, with the Friday
-- and Saturday before it. Everything is computed again from the daily history.
drop view analysis.circuit_climate_current;
drop table analysis.circuit_climate;
create table analysis.circuit_climate (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    circuit_id         text not null,
    weekend            int not null check (weekend between 1 and 42),
    years              int not null,
    snow_share         double precision not null, -- shares of years with such a day from Friday to Sunday
    freeze_share       double precision not null,
    cold_share         double precision not null,
    heat_share         double precision not null,
    extreme_heat_share double precision not null,
    rain_day_share     double precision not null, -- share of days with 1 mm or more, within 10 days of the Sunday
    tmax_p10           double precision not null, -- daily tops and lows of the Monday to Sunday
    tmax_median        double precision not null,
    tmax_p90           double precision not null,
    tmin_median        double precision not null,
    timezone           text not null
);
create index circuit_climate_output on analysis.circuit_climate (output_id);
create view analysis.circuit_climate_current as
select t.* from analysis.circuit_climate t join analysis.outputs o on o.id = t.output_id where o.current;
