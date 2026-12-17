import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import { acceptedPlies, LiveGame, type MoveOutcome } from './live-game.ts';

const NOW = Date.UTC(2026, 10, 8, 12);
const TEN_PLUS_ZERO = { initialSeconds: 600, incrementSeconds: 0 };

const newGame = (initialFen = STANDARD_FEN): LiveGame => {
  const created = LiveGame.create({
    id: 'abcd1234',
    white: 'alice',
    black: 'bob',
    initialFen,
    clock: TEN_PLUS_ZERO,
    now: NOW,
  });
  assert.ok(created.ok, created.ok ? '' : created.error);
  return created.game;
};

/** Plays moves alternately from the side to move, each at the current ply. */
const play = (game: LiveGame, ucis: readonly string[]): MoveOutcome[] =>
  ucis.map(uci => {
    const outcome = game.move(game.turn, { ply: game.ply, uci }, NOW);
    assert.equal(outcome.kind, 'moved', `${uci} should be played`);
    return outcome;
  });

describe('LiveGame.create', () => {
  test('starts a game from any FEN', () => {
    const game = newGame('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    assert.equal(game.status, 'started');
    assert.equal(game.turn, 'black');
    assert.equal(game.view(NOW).initialFen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  });

  test('refuses one player on both sides, a bad clock and a bad FEN', () => {
    const base = {
      id: 'abcd1234',
      white: 'alice',
      black: 'bob',
      initialFen: STANDARD_FEN,
      clock: TEN_PLUS_ZERO,
      now: NOW,
    };
    assert.equal(LiveGame.create({ ...base, black: 'alice' }).ok, false);
    assert.equal(LiveGame.create({ ...base, clock: { initialSeconds: 0, incrementSeconds: 0 } }).ok, false);
    assert.equal(
      LiveGame.create({ ...base, clock: { initialSeconds: 600.5, incrementSeconds: 0 } }).ok,
      false,
    );
    assert.equal(
      LiveGame.create({ ...base, clock: { initialSeconds: 600, incrementSeconds: 181 } }).ok,
      false,
    );
    assert.equal(LiveGame.create({ ...base, initialFen: '8/8/8/8/8/8/8/4K3 w - - 0 1' }).ok, false);
  });
});

describe('move (P2-06)', () => {
  test('plays a legal move by the side to move, in SAN and UCI', () => {
    const game = newGame();
    assert.deepEqual(game.move('white', { ply: 0, uci: 'e2e4' }, NOW), {
      kind: 'moved',
      ply: 0,
      san: 'e4',
      uci: 'e2e4',
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      offersChanged: false,
      threefold: false,
      clock: { white: 60_000, black: 60_000, running: false },
    });
    assert.equal(game.ply, 1);
    assert.equal(game.turn, 'black');
    assert.equal(game.lastMoveAt, NOW);
  });

  test('rejects a move out of turn', () => {
    const game = newGame();
    assert.deepEqual(game.move('black', { ply: 0, uci: 'e7e5' }, NOW), {
      kind: 'rejected',
      reason: 'notYourTurn',
    });
    assert.equal(game.ply, 0);
  });

  test('rejects an illegal move, a malformed one and a missing promotion piece', () => {
    const game = newGame();
    assert.deepEqual(game.move('white', { ply: 0, uci: 'e2e5' }, NOW), {
      kind: 'rejected',
      reason: 'illegal',
    });
    assert.deepEqual(game.move('white', { ply: 0, uci: 'e2' }, NOW), { kind: 'rejected', reason: 'illegal' });
    assert.deepEqual(game.move('white', { ply: 0, uci: 'e2e4q' }, NOW), {
      kind: 'rejected',
      reason: 'illegal',
    });
    const promoting = newGame('8/4P3/8/8/8/k7/8/4K3 w - - 0 1');
    assert.deepEqual(promoting.move('white', { ply: 0, uci: 'e7e8' }, NOW), {
      kind: 'rejected',
      reason: 'illegal',
    });
    assert.equal(promoting.move('white', { ply: 0, uci: 'e7e8q' }, NOW).kind, 'moved');
    assert.equal(game.ply, 0);
  });

  test('treats the same move resent for a ply already played as a duplicate, changing nothing', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.deepEqual(game.move('white', { ply: 0, uci: 'e2e4' }, NOW), { kind: 'duplicate', ply: 0 });
    assert.deepEqual(game.move('black', { ply: 1, uci: 'e7e5' }, NOW), { kind: 'duplicate', ply: 1 });
    assert.equal(game.ply, 2);
  });

  test('rejects as stale anything else meant for another ply', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.deepEqual(game.move('white', { ply: 0, uci: 'd2d4' }, NOW), { kind: 'rejected', reason: 'stale' });
    assert.deepEqual(game.move('black', { ply: 0, uci: 'e2e4' }, NOW), { kind: 'rejected', reason: 'stale' });
    assert.deepEqual(game.move('white', { ply: 3, uci: 'g1f3' }, NOW), { kind: 'rejected', reason: 'stale' });
    assert.equal(game.ply, 2);
  });

  test('ends the game on checkmate, with the winner', () => {
    const game = newGame();
    const [, , , mate] = play(game, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    assert.deepEqual(mate, {
      kind: 'moved',
      ply: 3,
      san: 'Qh4#',
      uci: 'd8h4',
      fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
      offersChanged: false,
      threefold: false,
      clock: { white: 60_000, black: 60_000, running: false },
      ending: { status: 'finished', result: '0-1', termination: 'checkmate' },
    });
    assert.equal(game.status, 'finished');
    assert.equal(game.finishedAt, NOW);
    assert.deepEqual(game.move('white', { ply: 4, uci: 'e1f2' }, NOW), {
      kind: 'rejected',
      reason: 'gameOver',
    });
  });

  test('ends the game in a draw on an automatic draw', () => {
    const game = newGame('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1');
    const [stalemate] = play(game, ['f1f7']);
    assert.deepEqual(stalemate?.kind === 'moved' && stalemate.ending, {
      status: 'finished',
      result: '1/2-1/2',
      termination: 'stalemate',
    });
    assert.equal(game.view(NOW).result, '1/2-1/2');
    assert.equal(game.view(NOW).termination, 'stalemate');
  });
});

describe('resign', () => {
  test('is refused while the game can still be aborted, as in lila', () => {
    const game = newGame();
    assert.ok(game.abortable);
    assert.equal(game.resign('white', NOW), undefined);
    play(game, ['e2e4']);
    assert.equal(game.resign('black', NOW), undefined);
    assert.equal(game.status, 'started');
  });

  test('once both sides have moved, resigning gives the opponent the game', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.equal(game.abortable, false);
    assert.deepEqual(game.resign('white', NOW), { status: 'finished', result: '0-1', termination: 'resign' });
    assert.equal(game.resign('black', NOW), undefined, 'the game is already over');
    const other = newGame();
    play(other, ['e2e4', 'e7e5']);
    assert.deepEqual(other.resign('black', NOW), {
      status: 'finished',
      result: '1-0',
      termination: 'resign',
    });
    assert.equal(other.toRecord().termination, 'resign');
  });
});

