// A game in play, held in memory by the game service (D-01). It does no I/O and sets no timers: the
// service passes the time in and decides when to save.

import { ChessGame, type Colour, type MoveIntent } from '@off-book/rules';

import {
  type ClockState,
  centisOfMillis,
  flagDueAt,
  giveTime,
  isRunning,
  newClock,
  outOfTime,
  remainingAt,
  restoredClock,
  start,
  step,
  stop,
  takeback,
} from './clock.ts';
import type { GameRecord } from './store.ts';

import type {
  AutoThreefold,
  ClockReading,
  ClockSettings,
  ClockView,
  GameStatus,
  GameTermination,
  GameView,
  Result,
  GamePool,
} from '@off-book/protocol';

export type { ClockReading, ClockSettings, ClockView, GameStatus, GameTermination, GameView, Result };

export type Ending =
  | { readonly status: 'finished'; readonly result: Result; readonly termination: GameTermination }
  | { readonly status: 'aborted'; readonly termination: 'aborted' };

/** Where a game from the pool came from, and the pairing it belongs to (P3-13). */
export interface PoolStart extends GamePool {
  readonly pairingId: string;
}

export interface NewGame {
  readonly id: string;
  readonly white: string;
  readonly black: string;
  readonly initialFen: string;
  readonly clock: ClockSettings;
  readonly pool?: PoolStart;
  readonly now: number;
}

/** A move a player proposes: the ply it is meant for, so a resend cannot be played twice, and the move. */
export interface ProposedMove {
  readonly ply: number;
  readonly uci: string;
  /** The network lag the client reports, in milliseconds, for lag compensation (P2-07). */
  readonly lagMs?: number;
}

export type MoveOutcome =
  | {
      readonly kind: 'moved';
      readonly ply: number;
      readonly san: string;
      readonly uci: string;
      readonly fen: string;
      readonly clock: ClockReading;
      readonly ending?: Ending;
      /** Whether the move withdrew an offer: the opponent's draw offer lapses when they are answered with a move. */
      readonly offersChanged: boolean;
      /** Whether the position has now occurred three times, so either player may claim a draw (P2-23). */
      readonly threefold: boolean;
    }
  /**
   * The mover's time had run out before the move arrived: it is not played, and the game is over on
   * time. The caller ends it, with `flag` or, just after a restart, `abortAfterRestart`.
   */
  | { readonly kind: 'flagged' }
  /** The same move again for a ply already played by this player: a resend, which changes nothing. */
  | { readonly kind: 'duplicate'; readonly ply: number }
  | { readonly kind: 'rejected'; readonly reason: 'gameOver' | 'stale' | 'notYourTurn' | 'illegal' };

// Lichess's limits for a real-time clock: up to 180 minutes, with up to 180 seconds' increment.
const MAX_INITIAL_SECONDS = 180 * 60;
const MAX_INCREMENT_SECONDS = 180;

const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

// lila's "give more time" (P2-24): 15 seconds, to a clock with less than two hours on it.
export const MORE_TIME_CS = 1500;
const MORE_TIME_LIMIT_CS = 2 * 60 * 60 * 100;

export type Created =
  | { readonly ok: true; readonly game: LiveGame }
  | { readonly ok: false; readonly error: string };

