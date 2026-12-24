// What every pairing store must do (P3-06), run against memory and PostgreSQL alike.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Pairing, PairingStore } from '../pairing/index.ts';

export interface Fixtures {
  /** Two users and three positions the store's database knows. */
  readonly users: readonly [string, string];
  readonly positions: readonly [string, string, string];
}

export function pairingsContract(store: () => PairingStore, fixtures: () => Fixtures): void {
  const make = (id: string, createdAt = 1000): Pairing => {
    const { users, positions } = fixtures();
    return {
      id,
      players: [
        { userId: users[0], band: 'better', redrawUsed: false },
        { userId: users[1], band: 'worse', redrawUsed: false },
      ],
      clock: { initialSeconds: 600, incrementSeconds: 0 },
      state: 'revealed',
      draws: [{ positionId: positions[0], whiteId: users[0], turn: 'white' }],
      firstMoveDeadline: createdAt + 30_000,
      createdAt,
    };
  };

  test('loads what it saved, and refuses a taken id', async () => {
    const saved = make('pairing1');
    assert.equal(await store().insert(saved), 'inserted');
    assert.equal(await store().insert(saved), 'duplicateId');
    assert.deepEqual(await store().load('pairing1'), saved);
    assert.equal(await store().load('nothing1'), undefined);
  });

  test('keeps a redraw, and drops an ended pairing from the live ones', async () => {
    const first = make('pairing2', 3000);
    const older = make('pairing3', 2000);
    await store().insert(first);
    await store().insert(older);
    const redrawn: Pairing = {
      ...first,
      players: [{ ...first.players[0], redrawUsed: true }, first.players[1]],
      draws: [
        ...first.draws,
        { positionId: fixtures().positions[1], whiteId: fixtures().users[1], turn: 'black' },
      ],
    };
    await store().update(redrawn);
    assert.deepEqual(await store().load('pairing2'), redrawn);
    await store().update({ ...older, state: 'aborted', firstMoveDeadline: null });
    const live = (await store().loadLive()).map(pairing => pairing.id);
    assert.deepEqual(
      live.filter(id => id !== 'pairing1'),
      ['pairing2'],
    );
  });

  test('lists a player’s latest positions, newest first, aborted ones included', async () => {
    const { users, positions } = fixtures();
    // Newer than every pairing the tests above made.
    await store().insert({
      ...make('pairing5', 9000),
      state: 'aborted',
      firstMoveDeadline: null,
      draws: [
        { positionId: positions[1], whiteId: users[0], turn: 'white' },
        { positionId: positions[2], whiteId: users[1], turn: 'black' },
      ],
    });
    assert.deepEqual(await store().recentPositions(users[1], 2), [positions[2], positions[1]]);
    assert.deepEqual(await store().recentPositions('nobody', 2), []);
  });

  test('refuses a redraw of a position already drawn', async () => {
    const saved = make('pairing4');
    await store().insert(saved);
    await assert.rejects(store().update({ ...saved, draws: [...saved.draws, ...saved.draws] }));
    assert.deepEqual(await store().load('pairing4'), saved);
  });
}