describe('draw offers', () => {
  test('may be made once the game can no longer be aborted, and accepted by the opponent', () => {
    const game = newGame();
    play(game, ['e2e4']);
    assert.equal(game.drawYes('white', NOW), undefined, 'still abortable');
    play(game, ['e7e5']);
    assert.deepEqual(game.drawYes('white', NOW), { kind: 'offered' });
    assert.equal(game.drawOffer, 'white');
    assert.equal(game.view(NOW).drawOffer, 'white');
    assert.deepEqual(game.view(NOW).lastDrawOffer, { white: 2 });
    assert.equal(game.drawYes('white', NOW), undefined, 'already offering');
    assert.deepEqual(game.drawYes('black', NOW), {
      kind: 'ended',
      ending: { status: 'finished', result: '1/2-1/2', termination: 'agreement' },
    });
    assert.equal(game.drawOffer, undefined);
  });

  test('may be declined, and lapse when the player offered it moves instead', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.drawYes('white', NOW);
    assert.equal(game.drawNo('white'), false, 'a player does not decline their own offer');
    assert.equal(game.drawNo('black'), true);
    assert.equal(game.drawOffer, undefined);
    assert.equal(game.drawNo('black'), false, 'nothing left to decline');

    const lapsing = newGame();
    play(lapsing, ['e2e4', 'e7e5']);
    lapsing.drawYes('white', NOW);
    // The offerer's own move keeps it standing, as on Lichess: offer, then move.
    const own = play(lapsing, ['g1f3']);
    assert.equal(own[0]?.kind === 'moved' && own[0].offersChanged, false);
    assert.equal(lapsing.drawOffer, 'white');
    const answered = play(lapsing, ['b8c6']);
    assert.equal(answered[0]?.kind === 'moved' && answered[0].offersChanged, true);
    assert.equal(lapsing.drawOffer, undefined);
  });

  test('a player may not offer again within 20 plies of their last offer, as in lila', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.drawYes('white', NOW);
    game.drawNo('black');
    assert.equal(game.drawYes('white', NOW), undefined);
    assert.ok(game.offeredDrawRecently('white'));
    // Twenty plies of pawn moves, none repeating a position.
    play(game, ['a2a3', 'a7a6', 'b2b3', 'b7b6', 'c2c3', 'c7c6', 'd2d3', 'd7d6', 'f2f3', 'f7f6']);
    play(game, ['g2g3', 'g7g6', 'h2h3', 'h7h6', 'a3a4', 'a6a5', 'b3b4', 'b6b5', 'c3c4', 'c6c5']);
    assert.equal(game.ply, 22);
    assert.ok(game.offeredDrawRecently('white'), 'offered at ply 2, which is within 20 of ply 22');
    play(game, ['b1c3']);
    assert.equal(game.offeredDrawRecently('white'), false);
    assert.equal(game.drawYes('black', NOW)?.kind, 'offered', 'Black never offered');
  });

  test('a player whose opponent can never mate ends the game as a draw, as lila’s draw button does', () => {
    // Black has only a king and a pawn; White, with a rook, can still lose to nothing.
    const game = newGame('4k3/4p3/8/8/8/8/8/R3K3 w - - 0 1');
    play(game, ['a1a2', 'e8d8']);
    assert.equal(game.drawYes('black', NOW)?.kind, 'offered', 'White can still mate');
    const bare = newGame('4k3/4p3/8/8/8/8/8/4K3 w - - 0 1');
    play(bare, ['e1d1', 'e8d8']);
    assert.deepEqual(bare.drawYes('black', NOW), {
      kind: 'ended',
      ending: { status: 'finished', result: '1/2-1/2', termination: 'insufficientMaterialClaim' },
    });
  });
});

