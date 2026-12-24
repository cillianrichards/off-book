import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';

import { fromRelease, PoolRefused, readPool } from './pool-file.ts';

const POSITION = {
  fen: '4k3/4p3/8/8/8/8/8/4K3 b - - 0 1',
  ply: 9,
  eval_cp: -80,
  shallow_eval_cp: -60,
  best_move_gap_cp: null,
  rarity_score: 0.0004,
};
const LINES = `${JSON.stringify(POSITION)}\n`;

const files = (changes: Record<string, unknown> = {}, lines = LINES) => {
  const manifest = {
    format: 1,
    version: 1,
    published_at: '2026-12-22T12:00:00+00:00',
    engine: { engine_build_hash: 'abc', engine_bench: 1, engine_network: 'net' },
    search: { nodes: 100 },
    filters: { eval_ceiling_cp: 300 },
    positions: 1,
    sha256: createHash('sha256').update(LINES).digest('hex'),
    ...changes,
  };
  const encode = (value: string) => new TextEncoder().encode(value);
  return async (name: string) => encode(name.endsWith('.manifest.json') ? JSON.stringify(manifest) : lines);
};

describe('a published pool', () => {
  test('is read when its checksum and count match', async () => {
    const pool = await readPool(1, files());
    assert.deepEqual(pool.positions, [POSITION]);
    assert.equal(pool.manifest.engine.bench, 1);
  });

  for (const [what, read] of [
    ['a changed file', files({}, LINES.replace('-80', '-90'))],
    ['a wrong count', files({ positions: 2 })],
    ['another version', files({ version: 2 })],
    ['an unknown format', files({ format: 2 })],
    ['a missing setting', files({ search: null })],
  ] as const) {
    test(`is refused for ${what}`, async () => {
      await assert.rejects(readPool(1, read), PoolRefused);
    });
  }
});

describe('a release', () => {
  test('is read from its tag, and a missing file is an error', async () => {
    const asked: string[] = [];
    const get = (async (url: string) => {
      asked.push(url);
      return new Response('x', { status: url.endsWith('missing') ? 404 : 200 });
    }) as typeof fetch;
    assert.deepEqual(await fromRelease(2, get)('file'), new TextEncoder().encode('x'));
    assert.match(asked[0] ?? '', /\/releases\/download\/pool-v2\/file$/);
    await assert.rejects(fromRelease(2, get)('missing'), /HTTP 404/);
  });
});
