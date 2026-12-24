// An eight-character address (P2-13, P2-15): a game, or a challenge, which sends its visitors on to its game
// once accepted (P3-12).

import { useEffect, useState } from 'react';

import type { ChallengeView, GameView } from '@off-book/protocol';

import { type Account, getJson } from './api.ts';
import { ChallengePage } from './ChallengePage.tsx';
import { GamePage } from './game/GamePage.tsx';
import { usePlayers } from './players.ts';

type Found =
  | { readonly kind: 'loading' }
  | { readonly kind: 'game'; readonly game: GameView }
  | { readonly kind: 'challenge'; readonly challenge: ChallengeView }
  | { readonly kind: 'missing' };

export function IdPage({ id, account }: { readonly id: string; readonly account: Account | undefined }) {
  const [found, setFound] = useState<Found>({ kind: 'loading' });

  useEffect(() => {
    void (async () => {
      const game = await getJson<GameView>(`/api/games/${id}`);
      if (game.status === 200 && game.body !== undefined) return setFound({ kind: 'game', game: game.body });
      const challenge = await getJson<ChallengeView>(`/api/challenges/${id}`);
      // An accepted challenge's players belong at its game, which has an address of its own (P3-12).
      if (challenge.body?.gameId !== undefined) return location.replace(`/${challenge.body.gameId}`);
      if (challenge.status === 200 && challenge.body !== undefined)
        return setFound({ kind: 'challenge', challenge: challenge.body });
      return setFound({ kind: 'missing' });
    })();
  }, [id]);

  if (found.kind === 'loading' || account === undefined) return <p className="muted">Loading…</p>;
  if (found.kind === 'missing') {
    return (
      <section>
        <h1>Not found</h1>
        <p>
          There is no game or challenge here. <a href="/">Go home</a>.
        </p>
      </section>
    );
  }
  if (found.kind === 'challenge') return <ChallengePage challenge={found.challenge} account={account} />;
  const { players } = found.game;
  if (account.user !== null && (players.white === account.user.id || players.black === account.user.id)) {
    return <GamePage id={id} />;
  }
  return <NotYourGame game={found.game} />;
}

function NotYourGame({ game }: { readonly game: GameView }) {
  const names = usePlayers([game.players.white, game.players.black]);
  return (
    <section>
      <h1>
        {names[game.players.white] ?? '…'} v {names[game.players.black] ?? '…'}
      </h1>
      <p className="muted">Only the two players can open a game for now.</p>
    </section>
  );
}
