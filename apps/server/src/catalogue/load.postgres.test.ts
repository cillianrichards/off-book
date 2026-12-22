// Runs against a real PostgreSQL named by OFF_BOOK_TEST_DATABASE_URL. Pool rows cannot be deleted, so each
// run uses version numbers far above any real one.

import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { after, before, describe, test } from 'node:test';

import pg from 'pg';

import { loadPool } from './load.ts';
import type { PublishedPool } from './pool-file.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

const position = (fen: string) => ({
  // a negative gap is real: see the 22 December migration
  fen,
  ply: 9,
  eval_cp: -80,
  shallow_eval_cp: -60,
  best_move_gap_cp: -3,
  rarity_score: 0.0004,
});

const pool = (version: number, fens: string[]): PublishedPool => ({
  manifest: {
    version,
    publishedAt: '2026-12-22T12:00:00+00:00',
    engine: { buildHash: 'abc', bench: 1, network: 'net' },
    search: {},
    filters: {},
    positions: fens.length,
    sha256: 'a'.repeat(64),
  },
  positions: fens.map(position),
});

describe('loading a pool into PostgreSQL', { skip }, () => {
  let db: pg.Pool;
  const version = randomInt(1_000_000, 2_000_000_000);
  const count = async (table: string, column: string, of: number) =>
    (await db.query(`select count(*)::int as n from ${table} where ${column} = $1`, [of])).rows[0].n;

  before(() => {
    db = new pg.Pool({ connectionString: url });
  });
  after(async () => {
    await db.end();
  });

  test('writes the version and its positions once', async () => {
    assert.equal(await loadPool(db, pool(version, ['a', 'b'])), 'loaded');
    assert.equal(await loadPool(db, pool(version, ['a', 'b', 'c'])), 'alreadyPresent');
    assert.equal(await count('position', 'pool_version', version), 2);
  });

  test('writes nothing when a position is refused', async () => {
    await assert.rejects(loadPool(db, pool(version + 1, ['a', 'a'])));
    assert.equal(await count('pool_version', 'version', version + 1), 0);
  });
});
