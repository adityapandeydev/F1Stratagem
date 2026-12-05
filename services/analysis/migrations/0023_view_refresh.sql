-- Views select r.* as of their creation: recreate the one whose table gained columns (0021) so it shows them.
create or replace view analysis.car_quali_drivers_current as
select r.* from analysis.car_quali_drivers r join analysis.outputs o on o.id = r.output_id where o.current;
