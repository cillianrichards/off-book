// The material difference beside each player (P2-29), as lila shows it (`ui/lib/src/game/material.ts`):
// for each kind of piece, the side with more shows the extra ones, and the side ahead on the usual values
// (pawn 1, knight and bishop 3, rook 5, queen 9) shows by how much. The side behind shows no score.

import type { Colour } from '@off-book/rules';

export const ROLES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const;
export type Role = (typeof ROLES)[number];

const LETTERS: Readonly<Record<string, Role>> = {
  k: 'king',
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn',
};
const VALUES: Readonly<Record<Role, number>> = { king: 0, queen: 9, rook: 5, bishop: 3, knight: 3, pawn: 1 };

export interface Material {
  /** The pieces a side has more of, in lila's order, each as many times as it has extra. */
  readonly extra: Record<Colour, Role[]>;
  /** White's material minus Black's. */
  readonly score: number;
}

export function materialOf(fen: string): Material {
  const counts: Record<Colour, Record<Role, number>> = {
    white: { king: 0, queen: 0, rook: 0, bishop: 0, knight: 0, pawn: 0 },
    black: { king: 0, queen: 0, rook: 0, bishop: 0, knight: 0, pawn: 0 },
  };
  for (const char of fen.split(' ')[0] ?? '') {
    const role = LETTERS[char.toLowerCase()];
    if (role !== undefined) counts[char === char.toLowerCase() ? 'black' : 'white'][role]++;
  }
  const extra: Record<Colour, Role[]> = { white: [], black: [] };
  let score = 0;
  for (const role of ROLES) {
    const difference = counts.white[role] - counts.black[role];
    score += difference * VALUES[role];
    const side: Colour = difference > 0 ? 'white' : 'black';
    for (let index = 0; index < Math.abs(difference); index++) extra[side].push(role);
  }
  return { extra, score };
}
