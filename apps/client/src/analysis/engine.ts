// Stockfish in the browser for the analysis board (P2-19), loaded and driven as lila's StockfishWebEngine
// and ceval protocol do: Lichess's WebAssembly build is started with shared memory for its threads, given
// its network, and sent one piece of work at a time; new work stops the old search first and starts once
// Stockfish has answered with its best move.
//
// Two builds, as decided on 17 December 2026: Stockfish 19 with the 1 MB network for everyday analysis,
// and Stockfish 19 with the pool's own network, which can repeat the pool's search exactly (P3-13).
//
// The module is passed in, so the protocol can be tested without WebAssembly.

import { type Eval, readLine, type Search, startSearch } from './uci.ts';

export type Network = 'small' | 'full';

export const ENGINE_ROOT = '/engine/stockfish-web-0.6.1';
export const NETWORK_ROOT = '/engine/nnue';

export const BUILDS: Readonly<
  Record<
    Network,
    { readonly script: string; readonly network: string; readonly bytes: number; readonly minMemory: number }
  >
> = {
  // Memory in WebAssembly pages of 64 KB, as lila's engine list gives it for each build.
  small: { script: 'sf_19_smallnet.js', network: 'nn-61e7af4bb97d.nnue', bytes: 1_000_000, minMemory: 1536 },
  full: { script: 'sf_19.js', network: 'nn-1a298aa575a0.nnue', bytes: 98_511_183, minMemory: 2560 },
};

/** What the engine module offers once started, as `@lichess-org/stockfish-web` declares it. */
export interface StockfishModule {
  uci(command: string): void;
  setNnueBuffer(data: Uint8Array, index?: number): void;
  listen: (line: string) => void;
  onError: (message: string) => void;
}

export interface Work {
  /** The position searched: the starting FEN and the moves from it in UCI, as lila sends them. */
  readonly initialFen: string;
  readonly moves: readonly string[];
  /** The searched position's own FEN, which decides whose point of view the scores are from. */
  readonly fen: string;
  readonly multipv: number;
  /** How far to search: a node count, a depth, or until stopped. */
  readonly nodes?: number;
  readonly depth?: number;
  readonly threads: number;
  readonly hashMb: number;
  /** Clear the hash first, so the search does not depend on earlier ones (needed to repeat the pool's). */
  readonly newGame?: boolean;
  readonly onEval: (evaluation: Eval) => void;
  /** Every line the engine writes while searching, for a reader that needs more than `onEval` gives. */
  readonly onLine?: (line: string) => void;
  /** Called once the search has ended, whether it finished or was stopped. */
  readonly onDone?: (evaluation: Eval | undefined, stopped: boolean) => void;
}

export type EngineStatus =
  | { readonly state: 'loading'; readonly bytes?: number; readonly total?: number }
  | { readonly state: 'ready' }
  | { readonly state: 'failed'; readonly error: string };

/** Speaks UCI to a started module: one search at a time, the next waiting for the last to stop. */
export class EngineProtocol {
  private work: Work | undefined;
  private next: Work | undefined;
  private stopping = false;
  private ready = false;
  private search: Search | undefined;
  private readonly options = new Map<string, string>();

  private readonly send: (command: string) => void;

  constructor(send: (command: string) => void) {
    this.send = send;
  }

  /** Starts the conversation; call once the engine's output reaches `received`. */
  connect(): void {
    this.send('uci');
  }

  received(line: string): void {
    const word = line.trim().split(/\s+/)[0];
    if (word === 'uciok') {
      this.send('isready');
      return;
    }
    if (word === 'readyok') {
      this.ready = true;
      this.start();
      return;
    }
    if (this.work === undefined || this.search === undefined) return;
    this.work.onLine?.(line);
    const { search, changed } = readLine(this.search, line);
    this.search = search;
    const done = word === 'bestmove';
    if (changed && !this.stopping && search.current !== undefined) this.work.onEval(search.current);
    if (done) {
      this.work.onDone?.(search.current, this.stopping);
      this.work = undefined;
      this.search = undefined;
      this.stopping = false;
      this.start();
    }
  }

  /** Searches this next, stopping whatever is being searched now; undefined just stops. */
  compute(work: Work | undefined): void {
    this.next = work;
    if (this.work !== undefined && !this.stopping) {
      this.stopping = true;
      this.send('stop');
    }
    this.start();
  }

  isComputing(): boolean {
    return this.work !== undefined && !this.stopping;
  }

