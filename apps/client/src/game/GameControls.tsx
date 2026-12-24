// The game's actions beneath the moves (P2-21 to P2-25), laid out as lila's: abort before the player has
// moved, then resign, offer a draw, propose a takeback and give time. Resigning asks to be confirmed first, as lila's default preference
// does; an opponent's draw offer is answered above the buttons.

import { useState } from 'react';

import type { ClientMessage } from '@off-book/protocol';

import { canAbort, canClaimThreefold, canGiveTime, canResign, drawState, takebackState } from './controls.ts';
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
  const draw = drawState(round);
  const takeback = takebackState(round);
  return (
    <>
      {canClaimThreefold(round) && (
        <div className="game-offer" role="group" aria-label="Threefold repetition">
          <span>Threefold repetition</span>
          <button type="button" className="button primary" onClick={() => send({ t: 'threefold' })}>
            Claim a draw
          </button>
        </div>
      )}
      {takeback === 'answer' && (
        <div className="game-offer" role="group" aria-label="Takeback proposal">
          <span>Your opponent proposes a takeback</span>
          <button type="button" className="button primary" onClick={() => send({ t: 'takeback', yes: true })}>
            Accept
          </button>
          <button type="button" className="button" onClick={() => send({ t: 'takeback', yes: false })}>
            Decline
          </button>
        </div>
      )}
      {draw === 'answer' && (
        <div className="game-offer" role="group" aria-label="Draw offer">
          <span>Your opponent offers a draw</span>
          <button type="button" className="button primary" onClick={() => send({ t: 'draw', yes: true })}>
            Accept
          </button>
          <button type="button" className="button" onClick={() => send({ t: 'draw', yes: false })}>
            Decline
          </button>
        </div>
      )}
      <div className="game-controls" role="group" aria-label="Game actions">
        {/* A game from the pool is aborted from the reveal panel, which says what that costs (P3-14). */}
        {canAbort(round) && round.game.pool === undefined ? (
          <button type="button" className="button" onClick={() => send({ t: 'abort' })}>
            Abort
          </button>
        ) : canResign(round) ? (
          <button type="button" className="button" onClick={() => setConfirming('resign')}>
            Resign
          </button>
        ) : null}
        {(draw === 'offer' || draw === 'offering' || draw === 'recent') && (
          <button
            type="button"
            className="button"
            disabled={draw !== 'offer'}
            title={draw === 'recent' ? 'You offered a draw in the last 20 moves' : undefined}
            onClick={() => send({ t: 'draw', yes: true })}>
            {draw === 'offering' ? 'Draw offered' : 'Offer draw'}
          </button>
        )}
        {takeback === 'propose' && (
          <button type="button" className="button" onClick={() => send({ t: 'takeback', yes: true })}>
            Takeback
          </button>
        )}
        {takeback === 'proposing' && (
          <button type="button" className="button" onClick={() => send({ t: 'takeback', yes: false })}>
            Cancel takeback
          </button>
        )}
        {canGiveTime(round) && (
          <button
            type="button"
            className="button"
            title="Give your opponent 15 seconds"
            onClick={() => send({ t: 'moretime' })}>
            +15 seconds
          </button>
        )}
      </div>
    </>
  );
}
