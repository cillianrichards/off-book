// The reveal (P3-14): while first moves are awaited in a game from the pool, the eval ratings use, the
// player's side, the time left to move, and the redraw or abort still to hand. The board shows the position.

import { useEffect, useState } from 'react';

import type { Band, RevealView } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

import { abortChoice, evalText, secondsLeft, sideText } from './reveal.ts';

export interface RevealProps {
  readonly you: Colour;
  readonly band: Band;
  /** The pool's eval of the starting position; undefined until fetched. */
  readonly evalCp: number | undefined;
  readonly reveal: RevealView | undefined;
  /** `performance.now()` when `reveal` arrived. */
  readonly receivedAt: number;
  /** Whether the player may still abort: they have not moved. */
  readonly canAbort: boolean;
  readonly onAbort: () => void;
}

export function Reveal({ you, band, evalCp, reveal, receivedAt, canAbort, onAbort }: RevealProps) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const awaited = reveal?.firstMove;
  const choice = reveal === undefined ? undefined : abortChoice(reveal);
  return (
    <section className="reveal" aria-label="Reveal">
      <p>
        <strong>{sideText(you, band)}</strong>
      </p>
      {evalCp !== undefined && (
        <p>
          Eval <strong>{evalText(evalCp)}</strong>
          <span className="muted"> · from White’s side, as ratings use it</span>
        </p>
      )}
      {awaited != null && (
        <p role="timer">
          {awaited.colour === you ? 'Make your first move' : 'Their first move'}:{' '}
          <strong>{secondsLeft(awaited.msLeft, Math.max(0, now - receivedAt))} s</strong>
        </p>
      )}
      {canAbort && choice !== undefined && (
        <>
          <button type="button" className="button" disabled={choice.disabled} onClick={onAbort}>
            {choice.label}
          </button>
          <p className="muted small">{choice.note}</p>
        </>
      )}
    </section>
  );
}
