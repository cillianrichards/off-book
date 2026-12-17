# Off Book — Build Backlog

Oct 25, 2026 · @Cillian

## How to read this backlog

This file is the board; there is no separate tracker. Seven phases, built in order, riskiest first. Phase 1 tests cheaply whether a pool exists at all, the one question that can stop the project. Phase 2 is plain chess, a milestone rather than a product: only the developer plays it, and nothing is built that only standard-position play needs. Phases 3 to 5 add what makes Off Book different, and launch follows Phase 5.

IDs carry their phase, so P3-08 is Phase 3, item 8. Phase 1 keeps its original IDs because the first migration cites them and migrations are never edited, so the items that moved out leave a pointer. X items run alongside Phases 2 to 5, and D items are decisions, cited by the items that need them. Settle D-01, D-02 and the outbox half of D-03 at the start of Phase 2 (P2-00).

&#91;embedded content: build roadmap · 7 phases, 2 gates\]

Phase 1 can stop the project before any interface is built. Cross-cutting work runs alongside Phases 2 to 5 and must finish before launch.

## Phase 0 — Foundations

Done when every push to `main` is checked in GitHub Actions on Linux and Windows, and one command on a freshly set-up machine gives a PostgreSQL at the latest migration. Azure hosting waits until Phase 2, because nothing before then runs live.

- [x] **P0-01 Repository and licence.** Monorepo with `packages/rules`, `apps/server`, `apps/client` and a separate `pipeline/`. AGPL-3.0 licence file, plus a third-party licence list confirming chessground, chess.js and Stockfish are compatible.
- [x] **P0-02 CI.** A GitHub Actions workflow lints, type-checks and tests every push to `main`, with a separate job for the Python pipeline. A licence check fails the build when any installed npm or Python package's licence is not on an AGPL-compatible allowlist, or when a direct dependency is missing from `THIRD_PARTY_LICENCES.md`.
- [x] **P0-03 Local stack.** `docker compose up --wait` starts PostgreSQL 18, bound to localhost, image pinned by digest; `pnpm db:reset` wipes it. `DATABASE_URL` is documented in `.env.example`. No seed data: nothing reads the database before Phase 2 (P2-20). Done when CI starts the stack from nothing with the same compose file and connects.
- [x] **P0-04 Migrations.** dbmate, forward-only: a mistake is fixed by a new migration, never by editing or reversing an old one. `pnpm db:up` runs it through the compose file once the database is healthy; `up --wait` cannot, because it counts a one-shot service as failed. The first migration creates `PoolVersion`, `Position` and `CalibrationVersion`, the tables the pool and calibration need. Done when CI finds the three tables present, empty and at the latest migration, and refusing updates and deletes (`db/check.sh`).
- [x] **P0-05 Windows CI.** The TypeScript and licence jobs also run on `windows-latest`, since development happens on Windows and Linux-only CI missed CRLF line endings, pnpm's `.cmd` shim and a Windows-only dependency. The stack test stays on Linux, because GitHub's Windows runners cannot run Linux containers.
- [ ] **P0-06 Developer setup.** The README lists prerequisites and install steps for Windows, macOS and Linux: Docker Desktop (with WSL 2 on Windows), Node through fnm, pnpm and uv. `engineStrict` makes `pnpm install` refuse the wrong Node version. Done when a fresh clone on Windows passes every check by following the README alone.

## Phase 1 — Pool feasibility

Exit test: after the eval ceiling and stability filters, Balanced and Better and Worse (one band, shared by both options) each hold at least 600 positions (D-06). Publishing waits for Phase 3, because it ships a pool rather than deciding whether one exists.

