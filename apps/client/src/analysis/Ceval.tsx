// The engine's view of the position (P2-19), laid out as lila's ceval: a bar beside the board showing who
// is better, and above the lines the eval, its depth and which network, with the best lines below.

import type { Judgement, Score } from './advice.ts';
import { BUILDS, type EngineStatus, type Network } from './engine.ts';
import { graphHeight } from './graph.ts';
import { pvMoves } from './pv.ts';
import { type Eval, formatEval } from './uci.ts';

export const MULTIPV_CHOICES = [1, 2, 3, 4, 5] as const;

/** White's share of the bar, from the bottom when White is at the bottom of the board. */
export function EvalBar({
  score,
  orientation,
}: {
  readonly score?: Score | undefined;
  readonly orientation: 'white' | 'black';
}) {
  const white = score === undefined ? 50 : (1 - graphHeight(score)) * 100;
  return (
    <div className={`eval-bar ${orientation}`} aria-hidden="true">
      <div className="eval-bar-white" style={{ height: `${white.toFixed(1)}%` }} />
      <div className="eval-bar-middle" />
    </div>
  );
}

export interface CevalProps {
  readonly enabled: boolean;
  readonly onToggle: () => void;
  readonly status: EngineStatus | undefined;
  readonly network: Network;
  readonly onNetwork: (network: Network) => void;
  readonly multipv: number;
  readonly onMultipv: (multipv: number) => void;
  /** The searched position's FEN, from which the lines are written. */
  readonly fen: string;
  readonly evaluation?: Eval | undefined;
  /** Why there is nothing to search, for a position the game cannot go on from. */
  readonly over?: string | undefined;
  readonly onPlay: (uci: string) => void;
  /** Set while the eval graph has the engine. */
  readonly busy?: string | undefined;
}

export function Ceval(props: CevalProps) {
  const { enabled, evaluation } = props;
  const best = evaluation?.lines[0];
  return (
    <section className="ceval" aria-label="Engine">
      <div className="ceval-head">
        <label className="ceval-toggle">
          <input type="checkbox" checked={enabled} onChange={props.onToggle} />
          <span className="visually-hidden">Engine on</span>
        </label>
        <strong className="ceval-eval">
          {!enabled
            ? ''
            : props.over !== undefined
              ? props.over
              : best === undefined
                ? '…'
                : formatEval(best)}
        </strong>
        <span className="ceval-info">{enabled ? headline(props) : 'Engine off'}</span>
      </div>
      {enabled && props.over === undefined && props.busy === undefined && (
        <ol className="ceval-lines">
          {(evaluation?.lines ?? []).slice(0, props.multipv).map((line, index) => (
            <li key={index} className="ceval-line">
              <span className="ceval-line-eval">{formatEval(line)}</span>
              {pvMoves(props.fen, line.moves).map((move, at) => (
                <button
                  type="button"
                  key={at}
                  className="ceval-move"
                  onClick={at === 0 ? () => props.onPlay(move.uci) : undefined}
                  disabled={at !== 0}>
                  {move.label !== undefined && <span className="ceval-number">{move.label}</span>}
                  {move.san}
                </button>
              ))}
            </li>
          ))}
        </ol>
      )}
      {enabled && (
        <div className="ceval-settings">
          <label>
            Lines{' '}
            <select value={props.multipv} onChange={event => props.onMultipv(Number(event.target.value))}>
              {MULTIPV_CHOICES.map(count => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </label>
          {props.network === 'small' ? (
            <button type="button" className="link-button" onClick={() => props.onNetwork('full')}>
              Use the full network ({megabytes(BUILDS.full.bytes)})
            </button>
          ) : (
            <button type="button" className="link-button" onClick={() => props.onNetwork('small')}>
              Use the small network
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function headline(props: CevalProps): string {
  const { status, evaluation, network } = props;
  if (status === undefined || status.state === 'loading') {
    if (status?.bytes !== undefined && status.total !== undefined && status.total > 2_000_000) {
      return `Downloading the network: ${Math.floor((status.bytes / status.total) * 100)}%`;
    }
    return 'Starting Stockfish…';
  }
  if (status.state === 'failed') return `Stockfish could not run: ${status.error}`;
  if (props.busy !== undefined) return props.busy;
  if (props.over !== undefined) return '';
  const name = `Stockfish 19 · ${network === 'full' ? 'full network' : 'small network'}`;
  return evaluation === undefined ? name : `${name} · depth ${evaluation.depth}`;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export const GLYPHS: Readonly<Record<Judgement, string>> = { inaccuracy: '?!', mistake: '?', blunder: '??' };
