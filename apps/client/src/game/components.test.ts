// The game page's parts (P2-15), rendered through Vite as the shell's test renders pages, since Node cannot
// load TSX. The board's behaviour lives in round.ts and board-config.ts, tested on their own.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

import { STANDARD_FEN } from '@off-book/rules';
import type { GameView, Rematch } from '@off-book/protocol';

import { boardConfig } from './board-config.ts';
import { playMove, positionOf, roundFromState } from './round.ts';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';

const game = (overrides: Partial<GameView> = {}): GameView => ({
  id: 'abcd1234',
  players: { white: 'alice', black: 'bob' },
  initialFen: STANDARD_FEN,
  fen: STANDARD_FEN,
  moves: [],
  ply: 0,
  turn: 'white',
  status: 'started',
  clock: { initialSeconds: 600, incrementSeconds: 0, white: 60_000, black: 60_000, running: false },
  ...overrides,
});

describe('the game page’s parts', () => {
  let vite: ViteDevServer;
  let RematchControls: typeof import('./RematchControls.tsx').RematchControls;
  let Reveal: typeof import('./Reveal.tsx').Reveal;
  let MoveList: typeof import('./MoveList.tsx').MoveList;
  let Promotion: typeof import('./Promotion.tsx').Promotion;
  let Clock: typeof import('./Clock.tsx').Clock;
  let Result: typeof import('./Result.tsx').Result;
  let GameControls: typeof import('./GameControls.tsx').GameControls;
  let MaterialDiff: typeof import('./Material.tsx').MaterialDiff;
  let HistoryControls: typeof import('./HistoryControls.tsx').HistoryControls;
  let YourMove: typeof import('./HistoryControls.tsx').YourMove;

  before(async () => {
    vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false } });
    ({ MoveList } = (await vite.ssrLoadModule('/src/game/MoveList.tsx')) as typeof import('./MoveList.tsx'));
    ({ Promotion } = (await vite.ssrLoadModule(
      '/src/game/Promotion.tsx',
    )) as typeof import('./Promotion.tsx'));
    ({ RematchControls } = (await vite.ssrLoadModule(
      '/src/game/RematchControls.tsx',
    )) as typeof import('./RematchControls.tsx'));
    ({ Reveal } = (await vite.ssrLoadModule('/src/game/Reveal.tsx')) as typeof import('./Reveal.tsx'));
    ({ Clock } = (await vite.ssrLoadModule('/src/game/Clock.tsx')) as typeof import('./Clock.tsx'));
    ({ Result } = (await vite.ssrLoadModule('/src/game/Result.tsx')) as typeof import('./Result.tsx'));
    ({ GameControls } = (await vite.ssrLoadModule(
      '/src/game/GameControls.tsx',
    )) as typeof import('./GameControls.tsx'));
    ({ MaterialDiff } = (await vite.ssrLoadModule(
      '/src/game/Material.tsx',
    )) as typeof import('./Material.tsx'));
    ({ HistoryControls, YourMove } = (await vite.ssrLoadModule(
      '/src/game/HistoryControls.tsx',
    )) as typeof import('./HistoryControls.tsx'));
  });

  after(async () => {
    await vite.close();
  });

  test('each side shows its extra pieces, and the side ahead its score, as lila', () => {
    const material = { extra: { white: ['bishop' as const], black: ['pawn' as const] }, score: 2 };
    const white = renderToStaticMarkup(createElement(MaterialDiff, { material, colour: 'white' }));
    assert.match(white, /material-piece bishop">♝<\/span><span class="material-score">\+2</);
    const black = renderToStaticMarkup(createElement(MaterialDiff, { material, colour: 'black' }));
    assert.match(black, /material-piece pawn">♟</);
    assert.doesNotMatch(black, /material-score/);
    const level = { extra: { white: [], black: [] }, score: 0 };
    assert.equal(renderToStaticMarkup(createElement(MaterialDiff, { material: level, colour: 'white' })), '');
  });

  test('the controls offer abort before the player has moved, then resign', () => {
    const state = (moves: string[], status: 'started' | 'finished' = 'started') =>
      roundFromState({
        t: 'state',
        you: 'white',
        game: { ...game(), moves, ply: moves.length, status },
        opponent: { connected: true },
      });
    const send = () => {};
    assert.match(renderToStaticMarkup(createElement(GameControls, { round: state([]), send })), />Abort</);
    const playing = renderToStaticMarkup(createElement(GameControls, { round: state(['e4', 'e5']), send }));
    assert.match(playing, />Resign</);
    assert.doesNotMatch(playing, /Abort/);
    assert.equal(
      renderToStaticMarkup(createElement(GameControls, { round: state(['e4', 'e5'], 'finished'), send })),
      '',
    );
    const offered = roundFromState({
      t: 'state',
      you: 'white',
      game: { ...game(), moves: ['e4', 'e5'], ply: 2, drawOffer: 'black' },
      opponent: { connected: true },
    });
    const answering = renderToStaticMarkup(createElement(GameControls, { round: offered, send }));
    assert.match(answering, /Your opponent offers a draw.*>Accept<.*>Decline</);
    assert.doesNotMatch(answering, /Offer draw/);
    assert.match(playing, />Offer draw</);
  });

  test('the reveal shows the eval, the side, the countdown and the abort allowance (P3-14)', () => {
    const render = (abortsLeft: number, canAbort = true) =>
      renderToStaticMarkup(
        createElement(Reveal, {
          you: 'black',
          band: 'better',
          evalCp: -150,
          reveal: {
            gameId: 'abcd1234',
            firstMove: { colour: 'black', msLeft: 30_000 },
            redrawAvailable: false,
            abortsLeft,
          },
          receivedAt: performance.now(),
          canAbort,
          onAbort: () => {},
        }),
      );
    const html = render(2);
    assert.match(html, /You are Black, with the better side/);
    assert.match(html, /<strong>-1.50<\/strong>/);
    assert.match(html, /Make your first move: <strong>30 s<\/strong>/);
    assert.match(html, /<button type="button" class="button">Abort game<\/button>/);
    assert.match(html, /2 aborts left/);
    assert.match(render(0), /disabled="">Abort game</);
    assert.doesNotMatch(render(2, false), /<button/);
  });

  test('a rematch defaults to the side just played, and an offer says which side it gives (P3-15)', () => {
    const render = (rematch: Rematch | undefined) =>
      renderToStaticMarkup(
        createElement(RematchControls, {
          round: {
            you: 'white',
            opponent: { connected: true },
            game: game({
              status: 'finished',
              pool: { positionId: '1', version: 1, bands: { white: 'better', black: 'worse' } },
              ...(rematch === undefined ? {} : { rematch }),
            }),
          },
          send: () => {},
        }),
      );
    assert.match(render(undefined), /class="choice chosen" aria-pressed="true">Better</);
    assert.match(render(undefined), />Rematch<\/button>/);
    const answering = render({ offer: { by: 'black', band: 'better' } });
    assert.match(answering, /You would get the worse side/);
    assert.match(answering, />Accept</);
  });

  test('the move list numbers from the FEN and marks the latest move', () => {
    const html = renderToStaticMarkup(
      createElement(MoveList, { initialFen: BLACK_TO_MOVE, moves: ['Qa5', 'Nd2', 'Bb4'] }),
    );
    assert.match(
      html,
      /<span class="move-number">6\.<\/span><span class="move-gap">…<\/span><button type="button" class="move">Qa5<\/button>/,
    );
    assert.match(
      html,
      /<span class="move-number">7\.<\/span><button type="button" class="move">Nd2<\/button><button type="button" class="move current" aria-current="step">Bb4<\/button>/,
    );
  });

  test('the move list marks the move on the board while the player looks back (P2-27)', () => {
    const html = renderToStaticMarkup(
      createElement(MoveList, { initialFen: BLACK_TO_MOVE, moves: ['Qa5', 'Nd2', 'Bb4'], current: 1 }),
    );
    assert.match(html, /class="move current" aria-current="step">Qa5</);
    assert.equal(html.match(/move current/g)?.length, 1);
    // At the starting position no move is marked.
    const start = renderToStaticMarkup(
      createElement(MoveList, { initialFen: BLACK_TO_MOVE, moves: ['Qa5', 'Nd2'], current: 0 }),
    );
    assert.doesNotMatch(start, /move current/);
  });

  test('the history buttons stop at either end and mark an earlier position as view only', () => {
    const noop = () => {};
    const atStart = renderToStaticMarkup(
      createElement(HistoryControls, { ply: 0, latest: 3, live: true, onStep: noop }),
    );
    assert.match(atStart, /aria-label="Starting position" title="Starting position" disabled=""/);
    assert.match(atStart, /aria-label="Previous move" title="Previous move" disabled=""/);
    assert.doesNotMatch(atStart, /aria-label="Next move" title="Next move" disabled/);
    assert.match(atStart, /Earlier position: view only/);
    const atLatest = renderToStaticMarkup(
      createElement(HistoryControls, { ply: 3, latest: 3, live: true, onStep: noop }),
    );
    assert.match(atLatest, /aria-label="Latest move" title="Latest move" disabled=""/);
    assert.doesNotMatch(atLatest, /view only/);
    // A finished game has no live position to mistake it for.
    const finished = renderToStaticMarkup(
      createElement(HistoryControls, { ply: 1, latest: 3, live: false, onStep: noop }),
    );
    assert.doesNotMatch(finished, /view only/);
    assert.match(renderToStaticMarkup(createElement(YourMove, { onReturn: noop })), />Your move</);
  });

  test('the promotion picker offers four pieces down the promotion file, in the player’s colour', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      createElement(Promotion, {
        square: 'c8',
        colour: 'white',
        orientation: 'white',
        onChoose: noop,
        onCancel: noop,
      }),
    );
    for (const role of ['queen', 'knight', 'rook', 'bishop'])
      assert.match(html, new RegExp(`<piece class="${role} white">`));
    assert.match(html, /aria-label="queen" style="left:25%;top:0%"/);
    assert.match(html, /aria-label="bishop" style="left:25%;top:37.5%"/);
    // Seen from Black's side, White's promotion square is at the bottom, and files run the other way.
    const flipped = renderToStaticMarkup(
      createElement(Promotion, {
        square: 'c8',
        colour: 'white',
        orientation: 'black',
        onChoose: noop,
        onCancel: noop,
      }),
    );
    assert.match(flipped, /aria-label="queen" style="left:62.5%;bottom:0%"/);
  });

  test('each clock shows its side’s time, the running one marked, a low one in red', () => {
    const reading = { white: 60_000, black: 4_250, running: true };
    const render = (colour: 'white' | 'black', running: 'white' | 'black' | undefined) =>
      renderToStaticMarkup(
        createElement(Clock, {
          colour,
          reading,
          running,
          anchor: { receivedAt: performance.now() },
          initialSeconds: 600,
        }),
      );
    assert.match(
      render('white', 'black'),
      /^<time class="clock" aria-label="white&#x27;s clock" role="timer">10:00<\/time>$/,
    );
    assert.match(render('black', 'black'), /class="clock running low"[^>]*>00:42<\/time>/);
    assert.match(render('black', undefined), /class="clock low"[^>]*>00:42<\/time>/, 'stopped, still low');
  });

  test('a finished game shows its score, why it ended, who won, its analysis and its PGN', () => {
    const html = renderToStaticMarkup(
      createElement(Result, {
        gameId: 'abcd1234',
        result: { score: '0-1', reason: 'Time out', outcome: 'Black is victorious', forYou: 'won' },
      }),
    );
    assert.match(html, /<p class="result-score">0-1<\/p>/);
    assert.match(html, /<p class="result-reason">Time out • Black is victorious<\/p>/);
    assert.match(html, /<p class="result-you won">You won<\/p>/);
    assert.match(html, /<a class="button" href="\/abcd1234\/analysis">Analysis board<\/a>/);
    assert.match(html, /<a class="button" href="\/api\/games\/abcd1234\/pgn" download="">Download PGN<\/a>/);
    assert.match(html, />Copy PGN</);
    assert.match(html, /<a class="button primary" href="\/">New game<\/a>/);
  });

  test('an aborted game has no score and no PGN to offer', () => {
    const html = renderToStaticMarkup(
      createElement(Result, {
        gameId: 'abcd1234',
        result: { score: '', reason: 'Game aborted', outcome: '', forYou: 'aborted' },
      }),
    );
    assert.doesNotMatch(html, /result-score|PGN|analysis/);
    assert.match(html, /<p class="result-reason">Game aborted<\/p>/);
  });

  test('the move list ends with the score once the game is over', () => {
    const html = renderToStaticMarkup(
      createElement(MoveList, { initialFen: STANDARD_FEN, moves: ['f3', 'e5', 'g4', 'Qh4#'], score: '0-1' }),
    );
    assert.match(
      html,
      /<button type="button" class="move current" aria-current="step">Qh4#<\/button><\/li><li class="move-score">0-1<\/li><\/ol>$/,
    );
  });
});

