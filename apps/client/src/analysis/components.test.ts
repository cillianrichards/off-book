// The analysis board's parts (P2-19), rendered through Vite as the game page's parts are.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

import { STANDARD_FEN } from '@off-book/rules';

import { graphPoints } from './graph.ts';
import { addMove, mainline, mainlinePath, treeFromGame } from './tree.ts';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';
const noop = () => {};

describe('the analysis board’s parts', () => {
  let vite: ViteDevServer;
  let MoveTree: typeof import('./MoveTree.tsx').MoveTree;
  let moveNumber: typeof import('./MoveTree.tsx').moveNumber;
  let Ceval: typeof import('./Ceval.tsx').Ceval;
  let EvalBar: typeof import('./Ceval.tsx').EvalBar;
  let EvalGraph: typeof import('./EvalGraph.tsx').EvalGraph;
  let PoolEval: typeof import('./PoolEval.tsx').PoolEval;
  let overText: typeof import('./AnalysisPage.tsx').overText;

  before(async () => {
    vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false } });
    const load = async <T>(file: string) => (await vite.ssrLoadModule(file)) as T;
    ({ MoveTree, moveNumber } = await load<typeof import('./MoveTree.tsx')>('/src/analysis/MoveTree.tsx'));
    ({ Ceval, EvalBar } = await load<typeof import('./Ceval.tsx')>('/src/analysis/Ceval.tsx'));
    ({ EvalGraph } = await load<typeof import('./EvalGraph.tsx')>('/src/analysis/EvalGraph.tsx'));
    ({ PoolEval } = await load<typeof import('./PoolEval.tsx')>('/src/analysis/PoolEval.tsx'));
    ({ overText } = await load<typeof import('./AnalysisPage.tsx')>('/src/analysis/AnalysisPage.tsx'));
  });

  after(async () => {
    await vite.close();
  });

  test('numbers moves from the starting FEN, whichever side moves first', () => {
    const black = treeFromGame(BLACK_TO_MOVE, []);
    assert.deepEqual(
      [1, 2, 3].map(ply => moveNumber(black, ply)),
      [6, 7, 7],
    );
    const white = treeFromGame(STANDARD_FEN, []);
    assert.deepEqual(
      [1, 2, 3].map(ply => moveNumber(white, ply)),
      [1, 1, 2],
    );
  });

  test('the moves show side lines in brackets after the move they replace, with the graph’s judgements', () => {
    const tree = treeFromGame(STANDARD_FEN, ['f3', 'e5', 'g4', 'Qh4#']);
    const side = addMove(tree, [], 'e2', 'e4');
    assert.ok(side);
    const html = renderToStaticMarkup(
      createElement(MoveTree, {
        root: side.root,
        current: side.path,
        onSelect: noop,
        judgements: new Map([[3, 'blunder' as const]]),
        score: '0-1',
      }),
    );
    const text = html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    assert.equal(text, '1. f3 ( 1. e4 ) 1... e5 2. g4 ?? Qh4# 0-1');
    assert.match(
      html,
      /class="tree-move current side" aria-current="step"><span class="tree-number">1\.<\/span>e4/,
    );
    assert.match(html, /class="tree-move blunder">.*g4<span class="tree-glyph">\?\?<\/span>/);
  });

  test('the engine panel shows the eval, depth, network and lines in SAN', () => {
    const html = renderToStaticMarkup(
      createElement(Ceval, {
        enabled: true,
        onToggle: noop,
        status: { state: 'ready' },
        network: 'small',
        onNetwork: noop,
        multipv: 2,
        onMultipv: noop,
        fen: BLACK_TO_MOVE,
        evaluation: {
          fen: BLACK_TO_MOVE,
          depth: 18,
          nodes: 1,
          lines: [
            { cp: 20, moves: ['d8a5', 'f3d2'], depth: 18 },
            { cp: 45, moves: ['f8e7'], depth: 18 },
          ],
        },
        onPlay: noop,
      }),
    );
    assert.match(html, /<strong class="ceval-eval">\+0\.2<\/strong>/);
    assert.match(html, /Stockfish 19 · small network · depth 18/);
    assert.match(html, /<span class="ceval-number">6\.\.\.<\/span>Qa5/);
    assert.match(html, /<span class="ceval-number">7\.<\/span>Nd2/);
    assert.match(html, /\+0\.5/);
    assert.match(html, /Use the full network \(98\.5 MB\)/);
  });

  test('the engine panel says why a position needs no search, and when the engine is off', () => {
    const base = {
      onToggle: noop,
      status: { state: 'ready' } as const,
      network: 'full' as const,
      onNetwork: noop,
      multipv: 1,
      onMultipv: noop,
      fen: STANDARD_FEN,
      onPlay: noop,
    };
    assert.match(
      renderToStaticMarkup(createElement(Ceval, { ...base, enabled: true, over: 'Checkmate' })),
      />Checkmate</,
    );
    assert.match(renderToStaticMarkup(createElement(Ceval, { ...base, enabled: false })), /Engine off/);
    assert.match(
      renderToStaticMarkup(
        createElement(Ceval, {
          ...base,
          enabled: true,
          status: { state: 'loading', bytes: 49_000_000, total: 98_000_000 },
        }),
      ),
      /Downloading the network: 50%/,
    );
  });

  test('the eval bar gives White’s share, from White’s side of the board', () => {
    assert.match(
      renderToStaticMarkup(createElement(EvalBar, { score: { cp: 0 }, orientation: 'white' })),
      /height:50\.0%/,
    );
    assert.match(
      renderToStaticMarkup(createElement(EvalBar, { score: { mate: 3 }, orientation: 'black' })),
      /class="eval-bar black".*height:100\.0%/,
    );
  });

  test('the graph waits to be asked for, then draws and counts each side’s mistakes', () => {
    const idle = renderToStaticMarkup(
      createElement(EvalGraph, {
        graph: { state: 'idle' },
        points: [],
        onRun: noop,
        onCancel: noop,
        onSelect: noop,
        available: true,
      }),
    );
    assert.match(idle, />Analyse the whole game</);
    assert.doesNotMatch(idle, /<svg/);
    const points = graphPoints(mainline(treeFromGame(STANDARD_FEN, ['f3', 'e5', 'g4', 'Qh4#'])), [
      { cp: 30 },
      { cp: -40 },
      { cp: -30 },
      { mate: -1 },
      { mate: -1 },
    ]);
    const done = renderToStaticMarkup(
      createElement(EvalGraph, {
        graph: { state: 'done' },
        points,
        currentPly: 3,
        onRun: noop,
        onCancel: noop,
        onSelect: noop,
        available: true,
      }),
    );
    assert.match(done, /<svg/);
    assert.equal(done.match(/class="graph-mark /g)?.length, 2);
    assert.match(
      done,
      /<dt>White<\/dt><dd class="inaccuracy">1 inaccuracy<\/dd><dd class="mistake">0 mistakes<\/dd><dd class="blunder">1 blunder<\/dd>/,
    );
    const running = renderToStaticMarkup(
      createElement(EvalGraph, {
        graph: { state: 'running', done: 2, total: 4 },
        points,
        onRun: noop,
        onCancel: noop,
        onSelect: noop,
        available: true,
      }),
    );
    assert.match(running, /Analysing move 2 of 4/);
  });

  test('a position the game cannot go on from is named in lila’s words', () => {
    assert.equal(overText(STANDARD_FEN, ['f3', 'e5', 'g4', 'Qh4#']), 'Checkmate');
    assert.equal(overText('7k/5Q2/5K2/8/8/8/8/8 w - - 0 1', ['Kg6']), 'Stalemate');
    assert.equal(overText(STANDARD_FEN, ['e4']), undefined);
    assert.deepEqual(mainlinePath(2), [0, 0]);
  });

  test('the pool’s eval is labelled as the one ratings use, and compared once checked (P3-13)', () => {
    const position = {
      id: '7',
      poolVersion: 1,
      fen: BLACK_TO_MOVE,
      evalCp: -25,
      search: { nodes: 100_000, multipv: 3, hashMb: 16, threads: 1 },
      engine: { bench: 2_497_913, network: 'nn-1a298aa575a0.nnue' },
    };
    const html = (check: Parameters<typeof PoolEval>[0]['check']) =>
      renderToStaticMarkup(createElement(PoolEval, { position, check, onCheck: noop, available: true }));
    assert.match(html({ state: 'idle' }), /-0\.25.*pool v1, the eval ratings use.*Check it here/);
    assert.match(html({ state: 'done', evalCp: -25 }), /This device finds -0\.25: the same\./);
    assert.match(html({ state: 'done', evalCp: -24 }), /different\./);
  });
});
