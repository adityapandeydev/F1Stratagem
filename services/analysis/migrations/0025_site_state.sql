-- Whether the site is live. The launch baseline (development history removed, every card at version 1) writes the one row,
-- and refuses to run when it exists.
create table analysis.site_state (
    id           int primary key check (id = 1),
    launched_at  timestamptz not null default now(),
    note         text not null default ''
);
