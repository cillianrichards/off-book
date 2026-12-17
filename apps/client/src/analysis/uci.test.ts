import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatEval, parseInfo, readLine, type Search, startSearch, winningChances } from './uci.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

function feed(search: Search, lines: string[]): { search: Search; shown: number } {
  let shown = 0;
  for (const text of lines) {
    const next = readLine(search, text);
    search = next.search;
    if (next.changed) shown++;
  }
  return { search, shown };
}

test('reads an info line as Stockfish 19 writes it', () => {
  assert.deepEqual(
    parseInfo(
      'info depth 13 seldepth 22 multipv 1 score cp 27 nodes 40595 nps 167057 hashfull 13 tbhits 0 time 243 pv e2e4 c7c5 g1f3',
    ),
    {
      depth: 13,
      multipv: 1,
      nodes: 40595,
      score: { kind: 'cp', value: 27, bound: false },
      moves: ['e2e4', 'c7c5', 'g1f3'],
    },
  );
  assert.deepEqual(parseInfo('info depth 9 multipv 2 score mate -3 upperbound nodes 10 pv a2a3')?.score, {
    kind: 'mate',
    value: -3,
    bound: true,
  });
  assert.equal(parseInfo('info string NNUE evaluation using nn-61e7af4bb97d.nnue'), undefined);
  assert.equal(parseInfo('info depth 1 currmove e2e4 currmovenumber 1'), undefined);
  assert.equal(parseInfo('readyok'), undefined);
});

test('scores are turned to White’s point of view', () => {
  const white = readLine(startSearch(START), 'info depth 1 score cp 30 nodes 20 pv e2e4').search;
  assert.equal(white.current?.lines[0]?.cp, 30);
  const black = readLine(startSearch(BLACK_TO_MOVE), 'info depth 1 score cp 30 nodes 20 pv c7c5').search;
  assert.equal(black.current?.lines[0]?.cp, -30);
  const mated = readLine(
    startSearch(BLACK_TO_MOVE),
    'info depth 5 score mate -2 nodes 90 pv g7g5 d1h5',
  ).search;
  assert.equal(mated.current?.lines[0]?.mate, 2, 'Black is mated in 2, so White mates');
});

test('with several lines, an eval is shown once each depth’s lines have all arrived', () => {
  const { search, shown } = feed(startSearch(START), [
    'info depth 1 multipv 1 score cp 20 nodes 20 pv e2e4',
    'info depth 1 multipv 2 score cp 15 nodes 40 pv d2d4',
    'info depth 1 multipv 3 score cp 10 nodes 60 pv g1f3',
    'info depth 2 multipv 1 score cp 25 nodes 80 pv e2e4 e7e5',
    'info depth 2 multipv 2 score cp 18 nodes 100 pv d2d4 d7d5',
  ]);
  // Depth 1 shows after each new line while the count of lines grows, as lila's does; depth 2 not yet.
  assert.equal(shown, 3);
  assert.equal(search.current?.depth, 2);
  assert.deepEqual(
    search.current?.lines.map(line => line.cp),
    [25, 18],
  );
  const done = feed(search, [
    'info depth 2 multipv 3 score cp 12 nodes 120 pv g1f3 g8f6',
    'bestmove e2e4 ponder e7e5',
  ]);
  assert.equal(done.shown, 2);
  assert.equal(done.search.current?.bestmove, 'e2e4');
  assert.equal(done.search.current?.nodes, 120);
});

test('skips a bound on the best line, a repeated depth and a mate in 0, as lila does', () => {
  let search = feed(startSearch(START), ['info depth 3 score cp 30 nodes 50 pv e2e4']).search;
  assert.equal(readLine(search, 'info depth 4 score cp 60 lowerbound nodes 70 pv e2e4').changed, false);
  assert.equal(readLine(search, 'info depth 3 score cp 10 nodes 80 pv d2d4').changed, false);
  assert.equal(readLine(search, 'info depth 4 score mate 0 nodes 80 pv e2e4').changed, false);
  search = readLine(search, 'info depth 4 score cp 35 nodes 90 pv e2e4').search;
  assert.equal(search.current?.lines[0]?.cp, 35);
});

test('winning chances follow lila’s curve and are capped at a thousand centipawns', () => {
  assert.equal(winningChances({ cp: 0 }), 0);
  assert.ok(Math.abs(winningChances({ cp: 100 }) - 0.1821) < 0.001);
  assert.equal(winningChances({ cp: 5000 }), winningChances({ cp: 1000 }));
  assert.equal(winningChances({ mate: 3 }), 1);
  assert.equal(winningChances({ mate: -1 }), -1);
});

test('evals are written as lila writes them', () => {
  assert.equal(formatEval({ cp: 35 }), '+0.3');
  assert.equal(formatEval({ cp: -120 }), '-1.2');
  assert.equal(formatEval({ cp: 0 }), '0.0');
  assert.equal(formatEval({ mate: 3 }), '#3');
  assert.equal(formatEval({ mate: -2 }), '#-2');
});
