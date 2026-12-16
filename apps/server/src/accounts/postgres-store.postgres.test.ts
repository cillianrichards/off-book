// Runs against a real PostgreSQL named by OFF_BOOK_TEST_DATABASE_URL, as the game store's tests do.

import { after, before, describe } from 'node:test';

import pg from 'pg';

import { accountsContract } from '../testing/accounts-contract.ts';
import { PostgresAccountStore } from './postgres-store.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('PostgresAccountStore keeps the account store contract', { skip }, () => {
  let pool: pg.Pool;
  let store: PostgresAccountStore;
  const made = new Set<string>();

  before(() => {
    pool = new pg.Pool({ connectionString: url });
    store = new PostgresAccountStore(pool);
  });

  after(async () => {
    await pool.query('delete from users where id = any($1)', [[...made]]);
    await pool.end();
  });

  accountsContract(() => store, made);
});
