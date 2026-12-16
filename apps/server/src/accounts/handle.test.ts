import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkHandle } from './handle.ts';

test('handles follow lila’s username rules', () => {
  for (const ok of ['ab', 'Magnus', 'off_beat-99', 'a'.repeat(20), 'B2'])
    assert.deepEqual(checkHandle(ok), { ok: true }, ok);
  const refused: [string, string][] = [
    ['a', 'length'],
    ['a'.repeat(21), 'length'],
    ['bad name', 'characters'],
    ['émile', 'characters'],
    ['9lives', 'start'],
    ['_under', 'start'],
    ['trailing-', 'end'],
    ['Admin', 'reserved'],
    ['LICHESS', 'reserved'],
  ];
  for (const [handle, reason] of refused)
    assert.deepEqual(checkHandle(handle), { ok: false, reason }, handle);
});
