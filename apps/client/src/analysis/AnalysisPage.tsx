// The analysis board (P2-19): a finished game from its starting FEN, Off Book's own page laid out like
// lila's, so players never leave the app to analyse. The moves can be stepped through as in the game
// (P2-27), and new moves make side lines. Stockfish runs here in the browser, never on the server: the small
// network by default, the pool's own network when asked for, and a whole-game eval graph only on request.
// As on Lichess, a game still being played cannot be analysed.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Config } from '@lichess-org/chessground/config';
import type { Key } from '@lichess-org/chessground/types';
import type { GameView, PositionView } from '@off-book/protocol';
import { ChessGame, type Colour, type Promotion as Piece, type Square } from '@off-book/rules';

import { type Account, getJson } from '../api.ts';
import { Board } from '../game/Board.tsx';
import { stepForKey } from '../game/history.ts';
import { HistoryControls } from '../game/HistoryControls.tsx';
import { Promotion } from '../game/Promotion.tsx';
import { resultOf } from '../game/result.ts';
import { usePlayers } from '../players.ts';
import type { Judgement, Score } from './advice.ts';
import { bestMoveShapes } from './arrows.ts';
import { Ceval, EvalBar } from './Ceval.tsx';
import {
  defaultThreads,
  type EngineProtocol,
  type EngineStatus,
  engineSupported,
  type Network,
  startEngine,
  type Work,
} from './engine.ts';
import { EvalGraph, type GraphState } from './EvalGraph.tsx';
import { finalScore, GRAPH_NODES, graphPoints } from './graph.ts';
import { MoveTree } from './MoveTree.tsx';
import { repeatSearch } from './pool.ts';
import { type CheckState, PoolEval } from './PoolEval.tsx';
import {
  addMove,
  destsAt,
  mainline,
  mainlinePath,
  needsPromotion,
  type Node,
  nodeAt,
  nodesTo,
  type Path,
  step,
  treeFromGame,
  ucisTo,
} from './tree.ts';
import type { Eval } from './uci.ts';

/** How deep the live analysis goes before it rests, so a phone is not kept busy for nothing. */
const LIVE_DEPTH = 22;
const HASH_MB = 16;

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'missing' }
  | { readonly state: 'found'; readonly game: GameView };

export function AnalysisPage({
  id,
  account,
}: {
  readonly id: string;
  readonly account: Account | undefined;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    void getJson<GameView>(`/api/games/${id}`).then(answer =>
      setLoaded(
        answer.status === 200 && answer.body !== undefined
          ? { state: 'found', game: answer.body }
          : { state: 'missing' },
      ),
    );
  }, [id]);

  if (loaded.state === 'loading' || account === undefined) return <p className="muted">Loading…</p>;
  if (loaded.state === 'missing') {
    return (
      <section>
        <h1>Not found</h1>
        <p>
          There is no game here. <a href="/">Go home</a>.
        </p>
      </section>
    );
  }
  const { game } = loaded;
  if (game.status === 'started') {
    return (
      <section>
        <h1>Still being played</h1>
        <p>
          A game can be analysed once it has finished, as on Lichess. <a href={`/${id}`}>Back to the game</a>.
        </p>
      </section>
    );
  }
  const you: Colour | undefined =
    account.user === null
      ? undefined
      : game.players.white === account.user.id
        ? 'white'
        : game.players.black === account.user.id
          ? 'black'
          : undefined;
  return <Analysis game={game} you={you} />;
}