  private start(): void {
    if (!this.ready || this.work !== undefined || this.next === undefined) return;
    const work = this.next;
    this.next = undefined;
    this.work = work;
    this.search = startSearch(work.fen);
    this.setOption('Threads', work.threads);
    this.setOption('Hash', work.hashMb);
    this.setOption('MultiPV', Math.max(1, work.multipv));
    if (work.newGame === true) this.send('ucinewgame');
    this.send(
      ['position fen', work.initialFen, ...(work.moves.length > 0 ? ['moves', ...work.moves] : [])].join(' '),
    );
    this.send(
      work.nodes !== undefined
        ? `go nodes ${work.nodes}`
        : work.depth !== undefined
          ? `go depth ${work.depth}`
          : 'go infinite',
    );
  }

  private setOption(name: string, value: number): void {
    if (this.options.get(name) === String(value)) return;
    this.options.set(name, String(value));
    this.send(`setoption name ${name} value ${value}`);
  }
}

/** Whether this browser can run the engine: threads need shared memory, which needs isolation. */
export function engineSupported(): boolean {
  return (
    typeof WebAssembly === 'object' &&
    typeof SharedArrayBuffer === 'function' &&
    (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
  );
}

/** Threads to search with: all but one of the device's cores, at most eight, as a sensible default. */
export function defaultThreads(cores: number | undefined): number {
  return Math.max(1, Math.min(8, (cores ?? 2) - 1));
}

/** Shared memory for the engine's threads, shrinking the maximum until the browser grants it, as lila does. */
export function sharedMemory(minimum: number, maximum = 32767): WebAssembly.Memory {
  let shrink = 4;
  for (;;) {
    try {
      return new WebAssembly.Memory({ shared: true, initial: minimum, maximum });
    } catch (error) {
      if (maximum <= minimum || !(error instanceof RangeError)) throw error;
      maximum = Math.max(minimum, Math.ceil(maximum - maximum / shrink));
      shrink = shrink === 4 ? 3 : 4;
    }
  }
}

/** Downloads a network, reporting progress. Served from Off Book's own origin and cached for good. */
export async function downloadNetwork(
  url: string,
  progress: (bytes: number, total: number | undefined) => void,
): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || response.body === null)
    throw new Error(`Could not download ${url} (HTTP ${response.status})`);
  const length = Number(response.headers.get('content-length'));
  const total = Number.isFinite(length) && length > 0 ? length : undefined;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.length;
    progress(bytes, total);
  }
  const all = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  return all;
}

/** Whether the bytes are the named network: Stockfish names each network by its SHA-256. */
export async function isNetwork(name: string, bytes: Uint8Array): Promise<boolean> {
  const match = /^nn-([0-9a-f]{12})\.nnue$/.exec(name);
  if (match === null) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  const hex = Array.from(digest.subarray(0, 6), byte => byte.toString(16).padStart(2, '0')).join('');
  return hex === match[1];
}

/** Starts a build in this page: its script, its WebAssembly and its network, all from /engine/. */
export async function startEngine(
  network: Network,
  status: (status: EngineStatus) => void,
): Promise<{ protocol: EngineProtocol; quit: () => void }> {
  const build = BUILDS[network];
  status({ state: 'loading' });
  // A full address, not a path: Vite's development server rewrites a dynamic import of a path into a
  // module request, which it refuses for files in public/, so the engine would load only in a build.
  const scriptUrl = new URL(`${ENGINE_ROOT}/${build.script}`, location.href).href;
  const { default: makeModule } = (await import(/* @vite-ignore */ scriptUrl)) as {
    default: (options: object) => Promise<StockfishModule>;
  };
  const module = await makeModule({
    wasmMemory: sharedMemory(build.minMemory),
    locateFile: (file: string) => `${ENGINE_ROOT}/${file}`,
    mainScriptUrlOrBlob: scriptUrl,
  });
  const bytes = await downloadNetwork(`${NETWORK_ROOT}/${build.network}`, (done, total) =>
    status({ state: 'loading', bytes: done, ...(total === undefined ? {} : { total }) }),
  );
  // Checked before use: given anything else, such as a development server's fallback page, Stockfish
  // evaluates nonsense without complaint.
  if (!(await isNetwork(build.network, bytes))) {
    throw new Error(`the network ${build.network} is missing or damaged; run \`pnpm engine\``);
  }
  module.setNnueBuffer(bytes, 0);
  // Stockfish writes little to its error stream in analysis; anything with words in it is a failure.
  module.onError = message => {
    if (message.trim() !== '') status({ state: 'failed', error: message });
  };
  const protocol = new EngineProtocol(command => module.uci(command));
  module.listen = line => protocol.received(line);
  protocol.connect();
  status({ state: 'ready' });
  return { protocol, quit: () => module.uci('quit') };
}
