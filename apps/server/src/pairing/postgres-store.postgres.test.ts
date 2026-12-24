// Runs against a real PostgreSQL named by OFF_BOOK_TEST_DATABASE_URL, in a schema of its own.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { pairingsContract, type Fixtures } from '../testing/pairings-contract.ts';
import { freshSchema } from '../testing/postgres-schema.ts';
import { ensureUsers } from '../testing/postgres-users.ts';
import { PostgresPairingStore } from './postgres-store.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('PostgresPairingStore keeps the pairing store contract', { skip }, () => {
  let schema: Awaited<ReturnType<typeof freshSchema>>;
  let store: PostgresPairingStore;
  let fixtures: Fixtures;

  before(async () => {
    schema = await freshSchema(url!);
    store = new PostgresPairingStore(schema.db);
    await ensureUsers(schema.db, ['alice', 'bob']);
    await schema.db.query(
      `insert into pool_version (version, engine_build_hash, engine_bench, engine_network, search_settings,
         filter_settings, file_sha256, published_at)
       values (1, 'abc', 1, 'net', '{}', '{}', repeat('a', 64), now())`,
    );
    const { rows } = await schema.db.query<{ id: string }>(
      `insert into position (pool_version, fen, ply, eval_cp, shallow_eval_cp, rarity_score)
       select 1, fen, 9, 0, 0, 0.0001 from unnest(array['a', 'b', 'c']) as fen returning id::text`,
    );
    const [a, b, c] = rows.map(row => row.id);
    fixtures = { users: ['alice', 'bob'], positions: [a!, b!, c!] };
  });
  after(async () => {
    await schema.drop();
  });

  pairingsContract(
    () => store,
    () => fixtures,
  );

  test('refuses bands that do not meet', async () => {
    await assert.rejects(
      schema.db.query(`update pairing set second_band = 'better' where id = 'pairing1'`),
      /check constraint/,
    );
  });
});
