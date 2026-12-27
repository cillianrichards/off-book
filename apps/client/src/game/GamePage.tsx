// A player's game (P2-15, P2-16): the board, the players and their clocks, the moves, connected to the
// server over the game's WebSocket. Everything shown comes from the round, which is rebuilt from the
// server's messages; the page only carries out the effects the round asks for. Once the game ends it shows
// the result (P2-17). The player can step back through the moves (P2-27); the board then shows an earlier
// position while the round carries on underneath.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Api } from '@lichess-org/chessground/api';
import type { Key, MoveMetadata } from '@lichess-org/chessground/types';
import type { Colour, Promotion as Piece, Square } from '@off-book/rules';

import type { PositionView, RevealView } from '@off-book/protocol';

import { getJson } from '../api.ts';
import { usePlayers } from '../players.ts';
import { Board } from './Board.tsx';
import {
  afterMessage,
  goTo,
  type History,
  isLookingBack,
  latestPly,
  LIVE,
  showsYourMove,
  step,
  stepForKey,
  viewedPly,
} from './history.ts';
import { canAbort } from './controls.ts';
import { GameControls } from './GameControls.tsx';
import { RematchControls } from './RematchControls.tsx';
import { Reveal } from './Reveal.tsx';
import { HistoryControls, YourMove } from './HistoryControls.tsx';
import { MaterialDiff } from './Material.tsx';
import { materialOf } from './material.ts';
import { type ClockAnchor, runningSide } from './clock.ts';
import { Clock } from './Clock.tsx';
import { boardConfig } from './board-config.ts';
import { connectToGame, type ConnectionStatus, type GameConnection, gameSocketUrl } from './connection.ts';
import { MoveList } from './MoveList.tsx';
import { Promotion } from './Promotion.tsx';
import { Result } from './Result.tsx';
import { resultOf } from './result.ts';
import {
  applyMessage,
  type Effect,
  needsPromotion,
  playMove,
  positionAt,
  positionOf,
  type Round,
  roundFromState,
} from './round.ts';
import { play } from './sound.ts';

