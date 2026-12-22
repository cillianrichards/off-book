# Third-party licences

Off Book is licensed under the GNU Affero General Public License, version 3 or (at your option) any later version (`AGPL-3.0-or-later`); see `LICENSE`.

This file is the register of every third-party component: what it is, its licence, why that licence is compatible, and what it obliges us to do. Any new dependency is added here in the same commit that adds it. Licences were checked against the upstream licence file and package metadata on 25 October 2026.

## How CI checks this register

The licence check (`pnpm check-licences`, run in CI) fails the build when:

- any installed npm or PyPI package, direct or transitive, declares a licence that is not on the allowlist in `tools/licence-check/allowlist.json`, which gives the reason each licence is compatible;
- any direct dependency, meaning one declared in a `package.json` or in `pipeline/pyproject.toml`, is not named in a table row below as `` `name` (npm) `` or `` `name` (PyPI) ``.

Transitive packages are held to the allowlist but not listed here, because this file is written by hand; the notices shipped with the client are generated from the bundle (X-07). A package whose metadata declares no usable licence needs an override in the allowlist, pinned to its version, after its licence has been checked by hand. If only one platform installs the package, the override names that platform (as Node's `process.platform` does), so the check elsewhere does not report it as unused: pytest, for instance, pulls in colorama only on Windows.

## Why the licences combine

- **GPL-3.0 components.** Section 13 of both the AGPL-3.0 and the GPL-3.0 expressly permits combining works under the two licences. Each part keeps its own licence; the AGPL's network-use clause applies to Off Book's own code. A "GPL-3.0-or-later" or "GPL-2.0-or-later" component can always be used under version 3.
- **Permissive components** (BSD, MIT, Apache-2.0) may be included in an AGPL work. Their obligations are about keeping notices.

## Runtime components

| Component | Used in | Version checked | Licence | Compatible | Obligations |
| --- | --- | --- | --- | --- | --- |
| [chess.js](https://github.com/jhlywa/chess.js), `chess.js` (npm) | `packages/rules`, so client and server | 1.4.0 | BSD-2-Clause | Yes | Keep the copyright notice in source. The client bundle is a binary redistribution, so the notice must also ship with it (see below). |
| [chessground](https://github.com/lichess-org/chessground), `@lichess-org/chessground` (npm) | `apps/client` (board) | 10.5.0 | GPL-3.0-or-later | Yes, via section 13 | Conveyed to browsers in the client bundle; our corresponding source is published under the AGPL. Use the scoped package: the unscoped `chessground` package on npm is marked as no longer supported. |
| cburnett piece set and brown board, from chessground's `assets/` | `apps/client` (board, P2-15) | as chessground 10.5.0 | Pieces GPL-2.0-or-later, by Colin M.L. Burnett, as [Lichess records](https://github.com/lichess-org/lila/blob/master/COPYING.md); board theme GPL-3.0-or-later with chessground | Yes | Conveyed in the client bundle as CSS. Some other Lichess piece sets are non-free; check each before adopting it. |
| Lichess's "sfx" sounds, `Move.mp3` and `Capture.mp3`, copied to `apps/client/public/sound/` | `apps/client` (move sounds, P2-15) | lila `master`, 28 November 2026 | AGPL-3.0-or-later, by Enigmahack, as [Lichess records](https://github.com/lichess-org/lila/blob/master/COPYING.md) | Yes | Conveyed to browsers. Lichess's default "standard" sounds are listed there among its non-free files, so they are not used. |
| [Stockfish](https://github.com/official-stockfish/Stockfish), native CLI | `pipeline/` (pool analysis) | Release 19 (`sf_19`, commit `edb0d9d`), pinned in P1-01 by its bench signature | GPL-3.0-or-later | Yes | None while the binary is only run, not distributed. It runs as a separate program over UCI and is not linked into our code. Its evaluations are data we publish in the pool, not a copy of Stockfish. Binaries and network files stay out of git. |
| [python-chess](https://github.com/niklasf/python-chess), `chess` (PyPI) | `pipeline/` (reading games, P1-02, and driving Stockfish, P1-03) | 1.11.2 | GPL-3.0-or-later | Yes, via section 13 | None while the pipeline runs offline and is not distributed as a program. Written by a Lichess developer and used by Lichess's own Python tools, such as its puzzle generator. |
| [NumPy](https://numpy.org), `numpy` (PyPI) | `pipeline/` (counting positions, P1-02) | 2.5.4 | BSD-3-Clause, with bundled parts under 0BSD, MIT, Zlib and CC0-1.0, all on the allowlist | Yes | None while the pipeline runs offline and is not distributed as a program. |
| [node-postgres](https://github.com/brianc/node-postgres), `pg` (npm) | `apps/server` (saving games, P2-08) | 8.23.1 | MIT, as are the parts it brings in (`pg-pool`, `pg-protocol`, `pg-types` and the rest, held to the allowlist by CI) | Yes | None while the server is run as a service: it is not conveyed to users. Keep its notice if the server is ever distributed. |
| [ws](https://github.com/websockets/ws), `ws` (npm) | `apps/server` (game WebSocket, P2-05) | 8.22.1 | MIT | Yes | None while the server is run as a service: it is not conveyed to users. Keep its notice if the server is ever distributed. It has no runtime dependencies. |
| [React](https://react.dev), `react` (npm) and `react-dom` (npm) | `apps/client` (the app shell, P2-14) | 19.3.1 | MIT, as is `scheduler`, which `react-dom` brings in | Yes | Conveyed to browsers in the client bundle, so its notice ships with it (X-07). |
| Node.js, in the app image's base `node:24.22.3-slim` (Docker) | `Dockerfile` (the deployed app, P2-01) | 24.22.3 | MIT for Node.js; the image's Debian layer is a mix of free licences, mostly GPL and LGPL | Yes | Pushed to GitHub's container registry, so the image is distributed. Debian's licences for each package sit in the image under `/usr/share/doc`; its corresponding source is Debian's, at the release the image names. |
| [stockfish-web](https://github.com/lichess-org/stockfish-web), `@lichess-org/stockfish-web` (npm) | `apps/client` (analysis board, P2-19): its `sf_19` and `sf_19_smallnet` builds | 0.6.1 | Declares `AGPL-3.0-or-later` in `package.json`, ships the GPL-3.0 text as `LICENSE`; Stockfish itself is GPL-3.0-or-later | Yes, under either reading | Sent to the player's browser, so it is conveyed. Lichess's build of Stockfish 19 (commit `edb0d9d`) with stockfish-web's patches; `sf_19` gives Stockfish 19's bench signature, 2497913, so it is the pool's engine under P1-01's rule. GPL-3.0 section 6(d) lets the corresponding source sit elsewhere, but we stay responsible for it, so the analysis board links to stockfish-web at this version and to Stockfish's source (X-07). Keep Stockfish's licence and acknowledgements with the build. |
| Stockfish's networks `nn-1a298aa575a0.nnue` (Stockfish 19's, the pool's) and `nn-61e7af4bb97d.nnue` (sscg13's 1 MB network for `sf_19_smallnet`) | `apps/client` (analysis board, P2-19), downloaded when the image is built and checked against the SHA-256 their names begin with; never committed | As Stockfish 19 and stockfish-web 0.6.1 name them | CC0-1.0, as Lichess records them for its own copies; trained on Leela Chess Zero data released under the Open Database License | Yes | Served to browsers from Off Book's own origin. The full network comes from Stockfish's networks repository on GitHub, the small one from Stockfish's test server, where stockfish-web points. |

Note on the WebAssembly build: P2-19 chose `@lichess-org/stockfish-web`, as Lichess uses, over `stockfish` (nmrugg/stockfish.js, `GPL-3.0`) on 17 December 2026. It declares `AGPL-3.0-or-later` but ships the GPL-3.0 text; the Stockfish code in it is GPL-3.0-or-later, and either is compatible with Off Book's licence.

## Obligations later backlog items must meet

- **Shipped notices.** The client bundle must carry the licence notices of what it bundles. chess.js's BSD-2-Clause requires it outright.
- **Engine source offer.** The analysis board's Stockfish build needs a link to its exact source.
- **Network source offer.** Already covered by X-07: the running app links to its exact source.
- **Code ported from lila.** lila's front end is AGPL-3.0-or-later, like Off Book, so its code may be ported into the client. Ported files keep lila's copyright notices, and each port is recorded in this file in the commit that makes it.

## Data sources

Game collections the pipeline reads. Off Book publishes positions and counts derived from them, never the games. Published pools are CC0-1.0, which waives only Off Book's own rights and leaves the source's terms as they are.

| Source | Used in | Terms | Status |
| --- | --- | --- | --- |
| [Lichess masters database](https://lichess.org/analysis#explorer), through the opening explorer API | `pipeline/` (rare positions, P1-10) | Lichess's terms allow its services, including "API access, content, game databases", to be used "for your own personal or commercial use", within reasonable caps and without abusing the API. No separate licence covers explorer data, and the masters games were supplied to Lichess by a third party. | Read once; only positions and counts are kept. Tell Lichess before the full crawl (P1-10). |

## Not yet chosen

Recorded here when the backlog item that needs them makes the choice.

- **Lichess open database** (P3-01), the source of rarity counts and calibration data. Confirm its licence when ingestion starts.

## Development tools

Used to build and check the code; not distributed with the app.

| Tool | Package | Version | Licence |
| --- | --- | --- | --- |
| PostgreSQL, the local stack's database | Docker image `postgres`, pinned by digest in `compose.yaml` | 18 | PostgreSQL Licence (permissive). The image is pulled and run, not redistributed; its Debian base packages carry their own licences |
| dbmate, the migration tool | Docker image `ghcr.io/amacneil/dbmate`, pinned by digest in `compose.yaml` and `db/Dockerfile` | 2.37.0 | MIT. `db/Dockerfile` builds the migration image on it, which is pushed to GitHub's container registry, so dbmate's licence travels inside that image |
| TypeScript | `typescript` (npm) | 6.0.3 | Apache-2.0 |
| Node.js type definitions | `@types/node` (npm) | 24.19.2 | MIT |
| node-postgres type definitions | `@types/pg` (npm) | 8.23.1 | MIT |
| ws type definitions | `@types/ws` (npm) | 8.18.2 | MIT |
| Vite, the client's bundler and development server | `vite` (npm) | 8.3.8 | MIT, as is Rolldown, which it brings in to build the bundle; neither is part of the bundle |
| Vite's React support | `@vitejs/plugin-react` (npm) | 6.3.0 | MIT |
| React type definitions | `@types/react` (npm), `@types/react-dom` (npm) | 19.3.0 | MIT |
| oxlint, the linter Lichess uses | `oxlint` (npm) | 1.89.0 | MIT |
| oxlint's type-aware rules | `oxlint-tsgolint` (npm) | 7.0.2005 | MIT |
| oxfmt, the formatter Lichess uses | `oxfmt` (npm) | 0.74.0 | MIT |
| pnpm | Installed separately, pinned by `packageManager` | 12.15.0 | MIT |
| uv | Installed separately | ≥ 0.11 | MIT OR Apache-2.0 |
| uv's build backend | `uv_build` (PyPI) | ≥ 0.11 | MIT OR Apache-2.0 |
| Ruff, the pipeline's linter and formatter | `ruff` (PyPI) | 0.17.2 | MIT |
| mypy, the pipeline's type checker | `mypy` (PyPI) | 2.4.0 | MIT |
| pytest, the pipeline's test runner | `pytest` (PyPI) | 9.1.1 | MIT |
