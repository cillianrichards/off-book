// Repeating the pool's search of a game's starting position (P3-13): the same network, one thread, the same
// hash, a new game and the same node count and MultiPV give the same eval as the pipeline got.
//
// The pipeline reads the engine through python-chess, which keeps the last score given for the best line,
// bounds included. lila's reading, used elsewhere on this board, waits for whole depths and skips bounds,
// so the score is read again here, the pipeline's way.

import type { PositionView } from '@off-book/protocol';

import { BUILDS, type EngineProtocol } from './engine.ts';
import { parseInfo } from './uci.ts';

/** Whether this page's full-network build is the one the position was searched with. */
export function canRepeat(position: PositionView): boolean {
  return position.engine.network === BUILDS.full.network;
}

/** The eval this device finds, in centipawns for White; undefined if stopped first or given no eval. */
export function repeatSearch(protocol: EngineProtocol, position: PositionView): Promise<number | undefined> {
  const sign = position.fen.split(' ')[1] === 'b' ? -1 : 1;
  let last: number | undefined;
  return new Promise(resolve => {
    protocol.compute({
      initialFen: position.fen,
      moves: [],
      fen: position.fen,
      multipv: position.search.multipv,
      nodes: position.search.nodes,
      threads: position.search.threads,
      hashMb: position.search.hashMb,
      newGame: true,
      onEval: () => {},
      onLine: line => {
        const info = parseInfo(line);
        if (info?.multipv === 1) last = info.score.kind === 'cp' ? sign * info.score.value : undefined;
      },
      onDone: (_evaluation, stopped) => resolve(stopped ? undefined : last),
    });
  });
}
