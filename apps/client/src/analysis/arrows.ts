// Best-move arrows on the analysis board (P2-28), as lila's analysis board draws them (`autoShape.ts`):
// the best line's first move in pale blue, and each other line's first move in pale grey, thinner the
// worse it is, left out once it is 0.2 of winning chances behind. A promotion also shows its piece.

import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';

import { type Eval, winningChances } from './uci.ts';

const ROLES = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' } as const;

function shapesFor(uci: string, white: boolean, brush: string, lineWidth?: number): DrawShape[] {
  const orig = uci.slice(0, 2) as Key;
  const dest = uci.slice(2, 4) as Key;
  const shapes: DrawShape[] = [
    { orig, dest, brush, ...(lineWidth === undefined ? {} : { modifiers: { lineWidth } }) },
  ];
  const promotion = ROLES[uci[4] as keyof typeof ROLES] as (typeof ROLES)[keyof typeof ROLES] | undefined;
  if (promotion !== undefined) {
    shapes.push({
      orig: dest,
      brush: 'green',
      piece: { role: promotion, color: white ? 'white' : 'black', scale: 0.8 },
    });
  }
  return shapes;
}

/** The arrows for an eval of the position whose FEN it carries. */
export function bestMoveShapes(evaluation: Eval | undefined): DrawShape[] {
  const [best, ...others] = evaluation?.lines ?? [];
  const first = best?.moves[0];
  if (evaluation === undefined || best === undefined || first === undefined) return [];
  const white = evaluation.fen.split(' ')[1] !== 'b';
  const shapes = shapesFor(first, white, 'paleBlue');
  for (const line of others) {
    const move = line.moves[0];
    if (move === undefined || move === first) continue;
    // lila's `povDiff`: how far behind the best line this one is, for the side to move, from 0 to 1.
    const shift = ((white ? 1 : -1) * (winningChances(best) - winningChances(line))) / 2;
    if (shift >= 0 && shift < 0.2)
      shapes.push(...shapesFor(move, white, 'paleGrey', Math.round(12 - shift * 50)));
  }
  return shapes;
}
