# Off Book

An open-source chess app in which every game starts from a pre-played position, and ratings are adjusted for the Stockfish evaluation of that position.

## Layout

| Path | What it is |
| --- | --- |
| `packages/rules` | Shared chess rules (chess.js), used identically by client and server |
| `packages/protocol` | The game WebSocket's message types, shared by client and server |
| `apps/server` | Live server: one Node.js process |
| `apps/client` | Progressive web app |
| `infra/` | Azure staging environment as Bicep, deployed by `.github/workflows/deploy-staging.yml` |
| `pipeline/` | Offline Python pipeline that builds the position pool and rating calibration |
| `tools/licence-check` | CI's licence check: every package against an allowlist, every direct dependency against `THIRD_PARTY_LICENCES.md` |

The design is in `Off Book — Software Architecture.md` and the work plan in `Off Book — Build Backlog.md`.

## Setting up

You need Git, Docker with Compose, Node.js 24, pnpm and uv. Install them for your system, then follow "Then, on every system" below. Python needs no separate install: uv fetches 3.13 itself.

**Windows** (PowerShell; Windows 11 or a recent Windows 10, with `winget`)

```powershell
winget install -e --id Git.Git               # Git Bash is needed for `pnpm db:check`
winget install -e --id Docker.DockerDesktop  # use the WSL 2 backend; `wsl --install` first if WSL is absent
winget install Schniz.fnm                    # Node version manager
winget install --id=astral-sh.uv -e
```

Then make fnm switch Node by itself. Windows PowerShell refuses to load a profile under its default execution policy, so allow local scripts first, then create your profile if it does not exist, add fnm's setup line to it, and open a new PowerShell window. Without that line, `fnm use` fails with "We can't find the necessary environment variables".

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
if (-not (Test-Path $profile)) { New-Item $profile -Force }
Add-Content $profile 'fnm env --use-on-cd | Out-String | Invoke-Expression'
```

pnpm needs Node, so on Windows it is installed in the steps below, once fnm has provided Node.

**macOS**

```sh
brew install fnm uv
brew install --cask docker                   # Docker Desktop
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

**Linux**

