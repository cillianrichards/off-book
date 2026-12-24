// The pool's eval of the starting position (P3-13), the one ratings use, beside the board's own engine, with
// a way to check it on this device.

import type { PositionView } from '@off-book/protocol';

import { BUILDS } from './engine.ts';
import { canRepeat } from './pool.ts';

export type CheckState =
  | { readonly state: 'idle' }
  | { readonly state: 'running' }
  | { readonly state: 'done'; readonly evalCp: number };

export interface PoolEvalProps {
  readonly position: PositionView;
  readonly check: CheckState;
  readonly onCheck: () => void;
  /** Whether the engine can be used for it now. */
  readonly available: boolean;
}

export function PoolEval({ position, check, onCheck, available }: PoolEvalProps) {
  return (
    <section className="pool-eval" aria-label="Pool eval">
      <p>
        Starting position: <strong>{pawns(position.evalCp)}</strong>
        <span className="muted"> · pool v{position.poolVersion}, the eval ratings use</span>
      </p>
      {canRepeat(position) &&
        (check.state === 'idle' ? (
          <button type="button" className="link-button" onClick={onCheck} disabled={!available}>
            Check it here with the full network ({(BUILDS.full.bytes / 1_000_000).toFixed(1)} MB)
          </button>
        ) : check.state === 'running' ? (
          <p className="muted">Repeating the pool’s search…</p>
        ) : (
          <p>
            This device finds {pawns(check.evalCp)}:{' '}
            {check.evalCp === position.evalCp ? 'the same.' : 'different.'}
          </p>
        ))}
    </section>
  );
}

// Two places, so that a difference of a centipawn shows.
function pawns(cp: number): string {
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}
