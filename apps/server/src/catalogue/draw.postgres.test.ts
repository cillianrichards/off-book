// Runs against a real PostgreSQL named by OFF_BOOK_TEST_DATABASE_URL, in a schema of its own.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { freshSchema } from '../testing/postgres-schema.ts';
import { PostgresCatalogue } from './draw.ts';

const url = process.env.OFF_BOOK_TEST_DATABASE_URL;
const skip = url === undefined ? 'set OFF_BOOK_TEST_DATABASE_URL to run the PostgreSQL tests' : false;

describe('the draw from the catalogue', { skip }, () => {
  let schema: Awaited<ReturnType<typeof freshSchema>>;
  let catalogue: PostgresCatalogue;
  /** Ids by `version:fen`. */
  const ids = new Map<string, string>();

  const publish = async (version: number, positions: [string, number][]) => {
    await schema.db.query(
      `insert into pool_version (version, engine_build_hash, engine_bench, engine_network, search_settings,
         filter_settings, file_sha256, published_at)
       values ($1, 'abc', 1, 'net', '{}', '{}', repeat('a', 64), now())`,
      [version],
    );
    for (const [fen, evalCp] of positions) {
      const { rows } = await schema.db.query<{ id: string }>(
        `insert into position (pool_version, fen, ply, eval_cp, shallow_eval_cp, rarity_score)
         values ($1, $2, 9, $3, $3, 0.0001) returning id::text`,
        [version, fen, evalCp],
      );
      ids.set(`${version}:${fen}`, rows[0]!.id);
    }
  };

  before(async () => {
    schema = await freshSchema(url!);
    catalogue = new PostgresCatalogue(schema.db);
    await publish(1, [
      ['old', 0],
      ['level', 74],
    ]);
    await publish(2, [
      ['level', 74],
      ['edge', 75],
      ['black', -200],
    ]);
  });
  after(async () => {
    await schema.drop();
  });

  test('draws from the newest pool, by band, with the edge in Better and Worse', async () => {
    assert.deepEqual(await catalogue.draw('balanced', []), {
      id: ids.get('2:level'),
      evalCp: 74,
      turn: 'white',
    });
    const drawn = new Set<number>();
    for (let i = 0; i < 40; i++) drawn.add((await catalogue.draw('unbalanced', []))!.evalCp);
    assert.deepEqual(
      [...drawn].toSorted((a, b) => a - b),
      [-200, 75],
    );
  });

  test('leaves out a position had in an earlier pool version, and says when none is left', async () => {
    assert.equal(await catalogue.draw('balanced', [ids.get('1:level')!]), undefined);
  });
});
