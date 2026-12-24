// The pairing service (P3-09): holds the pairings in progress, runs their first-move timers, saves each
// transition and then carries out its effects. The rules are all in transition.ts.
//
// Games and abort counts belong to other modules, so they are passed in (see games.ts). Nothing starts a
// pairing until band challenges exist (P3-12).

import type { GamePairing } from '../game/index.ts';
import { errorFields, type Log } from '../log.ts';
import type { Time, Timer } from '../time.ts';
import { type CurrentGame, reconcile } from './reconcile.ts';
import type { Draw, Pairing, PairingStore } from './store.ts';
import {
  type Effect,
  type NewPairing,
  type PairingEvent,
  type Refusal,
  startPairing,
  type Transition,
  transition,
} from './transition.ts';

/** Each player has this long to make their first move, as Lichess gives in rapid outside tournaments (D-05). */
export const FIRST_MOVE_MS = 30_000;
const RETRY_MS = 1000;

export interface AbortCounts {
  consecutiveAborts(userIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  countAbort(userId: string): Promise<void>;
  resetAborts(userIds: readonly string[]): Promise<void>;
}

export interface PairingGames {
  start(pairing: Pairing, draw: Draw): Promise<void>;
  abort(pairing: Pairing, draw: Draw): Promise<void>;
  startClocks(pairing: Pairing): Promise<void>;
  /** How far the game of a draw has got; undefined if there is none. */
  state(pairing: Pairing, draw: Draw): Promise<CurrentGame>;
  /** The pairing and position of every paired game still being played. */
  unfinished(): Promise<readonly GamePairing[]>;
}

export interface PairingServiceOptions {
  readonly time: Time;
  readonly log: Log;
  readonly store: PairingStore;
  readonly counts: AbortCounts;
  readonly games: PairingGames;
  /** A replacement position for a redraw; undefined if the pool has none left for these players. */
  readonly redraw: (players: Pairing['players']) => Promise<Draw | undefined>;
  /** Hold news of pairings until `resume` has loaded them, as the game service holds its requests. */
  readonly waitForResume?: boolean;
}

export class PairingService {
  readonly #options: PairingServiceOptions;
  readonly #live = new Map<string, Pairing>();
  readonly #timers = new Map<string, Timer>();
  /** The last piece of work on each pairing, so that a move and a timeout never run at once. */
  readonly #queues = new Map<string, Promise<unknown>>();
  #stopped = false;
  readonly #loaded: Promise<void>;
  #resolveLoaded = () => {};

  constructor(options: PairingServiceOptions) {
    this.#options = options;
    this.#loaded = new Promise(resolve => (this.#resolveLoaded = resolve));
    if (options.waitForResume !== true) this.#resolveLoaded();
  }

  /** Pairs two players and shows them their first position; false if the id is taken. */
  start(request: NewPairing): Promise<boolean> {
    return this.#whenLoaded(request.id, async () => {
      const { pairing, effects } = startPairing(request, {
        now: this.#options.time.now(),
        firstMoveMs: FIRST_MOVE_MS,
      });
      if ((await this.#options.store.insert(pairing)) === 'duplicateId') return false;
      this.#keep(pairing);
      await this.#carryOut(pairing, effects);
      return true;
    });
  }

  /** The pairing as it stands once any work in hand on it is done, so a redraw under way is seen whole. */
  view(id: string): Promise<Pairing | undefined> {
    return this.#whenLoaded(id, async () => this.#live.get(id) ?? (await this.#options.store.load(id)));
  }

  /** Applies a player's intent, or news of the game, to a pairing in progress. */
  send(id: string, event: PairingEvent): Promise<Transition> {
    // When it happened, not when its turn comes, so a move made in time is never counted late.
    const at = this.#options.time.now();
    return this.#whenLoaded(id, () => this.#apply(id, event, at));
  }