describe('threefold repetition (P2-23)', () => {
  const SHUFFLE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];

  test('lets either player claim a draw once the position has occurred three times', () => {
    const game = newGame();
    play(game, [...SHUFFLE, ...SHUFFLE.slice(0, 3)]);
    assert.equal(game.threefold, false);
    assert.equal(game.claimThreefold(NOW), undefined);
    const [last] = play(game, [SHUFFLE[3] as string]);
    assert.equal(last?.kind === 'moved' && last.threefold, true);
    assert.equal(game.threefold, true);
    assert.equal(game.view(NOW).threefold, true);
    // The next move leaves the repeated position, and the claim with it.
    const elsewhere = newGame();
    play(elsewhere, [...SHUFFLE, ...SHUFFLE, 'e2e4']);
    assert.equal(elsewhere.threefold, false);
    assert.deepEqual(game.claimThreefold(NOW), {
      status: 'finished',
      result: '1/2-1/2',
      termination: 'threefoldRepetition',
    });
  });

  test('the draw button claims it, as lila’s does', () => {
    const game = newGame();
    play(game, [...SHUFFLE, ...SHUFFLE]);
    assert.deepEqual(game.drawYes('black', NOW), {
      kind: 'ended',
      ending: { status: 'finished', result: '1/2-1/2', termination: 'threefoldRepetition' },
    });
  });

  test('is claimed for a player by preference, or for one who offered a draw in the last 20 plies', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.drawYes('white', NOW);
    game.drawNo('black');
    play(game, [...SHUFFLE, ...SHUFFLE]);
    assert.ok(game.threefold);
    assert.ok(game.claimsThreefoldFor('white', 'never', NOW), 'White offered at ply 2, within 20 plies');
    assert.equal(game.claimsThreefoldFor('black', 'never', NOW), false);
    assert.ok(game.claimsThreefoldFor('black', 'always', NOW));
    assert.equal(game.claimsThreefoldFor('black', 'time', NOW), false, 'ten minutes left');

    // With under 30 seconds left: White is to move, so White's clock is the one running down.
    const timed = newGame();
    play(timed, [...SHUFFLE, ...SHUFFLE]);
    assert.equal(timed.claimsThreefoldFor('white', 'time', NOW + (600 - 31) * 1000), false);
    assert.ok(timed.claimsThreefoldFor('white', 'time', NOW + (600 - 25) * 1000));
  });
});

