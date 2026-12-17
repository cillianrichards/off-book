import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createHash } from 'node:crypto';

import { defaultThreads, EngineProtocol, isNetwork, sharedMemory, type Work } from './engine.ts';
import type { Eval } from './uci.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function engine() {
  const sent: string[] = [];
  const protocol = new EngineProtocol(command => sent.push(command));
  protocol.connect();
  return { protocol, sent };
}

function work(overrides: Partial<Work> = {}, evals: Eval[] = []): Work {
  return {
    initialFen: START,
    moves: [],
    fen: START,
    multipv: 1,
    threads: 3,
    hashMb: 16,
    onEval: evaluation => evals.push(evaluation),
    ...overrides,
  };
}

test('waits for the engine to be ready before searching', () => {
  const { protocol, sent } = engine();
  protocol.compute(work());
  assert.deepEqual(sent, ['uci']);
  protocol.received('id name Stockfish 19');
  protocol.received('uciok');
  assert.deepEqual(sent, ['uci', 'isready']);
  protocol.received('readyok');
  assert.deepEqual(sent.slice(2), [
    'setoption name Threads value 3',
    'setoption name Hash value 16',
    'setoption name MultiPV value 1',
    `position fen ${START}`,
    'go infinite',
  ]);
  assert.ok(protocol.isComputing());
});

test('new work stops the search, and starts once Stockfish has given its best move', () => {
  const { protocol, sent } = engine();
  protocol.received('uciok');
  protocol.received('readyok');
  const first: Eval[] = [];
  const second: Eval[] = [];
  const ended: boolean[] = [];
  protocol.compute(work({ onDone: (_, stopped) => ended.push(stopped) }, first));
  protocol.received('info depth 1 score cp 20 nodes 30 pv e2e4');
  assert.equal(first.length, 1);
  sent.length = 0;
  protocol.compute(
    work(
      { moves: ['e2e4'], fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', multipv: 3 },
      second,
    ),
  );
  assert.deepEqual(sent, ['stop'], 'nothing new is sent until the old search ends');
  // Output still arriving from the old search reaches nobody.
  protocol.received('info depth 2 score cp 25 nodes 60 pv e2e4 e7e5');
  assert.equal(first.length, 1);
  protocol.received('bestmove e2e4 ponder e7e5');
  assert.deepEqual(ended, [true], 'the stopped search still says it has ended');
  assert.deepEqual(sent.slice(1), [
    'setoption name MultiPV value 3',
    `position fen ${START} moves e2e4`,
    'go infinite',
  ]);
  protocol.received('info depth 1 multipv 1 score cp 30 nodes 30 pv c7c5');
  assert.equal(second[0]?.lines[0]?.cp, -30, 'Black to move, so the score is turned to White’s');
});

test('a fixed search clears the hash first when asked, so it can repeat the pool’s', () => {
  const { protocol, sent } = engine();
  protocol.received('uciok');
  protocol.received('readyok');
  const evals: Eval[] = [];
  protocol.compute(work({ nodes: 100_000, multipv: 3, threads: 1, newGame: true }, evals));
  assert.deepEqual(sent.slice(-3), ['ucinewgame', `position fen ${START}`, 'go nodes 100000']);
  protocol.received('info depth 12 multipv 1 score cp 31 nodes 99000 pv e2e4');
  protocol.received('bestmove e2e4');
  assert.equal(evals.at(-1)?.bestmove, 'e2e4');
  assert.equal(protocol.isComputing(), false);
});

test('a search can be limited by depth', () => {
  const { protocol, sent } = engine();
  protocol.received('uciok');
  protocol.received('readyok');
  protocol.compute(work({ depth: 22 }));
  assert.equal(sent.at(-1), 'go depth 22');
});

test('stopping with nothing to follow just stops', () => {
  const { protocol, sent } = engine();
  protocol.received('uciok');
  protocol.received('readyok');
  protocol.compute(work());
  protocol.compute(undefined);
  assert.equal(sent.at(-1), 'stop');
  assert.equal(protocol.isComputing(), false);
  protocol.received('bestmove e2e4');
  assert.equal(sent.at(-1), 'stop');
});

test('threads default to all but one core, at most eight', () => {
  assert.equal(defaultThreads(1), 1);
  assert.equal(defaultThreads(4), 3);
  assert.equal(defaultThreads(32), 8);
  assert.equal(defaultThreads(undefined), 1);
});

test('shared memory is granted, shrinking the maximum if the first ask is too much', () => {
  const memory = sharedMemory(17, 64);
  const buffer: ArrayBufferLike = memory.buffer;
  assert.equal(Object.prototype.toString.call(buffer), '[object SharedArrayBuffer]');
  assert.equal(buffer.byteLength, 17 * 65536);
});

test('a network is used only if its SHA-256 begins with the hash in its name', async () => {
  const bytes = new TextEncoder().encode('a network');
  const name = `nn-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.nnue`;
  assert.equal(await isNetwork(name, bytes), true);
  assert.equal(await isNetwork(name, new TextEncoder().encode('<!doctype html>')), false);
  assert.equal(await isNetwork('index.html', bytes), false);
});
