-- The ratings have six categories: overtaking and defending are part of racecraft, mistakes are one of their own.
alter table app.rating_reviews drop constraint rating_reviews_category_check;
delete from app.rating_reviews where category in ('overtaking', 'defending');
alter table app.rating_reviews add constraint rating_reviews_category_check
    check (category in ('qualifying', 'race_pace', 'racecraft', 'consistency', 'result', 'mistakes', 'overall'));
