// Runs against a real PostgreSQL named by OFF_BOOK_TEST_DATABASE_URL, as the game store's tests do.

import { randomBytes } from 'node:crypto';
import { after, before, describe } from 'node:test';

import pg from 'pg';

import { challengesContract } from '../testing/challenges-contract.ts';
import { ensureUsers, removeUsers } from '../testing/postgres-users.ts';
import { PostgresChallengeStore } from './postgres-store.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('PostgresChallengeStore keeps the challenge store contract', { skip }, () => {
  let pool: pg.Pool;
  let store: PostgresChallengeStore;
  const made = new Set<string>();
  const run = randomBytes(3).toString('hex');
  const players = [`creator-${run}`, `taker-${run}`, `other-${run}`] as const;

  before(async () => {
    pool = new pg.Pool({ connectionString: url });
    store = new PostgresChallengeStore(pool);
    await ensureUsers(pool, players);
  });

  after(async () => {
    await pool.query('delete from challenge where id = any($1)', [[...made]]);
    await removeUsers(pool, players);
    await pool.end();
  });

  challengesContract(() => store, players, made);
});
