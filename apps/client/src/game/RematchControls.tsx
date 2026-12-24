// The rematch button on the result screen (P3-15): offers a rematch, answers the opponent's offer, or leads to
// the game once there is one. A rematch is a new pairing with a new position (D-20).

import type { ClientMessage } from '@off-book/protocol';

import { rematchState } from './controls.ts';
import type { Round } from './round.ts';

export function RematchControls({
  round,
  send,
}: {
  readonly round: Round;
  readonly send: (message: ClientMessage) => void;
}) {
  const state = rematchState(round);
  if (state === 'none') return null;
  if (state === 'started') {
    return (
      <a className="button primary" href={`/${round.game.rematch?.gameId ?? ''}`}>
        Go to the rematch
      </a>
    );
  }
  if (state === 'answer') {
    return (
      <div className="game-offer" role="group" aria-label="Rematch offer">
        <span>Your opponent offers a rematch</span>
        <button type="button" className="button primary" onClick={() => send({ t: 'rematch', yes: true })}>
          Accept
        </button>
        <button type="button" className="button" onClick={() => send({ t: 'rematch', yes: false })}>
          Decline
        </button>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        className="button"
        disabled={state === 'away'}
        onClick={() => send({ t: 'rematch', yes: state === 'offer' })}>
        {state === 'offering' ? 'Cancel rematch offer' : 'Rematch'}
      </button>
      <p className="muted small">
        {state === 'away'
          ? 'Your opponent has left.'
          : state === 'offering'
            ? 'Waiting for your opponent. Leaving this page cancels the offer.'
            : 'Same opponent, new position.'}
      </p>
    </>
  );
}
