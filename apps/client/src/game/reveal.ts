// The words and sums of the reveal screen (P3-14), kept apart so they can be tested.

import type { Band, RevealView } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

export function sideText(you: Colour, band: Band): string {
  const colour = you === 'white' ? 'White' : 'Black';
  if (band === 'balanced') return `You are ${colour}, in a level position`;
  return `You are ${colour}, with the ${band} side`;
}

/** An eval in pawns from White's point of view, as the analysis board writes it. */
export function evalText(cp: number): string {
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}

/** Whole seconds left, `elapsed` milliseconds after the server gave `msLeft`. */
export function secondsLeft(msLeft: number, elapsed: number): number {
  return Math.max(0, Math.ceil((msLeft - elapsed) / 1000));
}

/** What the player's abort would do now. */
export function abortChoice(reveal: RevealView): { label: string; note: string; disabled: boolean } {
  if (reveal.redrawAvailable) {
    return {
      label: 'Redraw position',
      note: 'One new position against the same opponent. It does not count as an abort.',
      disabled: false,
    };
  }
  const { abortsLeft } = reveal;
  if (abortsLeft === 0) {
    return { label: 'Abort game', note: 'No aborts left: you must play this game.', disabled: true };
  }
  const aborts = abortsLeft === 1 ? '1 abort' : `${abortsLeft} aborts`;
  return { label: 'Abort game', note: `${aborts} left before you must play a game.`, disabled: false };
}