describe('the board’s configuration', () => {
  const configFor = (round: ReturnType<typeof roundFromState>) => boardConfig(round, positionOf(round));

  test('faces the player, and lets them move only their own pieces', () => {
    const config = configFor(
      roundFromState({ t: 'state', you: 'black', game: game(), opponent: { connected: true } }),
    );
    assert.equal(config.orientation, 'black');
    assert.equal(config.turnColor, 'white');
    assert.equal(config.movable?.color, 'black', 'set on the opponent’s turn, so a move becomes a premove');
    assert.equal(config.movable?.dests?.size, 0);
    assert.equal(config.premovable?.enabled, true);
  });

  test('shows the last move, a check, and the player’s legal moves on their turn', () => {
    const round = roundFromState({
      t: 'state',
      you: 'white',
      game: game({ moves: ['e4', 'f5', 'Qh5+'], ply: 3, turn: 'black' }),
      opponent: { connected: true },
    });
    const black = configFor({ ...round, you: 'black' });
    assert.deepEqual(black.lastMove, ['d1', 'h5']);
    assert.equal(black.check, true);
    assert.deepEqual(black.movable?.dests?.get('g7'), ['g6']);
  });

  test('shows the player’s own move at once while the server confirms it', () => {
    const sent = playMove(
      roundFromState({ t: 'state', you: 'white', game: game(), opponent: { connected: true } }),
      'e2',
      'e4',
    );
    assert.ok(sent);
    const config = configFor(sent.round);
    assert.equal(config.fen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    assert.deepEqual(config.lastMove, ['e2', 'e4']);
  });

  test('allows nothing once the game is over', () => {
    const config = configFor(
      roundFromState({
        t: 'state',
        you: 'white',
        game: game({ status: 'finished', result: '0-1', termination: 'flag' }),
        opponent: { connected: true },
      }),
    );
    assert.equal(config.movable?.color, undefined);
    assert.equal(config.premovable?.enabled, false);
    assert.equal(config.draggable?.enabled, false);
  });
});