describe('more time (P2-24)', () => {
  test('gives the opponent 15 seconds, at any point while the game is played', () => {
    const game = newGame();
    assert.equal(game.moreTime('white', NOW), 'black');
    assert.equal(game.clockAt(NOW).black, 60_000 + 1500);
    assert.equal(game.clockAt(NOW).white, 60_000);
    play(game, ['e2e4', 'e7e5']);
    assert.equal(game.moreTime('black', NOW), 'white');
    assert.equal(game.clockAt(NOW).white, 60_000 + 1500);
  });

  test('is refused once the game is over, or to a clock with two hours on it', () => {
    const over = newGame();
    over.abort('white', NOW);
    assert.equal(over.moreTime('white', NOW), undefined);
    const long = LiveGame.create({
      id: 'abcd1234',
      white: 'alice',
      black: 'bob',
      initialFen: STANDARD_FEN,
      clock: { initialSeconds: 180 * 60, incrementSeconds: 0 },
      now: NOW,
    });
    assert.ok(long.ok);
    assert.equal(long.game.moreTime('white', NOW), undefined, 'three hours already');
  });
});

describe('takebacks (P2-25)', () => {
  test('lila’s rule for how many plies go: the proposer’s move, and the reply if it was made', () => {
    assert.equal(acceptedPlies(3, 3, true), 1, 'proposed on the accepter’s turn');
    assert.equal(acceptedPlies(4, 4, false), 2, 'proposed on the proposer’s own turn, after the reply');
    assert.equal(acceptedPlies(5, 3, true), 3, 'with two more plies played since');
    assert.equal(acceptedPlies(2, 2, false), 2);
    assert.equal(acceptedPlies(1, 3, false), 1, 'never more than were played');
  });

  test('needs both sides to have moved, and no proposal standing', () => {
    const game = newGame();
    play(game, ['e2e4']);
    assert.equal(game.takebackYes('white', NOW), undefined);
    play(game, ['e7e5']);
    assert.deepEqual(game.takebackYes('black', NOW), { kind: 'proposed' });
    assert.equal(game.takebackOffer, 'black');
    assert.equal(game.view(NOW).takebackOffer, 'black');
    assert.equal(game.takebackYes('black', NOW), undefined, 'already proposed');
  });

  test('accepting takes back the proposer’s move and leaves the clock running for them', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5', 'g1f3']);
    // White proposes on Black's turn: only Nf3 goes.
    game.takebackYes('white', NOW);
    assert.deepEqual(game.takebackYes('black', NOW + 2000), { kind: 'taken', plies: 1 });
    assert.equal(game.ply, 2);
    assert.equal(game.turn, 'white');
    assert.deepEqual(game.view(NOW).moves, ['e4', 'e5']);
    assert.deepEqual(game.clockHistory, { white: [60_000], black: [60_000] });
    assert.equal(game.takebackOffer, undefined);
    // Black's two seconds of thinking stay used; White's clock now runs.
    assert.equal(game.clockAt(NOW + 2000).black, 60_000 - 200);
    assert.equal(game.clockAt(NOW + 3000).white, 60_000 - 100);
  });

  test('a proposal made after the reply takes back both moves, and a game back before both have moved stops its clock', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.takebackYes('white', NOW);
    assert.deepEqual(game.takebackYes('black', NOW), { kind: 'taken', plies: 2 });
    assert.equal(game.ply, 0);
    assert.equal(game.clockAt(NOW).running, false);
    assert.ok(game.abortable);
    // Play resumes as from the start.
    play(game, ['d2d4', 'd7d5']);
    assert.equal(game.clockAt(NOW).running, true);
  });

  test('a proposal may be withdrawn or declined, and each decline makes the proposer wait longer, as in lila', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.takebackYes('white', NOW);
    assert.ok(game.takebackNo('black', NOW));
    assert.equal(game.takebackOffer, undefined);
    assert.equal(game.takebackNo('black', NOW), false, 'nothing left to decline');
    assert.equal(game.takebackYes('white', NOW + 9_000), undefined, 'ten seconds after one decline');
    assert.deepEqual(game.takebackYes('white', NOW + 10_000), { kind: 'proposed' });
    assert.ok(game.takebackNo('white', NOW + 10_000), 'withdrawn by the proposer, which counts too');
    assert.equal(game.takebackYes('white', NOW + 49_000), undefined, 'forty seconds after a second');
    assert.deepEqual(game.takebackYes('white', NOW + 50_000), { kind: 'proposed' });
    assert.deepEqual(game.takebackYes('black', NOW + 50_000), { kind: 'taken', plies: 2 });
  });

  test('a draw offer lapses with a takeback', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5', 'g1f3']);
    game.drawYes('black', NOW);
    game.takebackYes('white', NOW);
    game.takebackYes('black', NOW);
    assert.equal(game.drawOffer, undefined);
  });
});

