import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { readStartFen } from '@off-book/rules';

import { devPositionRoutes, isLocalDatabase, readFixture, TEST_HANDLES } from './dev-seed.ts';
import { checkHandle } from './accounts/index.ts';

test('the committed fixture holds valid starting positions in both bands, within the pool’s ceiling', async () => {
  const positions = await readFixture();
  assert.ok(positions.length >= 20);
  for (const position of positions) {
    assert.ok(readStartFen(position.fen).ok, position.name);
    assert.ok(Math.abs(position.evalCp) <= 300, `${position.name} is within the eval ceiling`);
    assert.equal(position.band, Math.abs(position.evalCp) < 75 ? 'balanced' : 'unbalanced', position.name);
  }
  assert.ok(positions.some(position => position.band === 'balanced'));
  assert.ok(
    positions.some(position => position.evalCp >= 75),
    'White better',
  );
  assert.ok(
    positions.some(position => position.evalCp <= -75),
    'Black better',
  );
  assert.ok(
    positions.some(position => position.fen.split(' ')[1] === 'b'),
    'Black to move',
  );
});

test('the test users have handles the development sign-in accepts', () => {
  for (const handle of TEST_HANDLES) assert.ok(checkHandle(handle).ok, handle);
});

test('the seed writes only to a database on this machine', () => {
  assert.ok(isLocalDatabase('postgres://off_book@localhost:5432/off_book'));
  assert.ok(isLocalDatabase('postgres://off_book@127.0.0.1:55432/off_book'));
  assert.equal(isLocalDatabase('postgres://off_book@offbook.postgres.database.azure.com/off_book'), false);
});

test('a fixture with a position that is not a valid start is refused', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'off-book-seed-'));
  try {
    const file = path.join(dir, 'positions.json');
    await writeFile(file, JSON.stringify({ positions: [{ name: 'Bad', fen: '8/8/8/8/8/8/8/8 w - - 0 1' }] }));
    await assert.rejects(readFixture(file), /Bad/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a random fixture position is offered only where the development sign-in is on', async () => {
  const answers: { status: number; body: unknown }[] = [];
  const response = {
    req: { method: 'GET' },
    writeHead(status: number) {
      answers.push({ status, body: undefined });
      return this;
    },
    setHeader() {},
    end(text?: string) {
      const last = answers.at(-1);
      if (last !== undefined && text !== undefined) last.body = JSON.parse(text);
    },
  };
  const request = { method: 'GET', headers: {} };
  const url = new URL('http://localhost/api/dev/position');
  const call = (routes: ReturnType<typeof devPositionRoutes>) =>
    routes(request as never, response as never, url);
  assert.equal(await call(devPositionRoutes({ enabled: false })), false);
  assert.equal(await call(devPositionRoutes({ enabled: true, random: () => 0 })), true);
  const [first] = answers;
  assert.equal(first?.status, 200);
  const [fixtureFirst] = await readFixture();
  assert.equal((first?.body as { fen?: string } | undefined)?.fen, fixtureFirst?.fen);
});
