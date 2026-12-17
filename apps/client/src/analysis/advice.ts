// Marking mistakes on the eval graph (P2-19), by lila's rules (`Advice.scala`): a move's cost is how much it
// lowers the mover's winning chances, and 0.1, 0.2 and 0.3 make an inaccuracy, a mistake and a blunder.
// Running into a forced mate, or letting one slip, is judged by how lost or won the position already was.
//
// Mistakes are judged only between evals from the same engine: the graph's first point may be the pool's
// eval from Phase 3, and the gap between the two engines is never a mistake (decided 17 December 2026).

import type { Colour } from '@off-book/rules';

import { type Line, winningChances } from './uci.ts';

export type Judgement = 'inaccuracy' | 'mistake' | 'blunder';

export type Score = Pick<Line, 'cp' | 'mate'>;

/** The judgement on a move by `mover` that took the eval from `before` to `after`, both White's. */
export function judge(before: Score, after: Score, mover: Colour): Judgement | undefined {
  const pov = mover === 'white' ? 1 : -1;
  const [was, now] = [povScore(before, pov), povScore(after, pov)];
  if (was.mate === undefined && now.mate === undefined) {
    const delta = winningChances(was) - winningChances(now);
    if (delta >= 0.3) return 'blunder';
    if (delta >= 0.2) return 'mistake';
    if (delta >= 0.1) return 'inaccuracy';
    return undefined;
  }
  // Mate created: from a score to being mated.
  if (was.mate === undefined && now.mate !== undefined && now.mate < 0) return byMargin(-(was.cp ?? 0));
  // Mate lost: a forced mate for the mover is gone.
  if (was.mate !== undefined && was.mate > 0 && (now.mate === undefined || now.mate < 0)) {
    return byMargin(now.cp ?? 0);
  }
  return undefined;
}

/** How the mover's eval stood when mate was created or lost: far behind or far ahead softens it. */
function byMargin(cp: number): Judgement {
  if (cp > 999) return 'inaccuracy';
  if (cp > 700) return 'mistake';
  return 'blunder';
}

function povScore(score: Score, pov: 1 | -1): Score {
  return score.mate !== undefined ? { mate: pov * score.mate } : { cp: pov * (score.cp ?? 0) };
}

/** Each side's inaccuracies, mistakes and blunders, as lila sums them under the graph. */
export function tally(
  judgements: readonly { readonly mover: Colour; readonly judgement?: Judgement | undefined }[],
): Record<Colour, Record<Judgement, number>> {
  const empty = (): Record<Judgement, number> => ({ inaccuracy: 0, mistake: 0, blunder: 0 });
  const counts = { white: empty(), black: empty() };
  for (const { mover, judgement } of judgements) if (judgement !== undefined) counts[mover][judgement]++;
  return counts;
}
