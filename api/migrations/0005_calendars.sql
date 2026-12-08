-- Calendars built by users (design §11.3): a calendar and its revisions; every save is a new revision. Drafts are seen
-- only by their author; a published calendar is listed for everyone at its current revision.
create table app.calendars (
    id                bigint generated always as identity primary key,
    owner_id          bigint not null references app.users(id) on delete cascade,
    title             text not null,
    status            text not null default 'draft' check (status in ('draft', 'published')),
    featured          boolean not null default false,
    current_revision  int not null default 1,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);
create index calendars_owner on app.calendars (owner_id);
create index calendars_published on app.calendars (status, featured, updated_at);

create table app.calendar_revisions (
    calendar_id  bigint not null references app.calendars(id) on delete cascade,
    revision     int not null,
    -- the document: title, philosophy, first season, permanent venues, rotations, each season line's races and dates
    document     jsonb not null,
    -- the check of this revision (rules broken, travel, warnings)
    check_result jsonb not null,
    created_at   timestamptz not null default now(),
    primary key (calendar_id, revision)
);
