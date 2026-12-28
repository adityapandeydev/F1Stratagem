-- A change of the all-time rating is solved from the results and the speeds together, so it has no parts that add up.
drop view analysis.all_time_changes_current;
alter table analysis.all_time_changes
    drop column race_teammate, drop column race_field, drop column gap_teammate, drop column gap_field,
    drop column qualifying_teammate, drop column qualifying_field, drop column newcomer_limit, drop column teammate_rule;
create view analysis.all_time_changes_current as
select t.* from analysis.all_time_changes t join analysis.outputs o on o.id = t.output_id where o.current;