- [x] **P1-01 Pin Stockfish.** Stockfish 19, pinned by its source commit, bench signature and network file. Before analysing anything the pipeline runs `bench` and refuses to start if the signature differs; the binary's checksum is not checked, so any build of the release, on any platform, is accepted. All three go into `PoolVersion`. Done when the pinned build passes and an engine with a different signature is refused.
- [x] **P1-02 Rare positions from games.** Stream a PGN collection, compressed or not, for collections that can be downloaded; Lichess's masters database is read through its API instead (P1-10). Count, for every position, the games that pass through it at any point: once per game however often it recurs, and once for a game that appears twice in the collection (same players, date and moves). A position is its placement, side to move, castling rights and an en passant square only when a capture is legal, so move order and counters do not matter. Candidates are positions reached by at least 2 games and by fewer than 0.05% of them that at least one game enters straight from a common position (reached by 0.05% or more) at ply 4 or later, excluding positions with no legal moves, positions where the side to move is in check, and positions mid-exchange (the side to move is behind and has a capture that comes out ahead once the exchange on its square is played out; decided 12 November 2026); each is written with the earliest ply any game reached it at and its share of games as its rarity score. Thresholds, the minimum ply and the source are filter settings, and the run reports how many positions each threshold removed. Done when counts on a small hand-made collection match by hand, a transposition and a duplicate game each count once, the starting position is never a candidate, a rare position further down a line that has already left common play is not one either, and a line that leaves common play before ply 4 gives none.
- **P1-02's first version**, a generator enumerating every legal line to a set depth, was retired on 1 November 2026: candidates come from real games instead.
- [x] **P1-10 Lichess masters crawl.** Build the candidates from Lichess's masters database through the opening explorer API, once (D-16). From the starting position, look up every position reached by at least a crawl threshold of the database's games, 0.05% to match the rarity threshold so no more data is taken than the rule needs (decided 5 November 2026), and every position one move on from one, asking for every move played (the masters endpoint truncates only to the number of moves requested). Lichess counts each game once per position, by any move order, with en passant only when legal, which is P1-02's definition, so P1-02's rule then applies unchanged to the saved responses: candidates are reached by at least 2 games and fewer than 0.05%, entered from a common position at ply 4 or later, with finished positions dropped. One request at a time with a personal API token, waiting whenever Lichess asks, and resumable after interruption. Each lookup asks for no top games, and only its counts are kept, with the crawl date: the position, the games reaching it and their results, and the games playing each move from it. Player names, game ids, ratings and opening names in the responses are discarded. The saved counts are kept so the pool never depends on Lichess again, and the rarity threshold (down to the crawl threshold), the floor and the minimum ply can all be changed later from the saved responses without crawling again; a lower rarity threshold needs a top-up crawl of the same store. Writes the same candidates file and report as P1-02. The crawl is its own module, the pipeline's only network code, imported by nothing else (a test enforces both); each run records its threshold, outcome and code commit in the store, the commit that runs the full crawl is tagged, and the store stays out of this repository: in `pipeline/data/` on the developer's machine and in the private `cillianrichards/off-book-data` repository (decided 4 and 12 November 2026). Before the full crawl, tell Lichess what it will do. Done when a crawl replayed from recorded responses gives hand-checked candidates, and a short live trial measures how many lookups and how long the full crawl needs at a few crawl thresholds. Built 1 November 2026: the replayed crawl gives the hand-checked candidates, matching P1-02 on the same games. Live trial and full crawl, 5 to 11 November 2026: the database holds 2,879,587 games, so a position is common at 0.05% from 1,440 games. The trial at 1% took 1,733 lookups; Lichess allowed at best about 0.4 lookups a second (about 26, then a minute's pause). The full crawl at 0.05% completed with 27,869 positions looked up in all, 3,625 of them common, after about 57 hours of crawling. With the default rule (under 0.05%, at least 2 games, ply 4 or later) the store gave 19,729 candidates, and 18,306 once positions starting in check or mid-exchange were dropped (12 November): of the 27,868 positions entered from common ones, 3,624 are still common, 4,065 were reached by one game and 450 come before ply 4.
- [x] **P1-03 Analysis runner.** Fixed node count, MultiPV 3, plus the shallower search; stores eval, shallow eval, best-move gap and mate flags. One thread and a fresh hash per search, parallel across positions, resumable after interruption. Done when re-running a sample gives identical evals.
- **P1-04 and P1-05** became P3-01 and P3-02, both since retired; **P1-08** moved to Phase 3 as P3-04.
- [x] **P1-06 Filters.** Eval ceiling (absolute eval above 3, and every mate score) and stability (a shallow-to-deep swing above 100 centipawns, decided 24 November 2026); best-move gap recorded. Every threshold is configuration stored in the filter settings, and the run reports how many positions each filter removed. Built 24 November 2026: it refuses an analysis that is unfinished or of other candidates. On the masters candidates the ceiling removes 54 and stability 36, leaving 18,216 of 18,306.
- [x] **P1-07 Band coverage report.** Positions in Balanced and in Better and Worse (both options share its positions), with the share where White is better in each, reported but not tested (D-13). Built 24 November 2026, banding on the deep eval alone, with the edge at 0.75 of a pawn. On the filtered masters candidates: Balanced 15,278 (White better in 79%, Black in 3,039, level in 207); Better and Worse 2,938 (White better in 95%, Black in 154).
- [x] **P1-09 Exit test.** Pass or fail per band against D-06's 600. A failing band is dropped from launch, or a threshold changes, before any interface work. Passed 24 November 2026 on the filtered masters candidates: Balanced 15,278 and Better and Worse 2,938, so Phase 1 is complete and no band is dropped.

## Phase 2 — Playable chess

Exit test: you play both sides of an unrated 10+0 game from any FEN, through a challenge link, signed in as two of the seed's test users against the local stack. The game survives a server restart, its PGN opens at the right position in Lichess's analysis board, and the same build runs on staging.

Plain chess is a milestone, not a product: only the developer plays it, and nothing here exists only for standard-position play. Every game starts from a FEN, so Phase 3 plugs pool positions in without rework.

**Design first**

- [x] **P2-00 Fix the architecture doc.** Resolve D-01, D-02 and the outbox half of D-03, and update the document. Blocks the rest of Phase 2.

**Hosting and accounts**

- [ ] **P2-01 Staging environment.** Container Apps and Azure Database for PostgreSQL for staging, defined as code and deployed from GitHub Actions. Secrets in Key Vault. Staging only until launch, sized for the least cost; production is X-11. Written 27 November 2026, awaiting a subscription: `infra/main.bicep` and `staging.bicepparam` (placeholders for the budget and its email), `.github/workflows/deploy-staging.yml` (skips itself until the `staging` environment's variables are set), and the app and migration images, which CI builds and runs against the compose database on every push. Set-up steps are in the README. Known gap: Container Apps starts a new revision before stopping the old one, so during a deploy two server processes briefly hold the same live games, and the new one loads them before the old one has saved its last moves; P2-26 now handles this with a hand-over.
- [x] **P2-02 Sign in with Lichess.** OAuth 2 with PKCE against Lichess (D-09). `User` with Off Book's own id, handle and status; `Identity` links a Lichess account id to it. The handle is chosen by the player at first sign-in, not copied from Lichess, so it does not reveal their Lichess account (decided 16 December 2026); it follows lila's username rules, 2 to 20 letters, digits, `_` and `-`, starting with a letter, and is unique ignoring case. Sign-in also asks for `email:read` (D-17): the address, which a Lichess account may lack, is read from `/api/account/email` and kept on `User`, refreshed at every sign-in. Off Book issues its own session, and the Lichess token is discarded once the account id and email are read. A development-only sign-in for the seed's test users (P2-20), refused outside the local stack, so one person can play both sides. Built 16 December 2026: the OAuth `state` is bound to the browser by a cookie; a first sign-in waits up to 30 minutes in a `sign_up` row for its handle; sessions are a random token in an `HttpOnly`, `SameSite=Lax` cookie, only its SHA-256 stored, lasting a year; anything that changes state must be JSON from the site's own origin. Checked end to end in two browsers against a stand-in Lichess that verifies the PKCE challenge, then on 16 December 2026 against the real Lichess: first sign-in with a chosen handle, sign-out, and signing in again.

**Rules**

- [x] **P2-03 Shared rules package.** Wraps chess.js: any starting FEN, legal moves, mate, stalemate, threefold repetition, 50-move rule, insufficient material. The same build runs in client and server. Built 8 November 2026, with endings and FEN checks following scalachess and lila. The library is type-checked without Node's types, so it uses nothing a browser lacks; it first runs in a browser with the client (P2-14).
- [x] **P2-04 Custom-start tests.** Repetition counts from the given FEN, castling and en passant rights come from the FEN, and Black-to-move starts work, since positions come from games at any ply.

**Game service**

- [x] **P2-05 Server skeleton.** One Node.js process with HTTP API, WebSocket endpoint, and module boundaries for game, pairing, lobby, rating and fair play. Built 8 November 2026: `GET /health`, `GET /api/games/:id` and the game WebSocket at `/play/:id`, as lila's round socket; a test keeps each module behind its `index.ts`. The WebSocket refuses everyone until sign-in exists (P2-02).
- [x] **P2-06 Authoritative moves.** The server validates every proposed move and rejects illegal or out-of-turn ones. Each intent carries its move number, so a resend is harmless.
- [x] **P2-07 Server clocks.** Timed on server receipt, lag compensation capped per move, flags detected on the server. A flag against insufficient material is a draw.
- [x] **P2-08 Persistence.** Live games are held in memory, as lila does. Each game is saved to PostgreSQL as soon as its status changes, and otherwise within 30 seconds of a move. A clean shutdown saves every game and gives the side to move 20 seconds and the other side 10; lost clock time is not otherwise given back (D-01). Done when a clean restart resumes every game with that allowance, and killing the process mid-game resumes every game from its last save. Built 8 November 2026, with lila's rule that a game whose clock ran out while the server was down is aborted if it runs out within two minutes of the restart; both done-when conditions are tested on real server processes against PostgreSQL in CI.
- [x] **P2-09 Reconnect.** The client rebuilds from the server's move list, never its own. Server half built 8 November 2026: every connection, and any client that asks, is sent the whole game, and each move sent carries its ply so a client can tell it missed one. Done when the client rebuilds from that (P2-14 to P2-16). Client half built with the board (P2-15): it reconnects with backoff, rebuilds from every `state`, asks for a resync when a ply is skipped, and resends a move the server refused while restarting; with P2-16 the clocks are reset from every message too, so a reload or reconnection restores them.
- [x] **P2-10 Abandonment.** The disconnected player's clock runs; after the grace period the opponent may claim a win or a draw.
- [x] **P2-11 Game events.** `game.started`, `game.finished` and `game.aborted`, published within the process after the change is saved. No outbox, as in lila (D-03).
- [x] **P2-12 Game record.** The `Game` row is created when the game starts, with starting FEN, players and time control. While the game is played it holds the moves and each side's clock history, and it gets the result and termination when the game ends. No PGN file is stored: PGN is built from the row (P2-18), as lila does (D-02). Later phases add the pool, band, pairing, calibration and match fields.
- [x] **P2-13 Challenge links.** A private link carrying time control and starting FEN, the standard position by default, so games can be played before any pairing exists (D-04). The creator picks one of Lichess's time-control presets and a colour, or random, and whoever opens the link first and accepts plays them; the game takes the challenge's id, as in lila. Decided 16 December 2026: the link survives the lobby as the way to play a friend (P3-12). Built 16 December 2026: a link stays open for 24 hours; its creator can withdraw it, and their page turns into the game once someone accepts. The FEN is checked as Lichess checks a friend challenge's. Checked end to end: one player made a 5+3 link from a Black-to-move FEN, a second signed in through it, accepted, and both reached the same game.

**Game actions** (added 27 November 2026, following lila's round)

- [x] **P2-21 Resign.** Either player may resign once the game can no longer be aborted, as in lila; until then the control is abort. Built 17 December 2026: Abort while the player has not moved, Resign once both have, confirmed first as lila's default preference asks; the game ends `resign`, which PGN tags `Normal`, as lila does. A new migration lets the game table hold this and the endings P2-22 and P2-23 add. Checked in two browsers.
- [ ] **P2-22 Draw offers.** Offer, accept and decline. An offer lapses when its receiver moves, repeated offers are limited as lila limits them, and an offer standing when its maker plays a threefold repetition becomes a claim, as on Lichess.
- [ ] **P2-23 Threefold claims.** On the player's turn after a threefold repetition, a control claims the draw for the position on the board. A preference claims it automatically, with lila's choices: always, with under 30 seconds left, or never. Fivefold repetition already ends the game (P2-03).
- [ ] **P2-24 More time.** Either player may give the opponent 15 seconds, as lila's "give more time" does.
- [ ] **P2-25 Takebacks.** Propose, accept and decline, as lila's takeback offers work. A preference, as lila's, says whose offers a player will see: always, in unrated games only, or never. Rated games allow them too (D-21).
- [x] **P2-26 One server per database.** A process holds a PostgreSQL advisory lock for as long as it loads, plays or saves games, and one that cannot take it, or loses its connection holding it, plays none. This makes a second process harmless however it arises, including Container Apps starting a new revision before stopping the old one (P2-01). Done when a test starts a second process mid-game and no move is lost or overwritten. The new process takes over by hand-over (D-23). Built 28 November 2026: the server listens first, so its health check passes, then polls for the lock on a connection of its own and loads games only once it holds it; until then joins, views and new games wait. A heartbeat every five seconds notices a lost connection, and a process that loses the lock exits at once without saving. A test runs two real server processes mid-game, and fails if the lock is bypassed.

**Client**

- [x] **P2-14 PWA shell.** React and TypeScript, installable, usable at phone width. Built 24 November 2026 with Vite (the conventional bundler; lila uses esbuild directly), game pages at `/:id` as lila's are, and a manifest with 192, 512 and maskable icons. There is no service worker: as in lila, which uses one only for push notifications, nothing is cached for offline use, and Chrome no longer needs one to install an app. Headless Chrome reports no installability errors, and the pages fit a 390-pixel screen.
- [x] **P2-15 Board.** chessground from any FEN, promotion picker, move list, sounds, and premoves as lila has them (decided 27 November 2026). Built 28 November 2026: the game page at `/:id` connects to `/play/:id` and rebuilds the board from the server's moves; the player's own move shows at once and is kept until confirmed. Premoves play the moment the opponent has moved, a premoved promotion becoming a queen as lila does by default; the picker is lila's column over the promotion file. The move list numbers from the starting FEN. Sounds are Lichess's free "sfx" set, since its default set is not free. The message types moved into `packages/protocol`, shared by server and client. Checked in headless Chrome at phone width against a real server: a game from a Black-to-move FEN, a move made by clicking, a premove that fired on the opponent's reply, and an under-promotion through the picker.
- [x] **P2-16 Clock display.** Counts down locally and corrects to every server message. Built 17 December 2026: each clock sits on its player's row, the running one highlighted and a low one red at lila's threshold (an eighth of the starting time, from 10 seconds to a minute), written as lila writes them, with tenths under ten seconds. The player's own clock stops as they move, before the server confirms it. Checked in two browsers in a 3+2 game: both clocks still until each side had moved, both players seeing the same time, a reload restoring it, and the increment credited.
- [x] **P2-17 Result screen.** Result, termination reason, PGN download, link to analysis. Built 17 December 2026: the score, why the game ended and who won, in lila's words, how it went for the player, the PGN to download or copy, and a way to a new game; the move list ends with the score, as lila's does. The link to analysis moves to P2-19, since the board it links to does not exist yet; sending the game to Lichess's importer instead would share players' games with Lichess, which the privacy notice says does not happen. Checked in two browsers with Fool's Mate.
- [x] **P2-27 Move history.** Step back to the starting position with the arrow keys or on-screen buttons, as on Lichess: left and right step one move, up and down jump to the start and the latest, and buttons beside the move list do the same on a phone. An earlier position is view-only and marked as such. If the opponent moves while the player is looking back, the board stays where they are and a "Your move" pop-up appears; tapping it returns to the live position (decided 28 November 2026). Built after P2-16. Built 17 December 2026. As in lila, choosing a move in the list also goes to the position after it, and up and down follow lila's round keys. Stepping back drops a premove, since it could not be seen being played. The board is outlined and the controls say "Earlier position: view only" while a game is being played. Checked in two browsers: the board stays put when the opponent moves, the pop-up appears, and tapping it returns to the game.

**PGN and analysis**

- [ ] **P2-18 PGN export.** `SetUp` and `FEN` tags on every game. Done when exports open at the right position in Lichess's analysis board and two desktop tools. Built 24 November 2026 at `GET /api/games/:id/pgn`, with lila's tags (`Variant "From Position"` for a non-standard start, `Termination` as lila maps it) and a `%clk` comment on every move; players are named by their handles, and `Site` is the game's own page (both since 17 December 2026). python-chess reads a Black-to-move export to the same final position as the rules package; the Lichess and desktop checks are still to do by hand.
- [ ] **P2-19 Analysis board.** Stockfish WebAssembly in the browser, starting from the game's FEN. The result screen (P2-17) links to it. It is Off Book's own page, laid out like lila's analysis board, so players never leave the app; the engine and its network are served from Off Book's own origin. As on Lichess, a game can be analysed only once it has finished. It has an eval bar and the engine's best lines, with a setting for how many; moves of the player's own as side lines, with a way back to the game; and a graph of the eval over the game, from analysing every move in the browser, with mistakes marked; the graph runs only when the player asks for it, as on Lichess. No opening explorer or tablebase, since both query Lichess. Built after P2-27, whose stepping and keys it reuses. The engine is Lichess's build, `@lichess-org/stockfish-web` 0.6.1: Stockfish 19 with the 1 MB small network by default, and Stockfish 19 with the pool's own network (98.5 MB) when the player asks for it. That build gives the pinned bench signature, 2497913, so from Phase 3 it can repeat the pool's search on the starting position and match its eval exactly (P3-13). Both builds use threads, so the site sends the cross-origin isolation headers, as Lichess does. Built 17 December 2026 at `/<game id>/analysis`, linked from the result screen; as on Lichess, anyone may analyse a finished game. Live analysis rests at depth 22 and the graph searches 200,000 nodes a position; both are this item's choices, not Lichess's. Checked in a browser with the full network: eval, three lines, a side line, the arrow keys and the graph, which marked 1.f3 an inaccuracy and 2.g4 a blunder. Still to do before ticking: run the small network in a browser, which this workspace could not download (`pnpm engine`, then open a finished game's analysis).

**Development data**

- [ ] **P2-20 Development seed.** One command loads a few test users and a fixture of starting FENs into the local database, so games can be played locally before any pool is published; once P3-04 publishes pool v1, it loads that too. *Needs P0-04, P2-02.*

## Phase 3 — Off Book play

Exit test: pool v1 is published, with every band intended for launch clearing D-06. You play both sides of an unrated 10+0 game from a pool position, through a challenge link with band and side, with reveal, redraw and abort, and the pairing survives a server restart.

**Pool v1**

- **P3-01, P3-02 and P3-03** (Lichess database ingestion, look-ahead rarity and the rarity filter) were retired on 1 November 2026: rarity now selects the candidates in P1-02, counted at any point in a game, with no look-ahead.
- [ ] **P3-04 Publish pool v1.** The pipeline writes pool v1 as a file plus manifest (engine build, search and filter settings, checksum) and attaches it to a GitHub release, which is its record; an existing version's release is never replaced. A loader verifies the checksum and writes `PoolVersion` and its positions to PostgreSQL in one transaction, refusing a version already present. Done when a reset database is rebuilt from the release alone.
- **P3-05** (pool exit test after rarity) was retired with them: P1-09 now tests the pool after rarity.

**Pairing state machine**

- [ ] **P3-06 Pairing schema.** Players, band, positions drawn, redraw used per player, state and timer deadlines; consecutive aborts on `User`. *Needs D-03.*
- [ ] **P3-07 Transition function.** The twelve transitions as a pure function from state and event to new state and effects. Clients send intents only.
- [ ] **P3-08 Transition tests.** One test per row of the table, plus property tests: every pairing ends Finished or Aborted, never more than three positions, and redraws never add to the abort count.
- [ ] **P3-09 First-move timers.** White's, then Black's, restarted on every redraw; deadlines persisted so a restart resumes them. Expiry counts an abort against the player who did not move.
- [ ] **P3-10 Abort limit.** At three consecutive aborts the abort control is disabled, but an unused redraw still works. Any finished game resets both players' counters.
- [ ] **P3-11 Position draw.** Sample from the band in the current pool version, excluding positions either player has had within the exclusion window. In Balanced, colour is a fair coin independent of the position (D-13).
- [ ] **P3-12 Band challenges.** Challenge links (P2-13) carry band and side and open a pairing, so pool games are playable before the lobby exists (D-04). From here on a link's position is drawn from the pool like any other game's, and a custom FEN is no longer offered; a 10+0 link is rated, other presets are not, since only 10+0 has a rating at launch (decided 16 December 2026).
- [ ] **P3-13 Pool fields on games.** `Game` records the position, pool version, each player's band and the pairing id. The analysis board (P2-19) shows the pool's eval of the starting position, labelled as the one the rating used, beside its own engine's, and can check it by repeating the pool's search with the full network (one thread, 16 MB hash, a new game, the pool's node count and MultiPV), and the eval graph starts from the pool's eval. Mistakes are judged only between the browser engine's evals, so a difference between the two engines is never marked as a mistake on the first move.

**Client**

- [ ] **P3-14 Reveal screen.** Position, eval, the player's side, redraw and abort with the allowance left, first-move countdown.
- [ ] **P3-15 Rematch.** Offered and accepted from the result screen, as on Lichess: a new game between the same two players from the same starting FEN, with colours swapped (D-20). It has no reveal or redraw, since both have seen the position, but the first-move timers still apply. It is exempt from the recent-position exclusion (P3-11), and in a rated game each player's offset follows their new side. Each game is rated on its own, as on Lichess, so a pair with swapped results leaves both ratings within a point or so of where they began, not exactly there; that drift is accepted.

## Phase 4 — Calibration and ratings

Exit test: on Lichess 10+0 games, actual score tracks predicted score in every eval bucket and rating tier closely enough that no tier is an obvious farm. Every rated game shows the offset, calibration version and expected score it was rated with, and rebuilding from `RatingEvent` reproduces the `Rating` table exactly. "Closely enough" needs a number (D-07), and the Lichess data is weaker evidence than it looks (D-08): the decisive check is P6-02 on Off Book's own games.

**Calibration v1**

- [ ] **P4-01 Offset function.** Centipawns to rating points (about 0.64 × centipawns), signed by side, then to Glicko-2's internal scale (÷ 173.7178). Unit tests: +1.00 gives about 64 points and 59%; −1.40 gives about 90 points and 37%.
- [ ] **P4-02 Clamp.** Offset capped at the eval ceiling of 3 pawns, about 192 points.
- [ ] **P4-03 Validation dataset.** Lichess 10+0 rated games with both ratings, the result, and the comparison position re-evaluated with the pinned engine settings. The dumps' `%eval` comments come from other engine versions and depths, so are not reused. *Needs P1-01, P1-03, P1-02's PGN reader, D-08.*
- [ ] **P4-04 Calibration report.** Actual against predicted score by eval bucket and rating tier, with sample sizes and confidence intervals. Built to be rerun: the monthly check (P6-02) is the same table on Off Book's own games.
- [ ] **P4-05 Publish calibration v1.** One constant, 64 points per pawn, as calibration v1: a file committed to the repository (`calibration/v1.json`), which is its record and is never edited, loaded into `CalibrationVersion` the same way as a pool. Each game pins the version current when it starts. Done when a reset database is rebuilt from the file alone.
- [ ] **P4-06 Calibration exit decision.** Pass, or launch with per-tier constants as v1.

**Ratings**

- [ ] **P4-07 Glicko-2 core.** Pure function of prior ratings, result, offset and calibration version, with no I/O. Tested against Glickman's published worked example. *Needs D-10, D-11.*
- [ ] **P4-08 Offset in the expected score.** P4-01's offset, clamped by P4-02, enters only the expected-score term.
- [ ] **P4-09 New-player defaults.** Initial rating, deviation and volatility, and the system constant τ.
- [ ] **P4-10 Rating events.** Append-only `RatingEvent`, unique on game and player, so no game can be rated twice.
- [ ] **P4-11 Rating projection.** `Rating` rebuilt from events, with a command that rebuilds and compares against the live table.
- [ ] **P4-12 Rating on finish.** When a game finishes, the result is saved, the game is rated with the calibration version pinned on it, and then `game.finished` is announced, following lila's finisher. Aborted games are never rated. A crash between saving and rating leaves the game unrated, as on Lichess (D-03).
- [ ] **P4-13 Separate pools.** Ratings keyed by player and time control; nothing imported from other sites.
- [ ] **P4-14 High-deviation restriction.** Players above a deviation threshold can only take the Balanced band, enforced in pairing.
- [ ] **P4-15 Rating explanation.** On the reveal screen and game page: side, eval, points and expected score. It must show the number Glicko-2 actually used (D-11).
- [ ] **P4-16 History and breakdown.** Rating chart over time; per game, rating and deviation before and after, offset and calibration version.
- [ ] **P4-17 Void and replay.** Voids a game and re-folds the affected events, each with its own pinned calibration. *Needs D-12.*

## Phase 5 — Lobby and integrity basics

Exit test: players find games through the lobby alone, and a collusion case can be flagged, reviewed and voided end to end. Launch sits after this phase, since Phase 6 holds what the architecture defers until after launch.

**Lobby**

- [ ] **P5-01 Seeks.** Post, cancel and expire seeks carrying time control, band, side and an inert opponent range.
- [ ] **P5-02 Live lobby.** What is actually available, by band and side, pushed over WebSocket.
- [ ] **P5-03 Matching.** Worse pairs with Better, Balanced with Balanced; exact matches first.
- [ ] **P5-04 Widening.** After the wait, pair with any waiting seek: the requested band if compatible, otherwise Balanced. Respects P4-14.
- [ ] **P5-05 Opponent range, switched off.** Built and tested behind a flag.
- [ ] **P5-06 Pair throttling.** Rate-limit repeat pairings between the same two accounts.
- [ ] **P5-07 Back to the lobby.** After an abort or a finish. Whether the seek re-posts itself depends on D-15.
- [ ] **P5-08 Mini-match field.** `match_id` on `Game`, with no interface.

**Integrity**

- [ ] **P5-09 Flags and review queue.** `Flag` on a player, pair or game, with a status workflow and an admin screen to review evidence and decide.
- [ ] **P5-10 Collusion signals.** Repeat pairings, rematches included, though rated games between friends by challenge link are allowed and expected (decided 16 December 2026); the better side resigning, flagging or blundering early; takebacks granted in rated games; account age; device signals. *Needs X-05 for device signals.*
- [ ] **P5-11 Void action.** From the review screen, runs P4-17 and records who voided what and why.
- [ ] **P5-12 Abort-shopping report.** Abort and redraw patterns per player, set against the positions they declined.
- [ ] **P5-13 Fair-play policy.** Public page: what is checked, what happens, how to appeal.
- [ ] **P5-14 In-game chat.** The two players chat during and after their game, as on Lichess, with lila's preset messages and a preference to switch chat off. Messages are kept in a `Chat` per game, apart from the `Game` row as lila keeps them, limited in length and rate (X-04), and links are not made clickable (D-22).
- [ ] **P5-15 Chat moderation.** Reporting a message raises a `Flag` (P5-09) carrying it. A moderator can mute a player, and, as lila's troll flag does, a muted player's messages are shown only to themselves. A filter holds back messages matching a word list for review. *Needs P5-09.*
- [ ] **P5-16 Kid mode.** Inherited from Lichess at every sign-in: sign-in also asks for `preference:read` and reads `/api/account/kid`, and kid mode on there turns it on here. A player can also turn it on here, but only Lichess can turn it off, behind the guard a parent sets up there. While it is on, chat and every other way players can contact each other are off. The privacy notice gains the flag before it is first read (X-05). No children use Off Book before Phase 5, so sessions made before kid mode exists need not be ended to have the flag read (16 December 2026). *Needs P5-14.* (D-24)

## Phase 6 — Scale and refine

These follow launch, in whatever order liquidity and the monthly calibration check dictate. P6-08 arguably belongs before launch (D-14).

- [ ] **P6-01 Engine-assistance analysis.** Asynchronous job over stored games comparing accuracy with rating, raising flags. Runs outside the live process.
- [ ] **P6-02 Monthly calibration check.** P4-04's report on Off Book's own games, with an alert when a gap persists.
- [ ] **P6-03 Calibration vN+1.** Per-tier constants, published for new games only.
- [ ] **P6-04 Position farming.** Actual against predicted results per position; drifting positions are dropped from the next pool version.
- [ ] **P6-05 Pool vN+1.** Re-run the pipeline, after a Stockfish upgrade for instance; old versions stay readable.
- [ ] **P6-06 Opponent rating ranges on.**
- [ ] **P6-07 Quick-pair.**
- [ ] **P6-08 Concentrating players.** Scheduled sessions, arenas, or alerts when someone is seeking. *Needs D-14.*
- [ ] **P6-09 More time controls.**
- [ ] **P6-10 Native wrappers.**
- [ ] **P6-11 Mini-match interface.**
- [ ] **P6-12 Split the process.** Redis and separate services, once X-01 and X-03 show one process is not enough.

## Cross-cutting

These run alongside Phases 2 to 5 and must be done before launch.

- [ ] **X-01 Observability.** Structured logs; metrics for active games, move latency and WebSocket connections; alerts that reach you.
- [ ] **X-02 Backups.** PostgreSQL point-in-time restore, proven by actually restoring.
- [ ] **X-03 Load test.** Simulated players against one process, to find its ceiling in concurrent games.
- [ ] **X-04 Rate limits.** API and WebSocket message limits per connection and per account.
- [ ] **X-05 Privacy.** UK GDPR privacy notice, lawful basis for device signals, how long chat messages are kept (P5-14), data export and account deletion. Deletion anonymises the user but keeps games and rating events, because opponents' histories depend on them. The notice was written 16 December 2026, at `/privacy`, linked from every page and every sign-in button; until export and deletion are built, players exercise their rights by email. A test fails if the server sets a cookie the notice does not name, or keeps logs longer than it says. Still to do: export, deletion, and the notice's sections for chat and device signals when those features arrive.
- [ ] **X-06 Terms and cookies.** Terms of service and cookie consent.
- [ ] **X-07 Licence compliance.** The deployed app links to the exact source commit it is running, as the AGPL requires for network users. It serves a third-party notices page generated from the shipped client bundle, not kept by hand; chess.js's BSD licence requires this. The analysis board links to the exact source of the Stockfish build it serves, with Stockfish's licence and acknowledgements. Done when all three can be followed from production. Due before anyone other than the developer uses a deployed build, which is assumed to be launch.
- [ ] **X-08 Security.** Dependency scanning in CI, secrets out of the repository, session and CSRF protection.
- [ ] **X-09 Accessibility.** Keyboard move entry, and screen-reader announcements of moves and clocks.
- [ ] **X-10 Contributing guide.** Following Lichess, there is no contributor licence agreement: contributors keep their copyright and their work is licensed under AGPL-3.0-or-later when submitted. The guide says so, and covers what a good pull request looks like; setting up and running the checks are in the README (P0-06).
- [ ] **X-11 Production environment.** A second environment from P2-01's templates, sized for launch rather than least cost, with backups (X-02) and alerts (X-01). Created only once launch is close, to avoid paying for it sooner. Decide then how to deal with cold starts: the image carries the analysis board's 98.5 MB network (decided for staging on 17 December 2026), so either keep a replica always running or move the network out of the image.
- [ ] **X-12 Children's code.** Off Book has no minimum age (decided 16 December 2026), so the ICO's Age appropriate design code applies in full: a data protection impact assessment, high-privacy defaults, and a check of every feature that touches children, chat above all (P5-14), against its standards. Needed before launch.

## Decisions and spikes

Settle D-01, D-02 and the outbox half of D-03 at the start of Phase 2 (P2-00); each of the rest is needed by the item that cites it.

**Contradictions in the architecture**

- [x] **D-01 Live game state.** Decided 8 November 2026: in memory in the one server process, as lila does, with no Redis. A game is saved to PostgreSQL when its status changes and otherwise within 30 seconds of a move, so a crash can lose up to 30 seconds of moves, as on Lichess (P2-08).
- [x] **D-02 When `Game` is written.** Decided 8 November 2026: when the game starts, then updated while it is live, with its moves and each side's clock history on the row, as lila keeps them on its game document. There is no table of moves, and no PGN file or Blob Storage, because PGN is built from the row (P2-12).
- [ ] **D-03 Missing entities.** The state machine persists pairings and timers on every transition, but the data model has no `Pairing`, which P3-06 settles. The outbox half was decided on 8 November 2026: there is no outbox, as in lila (P2-11).
- [x] **D-04 Pairing before the lobby.** Decided 29 October 2026: challenge links pair players until the lobby exists, first with a starting FEN (P2-13), then with band and side (P3-12).

**Numbers to set**

- [ ] **D-05 Live parameters.** First-move timer, disconnection grace, seek wait before widening (the doc's open question 1), recent-position exclusion window, pair-throttle limit, lag-compensation cap, high-deviation threshold. Decided 8 November 2026: the lag-compensation cap and disconnection grace are lila's (P2-07, P2-10); the rest are open.
- [x] **D-06 Pool depth.** Decided 24 November 2026: at least 600 positions in Balanced and in Better and Worse, after the filters, for the Phase 1 and Phase 3 exit tests. Two players on ten games a day, with each other's recent positions excluded, need about 600 neither has seen in a month (D-05 sets the window). If a band falls short, the likely next step is crawling Lichess players' games above a rating floor, beyond the masters database.
- [ ] **D-07 Calibration tolerance.** Largest acceptable gap between actual and predicted score, and minimum games per cell.

**Design questions**

- [ ] **D-08 Calibration test data.** In a Lichess game, a +2 position was reached by someone outplaying their opponent, so the advantage is confounded with form beyond rating. Real positions a few moves in are near level and common, the opposite of the pool. Decide what the test uses and which bias you accept.
- [x] **D-09 Accounts.** Decided 29 October 2026: sign in with Lichess, since most players will have an account there. Off Book keeps its own user ids and sessions, and only `Identity` refers to Lichess, so another sign-in method can be added later without touching games or ratings (P2-02).
- [ ] **D-10 Update timing.** Rate after every game, as Lichess does, or batch into Glicko-2 rating periods.
- [ ] **D-11 Where the offset sits.** Glicko-2 scales the rating difference by the opponent's deviation. If the offset sits inside that scaling, an uncertain opponent shrinks it, and the expected score shown before play is not the one used.
- [ ] **D-12 Void replay scope.** Removing a voided game changes the player's rating before their later games. Do those later opponents keep their ratings, and which pre-game ratings does the re-fold use for them?
- [x] **D-13 Colour balance.** Decided 24 November 2026: no balancing mechanism. In Balanced the position is drawn at random and colour is a fair coin, which gives each player White and the better side about half the time each; in Better and Worse colour follows the side. Colour swapping was rejected to keep real games (P3-11).
- [ ] **D-14 Concentrating players.** The doc's open question 2. With one time control and no engine opponents, this may be a launch requirement rather than Phase 6.
- [ ] **D-15 Band persistence.** The doc's open question 3: does a chosen band re-post after a return to the lobby?
- [x] **D-16 Masters games source.** Decided 1 November 2026: Lichess's masters database (over-the-board games, FIDE 2200+, from 1952), read once through the opening explorer API (P1-10). TWIC was considered and dropped: it is free for personal use only.
- [x] **D-17 Contact details.** Decided 27 November 2026: yes. Sign-in asks Lichess for the `email:read` scope, so an account can be recovered if Lichess sign-in stops working. Off Book therefore holds personal data under UK GDPR from the first sign-in, so X-05's privacy notice must exist before anyone but the developer signs in (P2-02).
- [x] **D-18 Starting depth.** Decided 1 November 2026: no upper ply bound and a minimum of four plies. A candidate is the rare position where a game leaves commonly played positions, so its depth varies by line (P1-02).
- [ ] **D-19 Rare choice from the parent.** A candidate can be rare against all master games yet the usual reply where it is played: 7...Bb4 in the Cambridge Springs (1,042 games) is the main move from a position just over the common line, so a prepared player knows it. Accepted for now (12 November 2026), and deferred past the Phase 1 exit test and the first release (24 November 2026): adopting it can only shrink the pool, and it would cut mostly near-level positions, where Balanced has plenty to spare. A flat cap on games was rejected as blunt; the candidate fix is nuanced: the move into a candidate must be played in under some share of its parent's games. The crawl's store already holds the counts to measure it offline. Decide whether to adopt it, and the share, from what each share would keep and examples of what it removes.
- [x] **D-20 Rematch.** Decided 27 November 2026: rematches are offered, as on Lichess, from the same starting FEN with colours swapped, so each player has had both sides of the position. Unlike D-13's colour swapping this is chosen by both players, and repeat pairings stay a collusion signal (P3-15, P5-10).
- [x] **D-21 Takebacks in rated games.** Decided 27 November 2026: allowed in every game by mutual consent, as on Lichess, with lila's preference to refuse them in rated games or altogether. Takebacks granted in rated games become a collusion signal (P2-25, P5-10).
- [x] **D-22 Chat.** Decided 27 November 2026: in-game chat between the two players at launch, as on Lichess, with preset messages, a preference to switch it off, reporting and muting (P5-14, P5-15). Messages are personal data, kept under X-05.
- [x] **D-24 Kid mode.** Decided 16 December 2026: a kid mode with chat and every other contact between players switched off, inherited from Lichess's at each sign-in; switchable on here, but off only at Lichess. Passwords were reconsidered and kept out (D-09): a password guard works only if the child does not know it, which is no better than Lichess's own, and would bring hashing, resets and email sending. Lichess requires players under 16 to use kid mode or have a parent's supervision, so its flag is the better guard (P5-16).
- [x] **D-23 Deploying the one server.** Decided 28 November 2026: hand-over. The new revision starts and passes its health check, then waits for P2-26's lock, which the old one releases once it has saved every game after SIGTERM; only then does it load the games, holding joins and moves until it has. Players wait only for the save and the load, not for a cold start. If the old process hangs, Azure stops it after the grace period and PostgreSQL releases the lock with its connection.
