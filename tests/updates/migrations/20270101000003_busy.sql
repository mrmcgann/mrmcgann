-- One that needs every listing's table to itself for a moment (rehearsals only), while somebody else has hold of it.
alter table lots add column rehearsal_busy int not null default 0;
