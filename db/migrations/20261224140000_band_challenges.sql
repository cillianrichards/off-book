-- migrate:up

-- P3-12: a challenge's position is drawn from the pool when it is accepted, so it carries the creator's band
-- and side in place of a FEN and a colour. Challenges still open were made for a FEN, so they are withdrawn.

update challenge set status = 'cancelled' where status = 'open';

alter table challenge
  add column band text not null default 'balanced' check (band in ('balanced', 'better', 'worse')),
  drop column initial_fen,
  drop column colour;
alter table challenge alter column band drop default;

-- migrate:down

-- Forward-only (P0-04): a mistake is fixed by a new migration, so rolling back always fails.
do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
