-- The same car with an average driver in it: how many of a winner's races that driver would have won, since 1996.
create table analysis.same_car (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    driver_id text not null,
    -- none: all seasons since 1996 together
    season    integer,
    starts    integer not null,
    wins      integer not null,
    -- wins of an average driver in the same cars, and the 80 % range
    average   double precision not null,
    low       double precision not null,
    high      double precision not null,
    -- by the wins the driver added, among the careers or among the seasons
    place     integer not null
);
create unique index same_car_driver on analysis.same_car (output_id, driver_id, season) nulls not distinct;

create view analysis.same_car_current as
select t.* from analysis.same_car t join analysis.outputs o on o.id = t.output_id where o.current;
