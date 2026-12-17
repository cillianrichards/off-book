// The eval graph (P2-19): run only when the player asks, as Lichess's computer analysis is, then drawn as
// lila draws it, White's share light and rising with White's advantage, with mistakes marked and counted
// for each side. Choosing a point goes to that move.

import type { Colour } from '@off-book/rules';

import { type Judgement, tally } from './advice.ts';
import { type GraphPoint, graphHeight } from './graph.ts';

const WIDTH = 600;
const HEIGHT = 120;
const LABELS: Readonly<Record<Judgement, [string, string]>> = {
  inaccuracy: ['inaccuracy', 'inaccuracies'],
  mistake: ['mistake', 'mistakes'],
  blunder: ['blunder', 'blunders'],
};

export type GraphState =
  | { readonly state: 'idle' }
  | { readonly state: 'running'; readonly done: number; readonly total: number }
  | { readonly state: 'done' };

export interface EvalGraphProps {
  readonly graph: GraphState;
  readonly points: readonly GraphPoint[];
  readonly currentPly?: number | undefined;
  readonly onRun: () => void;
  readonly onCancel: () => void;
  readonly onSelect: (ply: number) => void;
  /** Whether the engine can run here at all. */
  readonly available: boolean;
}

export function EvalGraph({
  graph,
  points,
  currentPly,
  onRun,
  onCancel,
  onSelect,
  available,
}: EvalGraphProps) {
  if (graph.state === 'idle') {
    return (
      <section className="graph graph-idle" aria-label="Eval graph">
        <button type="button" className="button" onClick={onRun} disabled={!available}>
          Analyse the whole game
        </button>
        <p className="muted">Runs Stockfish on every move, here on this device. It takes about a minute.</p>
      </section>
    );
  }
  const last = Math.max(1, points.length - 1);
  const x = (index: number) => (index / last) * WIDTH;
  const scored = points.flatMap((point, index) =>
    point.score === undefined ? [] : [{ point, score: point.score, index }],
  );
  const curve = scored.map(
    ({ score, index }) => `${x(index).toFixed(1)},${(graphHeight(score) * HEIGHT).toFixed(1)}`,
  );
  // White's share is filled up from the bottom, as on Lichess: the higher the line, the better for White.
  const first = scored[0];
  const final = scored.at(-1);
  const area =
    first !== undefined && final !== undefined
      ? `M${x(first.index).toFixed(1)},${HEIGHT} L${curve.join(' L')} L${x(final.index).toFixed(1)},${HEIGHT} Z`
      : '';
  const counts = tally(
    points
      .filter(point => point.mover !== undefined)
      .map(point => ({ mover: point.mover as Colour, judgement: point.judgement })),
  );
  const currentIndex = points.findIndex(point => point.ply === currentPly);
  return (
    <section className="graph" aria-label="Eval graph">
      <svg
        className="graph-chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="The eval after each move"
        onClick={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const index = Math.round(((event.clientX - box.left) / box.width) * last);
          const point = points[Math.max(0, Math.min(points.length - 1, index))];
          if (point !== undefined) onSelect(point.ply);
        }}>
        <rect className="graph-black" x="0" y="0" width={WIDTH} height={HEIGHT} />
        {area !== '' && <path className="graph-area" d={area} />}
        <line className="graph-middle" x1="0" x2={WIDTH} y1={HEIGHT / 2} y2={HEIGHT / 2} />
        {curve.length > 1 && <polyline className="graph-line" points={curve.join(' ')} fill="none" />}
        {scored
          .filter(({ point }) => point.judgement !== undefined)
          .map(({ point, score, index }) => (
            <circle
              key={point.ply}
              className={`graph-mark ${point.judgement}`}
              cx={x(index)}
              cy={graphHeight(score) * HEIGHT}
              r="4"
            />
          ))}
        {currentIndex >= 0 && (
          <line className="graph-current" x1={x(currentIndex)} x2={x(currentIndex)} y1="0" y2={HEIGHT} />
        )}
      </svg>
      {graph.state === 'running' ? (
        <p className="graph-progress">
          Analysing move {graph.done} of {graph.total}…{' '}
          <button type="button" className="link-button" onClick={onCancel}>
            Stop
          </button>
        </p>
      ) : (
        <dl className="graph-tally">
          {(['white', 'black'] as const).map(colour => (
            <div key={colour}>
              <dt>{colour === 'white' ? 'White' : 'Black'}</dt>
              {(Object.keys(LABELS) as Judgement[]).map(judgement => (
                <dd key={judgement} className={judgement}>
                  {counts[colour][judgement]} {LABELS[judgement][counts[colour][judgement] === 1 ? 0 : 1]}
                </dd>
              ))}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
