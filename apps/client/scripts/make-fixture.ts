// `pnpm --filter @off-book/client fixture`: makes the development seed's fixture of starting positions
// (P2-20) from the opening sidelines in `db/seed/lines.json`. Each line is played out from the standard
// position, and the position it reaches is searched as the pool searches (P1-01): Lichess's Stockfish 19
// build, whose bench signature is the pool engine's, with the pool's network, one thread, a 16 MB hash
// cleared before each search, MultiPV 3, at 10,000 and 100,000 nodes. Positions outside the pool's filters
// (an eval beyond 3 pawns, a mate, or a move of more than a pawn between the two searches) are left out.
//
// Needs `pnpm engine` first, for the build and the 98.5 MB network. The result is committed: a hand-chosen
// fixture of a couple of dozen positions, not a generated pool.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ChessGame, readStartFen, STANDARD_FEN } from '@off-book/rules';

import { EngineProtocol, type StockfishModule } from '../src/analysis/engine.ts';
import type { Eval } from '../src/analysis/uci.ts';
import { BUILDS, buildsFolder, networksFolder, STOCKFISH_WEB_VERSION } from './engine-files.ts';

const client = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const root = path.dirname(path.dirname(client));
const seed = path.join(root, 'db', 'seed');

export const SETTINGS = { nodes: 100_000, shallowNodes: 10_000, multipv: 3, hashMb: 16, threads: 1 } as const;
const CEILING_CP = 300;
const STABILITY_CP = 100;
const BALANCED_CP = 75;

interface Line {
  readonly name: string;
  readonly moves: string;
}

const build = BUILDS.find(each => each.name === 'sf_19');
if (build === undefined) throw new Error('No sf_19 build');
const { default: makeModule } = (await import(path.join(client, 'public', buildsFolder, 'sf_19.js'))) as {
  default: (options?: object) => Promise<StockfishModule>;
};
const module = await makeModule();
module.setNnueBuffer(
  new Uint8Array(await readFile(path.join(client, 'public', networksFolder, build.network))),
  0,
);
const protocol = new EngineProtocol(command => module.uci(command));
module.listen = line => protocol.received(line);
protocol.connect();

const search = (fen: string, nodes: number) =>
  new Promise<Eval>((resolve, reject) =>
    protocol.compute({
      initialFen: fen,
      moves: [],
      fen,
      multipv: SETTINGS.multipv,
      nodes,
      threads: SETTINGS.threads,
      hashMb: SETTINGS.hashMb,
      newGame: true,
      onEval: () => {},
      onDone: evaluation =>
        evaluation === undefined ? reject(new Error(`No eval for ${fen}`)) : resolve(evaluation),
    }),
  );

const lines = JSON.parse(await readFile(path.join(seed, 'lines.json'), 'utf8')) as Line[];
const positions = [];
for (const line of lines) {
  const sans = line.moves.split(' ');
  const game = ChessGame.replay(STANDARD_FEN, sans);
  const start = readStartFen(game.fen);
  if (!start.ok) throw new Error(`${line.name}: ${start.error}`);
  const deep = (await search(game.fen, SETTINGS.nodes)).lines[0];
  const shallow = (await search(game.fen, SETTINGS.shallowNodes)).lines[0];
  const kept =
    deep?.cp !== undefined &&
    shallow?.cp !== undefined &&
    Math.abs(deep.cp) <= CEILING_CP &&
    Math.abs(deep.cp - shallow.cp) <= STABILITY_CP;
  console.log(
    `${kept ? 'kept   ' : 'dropped'} ${line.name}: ${deep?.cp ?? `#${deep?.mate}`} (shallow ${shallow?.cp ?? `#${shallow?.mate}`})`,
  );
  if (!kept) continue;
  positions.push({
    name: line.name,
    moves: line.moves,
    fen: game.fen,
    evalCp: deep.cp,
    shallowEvalCp: shallow.cp,
    band: Math.abs(deep.cp ?? 0) < BALANCED_CP ? 'balanced' : 'unbalanced',
  });
}
module.uci('quit');

const fixture = {
  about:
    'Development seed (P2-20): starting positions for local games, from db/seed/lines.json. Not a pool: made by apps/client/scripts/make-fixture.ts.',
  engine: {
    build: `@lichess-org/stockfish-web ${STOCKFISH_WEB_VERSION} sf_19`,
    bench: 2497913,
    network: build.network,
  },
  search: SETTINGS,
  positions,
};
await writeFile(path.join(seed, 'positions.json'), `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`${positions.length} of ${lines.length} positions kept.`);
process.exit(0);