export class LiveGame {
  readonly id: string;
  readonly players: Readonly<Record<Colour, string>>;
  readonly clock: ClockSettings;
  readonly createdAt: number;
  #chess: ChessGame;
  // Whoever moves first from the starting FEN, which may be Black (P2-04).
  readonly #firstMover: Colour;
  #clock: ClockState;
  // Each side's remaining time after each of its moves, in centiseconds, as lila records it.
  readonly #clockHistory: Record<Colour, number[]> = { white: [], black: [] };
  #ending: Ending | undefined;
  #lastMoveAt: number | undefined;
  #finishedAt: number | undefined;
  // The player offering a draw now, and the plies at which each side has offered one (P2-22). Held in
  // memory only: an offer does not outlive a restart.
  #drawOffer: Colour | undefined;
  readonly #drawOffers: Record<Colour, number[]> = { white: [], black: [] };
  // A takeback proposed, by whom and at which ply (P2-25), and each side's declined proposals, for lila's
  // growing wait before proposing again. In memory only, like draw offers.
  #takebackOffer: { readonly by: Colour; readonly at: number } | undefined;
  readonly #takebackDeclines: Record<Colour, { count: number; last: number }> = {
    white: { count: 0, last: 0 },
    black: { count: 0, last: 0 },
  };

  readonly pool: PoolStart | undefined;

  private constructor(
    id: string,
    players: Record<Colour, string>,
    chess: ChessGame,
    clock: ClockSettings,
    createdAt: number,
    pool: PoolStart | undefined,
  ) {
    this.id = id;
    this.players = players;
    this.#chess = chess;
    this.clock = clock;
    this.createdAt = createdAt;
    this.pool = pool;
    this.#firstMover = chess.startFen.split(' ')[1] === 'b' ? 'black' : 'white';
    this.#clock = newClock(clock, chess.turn);
  }

  static create(input: NewGame): Created {
    if (input.white === input.black) return { ok: false, error: 'A player cannot play both sides.' };
    const { initialSeconds, incrementSeconds } = input.clock;
    if (!Number.isInteger(initialSeconds) || initialSeconds < 1 || initialSeconds > MAX_INITIAL_SECONDS) {
      return { ok: false, error: `The clock must start with 1 to ${MAX_INITIAL_SECONDS} seconds.` };
    }
    if (
      !Number.isInteger(incrementSeconds) ||
      incrementSeconds < 0 ||
      incrementSeconds > MAX_INCREMENT_SECONDS
    ) {
      return { ok: false, error: `The increment must be 0 to ${MAX_INCREMENT_SECONDS} seconds.` };
    }
    const chess = ChessGame.fromFen(input.initialFen);
    if (!chess.ok) return chess;
    const players = { white: input.white, black: input.black };
    return {
      ok: true,
      game: new LiveGame(input.id, players, chess.game, input.clock, input.now, input.pool),
    };
  }

  /**
   * Rebuilds a saved game (P2-08) by replaying its moves from the starting FEN. A record that will not
   * replay is corrupt, and throws.
   */
  static restore(record: GameRecord): LiveGame {
    const chess = ChessGame.replay(record.initialFen, record.moves);
    const players = { white: record.players.white, black: record.players.black };
    const game = new LiveGame(
      record.id,
      players,
      chess,
      record.clock,
      record.createdAt,
      record.pool ?? undefined,
    );
    game.#clock = restoredClock(
      record.clock,
      chess.turn,
      record.remaining,
      record.clockRunningSince ?? undefined,
    );
    game.#clockHistory.white.push(...record.clockHistory.white);
    game.#clockHistory.black.push(...record.clockHistory.black);
    game.#lastMoveAt = record.lastMoveAt ?? undefined;
    game.#finishedAt = record.finishedAt ?? undefined;
    game.#ending = endingOf(record);
    return game;
  }

  /** The game as it should be saved now. */
  toRecord(): GameRecord {
    const ending = this.#ending;
    return {
      id: this.id,
      players: this.players,
      initialFen: this.#chess.startFen,
      clock: this.clock,
      pool: this.pool ?? null,
      status: this.status,
      moves: this.#chess.moves,
      clockHistory: this.clockHistory,
      remaining: { ...this.#clock.remaining },
      clockRunningSince: this.#clock.runningSince ?? null,
      result: ending?.status === 'finished' ? ending.result : null,
      termination: ending?.termination ?? null,
      createdAt: this.createdAt,
      lastMoveAt: this.#lastMoveAt ?? null,
      finishedAt: this.#finishedAt ?? null,
    };
  }

  get status(): GameStatus {
    return this.#ending?.status ?? 'started';
  }

  get ending(): Ending | undefined {
    return this.#ending;
  }

  get ply(): number {
    return this.#chess.moves.length;
  }

  get turn(): Colour {
    return this.#chess.turn;
  }

  get lastMoveAt(): number | undefined {
    return this.#lastMoveAt;
  }

  get finishedAt(): number | undefined {
    return this.#finishedAt;
  }

  get clockHistory(): Readonly<Record<Colour, readonly number[]>> {
    return { white: [...this.#clockHistory.white], black: [...this.#clockHistory.black] };
  }

  clockAt(now: number): ClockReading {
    return {
      white: remainingAt(this.#clock, 'white', now),
      black: remainingAt(this.#clock, 'black', now),
      running: isRunning(this.#clock),
    };
  }

  /** When the server should next check for a flag, or undefined while no clock is running (P2-07). */
  get flagCheckDueAt(): number | undefined {
    return this.#ending === undefined ? flagDueAt(this.#clock) : undefined;
  }

  /** Whether the side to move is out of time, allowing grace for a move on its way (P2-07). */
  isOutOfTime(now: number): boolean {
    return this.#ending === undefined && outOfTime(this.#clock, this.turn, now, true);
  }

  /**
   * The side to move has run out of time. They lose, unless their opponent could never have mated, as
   * lila's finisher decides: a flag against insufficient material is a draw.
   */
  flag(now: number): Ending {
    const winner: Colour = this.turn === 'white' ? 'black' : 'white';
    const result: Result = this.#chess.opponentHasInsufficientMaterial
      ? '1/2-1/2'
      : winner === 'white'
        ? '1-0'
        : '0-1';
    const remaining = { ...this.#clock.remaining, [this.turn]: 0 };
    this.#clock = { ...this.#clock, remaining, runningSince: undefined };
    return this.#end({ status: 'finished', result, termination: 'flag' }, now);
  }

  /**
   * Aborts a game whose clock ran out because the server was down, as lila's finisher does for a flag
   * soon after a restart when the last move came before it (P2-08).
   */
  abortAfterRestart(now: number): Ending {
    return this.#end({ status: 'aborted', termination: 'aborted' }, now);
  }

  /**
   * Gives the opponent 15 seconds, as lila's "give more time" does (P2-24), unless they already have two
   * hours or more, as scalachess's `moretimeable` refuses. Returns the side that got the time.
   */
  moreTime(giver: Colour, now: number): Colour | undefined {
    if (this.#ending !== undefined) return undefined;
    const receiver = other(giver);
    if (remainingAt(this.#clock, receiver, now) >= MORE_TIME_LIMIT_CS) return undefined;
    this.#clock = giveTime(this.#clock, receiver, MORE_TIME_CS);
    return receiver;
  }

  /** Adds time to a side's clock, as a clean shutdown does (P2-08). */
  giveTime(colour: Colour, cs: number): void {
    this.#clock = giveTime(this.#clock, colour, cs);
  }

  colourOf(userId: string): Colour | undefined {
    if (userId === this.players.white) return 'white';
    if (userId === this.players.black) return 'black';
    return undefined;
  }

  /** How many moves a side has made since the starting FEN. */
  movesBy(colour: Colour): number {
    const plies = this.ply;
    return colour === this.#firstMover ? Math.ceil(plies / 2) : Math.floor(plies / 2);
  }

  /**
   * Plays a player's move if it is theirs to make, legal, and meant for this ply (P2-06). The ply makes a
   * resend harmless: the same move again for a ply this player has already played is a duplicate, and
   * anything else meant for another ply is stale.
   */
  move(colour: Colour, proposed: ProposedMove, now: number): MoveOutcome {
    if (this.#ending !== undefined) return { kind: 'rejected', reason: 'gameOver' };
    if (proposed.ply !== this.ply) {
      const resent =
        proposed.ply < this.ply &&
        this.#chess.uciMoves[proposed.ply] === proposed.uci &&
        this.#moverOf(proposed.ply) === colour;
      return resent ? { kind: 'duplicate', ply: proposed.ply } : { kind: 'rejected', reason: 'stale' };
    }
    if (colour !== this.turn) return { kind: 'rejected', reason: 'notYourTurn' };
    const intent = parseUci(proposed.uci);
    if (intent === undefined || !this.#chess.isLegal(intent)) return { kind: 'rejected', reason: 'illegal' };

    // Timed on receipt: a move that arrives after its player's time ran out is not played (P2-07).
    const lagCs = proposed.lagMs === undefined ? undefined : centisOfMillis(proposed.lagMs);
    if (step(this.#clock, now, lagCs, true).flagged) return { kind: 'flagged' };

    const played = this.#chess.play(intent);
    if (!played.ok) throw new Error(`${proposed.uci} was legal but could not be played`);
    const outcome = this.#chess.outcome;
    this.#clock = step(this.#clock, now, lagCs, outcome === undefined).clock;
    // The clock starts only once each side has moved, as on Lichess.
    if (this.ply === 2 && outcome === undefined) this.#clock = start(this.#clock, now);
    this.#clockHistory[colour].push(this.#clock.remaining[colour]);
    this.#lastMoveAt = now;

    // A draw offer lapses when the player it was made to moves instead of answering it, as on Lichess.
    const offersChanged = this.#drawOffer !== undefined && this.#drawOffer !== colour;
    if (offersChanged) this.#drawOffer = undefined;

    const ply = this.ply - 1;
    const moved = {
      kind: 'moved',
      ply,
      san: played.san,
      uci: played.uci,
      fen: this.#chess.fen,
      offersChanged,
      threefold: outcome === undefined && this.#chess.canClaimThreefold,
    } as const;
    if (outcome === undefined) return { ...moved, clock: this.clockAt(now) };
    const result: Result =
      outcome.termination !== 'checkmate' ? '1/2-1/2' : outcome.winner === 'white' ? '1-0' : '0-1';
    const ending = this.#end({ status: 'finished', result, termination: outcome.termination }, now);
    return { ...moved, clock: this.clockAt(now), ending };
  }

  /** Aborts the game, which only a player who has not yet made their first move may do. */
  abort(colour: Colour, now: number): Ending | undefined {
    if (this.#ending !== undefined || this.movesBy(colour) > 0) return undefined;
    return this.#end({ status: 'aborted', termination: 'aborted' }, now);
  }

  /** Whether the game can still be aborted, as lila's `abortable`: until both sides have moved. */
  get abortable(): boolean {
    return this.#ending === undefined && this.ply < 2;
  }

  /**
   * Resigns for a player, which lila allows once the game can no longer be aborted (P2-21); until then
   * the player aborts instead. The opponent wins.
   */
  resign(colour: Colour, now: number): Ending | undefined {
    if (this.#ending !== undefined || this.abortable) return undefined;
    const result: Result = colour === 'white' ? '0-1' : '1-0';
    return this.#end({ status: 'finished', result, termination: 'resign' }, now);
  }

  /** The player offering a draw, if one is. */
  get drawOffer(): Colour | undefined {
    return this.#ending === undefined ? this.#drawOffer : undefined;
  }

  /** Whether a draw may be offered or agreed, as lila's `drawable`: once the game can no longer be aborted. */
  get drawable(): boolean {
    return this.#ending === undefined && !this.abortable;
  }

  /**
   * A player's draw button, as lila's Drawer answers it (P2-22): it accepts the opponent's offer if there
   * is one; otherwise it ends the game as a draw if the opponent can never mate, so the player cannot
   * lose; otherwise it makes an offer, unless the player made one in the last 20 plies.
   */
  drawYes(colour: Colour, now: number): { kind: 'ended'; ending: Ending } | { kind: 'offered' } | undefined {
    if (!this.drawable) return undefined;
    const draw = (termination: GameTermination) => ({
      kind: 'ended' as const,
      ending: this.#end({ status: 'finished', result: '1/2-1/2', termination }, now),
    });
    // As lila's Drawer: on a threefold repetition, the draw button claims it.
    if (this.threefold) return draw('threefoldRepetition');
    if (this.#drawOffer === other(colour)) return draw('agreement');
    if (this.#drawOffer === colour || this.offeredDrawRecently(colour)) return undefined;
    if (this.#chess.cannotMate(other(colour))) return draw('insufficientMaterialClaim');
    this.#drawOffer = colour;
    this.#drawOffers[colour].push(this.ply);
    return { kind: 'offered' };
  }

  /** The player proposing a takeback, if one is (P2-25). */
  get takebackOffer(): Colour | undefined {
    return this.#ending === undefined ? this.#takebackOffer?.by : undefined;
  }

  /**
   * A player's takeback button, as lila's Takebacker answers it (P2-25): it accepts the opponent's
   * proposal, taking the moves back, or else proposes one. A proposal needs both sides to have moved,
   * none standing from either side, and, after declines, lila's wait: ten seconds times the square of the
   * number declined, up to ten. Whether the players' preferences allow takebacks is the caller's check.
   */
  takebackYes(
    colour: Colour,
    now: number,
  ): { kind: 'taken'; plies: number } | { kind: 'proposed' } | undefined {
    if (this.#ending !== undefined) return undefined;
    const offer = this.#takebackOffer;
    if (offer !== undefined && offer.by === other(colour)) {
      const plies = acceptedPlies(this.ply, offer.at, this.#moverOf(offer.at) === colour);
      if (this.#wouldUnmove(plies)) return undefined;
      this.#takeBack(plies, now);
      return { kind: 'taken', plies };
    }
    // One's own last move goes, and the reply too if it is one's turn again.
    if (offer !== undefined || this.ply < 2 || this.#wouldUnmove(this.turn === colour ? 2 : 1))
      return undefined;
    const declined = this.#takebackDeclines[colour];
    const waitMs = Math.min(declined.count, 10) ** 2 * 10_000;
    if (declined.count > 0 && now - declined.last < waitMs) return undefined;
    this.#takebackOffer = { by: colour, at: this.ply };
    return { kind: 'proposed' };
  }

  /** Withdraws the player's own proposal, or declines the opponent's; false if there is none. */
  takebackNo(colour: Colour, now: number): boolean {
    const offer = this.#takebackOffer;
    if (this.#ending !== undefined || offer === undefined) return false;
    this.#takebackOffer = undefined;
    const declines = this.#takebackDeclines[offer.by];
    declines.count += 1;
    declines.last = now;
    return true;
  }

  // In a game from the pool, each side's first move has settled the pairing (abort rights, first-move
  // timers), so it cannot be taken back.
  #wouldUnmove(plies: number): boolean {
    return this.pool !== undefined && this.ply - plies < 2;
  }

  /** Ends the game as aborted on its pairing's say-so: a redraw, a counted abort or a timeout (P3-17). */
  cancel(now: number): Ending | undefined {
    if (this.#ending !== undefined) return undefined;
    return this.#end({ status: 'aborted', termination: 'aborted' }, now);
  }

  // Takes moves back by replaying the game without them. Nobody gets time back, and offers lapse.
  #takeBack(plies: number, now: number): void {
    const kept = this.#chess.moves.slice(0, this.ply - plies);
    const taken = this.#chess.moves.length - kept.length;
    const replayed = ChessGame.replay(this.#chess.startFen, kept);
    for (let ply = this.ply - 1; ply >= kept.length; ply--) this.#clockHistory[this.#moverOf(ply)].pop();
    this.#chess = replayed;
    this.#clock = takeback(this.#clock, now, replayed.turn, kept.length >= 2);
    this.#drawOffer = undefined;
    this.#takebackOffer = undefined;
    if (taken === 0) throw new Error('A takeback must take a move back');
  }

  /**
   * Whether the position on the board has occurred three times, so either player may claim a draw, as
   * lila lets either claim it (P2-23). Fivefold repetition ends the game by itself (P2-03).
   */
  get threefold(): boolean {
    return this.drawable && this.#chess.canClaimThreefold;
  }

  /** Claims a draw by threefold repetition (P2-23), for either player. */
  claimThreefold(now: number): Ending | undefined {
    if (!this.threefold) return undefined;
    return this.#end({ status: 'finished', result: '1/2-1/2', termination: 'threefoldRepetition' }, now);
  }

  /**
   * Whether a threefold repetition is claimed for a player without asking, as lila's `autoThreefold`
   * decides: if they offered a draw in the last 20 plies, or their preference says always, or says so
   * when under 30 seconds remain on their clock and they do.
   */
  claimsThreefoldFor(colour: Colour, preference: AutoThreefold, now: number): boolean {
    if (!this.threefold) return false;
    if (this.offeredDrawRecently(colour)) return true;
    if (preference === 'always') return true;
    return preference === 'time' && remainingAt(this.#clock, colour, now) < 3000;
  }

  /** Declines the opponent's draw offer; false if there is none to decline. */
  drawNo(colour: Colour): boolean {
    if (this.#ending !== undefined || this.#drawOffer !== other(colour)) return false;
    this.#drawOffer = undefined;
    return true;
  }

  /** The ply of each side's latest draw offer, for the clients to grey out the button as lila does. */
  get lastDrawOffer(): Partial<Record<Colour, number>> | undefined {
    const white = this.#drawOffers.white.at(-1);
    const black = this.#drawOffers.black.at(-1);
    if (white === undefined && black === undefined) return undefined;
    return { ...(white === undefined ? {} : { white }), ...(black === undefined ? {} : { black }) };
  }

  /** Whether a player has offered a draw in the last 20 plies, which stops them offering again, as in lila. */
  offeredDrawRecently(colour: Colour): boolean {
    return this.#drawOffers[colour].some(ply => ply >= this.ply - 20);
  }

  /**
   * How long a player must have been disconnected before their opponent may claim the game (P2-10), as
   * lila's round actor decides: 30 seconds, times 1 for bullet, 2 for blitz, 4 for rapid (10+0 included)
   * and 10 for classical; halved when the player who left is four points of material down; never less
   * than 10 seconds.
   */
  goneAfterMs(colour: Colour): number {
    const estimatedTotalSeconds = this.clock.initialSeconds + 40 * this.clock.incrementSeconds;
    const speed =
      estimatedTotalSeconds < 180
        ? 1
        : estimatedTotalSeconds < 480
          ? 2
          : estimatedTotalSeconds < 1500
            ? 4
            : 10;
    const imbalance = this.#chess.materialImbalance;
    const losing = colour === 'white' ? imbalance <= -4 : imbalance >= 4;
    return Math.max(10_000, (30_000 * speed) / (losing ? 2 : 1));
  }

  /**
   * Whether a player may claim the game from an opponent who has gone, as lila allows: once both sides
   * have moved, and only while it is the gone player's turn. The caller checks how long they have gone.
   */
  mayClaim(claimer: Colour): boolean {
    return this.#ending === undefined && this.ply >= 2 && this.turn !== claimer;
  }

  /**
   * Ends the game on an abandonment claim (P2-10). A claimed win is a draw if the claimer could never
   * have mated, as with a flag.
   */
  abandon(claimer: Colour, claim: 'win' | 'draw', now: number): Ending | undefined {
    if (!this.mayClaim(claimer)) return undefined;
    const draw = claim === 'draw' || this.#chess.opponentHasInsufficientMaterial;
    const result: Result = draw ? '1/2-1/2' : claimer === 'white' ? '1-0' : '0-1';
    return this.#end({ status: 'finished', result, termination: 'abandonment' }, now);
  }

  view(now: number): GameView {
    return {
      id: this.id,
      players: this.players,
      initialFen: this.#chess.startFen,
      // The pairing is the server's own business.
      ...(this.pool === undefined
        ? {}
        : {
            pool: { positionId: this.pool.positionId, version: this.pool.version, bands: this.pool.bands },
          }),
      fen: this.#chess.fen,
      moves: this.#chess.moves,
      ply: this.ply,
      turn: this.turn,
      status: this.status,
      ...(this.#ending?.status === 'finished' ? { result: this.#ending.result } : {}),
      ...(this.#ending === undefined ? {} : { termination: this.#ending.termination }),
      ...(this.drawOffer === undefined ? {} : { drawOffer: this.drawOffer }),
      ...(this.lastDrawOffer === undefined ? {} : { lastDrawOffer: this.lastDrawOffer }),
      ...(this.threefold ? { threefold: true } : {}),
      ...(this.takebackOffer === undefined ? {} : { takebackOffer: this.takebackOffer }),
      clock: { ...this.clock, ...this.clockAt(now) },
    };
  }

  #moverOf(ply: number): Colour {
    return ply % 2 === 0 ? this.#firstMover : this.#firstMover === 'white' ? 'black' : 'white';
  }

  #end(ending: Ending, now: number): Ending {
    this.#clock = stop(this.#clock, now);
    this.#ending = ending;
    this.#finishedAt = now;
    return ending;
  }
}

/**
 * How many plies an accepted takeback takes back, as lila's `Takebacker.acceptedPlies`: the proposer's
 * last move, and the accepter's reply too if they had made one when it was proposed, and any played since;
 * at least one, and never more than were played.
 */
export function acceptedPlies(currentPly: number, proposedAt: number, accepterWasToMove: boolean): number {
  // Proposed on the accepter's turn: only the proposer's last move goes. Otherwise the reply goes too.
  const proposed = accepterWasToMove ? 1 : 2;
  return Math.max(1, Math.min(currentPly, currentPly - proposedAt + proposed));
}

function other(colour: Colour): Colour {
  return colour === 'white' ? 'black' : 'white';
}

function endingOf(record: GameRecord): Ending | undefined {
  if (record.status === 'started') return undefined;
  if (record.status === 'aborted') return { status: 'aborted', termination: 'aborted' };
  if (record.result === null || record.termination === null) {
    throw new Error(`Game ${record.id} is finished but has no result or termination`);
  }
  return { status: 'finished', result: record.result, termination: record.termination };
}

function parseUci(uci: string): MoveIntent | undefined {
  const match = UCI.exec(uci);
  if (match === null) return undefined;
  const [, from, to, promotion] = match;
  return {
    from: from as MoveIntent['from'],
    to: to as MoveIntent['to'],
    ...(promotion === undefined ? {} : { promotion: promotion as NonNullable<MoveIntent['promotion']> }),
  };
}