describe('abort', () => {
  test('either player may abort before anyone has moved', () => {
    assert.deepEqual(newGame().abort('white', NOW), { status: 'aborted', termination: 'aborted' });
    assert.deepEqual(newGame().abort('black', NOW), { status: 'aborted', termination: 'aborted' });
  });

  test('only a player who has not yet moved may abort', () => {
    const game = newGame();
    play(game, ['e2e4']);
    assert.equal(game.abort('white', NOW), undefined);
    assert.deepEqual(game.abort('black', NOW), { status: 'aborted', termination: 'aborted' });
    assert.equal(game.status, 'aborted');
    assert.equal(game.view(NOW).result, undefined);
  });

  test('nobody may abort once both have moved', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.equal(game.abort('white', NOW), undefined);
    assert.equal(game.abort('black', NOW), undefined);
    assert.equal(game.status, 'started');
  });

  test('from a Black-to-move start, Black moves first', () => {
    const game = newGame('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    play(game, ['e7e5']);
    assert.equal(game.movesBy('black'), 1);
    assert.equal(game.movesBy('white'), 0);
    assert.equal(game.abort('black', NOW), undefined);
    assert.ok(game.abort('white', NOW));
  });
});

describe('clocks (P2-07)', () => {
  // 10+0: 60,000 centiseconds each.
  const at = (seconds: number) => NOW + seconds * 1000;

  test('do not run until each side has moved once', () => {
    const game = newGame();
    game.move('white', { ply: 0, uci: 'e2e4' }, at(30));
    const second = game.move('black', { ply: 1, uci: 'e7e5' }, at(70));
    assert.equal(second.kind === 'moved' && second.clock.running, true);
    assert.deepEqual(game.clockAt(at(70)), { white: 60_000, black: 60_000, running: true });
    assert.equal(game.clockAt(at(80)).white, 59_000);
  });

  test('time each move on the server’s receipt and record each side’s history', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.move('white', { ply: 2, uci: 'g1f3' }, at(12.34));
    game.move('black', { ply: 3, uci: 'b8c6' }, at(20.34));
    assert.deepEqual(game.clockAt(at(20.34)), { white: 60_000 - 1234, black: 60_000 - 800, running: true });
    assert.deepEqual(game.clockHistory, { white: [60_000, 60_000 - 1234], black: [60_000, 60_000 - 800] });
  });

  test('give back reported lag, within the quota', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.move('white', { ply: 2, uci: 'g1f3', lagMs: 400 }, at(5));
    assert.equal(game.clockAt(at(5)).white, 60_000 - 500 + 40);
  });

  test('a move arriving after its player ran out of time is not played, and loses on time', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.deepEqual(game.move('white', { ply: 2, uci: 'g1f3' }, at(601)), { kind: 'flagged' });
    assert.equal(game.ply, 2);
    assert.deepEqual(game.flag(at(601)), { status: 'finished', result: '0-1', termination: 'flag' });
    assert.deepEqual(game.clockAt(at(700)), { white: 0, black: 60_000, running: false });
  });

  test('the side to move is out of time only after the grace', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    // White's quota starts at 3 seconds, so the grace is the 2-second maximum.
    assert.equal(game.flagCheckDueAt, at(602));
    assert.equal(game.isOutOfTime(at(601.99)), false);
    assert.equal(game.isOutOfTime(at(602)), true);
    game.flag(at(602));
    assert.equal(game.flagCheckDueAt, undefined);
    assert.equal(game.isOutOfTime(at(700)), false, 'a finished game is not out of time');
  });

  test('a flag against a side that cannot mate is a draw', () => {
    // White has king and queen, Black king and knight, which cannot mate a queen.
    const game = newGame('7k/8/6Q1/8/3K4/8/1n6/8 w - - 0 1');
    play(game, ['d4e4', 'b2d1']);
    assert.deepEqual(game.flag(at(602)), { status: 'finished', result: '1/2-1/2', termination: 'flag' });
  });

  test('time can be given to either side', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    game.giveTime('white', 2000);
    game.giveTime('black', 1000);
    assert.deepEqual(game.clockAt(at(10)), { white: 61_000, black: 61_000, running: true });
  });

  test('a game can be aborted after a restart, whoever has moved', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5', 'g1f3']);
    assert.deepEqual(game.abortAfterRestart(at(700)), { status: 'aborted', termination: 'aborted' });
    assert.equal(game.clockAt(at(800)).running, false);
  });

  test('the view counts the running clock down', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5']);
    assert.deepEqual(game.view(at(90)).clock, {
      initialSeconds: 600,
      incrementSeconds: 0,
      white: 51_000,
      black: 60_000,
      running: true,
    });
  });
});

