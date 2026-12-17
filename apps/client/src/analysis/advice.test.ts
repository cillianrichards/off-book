import assert from 'node:assert/strict';
import { test } from 'node:test';

import { judge, tally } from './advice.ts';

test('a move is judged by how far it lowers the mover’s winning chances, as lila judges it', () => {
  // +0.3 to +2.2 after Black's move: Black's chances fall by about 0.6, a blunder.
  assert.equal(judge({ cp: 29 }, { cp: 218 }, 'black'), 'blunder');
  // +2.2 to +0.8 after White's: about 0.29, a mistake (lila's own example says "Mistake").
  assert.equal(judge({ cp: 218 }, { cp: 76 }, 'white'), 'mistake');
  // +5.5 to +3.9 after White's: an inaccuracy, the curve being flat when far ahead.
  assert.equal(judge({ cp: 546 }, { cp: 390 }, 'white'), 'inaccuracy');
  // A good move for the mover is never a mistake.
  assert.equal(judge({ cp: 0 }, { cp: 300 }, 'white'), undefined);
  assert.equal(judge({ cp: 30 }, { cp: 20 }, 'white'), undefined);
});

test('running into a forced mate, or losing one, is judged by how the position already stood', () => {
  assert.equal(judge({ cp: -50 }, { mate: 3 }, 'black'), 'blunder', 'Black allows mate from a level game');
  assert.equal(judge({ cp: 800 }, { mate: 6 }, 'black'), 'mistake', 'already eight pawns down');
  assert.equal(judge({ cp: 1200 }, { mate: 6 }, 'black'), 'inaccuracy');
  assert.equal(judge({ mate: 2 }, { cp: 300 }, 'white'), 'blunder', 'White lets a mate in 2 go');
  assert.equal(judge({ mate: 2 }, { cp: 1500 }, 'white'), 'inaccuracy', 'still winning easily');
  assert.equal(
    judge({ mate: 2 }, { mate: 4 }, 'white'),
    undefined,
    'a slower mate is not marked, as in lila',
  );
});

test('the tally counts each side’s judgements', () => {
  const counts = tally([
    { mover: 'white', judgement: 'mistake' },
    { mover: 'black', judgement: 'blunder' },
    { mover: 'black', judgement: 'blunder' },
    { mover: 'white' },
  ]);
  assert.deepEqual(counts.white, { inaccuracy: 0, mistake: 1, blunder: 0 });
  assert.deepEqual(counts.black, { inaccuracy: 0, mistake: 0, blunder: 2 });
});
