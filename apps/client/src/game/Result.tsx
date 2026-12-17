// The result of a finished game (P2-17): the score, why it ended and who won, in lila's words; the PGN to
// download or copy; the analysis board (P2-19), as lila links to it; and a way on to the next game.

import { useState } from 'react';

import type { ResultText } from './result.ts';

const FOR_YOU: Readonly<Record<ResultText['forYou'], string>> = {
  won: 'You won',
  lost: 'You lost',
  drew: 'A draw',
  aborted: 'Nobody won: the game ended before it began',
};

export function Result({ gameId, result }: { readonly gameId: string; readonly result: ResultText }) {
  const [copied, setCopied] = useState(false);
  const pgn = `/api/games/${gameId}/pgn`;
  const copy = async () => {
    const response = await fetch(pgn);
    if (!response.ok) return;
    await navigator.clipboard.writeText(await response.text());
    setCopied(true);
  };
  return (
    <section className="result" aria-live="polite" aria-label="Result">
      {result.score !== '' && <p className="result-score">{result.score}</p>}
      <p className="result-reason">
        {result.reason}
        {result.outcome !== '' && <> • {result.outcome}</>}
      </p>
      <p className={`result-you ${result.forYou}`}>{FOR_YOU[result.forYou]}</p>
      <div className="button-row">
        {result.forYou !== 'aborted' && (
          <>
            <a className="button" href={`/${gameId}/analysis`}>
              Analysis board
            </a>
            <a className="button" href={pgn} download>
              Download PGN
            </a>
            <button type="button" className="button" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy PGN'}
            </button>
          </>
        )}
        <a className="button primary" href="/">
          New game
        </a>
      </div>
    </section>
  );
}
