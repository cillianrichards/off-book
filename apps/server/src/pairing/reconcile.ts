// Putting a pairing back in step with its game after a restart (P3-17). The two are saved separately, so a
// crash can leave either behind the other. The game is the record of what was played, so the pairing
// follows it, and nobody is charged for anything the server did.

import type { Pairing, PairingState } from './store.ts';
import type { Effect, Transition } from './transition.ts';

/** The game of the pairing's latest draw, as far as it got; undefined if it was never saved. */
export type CurrentGame =
  | { readonly status: 'started' | 'finished' | 'aborted'; readonly moves: number }
  | undefined;

type Reconciled = Extract<Transition, { ok: true }>;

export function reconcile(
  pairing: Pairing,
  game: CurrentGame,
  { now, firstMoveMs }: { readonly now: number; readonly firstMoveMs: number },
): Reconciled {
  const userIds = pairing.players.map(player => player.userId);
  const to = (state: PairingState, deadline: number | null, effects: readonly Effect[]): Reconciled => ({
    ok: true,
    pairing: { ...pairing, state, firstMoveDeadline: deadline },
    effects,
  });
  const lobby: Effect = { type: 'returnToLobby', userIds };

  if (game === undefined) {
    // Saved before its game was made, so make it now; further on than that, there is nothing to resume.
    return pairing.state === 'revealed'
      ? to('revealed', now + firstMoveMs, [{ type: 'startGame', draw: pairing.draws.at(-1)! }])
      : to('aborted', null, [lobby]);
  }
  if (game.status === 'finished') return to('finished', null, [{ type: 'resetAborts', userIds }, lobby]);
  if (game.status === 'aborted') return to('aborted', null, [lobby]);

  const state = game.moves >= 2 ? 'playing' : game.moves === 1 ? 'firstMoved' : 'revealed';
  const deadline = pairing.firstMoveDeadline;
  // In step, with time still to run: the deadline stands. One that passed while the server was down, or
  // that belongs to another state, starts again in full, since that player had no chance to move.
  const stands = state === pairing.state && (deadline === null || deadline > now);
  return to(state, stands ? deadline : state === 'playing' ? null : now + firstMoveMs, []);
}
