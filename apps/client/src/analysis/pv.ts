// An engine line as a player reads it (P2-19): the moves in SAN with their numbers, from the searched
// position, as lila's ceval writes its lines ("12... Qa5 13. Nd2 Bb4").

import { ChessGame, type Promotion, type Square } from '@off-book/rules';

export interface PvMove {
  readonly uci: string;
  readonly san: string;
  /** The number to show before the move: on White's moves, and on the first if it is Black's. */
  readonly label?: string;
}

export function pvMoves(fen: string, ucis: readonly string[], limit = 10): PvMove[] {
  const created = ChessGame.fromFen(fen);
  if (!created.ok) return [];
  const { game } = created;
  const [, side, , , , fullmove] = fen.split(' ');
  let number = Number(fullmove);
  if (!Number.isInteger(number) || number < 1) number = 1;
  let white = side !== 'b';
  const moves: PvMove[] = [];
  for (const uci of ucis.slice(0, limit)) {
    const promotion = uci[4] as Promotion | undefined;
    const played = game.play({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      ...(promotion === undefined ? {} : { promotion }),
    });
    if (!played.ok) break;
    const label = white ? `${number}.` : moves.length === 0 ? `${number}...` : undefined;
    moves.push(label === undefined ? { uci, san: played.san } : { uci, san: played.san, label });
    if (!white) number++;
    white = !white;
  }
  return moves;
}
