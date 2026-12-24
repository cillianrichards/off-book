// The pairing state machine (P3-07): the architecture doc's table as a pure function from a pairing and an
// event to the new pairing and the effects the server must carry out. It does no I/O and reads no clock, so
// every time and every drawn position arrives with the event. Clients send intents only; an intent that the
// pairing does not allow is refused and changes nothing.
//
// The table's last two rows, back to Seeking, are the `returnToLobby` effect: a pairing is not reused.

import type { ClockSettings } from '@off-book/protocol';

import type { Band, Draw, PairedPlayer, Pairing } from './store.ts';

/** A player with this many consecutive aborts may not add another, though an unused redraw still works. */
export const ABORT_LIMIT = 3;

export type PairingEvent =
  /**
   * A player aborts the game drawn at `draw` (1 for the first). `next` is the position to use if this is a
   * redraw; it is ignored otherwise.
   */
  | { readonly type: 'abort'; readonly userId: string; readonly draw: number; readonly next: Draw }
  | { readonly type: 'firstMove'; readonly userId: string; readonly draw: number }
  | { readonly type: 'firstMoveTimeout' }
  | { readonly type: 'gameFinished' }
  /**
   * The game service aborted a game in play: its clock ran out while the server was down. Neither player
   * is charged, and their counters stay as they were.
   */
  | { readonly type: 'gameAborted' }
  /** There is no game to make a first move in: it could not be created. Nobody is charged (P3-17). */
  | { readonly type: 'gameFailed' };

export interface Context {
  /** When the event happened, in epoch milliseconds. */
  readonly now: number;
  /** How long each player has to make their first move. Its value is still to be chosen (D-05). */
  readonly firstMoveMs: number;
  /** Each player's consecutive aborts, by user id, as `users` holds them. */
  readonly consecutiveAborts: ReadonlyMap<string, number>;
}

export type Effect =
  /** Create the game for the draw now current. */
  | { readonly type: 'startGame'; readonly draw: Draw }
  | { readonly type: 'abortGame'; readonly draw: Draw }
  | { readonly type: 'startClocks' }
  | { readonly type: 'countAbort'; readonly userId: string }
  | { readonly type: 'resetAborts'; readonly userIds: readonly string[] }
  | { readonly type: 'returnToLobby'; readonly userIds: readonly string[] };

export type Refusal =
  /** The event does not apply in this state, or comes from someone who has nothing to do now. */
  | 'notAllowed'
  /** Meant for a position that has since been redrawn. */
  | 'staleDraw'
  | 'abortLimit'
  /** The first-move timer has run out, so only the timeout applies. */
  | 'tooLate'
  /** The timeout arrived before the deadline. */
  | 'tooEarly'
  | 'positionAlreadyDrawn';

export type Transition =
  | { readonly ok: true; readonly pairing: Pairing; readonly effects: readonly Effect[] }
  | { readonly ok: false; readonly reason: Refusal };

export interface NewPairing {
  readonly id: string;
  readonly players: readonly [
    { readonly userId: string; readonly band: Band },
    { readonly userId: string; readonly band: Band },
  ];
  readonly clock: ClockSettings;
  readonly draw: Draw;
}

/** The first row of the table: two players leave Seeking and are shown a position. */
export function startPairing(
  { id, players: [first, second], clock, draw }: NewPairing,
  { now, firstMoveMs }: Pick<Context, 'now' | 'firstMoveMs'>,
): { readonly pairing: Pairing; readonly effects: readonly Effect[] } {
  const pairing: Pairing = {
    id,
    players: [
      { ...first, redrawUsed: false },
      { ...second, redrawUsed: false },
    ],
    clock,
    state: 'revealed',
    draws: [draw],
    firstMoveDeadline: now + firstMoveMs,
    createdAt: now,
  };
  return { pairing, effects: [{ type: 'startGame', draw }] };
}

const refuse = (reason: Refusal): Transition => ({ ok: false, reason });

export function transition(pairing: Pairing, event: PairingEvent, context: Context): Transition {
  const { state, draws, players, firstMoveDeadline } = pairing;
  const draw = draws.at(-1)!;
  const userIds = players.map(player => player.userId);

  if (event.type === 'gameFinished') {
    if (state !== 'playing') return refuse('notAllowed');
    return {
      ok: true,
      pairing: { ...pairing, state: 'finished' },
      effects: [
        { type: 'resetAborts', userIds },
        { type: 'returnToLobby', userIds },
      ],
    };
  }

  if (event.type === 'gameAborted') {
    if (state !== 'playing') return refuse('notAllowed');
    return {
      ok: true,
      pairing: { ...pairing, state: 'aborted' },
      effects: [{ type: 'returnToLobby', userIds }],
    };
  }

  if (event.type === 'gameFailed') {
    if (state === 'finished' || state === 'aborted') return refuse('notAllowed');
    return {
      ok: true,
      pairing: { ...pairing, state: 'aborted', firstMoveDeadline: null },
      effects: [{ type: 'returnToLobby', userIds }],
    };
  }

  // Everything else happens while a first move is awaited.
  if ((state !== 'revealed' && state !== 'firstMoved') || firstMoveDeadline === null)
    return refuse('notAllowed');

  // The side to move in the drawn position goes first, whichever colour that is.
  const black = userIds.find(userId => userId !== draw.whiteId)!;
  const [first, second] = draw.turn === 'white' ? [draw.whiteId, black] : [black, draw.whiteId];
  const toMove = state === 'revealed' ? first : second;

  const aborted = (userId: string): Transition => ({
    ok: true,
    pairing: { ...pairing, state: 'aborted', firstMoveDeadline: null },
    effects: [
      { type: 'abortGame', draw },
      { type: 'countAbort', userId },
      { type: 'returnToLobby', userIds },
    ],
  });

  const late = context.now >= firstMoveDeadline;
  if (event.type === 'firstMoveTimeout') return late ? aborted(toMove) : refuse('tooEarly');

  const player = players.find(candidate => candidate.userId === event.userId);
  if (player === undefined) return refuse('notAllowed');
  if (event.draw !== draws.length) return refuse('staleDraw');
  if (late) return refuse('tooLate');

  if (event.type === 'firstMove') {
    if (event.userId !== toMove) return refuse('notAllowed');
    return state === 'revealed'
      ? {
          ok: true,
          pairing: { ...pairing, state: 'firstMoved', firstMoveDeadline: context.now + context.firstMoveMs },
          effects: [],
        }
      : {
          ok: true,
          pairing: { ...pairing, state: 'playing', firstMoveDeadline: null },
          effects: [{ type: 'startClocks' }],
        };
  }

  // Only a player who has not yet made their first move may abort.
  if (state === 'firstMoved' && event.userId !== second) return refuse('notAllowed');

  if (player.redrawUsed) {
    if ((context.consecutiveAborts.get(player.userId) ?? 0) >= ABORT_LIMIT) return refuse('abortLimit');
    return aborted(player.userId);
  }

  const { next } = event;
  if (draws.some(drawn => drawn.positionId === next.positionId)) return refuse('positionAlreadyDrawn');
  const spent = (candidate: PairedPlayer): PairedPlayer =>
    candidate.userId === player.userId ? { ...candidate, redrawUsed: true } : candidate;
  return {
    ok: true,
    pairing: {
      ...pairing,
      players: [spent(players[0]), spent(players[1])],
      state: 'revealed',
      draws: [...draws, next],
      firstMoveDeadline: context.now + context.firstMoveMs,
    },
    effects: [
      { type: 'abortGame', draw },
      { type: 'startGame', draw: next },
    ],
  };
}
