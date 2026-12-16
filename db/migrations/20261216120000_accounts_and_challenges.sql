-- migrate:up

-- Players (P2-02). Off Book's own id is the key everywhere; only `identity` knows about Lichess (D-09).
create table users (
  -- Eight letters and digits when Off Book makes one; tests use short readable ids.
  id text primary key check (id ~ '^[0-9A-Za-z_-]{1,32}$'),
  -- Chosen at first sign-in, under lila's username rules: 2 to 20 characters, a letter first and a letter or
  -- digit last, with letters, digits, `_` and `-` between. Unique ignoring case.
  handle text not null check (handle ~ '^[A-Za-z][A-Za-z0-9_-]{0,18}[A-Za-z0-9]$'),
  -- Read from Lichess at every sign-in (D-17); absent when the Lichess account has none.
  email text,
  status text not null default 'active' check (status in ('active', 'closed')),
  consecutive_aborts integer not null default 0 check (consecutive_aborts >= 0),
  created_at timestamptz not null
);

create unique index users_handle_lower on users (lower(handle));

-- The only table that refers to another site's accounts.
create table identity (
  provider text not null check (provider in ('lichess')),
  provider_account_id text not null,
  user_id text not null references users on delete cascade,
  linked_at timestamptz not null,
  primary key (provider, provider_account_id)
);

create index identity_by_user on identity (user_id);

-- Off Book's own sessions. The browser holds a random token; only its SHA-256 is kept here.
create table session (
  token_sha256 text primary key check (token_sha256 ~ '^[0-9a-f]{64}$'),
  user_id text not null references users on delete cascade,
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > created_at)
);

create index session_by_user on session (user_id);

-- A first sign-in waiting for its player to choose a handle; the account is made only once they have.
create table sign_up (
  token_sha256 text primary key check (token_sha256 ~ '^[0-9a-f]{64}$'),
  provider text not null check (provider in ('lichess')),
  provider_account_id text not null,
  email text,
  expires_at timestamptz not null
);

-- The foreign keys the game table was waiting for (20261108223000_game.sql). Not checked against rows
-- already there, which in a development database may name test players that never signed in.
alter table game add constraint game_white_user foreign key (white_id) references users not valid;
alter table game add constraint game_black_user foreign key (black_id) references users not valid;

-- Challenge links (P2-13). Once accepted, the game takes the challenge's id, as in lila.
create table challenge (
  id text primary key check (id ~ '^[0-9A-Za-z]{8}$'),
  creator_id text not null references users,
  initial_fen text not null,
  initial_seconds integer not null check (initial_seconds >= 0),
  increment_seconds integer not null check (increment_seconds >= 0),
  -- The creator's colour; random is settled when the challenge is accepted.
  colour text not null check (colour in ('white', 'black', 'random')),
  status text not null check (status in ('open', 'accepted', 'cancelled')),
  accepted_by text references users,
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > created_at),
  check ((status = 'accepted') = (accepted_by is not null)),
  check (accepted_by is null or accepted_by <> creator_id)
);

-- migrate:down

do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
