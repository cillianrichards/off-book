import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PositionView } from '@off-book/protocol';

import { BUILDS, EngineProtocol } from './engine.ts';
import { canRepeat, repeatSearch } from './pool.ts';

const position: PositionView = {
  id: '7',
  poolVersion: 1,
  fen: 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6',
  evalCp: 25,
  search: { nodes: 100_000, multipv: 3, hashMb: 16, threads: 1 },
  engine: { bench: 2_497_913, network: BUILDS.full.network },
};

function engine() {
  const sent: string[] = [];
  const protocol = new EngineProtocol(command => sent.push(command));
  protocol.connect();
  protocol.received('uciok');
  protocol.received('readyok');
  return { protocol, sent };
}

test('searches as the pool did, and reads the last score of the best line, for White', async () => {
  const { protocol, sent } = engine();
  const found = repeatSearch(protocol, position);
  assert.deepEqual(sent.slice(2), [
    'setoption name Threads value 1',
    'setoption name Hash value 16',
    'setoption name MultiPV value 3',
    'ucinewgame',
    `position fen ${position.fen}`,
    'go nodes 100000',
  ]);
  protocol.received('info depth 12 multipv 1 score cp -30 nodes 90000 pv c6c5');
  protocol.received('info depth 12 multipv 2 score cp -55 nodes 90000 pv h7h6');
  // A bound counts, as it does to python-chess, which the pipeline reads the engine with.
  protocol.received('info depth 13 multipv 1 score cp -25 upperbound nodes 100000 pv c6c5');
  protocol.received('bestmove c6c5');
  assert.equal(await found, 25);
});

test('gives nothing when stopped before the end', async () => {
  const { protocol } = engine();
  const found = repeatSearch(protocol, position);
  protocol.received('info depth 2 multipv 1 score cp -30 nodes 90 pv c6c5');
  protocol.compute(undefined);
  protocol.received('bestmove c6c5');
  assert.equal(await found, undefined);
});

test('is offered only for a position searched with this page’s network', () => {
  assert.equal(canRepeat(position), true);
  assert.equal(canRepeat({ ...position, engine: { bench: 1, network: 'nn-000000000000.nnue' } }), false);
});
