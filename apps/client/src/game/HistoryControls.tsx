// Buttons for stepping through a game (P2-27), for a phone where there are no arrow keys: to the start, back
// one, forward one, to the latest, as lila's move controls. While looking back the bar says the board is
// showing an earlier position, so a player never mistakes it for the live one.

import type { Step } from './history.ts';

const BUTTONS: readonly { readonly step: Step; readonly label: string; readonly symbol: string }[] = [
  { step: 'first', label: 'Starting position', symbol: '«' },
  { step: 'prev', label: 'Previous move', symbol: '‹' },
  { step: 'next', label: 'Next move', symbol: '›' },
  { step: 'last', label: 'Latest move', symbol: '»' },
];

export function HistoryControls({
  ply,
  latest,
  live,
  onStep,
}: {
  readonly ply: number;
  readonly latest: number;
  /** Whether the game is still being played, so an earlier position is not the one in play. */
  readonly live: boolean;
  readonly onStep: (step: Step) => void;
}) {
  const atStart = ply <= 0;
  const atEnd = ply >= latest;
  const disabled = (step: Step) => (step === 'first' || step === 'prev' ? atStart : atEnd);
  return (
    <div className="history">
      <div className="history-buttons" role="group" aria-label="Move history">
        {BUTTONS.map(button => (
          <button
            key={button.step}
            type="button"
            aria-label={button.label}
            title={button.label}
            disabled={disabled(button.step)}
            onClick={() => onStep(button.step)}>
            {button.symbol}
          </button>
        ))}
      </div>
      {live && !atEnd && <p className="history-note">Earlier position: view only</p>}
    </div>
  );
}

/** Laid over the board while the player looks back and the opponent has moved (decided 28 November 2026). */
export function YourMove({ onReturn }: { readonly onReturn: () => void }) {
  return (
    <button type="button" className="your-move" onClick={onReturn}>
      Your move
    </button>
  );
}
