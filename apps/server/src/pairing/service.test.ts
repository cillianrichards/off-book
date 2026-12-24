import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';

import type { Log } from '../log.ts';
import { FakeTime } from '../testing/fake-time.ts';
import { MemoryPairingStore } from '../testing/memory-pairings.ts';
import { FIRST_MOVE_MS, PairingService } from './service.ts';

const quiet: Log = { info: () => {}, warn: () => {}, error: () => {} };

const NEW = {
  id: 'pairing1',
  players: [
    { userId: 'alice', band: 'balanced' },
    { userId: 'bob', band: 'balanced' },
  ],
  clock: { initialSeconds: 600, incrementSeconds: 0 },
  draw: { positionId: '1', whiteId: 'alice', turn: 'white' },
} as const;

function setUp(store = new MemoryPairingStore(), time = new FakeTime()) {
  const done: string[] = [];
  const counted = new Map<string, number>();
  const service = new PairingService({
    time,
    log: quiet,
    store,
    counts: {
      consecutiveAborts: async () => counted,
      countAbort: async id => void counted.set(id, (counted.get(id) ?? 0) + 1),
      resetAborts: async ids => ids.forEach(id => counted.delete(id)),
    },
    games: {
      start: async (_, draw) => void done.push(`start ${draw.positionId}`),
      abort: async (_, draw) => void done.push(`abort ${draw.positionId}`),
      startClocks: async () => void done.push('clocks'),
      state: async () => ({ status: 'started', moves: 0 }),
      unfinished: async () => [],
    },
    redraw: async () => ({ positionId: '2', whiteId: 'bob', turn: 'white' }),
  });
  const advance = async (ms: number) => {
    time.advance(ms);
    await settle();
  };
  const state = async () => (await store.load('pairing1'))?.state;
  return { service, store, time, done, counted, advance, state };
}

describe('first-move timers', () => {
  test('White has 30 seconds, then is counted an abort', async () => {
    const { service, counted, done, advance, state } = setUp();
    await service.start(NEW);
    await advance(FIRST_MOVE_MS - 1);
    assert.equal(await state(), 'revealed');
    await advance(1);
    assert.equal(await state(), 'aborted');
    assert.deepEqual([...counted], [['alice', 1]]);
    assert.deepEqual(done, ['start 1', 'abort 1']);
  });

  test('Black’s timer starts when White moves, and stops when Black does', async () => {
    const { service, time, done, advance, state } = setUp();
    await service.start(NEW);
    await advance(20_000);
    await service.send('pairing1', { type: 'firstMove', userId: 'alice', draw: 1 });
    await advance(20_000);
    assert.equal(await state(), 'firstMoved');
    await service.send('pairing1', { type: 'firstMove', userId: 'bob', draw: 1 });
    assert.equal(time.pending, 0);
    assert.deepEqual(done, ['start 1', 'clocks']);
  });

  test('a redraw restarts the timer', async () => {
    const { service, time, advance, state } = setUp();
    await service.start(NEW);
    await advance(29_000);
    const next = { positionId: '2', whiteId: 'bob', turn: 'white' } as const;
    await service.send('pairing1', { type: 'abort', userId: 'alice', draw: 1, next });
    await advance(29_000);
    assert.equal(await state(), 'revealed');
    assert.equal(time.pending, 1);
  });

  test('a deadline still ahead survives a restart', async () => {
    const first = setUp();
    await first.service.start(NEW);
    await first.advance(10_000);
    await first.service.stop();
    const second = setUp(first.store, first.time);
    assert.equal(await second.service.resume(), 1);
    await second.advance(20_000);
    assert.equal(await second.state(), 'aborted');
  });

  test('a deadline missed while the server was down starts again, charging nobody', async () => {
    const first = setUp();
    await first.service.start(NEW);
    await first.service.stop();
    await first.advance(600_000);
    const second = setUp(first.store, first.time);
    await second.service.resume();
    await second.advance(FIRST_MOVE_MS - 1);
    assert.equal(await second.state(), 'revealed');
    assert.equal(second.counted.size, 0);
    await second.advance(1);
    assert.equal(await second.state(), 'aborted');
  });
});
