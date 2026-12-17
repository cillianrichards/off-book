// The analysis board's moves (P2-19), written as lila writes its tree: the game's moves in order, with
// each side line in brackets after the move it is an alternative to. Choosing a move shows its position.

import { Fragment, type ReactNode } from 'react';

import type { Judgement } from './advice.ts';
import { GLYPHS } from './Ceval.tsx';
import type { Node, Path } from './tree.ts';

export interface MoveTreeProps {
  readonly root: Node;
  readonly current: Path;
  readonly onSelect: (path: Path) => void;
  /** The eval graph's judgement on each mainline move, by ply. */
  readonly judgements?: ReadonlyMap<number, Judgement>;
  /** The game's score, after its last move. */
  readonly score?: string | undefined;
}

export function MoveTree({ root, current, onSelect, judgements, score }: MoveTreeProps) {
  const key = current.join('.');
  const move = (node: Node, path: Path, numbered: boolean): ReactNode => {
    const white = node.fen.split(' ')[1] === 'b';
    const number = moveNumber(root, node.ply);
    const label = white ? `${number}.` : numbered ? `${number}...` : undefined;
    const judgement = node.mainline ? judgements?.get(node.ply) : undefined;
    const here = path.join('.') === key;
    return (
      <button
        type="button"
        key={path.join('.')}
        className={`tree-move${here ? ' current' : ''}${node.mainline ? '' : ' side'}${judgement === undefined ? '' : ` ${judgement}`}`}
        {...(here ? { 'aria-current': 'step' as const } : {})}
        onClick={() => onSelect(path)}>
        {label !== undefined && <span className="tree-number">{label}</span>}
        {node.san}
        {judgement !== undefined && <span className="tree-glyph">{GLYPHS[judgement]}</span>}
      </button>
    );
  };

  // A line from a node: its first child, then that child's alternatives in brackets, then on.
  const line = (from: Node, path: Path, numbered: boolean): ReactNode[] => {
    const parts: ReactNode[] = [];
    let node = from;
    let at = path;
    let number = numbered;
    while (node.children.length > 0) {
      const [main, ...others] = node.children as [Node, ...Node[]];
      const mainPath = [...at, 0];
      parts.push(move(main, mainPath, number));
      number = false;
      others.forEach((other, index) => {
        const sidePath = [...at, index + 1];
        parts.push(
          <span className="tree-side" key={`side-${sidePath.join('.')}`}>
            ({move(other, sidePath, true)}
            {line(other, sidePath, false)})
          </span>,
        );
        number = true;
      });
      node = main;
      at = mainPath;
    }
    return parts;
  };

  return (
    <div className="tree" aria-label="Moves">
      {line(root, [], true).map((part, index) => (
        <Fragment key={index}>{part}</Fragment>
      ))}
      {score !== undefined && score !== '' && <span className="tree-score">{score}</span>}
    </div>
  );
}

/** The number of the move that reached a ply, continuing from the starting FEN's, as PGN numbers it. */
export function moveNumber(root: Node, ply: number): number {
  const [, side, , , , fullmove] = root.fen.split(' ');
  const number = Number(fullmove);
  const start = Number.isInteger(number) && number > 0 ? number : 1;
  return start + Math.floor((ply + (side === 'b' ? 1 : 0) - 1) / 2);
}