```sh
curl -fsSL https://fnm.vercel.app/install | bash
curl -LsSf https://astral.sh/uv/install.sh | sh
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

Install Docker Engine with the Compose plugin from Docker's documentation for your distribution.

On macOS and Linux, add `eval "$(fnm env --use-on-cd)"` to `~/.zshrc` or `~/.bashrc`, then open a new terminal.

**Then, on every system**

```sh
git clone https://github.com/cillianrichards/off-book.git
cd off-book
fnm install          # reads the version from .nvmrc
fnm use
npm install -g pnpm  # Windows only; macOS and Linux installed pnpm above
pnpm install
```

`package.json` pins the pnpm version, and pnpm fetches that version itself, so any recent pnpm will do to start. `engineStrict` makes `pnpm install` stop with `ERR_PNPM_UNSUPPORTED_ENGINE` if Node is not 24 or later: run `fnm use` and try again. The checks are under "Development" below and need nothing more, except the database ones, which need Docker running.

## Development

TypeScript workspace: Node.js 24 and pnpm (version pinned in `package.json`).

```sh
pnpm install
pnpm lint            # oxlint, with type-aware rules
pnpm check-format    # oxfmt; `pnpm format` rewrites
pnpm typecheck
pnpm test            # Node's built-in test runner
```

The analysis board's engine is not in git. `pnpm engine` copies Lichess's Stockfish builds into `apps/client/public/engine/` and downloads the two networks they use (1 MB and 98.5 MB), checking each against the hash in its name; run it once after installing. Without it the rest of the app works, but the analysis board cannot start its engine. The image's build runs it too.

Pipeline: Python 3.13 and uv.

```sh
cd pipeline
uv sync
uv run ruff check
uv run ruff format --check
uv run mypy
uv run pytest
```

The pool is analysed with Stockfish 19 (P1-01). Any build of it will do, downloaded or compiled yourself: the pipeline checks the engine's bench signature, not the file, and refuses to run on anything else. Check a build by hand with `uv run python -m off_book_pipeline.engine PATH_TO_STOCKFISH`. Set `OFF_BOOK_STOCKFISH` to the same path and `pytest` runs its engine test against the real build as well as a fake; CI builds Stockfish 19 from source for this.

Find candidate positions (P1-02) with `uv run python -m off_book_pipeline.collect OUTPUT PGN [PGN ...]`, from PGN files that are plain, gzip, bzip2, xz or zip. Only games in which both players are rated 2200 or more count (`--min-rating 0` counts every game). This reader is for collections that can be downloaded; the masters candidates come from Lichess's API instead (P1-10). It writes one candidate per line (FEN, earliest ply, games and share of games, tab-separated) and a report beside it saying how many positions each threshold removed. It reads about 800 games a second, so about an hour for 2.5 million games, and meanwhile keeps a cache of about 12 bytes per position counted (about 2 GB for 2.5 million games) in the system's temporary directory unless `--work-dir` says otherwise. The output is generated data, so keep it out of git.

The masters candidates come from Lichess's masters database (P1-10), in two steps. The crawl, run once, is the pipeline's only network code: create a Lichess personal API token (free, no scopes needed, at lichess.org/account/oauth/token), put it in `LICHESS_TOKEN`, and from `pipeline/` run `uv run python -m off_book_pipeline.masters_crawl data/masters.jsonl --crawl-threshold PERCENT`. It looks up one position at a time, waits whenever Lichess asks, and appends each answer's counts to the store, never names or game ids, so stopping it loses nothing: run it again to carry on, or again with a lower threshold to extend it. `--max-lookups` and `--max-minutes` stop it early. Lichess sets the pace: it allows about 26 lookups, then asks for a minute's pause, so the crawl manages about 0.4 lookups a second, or roughly 1,500 an hour, and says each time it waits. To see the cost first, crawl at 1%, then 0.5%, 0.2% and 0.1%: each run reuses the last and reports its lookups and time. Then crawl at 0.05% for the full crawl; that matches the rarity threshold, so it takes no more data than the rule needs. A stricter threshold later means crawling the same store again at that threshold, which adds only what is new. Each run records its threshold and the code's commit in the store; tag the commit that runs the full crawl.

`pipeline/data/` is outside git. The store, candidates and analysis results are kept in the private `cillianrichards/off-book-data` repository; copy any new version there, because losing the store means crawling again. From it, `uv run python -m off_book_pipeline.masters data/masters.jsonl OUTPUT [--rare-below PERCENT]` writes the candidates file offline, for any threshold at or above the crawl's, as often as you like.

Analyse the candidates (P1-03) with `uv run python -m off_book_pipeline.analyse CANDIDATES OUTPUT --engine PATH_TO_STOCKFISH` (or set `OFF_BOOK_STOCKFISH`). It checks the engine first, runs one Stockfish per CPU core unless `--workers` says otherwise, and appends each result to OUTPUT as JSON Lines. If it stops for any reason, run the same command again to carry on. At the default 100,000 and 10,000 nodes it takes about a quarter of a second per position per core. `--nodes` and `--shallow-nodes` change the search, but only for a new OUTPUT.

Filter the finished analysis (P1-06) with `uv run python -m off_book_pipeline.filters CANDIDATES ANALYSIS OUTPUT`. It drops positions beyond the eval ceiling (an absolute eval above 300 centipawns, or any mate) and unstable ones (an eval that moves more than 100 centipawns between the shallow and deep searches); `--eval-ceiling-cp` and `--max-swing-cp` change the thresholds. It refuses an analysis that has not finished or was run on another candidates file. OUTPUT holds the positions kept, with the analysis run and filter settings in its first line, and `OUTPUT.report.json` says how many each filter removed.

Count the filtered positions per band (P1-07) with `uv run python -m off_book_pipeline.coverage FILTERED`: Balanced (under 0.75 of a pawn) and Better and Worse (0.75 up to the ceiling), each split by which colour is better. It also runs the Phase 1 exit test (P1-09): every band must hold at least 600 positions (D-06; `--minimum` changes it), and the command exits with status 1 if any band falls short. It prints the counts and results and writes them to `FILTERED.coverage.json`.

Publish a pool (P3-04) with `uv run python -m off_book_pipeline.publish VERSION CANDIDATES FILTERED DIRECTORY`, where CANDIDATES has its report beside it. It writes `pool-vN.jsonl` and `pool-vN.manifest.json`, and never overwrites them. Attach both to a GitHub release tagged `pool-vN`, which is the pool's record: never replace it. Load a published pool into the database named by `DATABASE_URL` with `pnpm db:load-pool VERSION`, or add `--from DIRECTORY` to read the two files from disk. It checks the checksum, writes the version and its positions in one transaction, and leaves a version already there alone.

Local database: Docker with Compose. PostgreSQL 18 runs in a container, bound to localhost, and dbmate applies the migrations in `db/migrations`.

```sh
cp .env.example .env     # DATABASE_URL for the local database
pnpm db:up               # start it and apply every migration
pnpm db:check            # migrations applied, tables present, versions immutable (needs bash: Git Bash on Windows)
pnpm db:reset            # wipe it and start again, empty and migrated
pnpm db:seed             # add the test users Alice, Bob, Carol and Dave, and load pool v1 from its release (needs DATABASE_URL; safe to rerun)
docker compose down      # stop it, keeping its data
```

The live server saves games in this database. Start it with `pnpm --filter @off-book/server start` once `DATABASE_URL` is set (the same as in `.env`; Node does not read `.env` itself); it reloads any game left in play, and Ctrl+C stops it cleanly, saving every game first.

Players sign in with Lichess (P2-02). Lichess needs no registration: Off Book names itself by its own address, and Lichess sends players back to `OFF_BOOK_PUBLIC_URL` (the address you open, so `http://localhost:5173` with Vite; deployed, the server works it out). To play both sides on your own, set `OFF_BOOK_DEV_SIGN_IN=1` as well: the home page then offers a sign-in as any test user, with no Lichess involved. The server honours it only when the public address is `localhost`. Sign in as one test user in a normal window and another in a private one, make a challenge link from the home page as the first, and open it as the second. With the development sign-in on, the challenge form also has a **Random position** button, which fills in one of the development seed's starting positions (P2-20): 26 positions from rare opening lines in `db/seed/lines.json`, scored as the pool scores them, in `db/seed/positions.json`. To change them, edit the lines and run `pnpm --filter @off-book/client fixture` (after `pnpm engine`).

