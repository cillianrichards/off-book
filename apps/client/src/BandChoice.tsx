// Choosing Better, Balanced or Worse, for a challenge (P3-12) or a rematch (P3-15).

import type { Band } from '@off-book/protocol';

import { bandDescription } from './labels.ts';

const BANDS: readonly { readonly band: Band; readonly label: string }[] = [
  { band: 'better', label: 'Better' },
  { band: 'balanced', label: 'Balanced' },
  { band: 'worse', label: 'Worse' },
];

export function BandChoice({
  legend,
  band,
  onChoose,
}: {
  readonly legend: string;
  readonly band: Band;
  readonly onChoose: (band: Band) => void;
}) {
  return (
    <fieldset className="choices">
      <legend>{legend}</legend>
      <div className="colour-row">
        {BANDS.map(option => (
          <button
            key={option.band}
            type="button"
            className={option.band === band ? 'choice chosen' : 'choice'}
            aria-pressed={option.band === band}
            onClick={() => onChoose(option.band)}>
            {option.label}
          </button>
        ))}
      </div>
      <p className="muted small">You get {bandDescription(band)}.</p>
    </fieldset>
  );
}