function Analysis({ game, you }: { readonly game: GameView; readonly you: Colour | undefined }) {
  const [tree, setTree] = useState<{ root: Node; path: Path }>(() => {
    const root = treeFromGame(game.initialFen, game.moves);
    return { root, path: mainlinePath(game.moves.length) };
  });
  const { root, path } = tree;
  const [orientation, setOrientation] = useState<Colour>(you ?? 'white');
  const [promoting, setPromoting] = useState<{ from: Square; to: Square } | undefined>(undefined);
  const names = usePlayers([game.players.white, game.players.black]);

  const node = nodeAt(root, path);
  const sans = useMemo(
    () =>
      nodesTo(root, path)
        .slice(1)
        .map(at => at.san as string),
    [root, path],
  );
  const over = useMemo(() => overText(game.initialFen, sans), [game.initialFen, sans]);
  const dests = useMemo(() => destsAt(root, path), [root, path]);

  // The engine: started when switched on, restarted when the network changes, stopped on leaving.
  const supported = useMemo(() => engineSupported(), []);
  const [enabled, setEnabled] = useState(supported);
  const [network, setNetwork] = useState<Network>('small');
  const [multipv, setMultipv] = useState(1);
  const [status, setStatus] = useState<EngineStatus | undefined>(undefined);
  // With the network it runs, so work meant for one build is never given to the other.
  const [engine, setEngine] = useState<{ protocol: EngineProtocol; network: Network } | undefined>(undefined);
  const protocol = engine?.protocol;
  const [evaluation, setEvaluation] = useState<Eval | undefined>(undefined);
  useEffect(() => {
    if (!enabled || !supported) return () => {};
    let quit: (() => void) | undefined;
    let current = true;
    setStatus({ state: 'loading' });
    startEngine(network, next => current && setStatus(next))
      .then(started => {
        if (!current) return started.quit();
        quit = started.quit;
        setEngine({ protocol: started.protocol, network });
      })
      .catch(
        (error: unknown) =>
          current &&
          setStatus({ state: 'failed', error: error instanceof Error ? error.message : String(error) }),
      );
    return () => {
      current = false;
      quit?.();
      setEngine(undefined);
      setEvaluation(undefined);
    };
  }, [enabled, network, supported]);

  // The eval graph, when asked for: every move of the game, one after another.
  const [graph, setGraph] = useState<GraphState>({ state: 'idle' });
  const [scores, setScores] = useState<(Score | undefined)[]>([]);
  const cancelled = useRef(false);
  const threads = useMemo(() => defaultThreads(globalThis.navigator?.hardwareConcurrency), []);

  // The pool's eval of the starting position, and repeating its search on request (P3-13).
  const [position, setPosition] = useState<PositionView | undefined>(undefined);
  const positionId = game.pool?.positionId;
  useEffect(() => {
    if (positionId === undefined) return;
    void getJson<PositionView>(`/api/positions/${positionId}`).then(answer => {
      if (answer.status === 200) setPosition(answer.body);
    });
  }, [positionId]);
  const [check, setCheck] = useState<CheckState>({ state: 'idle' });
  const checking = check.state === 'running';
  useEffect(() => {
    if (!checking || position === undefined || engine?.network !== 'full') return;
    void repeatSearch(engine.protocol, position).then(evalCp =>
      setCheck(evalCp === undefined ? { state: 'idle' } : { state: 'done', evalCp }),
    );
  }, [checking, position, engine]);
  const startCheck = useCallback(() => {
    setEnabled(true);
    setNetwork('full');
    setCheck({ state: 'running' });
  }, []);

  // Live analysis of the position on the board, while nothing else is using the engine.
  useEffect(() => {
    if (protocol === undefined || graph.state === 'running' || checking) return;
    setEvaluation(undefined);
    if (over !== undefined) {
      protocol.compute(undefined);
      return;
    }
    protocol.compute({
      initialFen: root.fen,
      moves: ucisTo(root, path),
      fen: node.fen,
      multipv,
      depth: LIVE_DEPTH,
      threads,
      hashMb: HASH_MB,
      onEval: setEvaluation,
    });
  }, [protocol, root, path, node.fen, multipv, over, graph.state, checking, threads]);

  const runGraph = useCallback(async () => {
    if (protocol === undefined) return;
    cancelled.current = false;
    const nodes = mainline(root);
    const found: (Score | undefined)[] = [];
    setScores([]);
    for (const [index, at] of nodes.entries()) {
      if (cancelled.current) break;
      setGraph({ state: 'running', done: index, total: nodes.length - 1 });
      const played = nodes.slice(1, index + 1).map(each => each.san as string);
      const score =
        finalScore(at, root.fen, played) ??
        (await searchOnce(protocol, {
          initialFen: root.fen,
          moves: nodes.slice(1, index + 1).map(each => each.uci as string),
          fen: at.fen,
          multipv: 1,
          nodes: GRAPH_NODES,
          threads,
          hashMb: HASH_MB,
        }));
      found.push(score);
      setScores([...found]);
    }
    setGraph(cancelled.current ? { state: 'idle' } : { state: 'done' });
  }, [protocol, root, threads]);

  const cancelGraph = useCallback(() => {
    cancelled.current = true;
    protocol?.compute(undefined);
  }, [protocol]);

  const points = useMemo(
    () => graphPoints(mainline(root), scores, position === undefined ? undefined : { cp: position.evalCp }),
    [root, scores, position],
  );
  const judgements = useMemo(() => {
    const map = new Map<number, Judgement>();
    for (const point of points) if (point.judgement !== undefined) map.set(point.ply, point.judgement);
    return map;
  }, [points]);

  const play = useCallback((from: Square, to: Square, promotion?: Piece) => {
    setTree(current => addMove(current.root, current.path, from, to, promotion) ?? { ...current });
  }, []);
  const onMove = useCallback(
    (from: Key, to: Key) => {
      const [orig, dest] = [from as Square, to as Square];
      if (needsPromotion(root, path, orig, dest)) setPromoting({ from: orig, to: dest });
      else play(orig, dest);
    },
    [root, path, play],
  );

  // The arrow keys, as in the game (P2-27), along whichever line the board is on.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const which = stepForKey(event.key);
      if (which === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      )
        return;
      event.preventDefault();
      setTree(current => ({ ...current, path: step(current.root, current.path, which) }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The engine's best moves as arrows (P2-28), for the position on the board only.
  const shapes = useMemo(
    () =>
      enabled && over === undefined && graph.state !== 'running' && !checking && evaluation?.fen === node.fen
        ? bestMoveShapes(evaluation)
        : [],
    [enabled, over, graph.state, checking, evaluation, node.fen],
  );

  const config = useMemo<Config>(
    () => ({
      fen: node.fen,
      orientation,
      turnColor: node.fen.split(' ')[1] === 'b' ? 'black' : 'white',
      check: node.check,
      lastMove: node.uci === undefined ? [] : [node.uci.slice(0, 2) as Key, node.uci.slice(2, 4) as Key],
      movable: { free: false, color: 'both', dests, showDests: true },
      premovable: { enabled: false },
      draggable: { enabled: true, showGhost: true },
      selectable: { enabled: true },
    }),
    [node, orientation, dests],
  );

  const score: Score | undefined =
    over !== undefined
      ? finalScore(node, root.fen, sans)
      : evaluation?.fen === node.fen
        ? evaluation.lines[0]
        : undefined;
  const result = resultOf(game, you ?? 'white');
  const lineEnd = step(root, path, 'last').length;
  const top: Colour = orientation === 'white' ? 'black' : 'white';
  return (
    <div className="game analysis">
      <div className="game-board">
        <p className="player">
          <span className="player-name">{names[game.players[top]] ?? '…'}</span>
          <span className="muted">{top}</span>
        </p>
        <div className="analysis-board">
          {enabled && <EvalBar score={score} orientation={orientation} />}
          <Board
            config={config}
            autoShapes={shapes}
            onMove={onMove}
            overlay={
              promoting !== undefined && (
                <Promotion
                  square={promoting.to}
                  colour={node.fen.split(' ')[1] === 'b' ? 'black' : 'white'}
                  orientation={orientation}
                  onChoose={piece => {
                    setPromoting(undefined);
                    play(promoting.from, promoting.to, piece);
                  }}
                  onCancel={() => {
                    setPromoting(undefined);
                    setTree(current => ({ ...current }));
                  }}
                />
              )
            }
          />
        </div>
        <p className="player">
          <span className="player-name">{names[game.players[orientation]] ?? '…'}</span>
          <span className="muted">{orientation}</span>
        </p>
      </div>
      <aside className="game-side">
        {supported ? (
          <Ceval
            enabled={enabled}
            onToggle={() => {
              setCheck({ state: 'idle' });
              setEnabled(on => !on);
            }}
            status={status}
            network={network}
            onNetwork={next => {
              cancelGraph();
              setCheck({ state: 'idle' });
              setGraph({ state: 'idle' });
              setNetwork(next);
            }}
            multipv={multipv}
            onMultipv={setMultipv}
            fen={node.fen}
            evaluation={evaluation?.fen === node.fen ? evaluation : undefined}
            over={over}
            onPlay={uci =>
              play(uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, uci[4] as Piece | undefined)
            }
            busy={
              graph.state === 'running'
                ? 'Analysing the whole game…'
                : checking
                  ? 'Checking the pool’s eval…'
                  : undefined
            }
          />
        ) : (
          <p className="muted">This browser cannot run Stockfish here: it needs WebAssembly threads.</p>
        )}
        {position !== undefined && (
          <PoolEval
            position={position}
            check={check}
            onCheck={startCheck}
            available={supported && graph.state !== 'running'}
          />
        )}
        <MoveTree
          root={root}
          current={path}
          onSelect={next => setTree(current => ({ ...current, path: next }))}
          judgements={judgements}
          score={result?.score}
        />
        <HistoryControls
          ply={path.length}
          latest={lineEnd}
          live={false}
          onStep={which =>
            setTree(current => ({ ...current, path: step(current.root, current.path, which) }))
          }
        />
        <EvalGraph
          graph={graph}
          points={points}
          currentPly={node.mainline ? node.ply : undefined}
          onRun={() => void runGraph()}
          onCancel={cancelGraph}
          onSelect={ply => setTree(current => ({ ...current, path: mainlinePath(ply) }))}
          available={protocol !== undefined && !checking}
        />
        <div className="button-row">
          <button
            type="button"
            className="button"
            onClick={() => setOrientation(side => (side === 'white' ? 'black' : 'white'))}>
            Flip board
          </button>
          <a className="button" href={`/api/games/${game.id}/pgn`} download>
            Download PGN
          </a>
        </div>
      </aside>
    </div>
  );
}

/** One search to its end, for the eval graph: the best line's score, or undefined if it gave none. */
function searchOnce(
  protocol: EngineProtocol,
  work: Omit<Work, 'onEval' | 'onDone'>,
): Promise<Score | undefined> {
  return new Promise(resolve => {
    protocol.compute({
      ...work,
      onEval: () => {},
      onDone: (evaluation, stopped) => resolve(stopped ? undefined : evaluation?.lines[0]),
    });
  });
}

/** Why a position cannot be played on from, in lila's words, or undefined if it can. */
export function overText(initialFen: string, sans: readonly string[]): string | undefined {
  const game = ChessGame.replay(initialFen, sans);
  const outcome = game.outcome;
  if (outcome === undefined)
    return game.legalMoves().size === 0 ? (game.isCheck ? 'Checkmate' : 'Stalemate') : undefined;
  switch (outcome.termination) {
    case 'checkmate':
      return 'Checkmate';
    case 'stalemate':
      return 'Stalemate';
    case 'insufficientMaterial':
      return 'Insufficient material';
    case 'fiftyMoves':
      return 'Fifty moves without progress';
    case 'fivefoldRepetition':
      return 'Fivefold repetition';
  }
  return undefined;
}
