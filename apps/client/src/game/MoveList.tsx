// The moves so far (P2-15), numbered from the starting FEN. A strip across the top of a phone screen, a
// column beside the board on a wider one, as lila lays them out; it keeps the move on the board in view.
// Choosing a move shows the position after it, as in lila (P2-27).

import { useEffect, useRef } from 'react';

import { numberedMoves } from './round.ts';

export function MoveList({
  initialFen,
  moves,
  score,
  current = moves.length,
  onSelect,
}: {
  readonly initialFen: string;
  readonly moves: readonly string[];
  /** The finished game's score, shown after the last move as lila shows it. */
  readonly score?: string | undefined;
  /** The ply on the board: the move that led to it is marked. The latest by default. */
  readonly current?: number;
  readonly onSelect?: (ply: number) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const element = list.current?.querySelector('.move.current') ?? list.current?.lastElementChild;
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [moves.length, score, current]);

  const rows = numberedMoves(initialFen, moves);
  let ply = 0;
  const move = (san: string, index: number) => {
    const marked = index === current - 1;
    return (
      <button
        type="button"
        className={marked ? 'move current' : 'move'}
        {...(marked ? { 'aria-current': 'step' as const } : {})}
        onClick={() => onSelect?.(index + 1)}>
        {san}
      </button>
    );
  };
  return (
    <ol ref={list} className="moves" aria-label="Moves">
      {rows.map(row => {
        const white = row.white === undefined ? undefined : ply++;
        const black = row.black === undefined ? undefined : ply++;
        return (
          <li key={row.number} className="move-row">
            <span className="move-number">{row.number}.</span>
            {row.white === undefined || white === undefined ? (
              <span className="move-gap">…</span>
            ) : (
              move(row.white, white)
            )}
            {row.black !== undefined && black !== undefined && move(row.black, black)}
          </li>
        );
      })}
      {score !== undefined && score !== '' && <li className="move-score">{score}</li>}
    </ol>
  );
}