export function GamePage({ id }: { readonly id: string }) {
  const [round, setRound] = useState<Round | undefined>(undefined);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [promoting, setPromoting] = useState<{ from: Square; to: Square } | undefined>(undefined);
  const latest = useRef<Round | undefined>(undefined);
  const connection = useRef<GameConnection | undefined>(undefined);
  const board = useRef<Api | undefined>(undefined);
  // When the server last told us the clocks: every state, move and end message resets them (P2-16).
  const [anchor, setAnchor] = useState<ClockAnchor>({ receivedAt: 0 });
  // Which move the board shows; live unless the player has stepped back (P2-27).
  const [history, setHistory] = useState<History>(LIVE);
  const latestHistory = useRef<History>(LIVE);

  // Counts reconnections during the reveal, each of which asks for its facts again.
  const [reconnections, setReconnections] = useState(0);

  const showHistory = useCallback((next: History) => {
    // Leaving the live position drops a premove, which could not be seen being played.
    if (latestHistory.current.ply === undefined && next.ply !== undefined) board.current?.cancelPremove();
    latestHistory.current = next;
    setHistory(next);
  }, []);

  const update = useCallback((next: Round) => {
    latest.current = next;
    setRound(next);
  }, []);

  const run = useCallback((effects: readonly Effect[], next: Round) => {
    for (const effect of effects) {
      if (effect.type === 'sound') play(effect.sound);
      else if (effect.type === 'send') connection.current?.send(effect.message);
      else if (effect.type === 'refreshReveal') setReconnections(count => count + 1);
      else if (effect.type === 'goTo') location.assign(`/${effect.gameId}`);
      // A player looking back has no premove: it was dropped when they stepped back.
      else if (board.current !== undefined && !isLookingBack(latestHistory.current, next)) {
        // The board must show the opponent's move before a premove can be played on it.
        board.current.set(boardConfig(next, positionOf(next)));
        board.current.playPremove();
      }
    }
  }, []);

  useEffect(() => {
    const opened = connectToGame({
      url: gameSocketUrl(location, id),
      onStatus: setStatus,
      onMessage: message => {
        const current = latest.current;
        if (
          message.t === 'state' ||
          message.t === 'move' ||
          message.t === 'end' ||
          message.t === 'moretime'
        ) {
          setAnchor({ receivedAt: performance.now() });
        }
        if (current === undefined) {
          if (message.t === 'state') update(roundFromState(message));
          return;
        }
        const { round: next, effects } = applyMessage(current, message);
        if (next !== current) {
          update(next);
          const followed = afterMessage(latestHistory.current, current, next);
          if (followed !== latestHistory.current) showHistory(followed);
        }
        // A refused move restarts the player's clock where it would have been all along.
        if (current.pending !== undefined && next.pending === undefined && message.t === 'rejected') {
          setAnchor(previous => ({ receivedAt: previous.receivedAt }));
        }
        run(effects, next);
      },
    });
    connection.current = opened;
    return () => opened.close();
  }, [id, update, run, showHistory]);

  // A rematch offer stands only while its maker is looking, since accepting it starts their timer (P3-15).
  useEffect(() => {
    const onHide = () => {
      const current = latest.current;
      if (
        document.visibilityState === 'hidden' &&
        current !== undefined &&
        current.game.rematch?.offer?.by === current.you
      )
        connection.current?.send({ t: 'rematch', yes: false });
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  // Arrow keys step through the moves, as in lila, unless the player is typing somewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const which = stepForKey(event.key);
      const current = latest.current;
      if (which === undefined || current === undefined) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      event.preventDefault();
      showHistory(step(latestHistory.current, current, which));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showHistory]);

  const send = useCallback(
    (from: Square, to: Square, promotion?: Piece) => {
      const current = latest.current;
      if (current === undefined) return;
      const sent = playMove(current, from, to, promotion);
      if (sent === undefined) {
        // Not a move the server would take: put the board back as the round has it.
        board.current?.set(boardConfig(current, positionOf(current)));
        return;
      }
      update(sent.round);
      // The player's clock stops as they move, not when the server confirms it.
      setAnchor(previous => ({ ...previous, frozenAt: performance.now() }));
      connection.current?.send(sent.message);
    },
    [update],
  );

  const onMove = useCallback(
    (from: Key, to: Key, metadata: MoveMetadata) => {
      const current = latest.current;
      if (current === undefined) return;
      const [orig, dest] = [from as Square, to as Square];
      if (!metadata.premove) play(metadata.captured === undefined ? 'move' : 'capture');
      if (needsPromotion(current, orig, dest)) {
        // A premove promotes to a queen, as lila does by default; otherwise the player chooses.
        if (metadata.premove) send(orig, dest, 'q');
        else setPromoting({ from: orig, to: dest });
        return;
      }
      send(orig, dest);
    },
    [send],
  );

  // A game from the pool: the facts for the reveal, asked for again whenever a move is made, the game ends
  // or the connection comes back.
  const [reveal, setReveal] = useState<{ view: RevealView; receivedAt: number } | undefined>(undefined);
  const [evalCp, setEvalCp] = useState<number | undefined>(undefined);
  const positionId = round?.game.pool?.positionId;
  const ply = round?.game.ply;
  const gameStatus = round?.game.status;

  useEffect(() => {
    if (positionId === undefined) return;
    void getJson<PositionView>(`/api/positions/${positionId}`).then(answer => {
      if (answer.status === 200) setEvalCp(answer.body?.evalCp);
    });
  }, [positionId]);

  useEffect(() => {
    if (positionId === undefined || ply === undefined || ply > 2) return () => {};
    let stale = false;
    void getJson<RevealView>(`/api/games/${id}/pairing`).then(answer => {
      if (stale || answer.status !== 200 || answer.body === undefined) return;
      // A redraw replaces the game: both players move on to the new one.
      if (gameStatus === 'aborted' && answer.body.gameId !== id) location.replace(`/${answer.body.gameId}`);
      else setReveal({ view: answer.body, receivedAt: performance.now() });
    });
    return () => {
      stale = true;
    };
  }, [id, positionId, ply, gameStatus, reconnections]);

  const position = useMemo(
    () => (round === undefined ? undefined : positionAt(round, viewedPly(history, round))),
    [round, history],
  );
  const names = usePlayers(round === undefined ? [] : [round.game.players.white, round.game.players.black]);
  const config = useMemo(
    () => (round === undefined || position === undefined ? undefined : boardConfig(round, position)),
    [round, position],
  );

  if (round === undefined || position === undefined || config === undefined) {
    return <p className="muted">{status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}</p>;
  }

  const opponent: Colour = round.you === 'white' ? 'black' : 'white';
  const { clock } = round.game;
  const result = resultOf(round.game, round.you);
  // For the position on the board, so it follows the player stepping back, as lila's does.
  const material = materialOf(position.fen);
  const liveMoves = positionOf(round).moves;
  const running = runningSide(clock, round.game.turn, round.game.status === 'started');
  const clockOf = (colour: Colour) => (
    <Clock
      colour={colour}
      reading={clock}
      running={running}
      anchor={anchor}
      initialSeconds={clock.initialSeconds}
    />
  );
  return (
    <div className="game">
      <div className={isLookingBack(history, round) ? 'game-board looking-back' : 'game-board'}>
        {round.game.pool !== undefined && round.game.status === 'started' && round.game.ply < 2 && (
          <Reveal
            you={round.you}
            band={round.game.pool.bands[round.you]}
            evalCp={evalCp}
            reveal={reveal?.view}
            receivedAt={reveal?.receivedAt ?? 0}
            canAbort={canAbort(round)}
            onAbort={() => connection.current?.send({ t: 'abort' })}
          />
        )}
        <Player
          name={names[round.game.players[opponent]] ?? '…'}
          colour={opponent}
          connected={round.opponent.connected}
          clock={clockOf(opponent)}
          material={<MaterialDiff material={material} colour={opponent} />}
        />
        <Board
          config={config}
          onMove={onMove}
          onReady={api => (board.current = api)}
          overlay={
            promoting !== undefined ? (
              <Promotion
                square={promoting.to}
                colour={round.you}
                orientation={round.you}
                onChoose={piece => {
                  setPromoting(undefined);
                  send(promoting.from, promoting.to, piece);
                }}
                onCancel={() => {
                  setPromoting(undefined);
                  board.current?.set(boardConfig(round, position));
                }}
              />
            ) : (
              showsYourMove(history, round) && <YourMove onReturn={() => showHistory(LIVE)} />
            )
          }
        />
        <Player
          name={names[round.game.players[round.you]] ?? '…'}
          colour={round.you}
          connected={status === 'open'}
          clock={clockOf(round.you)}
          material={<MaterialDiff material={material} colour={round.you} />}
        />
      </div>
      <aside className="game-side">
        {result !== undefined && <Result gameId={round.game.id} result={result} />}
        <RematchControls round={round} send={message => connection.current?.send(message)} />
        <MoveList
          initialFen={round.game.initialFen}
          moves={liveMoves}
          score={result?.score}
          current={viewedPly(history, round)}
          onSelect={ply => showHistory(goTo(round, ply))}
        />
        <HistoryControls
          ply={viewedPly(history, round)}
          latest={latestPly(round)}
          live={round.game.status === 'started'}
          onStep={which => showHistory(step(history, round, which))}
        />
        <GameControls round={round} send={message => connection.current?.send(message)} />
        {status === 'reconnecting' && <p className="muted">Reconnecting…</p>}
      </aside>
    </div>
  );
}

function Player({
  name,
  colour,
  connected,
  clock,
  material,
}: {
  name: string;
  colour: Colour;
  connected: boolean;
  clock: React.ReactNode;
  material: React.ReactNode;
}) {
  return (
    <div className="player">
      <span
        className={`player-dot ${connected ? 'online' : 'offline'}`}
        aria-label={connected ? 'online' : 'offline'}
      />
      <span className="player-name">{name}</span>
      <span className="muted">{colour}</span>
      {material}
      {clock}
    </div>
  );
}
