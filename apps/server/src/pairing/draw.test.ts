import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PoolBand } from '../catalogue/index.ts';
import { MemoryPairingStore } from '../testing/memory-pairings.ts';
import { drawPosition } from './draw.ts';
import type { Band } from './store.ts';

const players = (first: Band, second: Band) =>
  [
    { userId: 'alice', band: first },
    { userId: 'bob', band: second },
  ] as const;

function setUp(evalCp: number) {
  const asked: { band: PoolBand; excluded: readonly string[] }[] = [];
  const store = new MemoryPairingStore();
  const catalogue = {
    draw: async (band: PoolBand, excluded: readonly string[]) => {
      asked.push({ band, excluded });
      return { id: '9', evalCp, turn: 'black' as const };
    },
  };
  return { asked, store, catalogue };
}

describe('drawing a position', () => {
  test('in Balanced, colour is the coin’s, whatever the eval', async () => {
    for (const evalCp of [50, -50]) {
      const { catalogue, store } = setUp(evalCp);
      const draw = (coin: number) =>
        drawPosition(players('balanced', 'balanced'), { catalogue, store, random: () => coin });
      assert.equal((await draw(0.49))?.whiteId, 'alice');
      assert.equal((await draw(0.5))?.whiteId, 'bob');
    }
  });

  for (const [evalCp, band, whiteId] of [
    [120, 'better', 'alice'],
    [120, 'worse', 'bob'],
    [-120, 'better', 'bob'],
    [-120, 'worse', 'alice'],
  ] as const) {
    test(`with an eval of ${evalCp} and Alice taking ${band}, ${whiteId} has White`, async () => {
      const { catalogue, store, asked } = setUp(evalCp);
      const other = band === 'better' ? 'worse' : 'better';
      const draw = await drawPosition(players(band, other), { catalogue, store });
      assert.deepEqual(draw, { positionId: '9', whiteId, turn: 'black' });
      assert.equal(asked[0]?.band, 'unbalanced');
    });
  }

  test('leaves out what either player has had', async () => {
    const { catalogue, store, asked } = setUp(0);
    const had = (id: string, userIds: [string, string], positionId: string) =>
      store.insert({
        id,
        players: [
          { userId: userIds[0], band: 'balanced', redrawUsed: false },
          { userId: userIds[1], band: 'balanced', redrawUsed: false },
        ],
        clock: { initialSeconds: 600, incrementSeconds: 0 },
        state: 'aborted',
        draws: [{ positionId, whiteId: userIds[0], turn: 'white' }],
        firstMoveDeadline: null,
        createdAt: 1,
      });
    await had('pairingA', ['alice', 'carol'], '1');
    await had('pairingB', ['dave', 'bob'], '2');
    await had('pairingC', ['dave', 'carol'], '3');
    await drawPosition(players('balanced', 'balanced'), { catalogue, store });
    assert.deepEqual([...(asked[0]?.excluded ?? [])].toSorted(), ['1', '2']);
  });
});