The client is a progressive web app built with Vite (P2-14). `pnpm --filter @off-book/client dev` serves it at http://localhost:5173 and passes `/api`, `/auth` and the game WebSocket through to the server on port 8080 (set `OFF_BOOK_SERVER` to point elsewhere); `pnpm --filter @off-book/client build` writes the bundle to `apps/client/dist`, and `preview` serves that. Its tests build the bundle and render the pages, so `pnpm test` covers it with nothing more to install.

The server's PostgreSQL tests (the game store, and restarting the server process mid-game, P2-08 and P2-12) run against this database, touching only rows they create; `pnpm test` skips them unless the variable is set:

```sh
OFF_BOOK_TEST_DATABASE_URL=postgres://off_book:off_book@127.0.0.1:5432/off_book pnpm --filter @off-book/server test:postgres
```

The schema changes only through migrations. Add one with `docker compose run --rm migrate new <name>`; it lands in `db/migrations`. Migrations are forward-only: never edit or roll back one that has been pushed; fix a mistake with a new migration.

Every local database is disposable: published pools and calibrations are files loaded into it, never kept only there.

Licences, from the repository root once both of the above are installed:

```sh
pnpm check-licences
```

CI (`.github/workflows/ci.yml`) runs all of these on every push to `main`.

## Deploying to staging

