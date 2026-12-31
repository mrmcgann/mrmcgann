-- A change such as any version might bring, for rehearsing updates (tests/updates/README.md; never one of ours): a column nobody has to
-- fill in, and a table of its own. The version before works with it as it is.
alter table lots add column rehearsal_note text;
create table rehearsal_notes (id bigint generated always as identity primary key, lot_id bigint not null, note text not null);
