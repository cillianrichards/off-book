// The rematch button on the result screen (P3-15): offers a rematch, answers the opponent's offer, or leads to
// the game once there is one. A rematch is a new pairing with a new position (D-20), from the band just played
// unless the player offering it chooses another.

import { useState } from 'react';

import { type Band, type ClientMessage, matchingBand } from '@off-book/protocol';

import { BandChoice } from '../BandChoice.tsx';
import { bandDescription } from '../labels.ts';
import { rematchState } from './controls.ts';
import type { Round } from './round.ts';

export function RematchControls({
  round,
  send,
}: {
  readonly round: Round;
  readonly send: (message: ClientMessage) => void;
}) {
  const [chosen, setChosen] = useState<Band | undefined>(undefined);
  const state = rematchState(round);
  const { pool, rematch } = round.game;
  if (state === 'none' || pool === undefined) return null;
  const band = chosen ?? pool.bands[round.you];
  if (state === 'started') {
    return (
      <a className="button primary" href={`/${rematch?.gameId ?? ''}`}>
        Go to the rematch
      </a>
    );
  }
  if (state === 'answer' && rematch?.offer !== undefined) {
    const offered = matchingBand(rematch.offer.band);
    return (
      <div className="game-offer" role="group" aria-label="Rematch offer">
        <span>Your opponent offers a rematch. You would get {bandDescription(offered)}.</span>
        <button
          type="button"
          className="button primary"
          onClick={() => send({ t: 'rematch', yes: true, band: offered })}>
          Accept
        </button>
        <button type="button" className="button" onClick={() => send({ t: 'rematch', yes: false })}>
          Decline
        </button>
      </div>
    );
  }
  if (state === 'offering') {
    return (
      <section className="stack rematch" aria-label="Rematch">
        <button type="button" className="button" onClick={() => send({ t: 'rematch', yes: false })}>
          Cancel rematch offer
        </button>
        <p className="muted small">
          Waiting for your opponent. You would get {bandDescription(rematch?.offer?.band ?? band)}. Leaving
          this page cancels the offer.
        </p>
      </section>
    );
  }
  if (state === 'away') {
    return (
      <section className="stack rematch" aria-label="Rematch">
        <button type="button" className="button" disabled>
          Rematch
        </button>
        <p className="muted small">Your opponent has left.</p>
      </section>
    );
  }
  return (
    <section className="stack rematch" aria-label="Rematch">
      <BandChoice legend="Your position in a rematch" band={band} onChoose={setChosen} />
      <button type="button" className="button" onClick={() => send({ t: 'rematch', yes: true, band })}>
        Rematch
      </button>
    </section>
  );
}
