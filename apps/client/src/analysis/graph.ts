// The eval graph (P2-19): the game's mainline analysed move by move when the player asks, as Lichess's
// computer analysis is, and each move judged by lila's rules. A finished position needs no search:
// checkmate is won or lost, and stalemate or a draw by the rules is level.

import { ChessGame, type Colour } from '@off-book/rules';

import { judge, type Judgement, type Score } from './advice.ts';
import { type Node } from './tree.ts';
import { winningChances } from './uci.ts';

/** Nodes searched per position: about a minute for a forty-move game on a phone, with the small network. */
export const GRAPH_NODES = 200_000;

export interface GraphPoint {
  readonly ply: number;
  readonly score?: Score;
  /** Who made the move that reached this position; none at the start. */
  readonly mover?: Colour;
  readonly judgement?: Judgement;
}

/** The score of a position the game cannot go on from, or undefined if it needs a search. */
export function finalScore(node: Node, initialFen: string, sans: readonly string[]): Score | undefined {
  const game = ChessGame.replay(initialFen, sans);
  const outcome = game.outcome;
  if (outcome === undefined && game.legalMoves().size > 0) return undefined;
  if (outcome?.termination === 'checkmate') return { mate: outcome.winner === 'white' ? 1 : -1 };
  if (outcome === undefined && node.check) return { mate: game.turn === 'white' ? -1 : 1 };
  return { cp: 0 };
}

/**
 * The graph's points: each position's score, and the judgement on the move that reached it. `start`, the
 * pool's eval of the starting position (P3-13), is where the graph begins, but moves are judged only
 * between this engine's own scores, so a difference between the two engines is never called a mistake.
 */
export function graphPoints(
  nodes: readonly Node[],
  scores: readonly (Score | undefined)[],
  start?: Score,
): GraphPoint[] {
  return nodes.map((node, index) => {
    const score = scores[index];
    if (index === 0) {
      const shown = score === undefined ? undefined : (start ?? score);
      return shown === undefined ? { ply: node.ply } : { ply: node.ply, score: shown };
    }
    const mover: Colour = node.fen.split(' ')[1] === 'w' ? 'black' : 'white';
    const before = scores[index - 1];
    const judgement = before === undefined || score === undefined ? undefined : judge(before, score, mover);
    return {
      ply: node.ply,
      mover,
      ...(score === undefined ? {} : { score }),
      ...(judgement === undefined ? {} : { judgement }),
    };
  });
}

/** Where a point sits on the graph: 0 at the top (White winning) to 1 at the bottom (Black winning). */
export function graphHeight(score: Score): number {
  return (1 - winningChances(score)) / 2;
}
