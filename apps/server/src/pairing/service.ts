// The pairing service (P3-09): holds the pairings in progress, runs their first-move timers, saves each
// transition and then carries out its effects. The rules are all in transition.ts.
//
// Games and abort counts belong to other modules, so they are passed in. Nothing supplies real games until
// pool games exist (P3-12, P3-13).

import { errorFields, type Log } from '../log.ts';
import type { Time, Timer } from '../time.ts';
import type { Draw, Pairing, PairingStore } from './store.ts';
import {
  type Effect,
  type NewPairing,
  type PairingEvent,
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
}

export interface PairingServiceOptions {
  readonly time: Time;
  readonly log: Log;
  readonly store: PairingStore;
  readonly counts: AbortCounts;
  readonly games: PairingGames;
}

export class PairingService {
  readonly #options: PairingServiceOptions;
  readonly #live = new Map<string, Pairing>();
  readonly #timers = new Map<string, Timer>();
  /** The last piece of work on each pairing, so that a move and a timeout never run at once. */
  readonly #queues = new Map<string, Promise<unknown>>();
  #stopped = false;

  constructor(options: PairingServiceOptions) {
    this.#options = options;
  }

  /** Pairs two players and shows them their first position; false if the id is taken. */
  start(request: NewPairing): Promise<boolean> {
    return this.#inTurn(request.id, async () => {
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

  /** Applies a player's intent, or news of the game, to a pairing in progress. */
  send(id: string, event: PairingEvent): Promise<Transition> {
    return this.#inTurn(id, () => this.#apply(id, event));
  }

  /**
   * Picks up the pairings in progress after a restart. A first-move deadline still ahead stands. One that
   * passed while the server was down starts again in full, since that player had no chance to move.
   */
  async resume(): Promise<number> {
    const { store, time } = this.#options;
    const pairings = await store.loadLive();
    for (const saved of pairings) {
      let pairing = saved;
      if (saved.firstMoveDeadline !== null && saved.firstMoveDeadline <= time.now()) {
        pairing = { ...saved, firstMoveDeadline: time.now() + FIRST_MOVE_MS };
        await store.update(pairing);
      }
      this.#keep(pairing);
    }
    return pairings.length;
  }

  /** Cancels every timer and waits for work in hand. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const timer of this.#timers.values()) timer.cancel();
    this.#timers.clear();
    await Promise.all(this.#queues.values());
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

  async #apply(id: string, event: PairingEvent): Promise<Transition> {
    const { counts, store, time } = this.#options;
    const current = this.#live.get(id);
    if (current === undefined) return { ok: false, reason: 'notAllowed' };
    const consecutiveAborts = await counts.consecutiveAborts(current.players.map(player => player.userId));
    const result = transition(current, event, {
      now: time.now(),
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
      }
    }
  }
}
