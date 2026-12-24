// Runs against a real PostgreSQL at the latest migration, named by OFF_BOOK_TEST_DATABASE_URL: CI's stack job
// sets it (`pnpm --filter @off-book/server test:postgres`); without it these tests are skipped. They touch
// only the rows they create, and delete them afterwards.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import pg from 'pg';

import { freshSchema } from '../testing/postgres-schema.ts';
import { removeUsers, withPlayers } from '../testing/postgres-users.ts';
import { sampleRecord, storeContract } from '../testing/store-contract.ts';
import { PostgresGameStore } from './postgres-store.ts';
import type { GameStore } from './store.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('PostgresGameStore', { skip }, () => {
  let pool: pg.Pool;
  let store: GameStore;
  const made = new Set<string>();
  const players = new Set<string>();

  before(() => {
    pool = new pg.Pool({ connectionString: url });
    store = withPlayers(new PostgresGameStore(pool), pool, players);
  });

  after(async () => {
    await pool.query('delete from game where id = any($1)', [[...made]]);
    await removeUsers(pool, players);
    await pool.end();
  });

  describe('keeps the store contract', () => {
    storeContract(() => store, made);
  });

  test('saves each ending a player can choose (P2-21 to P2-23)', async () => {
    const endings = [
      ['0-1', 'resign'],
      ['1/2-1/2', 'agreement'],
      ['1/2-1/2', 'threefoldRepetition'],
      ['1/2-1/2', 'insufficientMaterialClaim'],
    ] as const;
    for (const [result, termination] of endings) {
      const record = sampleRecord({
        status: 'finished',
        result,
        termination,
        finishedAt: 1,
        clockRunningSince: null,
      });
      made.add(record.id);
      await store.insert(record);
      assert.equal((await store.load(record.id))?.termination, termination);
    }
  });

  test('saves where a game from the pool came from (P3-13)', async () => {
    // Its own schema, so the fixture pool never becomes the newest in the database under test.
    const own = await freshSchema(url as string);
    try {
      await own.db.query(
        `insert into pool_version (version, engine_build_hash, engine_bench, engine_network, search_settings,
           filter_settings, file_sha256, published_at)
         values (1, 'abc', 2497913, 'nn-1a298aa575a0.nnue', '{}', '{}', repeat('a', 64), now())`,
      );
      const { rows } = await own.db.query<{ id: string }>(
        `insert into position (pool_version, fen, ply, eval_cp, shallow_eval_cp, rarity_score)
         values (1, 'fen', 8, 20, 20, 0.0001) returning id::text`,
      );
      const positionId = rows[0]?.id as string;
      await own.db.query(
        `insert into users (id, handle, created_at) values ('ann', 'ann', now()), ('bob', 'bob', now())`,
      );
      await own.db.query(
        `insert into pairing (id, first_id, second_id, first_band, second_band, clock_initial_seconds,
           clock_increment_seconds, state, created_at)
         values ('pairing1', 'ann', 'bob', 'better', 'worse', 600, 0, 'playing', now())`,
      );
      const pooled = new PostgresGameStore(own.db);
      const record = sampleRecord({
        players: { white: 'ann', black: 'bob' },
        pool: { positionId, version: 1, bands: { white: 'better', black: 'worse' }, pairingId: 'pairing1' },
      });
      await pooled.insert(record);
      assert.deepEqual(await pooled.load(record.id), record);
      assert.deepEqual(await pooled.loadPaired('pairing1'), [record]);
      // The position must be one of the named version's, and the five columns come together.
      await assert.rejects(
        own.db.query('update game set pool_version = 2 where id = $1', [record.id]),
        /game_position/,
      );
      await assert.rejects(
        own.db.query('update game set pairing_id = null where id = $1', [record.id]),
        /game_pool_fields/,
      );
    } finally {
      await own.drop();
    }
  });

  describe('the game table refuses a row that contradicts itself', () => {
    const refused = async (overrides: Parameters<typeof sampleRecord>[0]) => {
      const record = sampleRecord(overrides);
      made.add(record.id);
      await assert.rejects(store.insert(record), /violates check constraint/);
    };

    test('a finished game without a result, or a started one with one', async () => {
      await refused({ status: 'finished', termination: 'flag', finishedAt: 1, clockRunningSince: null });
      await refused({ result: '1-0' });
    });

    test('a running clock on a game that is over', async () => {
      await refused({ status: 'finished', result: '1-0', termination: 'flag', finishedAt: 1 });
    });

    test('an aborted game with another termination', async () => {
      await refused({ status: 'aborted', termination: 'flag', finishedAt: 1, clockRunningSince: null });
    });

    test('a clock history that does not match the moves', async () => {
      await refused({ moves: ['e4'] });
    });

    test('one player on both sides', async () => {
      await refused({ players: { white: 'alice', black: 'alice' } });
    });
  });
});