describe('saving and restoring (P2-08)', () => {
  const at = (seconds: number) => NOW + seconds * 1000;
  const playedTo = (game: LiveGame): LiveGame => {
    game.move('white', { ply: 0, uci: 'e2e4' }, at(1));
    game.move('black', { ply: 1, uci: 'c7c5' }, at(2));
    game.move('white', { ply: 2, uci: 'g1f3' }, at(10));
    game.move('black', { ply: 3, uci: 'd7d6' }, at(25));
    return game;
  };

  test('a game in play comes back exactly, and play goes on', () => {
    const game = playedTo(newGame());
    const record = game.toRecord();
    const restored = LiveGame.restore(record);
    assert.deepEqual(restored.toRecord(), record);
    assert.deepEqual(restored.view(at(40)), game.view(at(40)));
    assert.equal(restored.move('white', { ply: 4, uci: 'd2d4' }, at(41)).kind, 'moved');
  });

  test('a running clock keeps running from when it started, so time away counts', () => {
    const restored = LiveGame.restore(playedTo(newGame()).toRecord());
    // White's clock started at 25 s with 59,200 cs left; at 125 s it has used another 100 s.
    assert.equal(restored.clockAt(at(125)).white, 59_200 - 10_000);
  });

  test('a finished or aborted game comes back over', () => {
    const finished = newGame();
    play(finished, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    assert.deepEqual(LiveGame.restore(finished.toRecord()).ending, {
      status: 'finished',
      result: '0-1',
      termination: 'checkmate',
    });
    const aborted = newGame();
    aborted.abort('white', NOW);
    assert.equal(LiveGame.restore(aborted.toRecord()).status, 'aborted');
  });

  test('a Black-to-move start still knows Black moved first', () => {
    const game = newGame('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    play(game, ['e7e5']);
    const restored = LiveGame.restore(game.toRecord());
    assert.equal(restored.abort('black', NOW), undefined);
    assert.ok(restored.abort('white', NOW));
  });

  test('a record whose moves will not replay is corrupt, and throws', () => {
    const record = playedTo(newGame()).toRecord();
    assert.throws(() => LiveGame.restore({ ...record, moves: ['e4', 'e4'] }), /not legal/);
  });
});

describe('abandonment (P2-10)', () => {
  const create = (fen: string, clock = TEN_PLUS_ZERO) => {
    const created = LiveGame.create({
      id: 'abcd1234',
      white: 'alice',
      black: 'bob',
      initialFen: fen,
      clock,
      now: NOW,
    });
    assert.ok(created.ok);
    return created.game;
  };

  test('a player is gone after lila’s time for the speed of game', () => {
    assert.equal(newGame().goneAfterMs('white'), 120_000); // 10+0, rapid
    assert.equal(
      create(STANDARD_FEN, { initialSeconds: 180, incrementSeconds: 2 }).goneAfterMs('white'),
      60_000,
    ); // blitz
    assert.equal(
      create(STANDARD_FEN, { initialSeconds: 60, incrementSeconds: 0 }).goneAfterMs('white'),
      30_000,
    ); // bullet
    assert.equal(
      create(STANDARD_FEN, { initialSeconds: 1800, incrementSeconds: 0 }).goneAfterMs('white'),
      300_000,
    ); // classical
  });

  test('in half the time when the player who left is four points down', () => {
    // White is a rook down.
    const game = newGame('r3k3/pppppppp/8/8/8/8/PPPPPPPP/4K3 w - - 0 1');
    assert.equal(game.goneAfterMs('white'), 60_000);
    assert.equal(game.goneAfterMs('black'), 120_000);
  });

  test('a claim needs both sides to have moved, and the gone player to be on move', () => {
    const game = newGame();
    play(game, ['e2e4']);
    assert.equal(game.mayClaim('white'), false);
    play(game, ['e7e5']);
    assert.equal(game.mayClaim('white'), false, 'it is White’s own turn');
    assert.equal(game.mayClaim('black'), true);
    assert.equal(game.abandon('white', 'win', NOW), undefined);
    assert.deepEqual(game.abandon('black', 'win', NOW), {
      status: 'finished',
      result: '0-1',
      termination: 'abandonment',
    });
  });

  test('a claimed win is a draw if the claimer could never have mated', () => {
    // Black has king and knight against king and queen; White has left, on move.
    const game = newGame('7k/8/6Q1/8/3K4/8/1n6/8 w - - 0 1');
    play(game, ['d4e4', 'b2d1']);
    assert.deepEqual(game.abandon('black', 'win', NOW), {
      status: 'finished',
      result: '1/2-1/2',
      termination: 'abandonment',
    });
  });

  test('a draw can be claimed instead', () => {
    const game = newGame();
    play(game, ['e2e4', 'e7e5', 'g1f3']);
    assert.deepEqual(game.abandon('white', 'draw', NOW), {
      status: 'finished',
      result: '1/2-1/2',
      termination: 'abandonment',
    });
  });
});