Staging is the only Azure environment until launch (P2-01); production comes from the same template later (X-11). `infra/main.bicep` defines it: Azure Container Apps on the Consumption plan, one app capped at one replica because live games are held in its memory (D-01), a job that runs the migrations, one that loads pools, PostgreSQL 18 on the cheapest Burstable tier, Key Vault for the database URL, and a monthly budget alert. `.github/workflows/deploy-staging.yml` deploys every commit that passes CI on `main`. Until the set-up below is done it skips itself, so `main` stays green.

The images are built with `docker build .` (the app) and `docker build -f db/Dockerfile .` (the migrations). CI builds both on every push and runs them against the compose database.

One-off set-up, once there is a subscription. Replace each value in angle brackets:

1. Create the resource group, in UK South for players in Britain: `az group create --name rg-offbook-staging --location uksouth`. A new subscription must also register the services the template uses, which the deploy cannot do with rights over the resource group alone: `for ns in Microsoft.App Microsoft.DBforPostgreSQL Microsoft.KeyVault Microsoft.OperationalInsights Microsoft.ManagedIdentity Microsoft.Consumption; do az provider register --namespace $ns; done`. In Git Bash on Windows, run `export MSYS_NO_PATHCONV=1` first, or Git Bash rewrites the `/subscriptions/…` paths these commands take.
2. Let GitHub sign in without a stored secret. Create an app registration and its service principal (`az ad app create --display-name off-book-github`, then `az ad sp create --id <appId>`). Add a federated credential to it with issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`, and the subject GitHub presents. GitHub now names the owner and repository with their numeric ids, `repo:cillianrichards@134929985/off-book@1433371741:environment:staging`; the plain `repo:cillianrichards/off-book:environment:staging` is refused (`AADSTS700213`). The first failed sign-in prints the exact subject to use.
3. Give it the resource group and nothing more: `Contributor`, plus `Role Based Access Control Administrator` so the template can let the app read Key Vault. Assign both with `az role assignment create --assignee <appId> --role <role> --scope <resource group id>`.
4. In GitHub, create an environment named `staging`. Give it the variables `AZURE_CLIENT_ID` (the app id), `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` and `AZURE_RESOURCE_GROUP` (`rg-offbook-staging`), and the secret `POSTGRES_ADMIN_PASSWORD` (generate one with `openssl rand -base64 32`).
5. `infra/staging.bicepparam` sets the monthly budget (£10) and who its alerts go to; change them there.
6. Run the workflow from the Actions tab. GitHub's container registry makes new packages private, so the first run fails when Azure pulls the migration image. Make the `off-book` and `off-book-migrate` packages public in their settings, then run it again. Alternatively, keep them private and set `REGISTRY_SERVER` (`ghcr.io`) and `REGISTRY_USERNAME` as variables and `REGISTRY_PASSWORD` (a token with `read:packages`) as a secret on the environment.

**Pools on staging.** The staging database is reachable only from within Azure, so a published pool is loaded there by a job: run "Load a pool on staging" from the Actions tab with the version number, after a deploy has succeeded. It is safe to repeat: a version already loaded is left alone.

What staging costs: the app scales to none when idle and fits the Container Apps free grant, so most of the bill is PostgreSQL B1ms and its storage. A new Azure account's free offer covers B1ms for its first year. Stopping the server when it is not needed (`az postgres flexible-server stop`) saves the compute for up to seven days at a time, after which Azure restarts it.

## Licence

Copyright © 2026 the Off Book authors.

Off Book is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See `LICENSE`.

Third-party components and their licences are listed in `THIRD_PARTY_LICENCES.md`.
