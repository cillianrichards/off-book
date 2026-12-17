// The game's actions beneath the moves (P2-21 to P2-25), laid out as lila's: abort before the player has
// moved, then resign. Resigning asks to be confirmed first, as lila's default preference does.

import { useState } from 'react';

import type { ClientMessage } from '@off-book/protocol';

import { canAbort, canResign } from './controls.ts';
import type { Round } from './round.ts';

export function GameControls({
  round,
  send,
}: {
  readonly round: Round;
  readonly send: (message: ClientMessage) => void;
}) {
  const [confirming, setConfirming] = useState<'resign' | undefined>(undefined);
  if (round.game.status !== 'started') return null;
  if (confirming === 'resign' && canResign(round)) {
    return (
      <div className="game-controls confirming" role="group" aria-label="Confirm">
        <span>Resign?</span>
        <button
          type="button"
          className="button danger"
          onClick={() => {
            setConfirming(undefined);
            send({ t: 'resign' });
          }}>
          Yes, resign
        </button>
        <button type="button" className="button" onClick={() => setConfirming(undefined)}>
          No
        </button>
      </div>
    );
  }
  return (
    <div className="game-controls" role="group" aria-label="Game actions">
      {canAbort(round) ? (
        <button type="button" className="button" onClick={() => send({ t: 'abort' })}>
          Abort
        </button>
      ) : canResign(round) ? (
        <button type="button" className="button" onClick={() => setConfirming('resign')}>
          Resign
        </button>
      ) : null}
    </div>
  );
}
