-- One that can't be made (rehearsals only): half of it's right, and then it asks for something that isn't there. None of it's kept.
create table rehearsal_half (id bigint primary key);
alter table no_such_table add column x int;
