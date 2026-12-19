// A player's side of the material difference (P2-29), drawn after their name as lila draws it: the
// extra pieces as small figures, and "+N" if they are ahead.

import type { Colour } from '@off-book/rules';

import type { Material, Role } from './material.ts';

const FIGURES: Readonly<Record<Role, string>> = {
  king: '♚',
  queen: '♛',
  rook: '♜',
  bishop: '♝',
  knight: '♞',
  pawn: '♟',
};

export function MaterialDiff({ material, colour }: { readonly material: Material; readonly colour: Colour }) {
  const pieces = material.extra[colour];
  const ahead = colour === 'white' ? material.score : -material.score;
  if (pieces.length === 0 && ahead <= 0) return null;
  return (
    <span className="material" aria-label={ahead > 0 ? `Up ${ahead} in material` : undefined}>
      {pieces.map((role, index) => (
        <span key={index} className={`material-piece ${role}`}>
          {FIGURES[role]}
        </span>
      ))}
      {ahead > 0 && <span className="material-score">+{ahead}</span>}
    </span>
  );
}