  /** A player made their first move in the game of the draw at `positionId`. */
  firstMove(id: string, positionId: string, userId: string, at: number): Promise<Transition> {
    return this.#whenLoaded(id, async () => {
      const draw = this.#drawNumber(id, positionId);
      return this.#apply(id, { type: 'firstMove', userId, draw }, at);
    });
  }

  /** A player asks to abort the game of the draw at `positionId`; why not, if the pairing refuses. */
  abort(id: string, positionId: string, userId: string): Promise<Refusal | undefined> {
    const at = this.#options.time.now();
    return this.#whenLoaded(id, async () => {
      const pairing = this.#live.get(id);
      if (pairing === undefined) return 'notAllowed';
      const draw = this.#drawNumber(id, positionId);
      const player = pairing.players.find(candidate => candidate.userId === userId);
      // Drawn only for a redraw. Otherwise the event's `next` is ignored.
      const next =
        draw === pairing.draws.length && player?.redrawUsed === false
          ? await this.#options.redraw(pairing.players)
          : pairing.draws.at(-1)!;
      if (next === undefined) return 'notAllowed';
      const result = await this.#apply(id, { type: 'abort', userId, draw, next }, at);
      return result.ok ? undefined : result.reason;
    });
  }

  /** The game of the draw at `positionId` ended: with a result, or aborted by the game service. */
  gameOver(id: string, positionId: string, how: 'finished' | 'aborted'): Promise<Transition> {
    const at = this.#options.time.now();
    return this.#whenLoaded(id, async () => {
      // A position redrawn away from is no longer the pairing's game.
      if (this.#live.get(id)?.draws.at(-1)?.positionId !== positionId)
        return { ok: false, reason: 'staleDraw' };
      return this.#apply(id, { type: how === 'finished' ? 'gameFinished' : 'gameAborted' }, at);
    });
  }

  /**
   * Picks up the pairings in progress after a restart, putting each in step with its game, then ends any
   * game left behind by a pairing that moved on. Run once the games have been loaded.
   */
  async resume(): Promise<number> {
    const { store, time, games } = this.#options;
    const pairings = await store.loadLive();
    for (const saved of pairings) {
      const current = await games.state(saved, saved.draws.at(-1)!);
      const { pairing, effects } = reconcile(saved, current, { now: time.now(), firstMoveMs: FIRST_MOVE_MS });
      if (pairing.state !== saved.state || pairing.firstMoveDeadline !== saved.firstMoveDeadline)
        await store.update(pairing);
      this.#keep(pairing);
      await this.#carryOut(pairing, effects);
    }
    for (const { pairingId, positionId } of await games.unfinished()) {
      const pairing = this.#live.get(pairingId) ?? (await store.load(pairingId));
      if (pairing === undefined) continue;
      const current = pairing.draws.at(-1)!;
      const draw = pairing.draws.find(drawn => drawn.positionId === positionId);
      const over = pairing.state === 'aborted' || pairing.state === 'finished';
      if (draw !== undefined && (over || draw !== current)) await games.abort(pairing, draw);
    }
    this.#resolveLoaded();
    return pairings.length;
  }

  /** Cancels every timer and waits for work in hand. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const timer of this.#timers.values()) timer.cancel();
    this.#timers.clear();
    // Stopping before the pairings were loaded: release anything waiting for them.
    this.#resolveLoaded();
    await Promise.all(this.#queues.values());
  }

  /** `#inTurn`, once the pairings are loaded; `resume`'s own work does not wait. */
  #whenLoaded<T>(id: string, work: () => Promise<T>): Promise<T> {
    return this.#inTurn(id, async () => {
      await this.#loaded;
      return work();
    });
  }

  /** Which of a pairing's draws is at this position, from 1; 0, matching none, if it has no such draw. */
  #drawNumber(id: string, positionId: string): number {
    const draws = this.#live.get(id)?.draws ?? [];
    return draws.findIndex(draw => draw.positionId === positionId) + 1;
  }

  #inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const result = (this.#queues.get(id) ?? Promise.resolve()).then(work);
    const settled = result.then(
      () => {},
      () => {},
    );
    this.#queues.set(id, settled);
    void settled.then(() => {
      if (this.#queues.get(id) === settled) this.#queues.delete(id);
    });
    return result;
  }

  async #apply(id: string, event: PairingEvent, at: number): Promise<Transition> {
    const { counts, store } = this.#options;
    const current = this.#live.get(id);
    if (current === undefined) return { ok: false, reason: 'notAllowed' };
    const consecutiveAborts = await counts.consecutiveAborts(current.players.map(player => player.userId));
    const result = transition(current, event, {
      now: at,
      firstMoveMs: FIRST_MOVE_MS,
      consecutiveAborts,
    });
    if (!result.ok) return result;
    // Saved before anything else sees it, as a game's change of status is.
    await store.update(result.pairing);
    this.#keep(result.pairing);
    await this.#carryOut(result.pairing, result.effects);
    return result;
  }

  /** Holds a pairing's latest state and sets its timer, or drops it once it has ended. */
  #keep(pairing: Pairing): void {
    const { id, state, firstMoveDeadline } = pairing;
    this.#timers.get(id)?.cancel();
    this.#timers.delete(id);
    if (state === 'finished' || state === 'aborted') {
      this.#live.delete(id);
      return;
    }
    this.#live.set(id, pairing);
    if (firstMoveDeadline !== null) this.#arm(id, firstMoveDeadline - this.#options.time.now());
  }

  #arm(id: string, ms: number): void {
    if (this.#stopped) return;
    this.#timers.set(
      id,
      this.#options.time.after(ms, () => void this.#expire(id)),
    );
  }

  async #expire(id: string): Promise<void> {
    try {
      const result = await this.send(id, { type: 'firstMoveTimeout' });
      // A timer can fire a moment early; wait out what is left.
      const deadline = this.#live.get(id)?.firstMoveDeadline;
      if (!result.ok && result.reason === 'tooEarly' && deadline != null)
        this.#arm(id, deadline - this.#options.time.now());
    } catch (error) {
      this.#options.log.error('a first-move timeout failed; trying again', {
        pairing: id,
        ...errorFields(error),
      });
      this.#arm(id, RETRY_MS);
    }
  }

  // The pairing is already saved, so one effect failing must not stop the rest.
  async #carryOut(pairing: Pairing, effects: readonly Effect[]): Promise<void> {
    const { counts, games, log } = this.#options;
    for (const effect of effects) {
      try {
        if (effect.type === 'startGame') await games.start(pairing, effect.draw);
        else if (effect.type === 'abortGame') await games.abort(pairing, effect.draw);
        else if (effect.type === 'startClocks') await games.startClocks(pairing);
        else if (effect.type === 'countAbort') await counts.countAbort(effect.userId);
        else if (effect.type === 'resetAborts') await counts.resetAborts(effect.userIds);
        // Returning to the lobby needs nothing until there is one (Phase 5).
      } catch (error) {
        log.error('a pairing effect failed', {
          pairing: pairing.id,
          effect: effect.type,
          ...errorFields(error),
        });
        // Nobody may be charged for not moving in a game that does not exist.
        if (effect.type === 'startGame') {
          await this.#apply(pairing.id, { type: 'gameFailed' }, this.#options.time.now());
          return;
        }
      }
    }
  }
}
