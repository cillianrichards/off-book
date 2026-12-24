// Against a real PostgreSQL, as the other PostgreSQL tests are, in a schema of its own.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { freshSchema } from '../testing/postgres-schema.ts';
import { findPosition } from './positions.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('finding a position (P3-13)', { skip }, () => {
  let schema: Awaited<ReturnType<typeof freshSchema>>;

  before(async () => {
    schema = await freshSchema(url as string);
    await schema.db.query(
      `insert into pool_version (version, engine_build_hash, engine_bench, engine_network, search_settings,
         filter_settings, file_sha256, published_at)
       values (1, 'abc', 2497913, 'nn-1a298aa575a0.nnue',
         '{"nodes": 100000, "multipv": 3, "hash_mb": 16, "threads": 1, "shallow_nodes": 10000}', '{}',
         repeat('a', 64), now())`,
    );
  });

  after(async () => {
    await schema.drop();
  });

  test('gives its eval and how to repeat the search, and nothing for an unknown id', async () => {
    const { rows } = await schema.db.query<{ id: string }>(
      `insert into position (pool_version, fen, ply, eval_cp, shallow_eval_cp, rarity_score)
       values (1, 'fen', 8, -40, -20, 0.0001) returning id::text`,
    );
    const id = rows[0]?.id as string;
    const find = findPosition(schema.db);
    assert.deepEqual(await find(id), {
      id,
      poolVersion: 1,
      fen: 'fen',
      evalCp: -40,
      search: { nodes: 100_000, multipv: 3, hashMb: 16, threads: 1 },
      engine: { bench: 2_497_913, network: 'nn-1a298aa575a0.nnue' },
    });
    assert.equal(await find('999999999'), undefined);
    assert.equal(await find("1' or '1'='1"), undefined);
  });
});
