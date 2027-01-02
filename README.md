# Veracand

Veracand is a learning-focused algorithmic trading and market analysis platform.

The project has two goals:

1. Grow fullstack depth across Next.js, Node.js, Python, Postgres, MongoDB, Redis, and infrastructure.
2. Become a genuinely useful personal app for watchlists, charting, paper trading, strategy testing, and later forecasting.

## Current status

- `apps/web` is the most developed app today and contains the current UI.
- `apps/api` is a NestJS service with structured logging, validated environment configuration, and health endpoints. Requests and responses are validated with Zod schemas from `packages/shared`, and its OpenAPI spec is committed in `apps/api/openapi.json`.
- `packages/sdk` is the typed API client generated from that spec. The web app's `/status` page calls the API through it.
- `packages/ui` contains the Tailwind-based semantic design system and Storybook catalog.
- `services/ml` is a FastAPI service managed with `uv` (Python 3.12, lockfile in `uv.lock`).
- The product plan and phased execution live in [ROADMAP.md](./ROADMAP.md).

## Repository structure

```text
astraq/
├── apps/
│   ├── web/         Next.js 16 frontend
│   └── api/         NestJS backend
├── services/
│   └── ml/          Python FastAPI service (uv)
├── packages/
│   ├── ui/          Shared tokens, accessible components, and Storybook
│   ├── shared/      Zod schemas shared by the apps (the contract's source)
│   └── sdk/         Typed API client generated from the OpenAPI spec
└── infra/
    └── docker/      Local Postgres + TimescaleDB, Redis, MongoDB, and Jaeger (compose)
```

## Key documents

- [ROADMAP.md](./ROADMAP.md): product and engineering plan
- [AGENTS.md](./AGENTS.md): repository-wide architectural guardrails
- [apps/web/AGENTS.md](./apps/web/AGENTS.md): frontend conventions
- [apps/api/AGENTS.md](./apps/api/AGENTS.md): backend conventions
- [packages/shared/AGENTS.md](./packages/shared/AGENTS.md) and [packages/sdk/AGENTS.md](./packages/sdk/AGENTS.md): the API contract
- [services/ml/AGENTS.md](./services/ml/AGENTS.md): ML service conventions
- [docs/deploy.md](./docs/deploy.md): deploying web to Vercel and the api and TimescaleDB to Railway ([ADR 0005](./docs/decisions/0005-hosting-topology-and-timescale-availability.md))

## Running locally

Node workspaces use **pnpm**. The ML service uses **uv**, not Poetry or a manual `pip` + venv workflow.

If `pnpm` is not available yet, enable the Corepack shim once:

```bash
corepack enable
```

If `uv` is not available yet:

```bash
brew install uv                 # macOS
winget install astral-sh.uv     # Windows
```

### Root

```bash
pnpm install
pnpm infra:up
pnpm dev
```

`pnpm dev` starts web (`:3000`), api (`:4000`), and ml (`:8000`), and rebuilds `packages/ui` on change. It needs `uv` on `PATH` for the ML service. How Python fits into the pnpm + Turborepo setup is in [ADR 0003](./docs/decisions/0003-pnpm-turborepo-and-python-in-the-monorepo.md).

### Share a local session (ngrok)

Tunnel only the Next.js app. The API and ML service stay on localhost; the web server calls them as the BFF.

1. Install ngrok (`brew install ngrok`) and add your token once:

```bash
ngrok config add-authtoken <your-token>
```

2. With `pnpm dev` already running:

```bash
pnpm share
```

The public HTTPS URL is printed in the ngrok terminal (and at `http://127.0.0.1:4040`). Do not commit tokens. This is for personal demos, not production.

Storybook is a second process (`pnpm dev:storybook` on `:6006`). Tunnel it with `pnpm share:storybook`. Free ngrok is one hostname, so with Storybook already shared, `pnpm share` opens a second URL for the app (Cloudflare quick tunnel, or localtunnel if that is unavailable).

### Local infra

`pnpm infra:up` starts Postgres 16 + TimescaleDB (`localhost:5432`), Redis 7 (`localhost:6379`), and MongoDB 7 (`localhost:27017`, with Mongo Express on <http://localhost:8081> to browse it) from `infra/docker/compose.yml`, and waits until they are healthy. It needs Docker running. The local database and user are both `veracand` (password `veracand`). To change a port or the credentials, copy `infra/docker/.env.example` to `infra/docker/.env`.

The api applies pending Prisma migrations (`prisma migrate deploy`) every time `pnpm dev` starts it. If the database is down it logs the error and starts anyway, and `/health/ready` reports 503. After editing `apps/api/prisma/schema.prisma`, run `pnpm db:migrate` to create and apply a new migration. `pnpm install` generates the Prisma Client into `apps/api/src/generated/`, which is gitignored; after editing the schema, `pnpm --filter @astraq/api db:generate` refreshes it.

If something else already listens on `5432` (a native Postgres install, for example), `infra:up` fails with "ports are not available". Set `POSTGRES_PORT=5433` in `infra/docker/.env`, and point the api at it with `DATABASE_URL=postgres://veracand:veracand@localhost:5433/veracand`.

`pnpm infra:down` stops the containers and keeps the data. To wipe it too, run `docker compose -f infra/docker/compose.yml down -v`.

### Environment variables

Every service validates its env at boot and exits with a readable error on a bad value. Outside production every variable has a default that matches `pnpm infra:up`, so local dev needs no `.env`. In production (`NODE_ENV=production` for api, `ENVIRONMENT=production` for ml) the infra URLs have no defaults and must be set. The api's `REDIS_URL` is the exception until a module uses Redis (Phase 3).

| Service | Variable | Local default |
|---|---|---|
| api | `PORT` | `4000` |
| api | `LOG_LEVEL` | `info` |
| api, ml | `DATABASE_URL` | `postgres://veracand:veracand@localhost:5432/veracand` |
| api, ml | `REDIS_URL` | `redis://localhost:6379` |
| api | `MONGODB_URL` | `mongodb://localhost:27017/veracand` in development; unset anywhere else, which turns the raw payload archive off |
| api | `RAW_ARCHIVE_DAYS` | `90`: how long an archived provider answer is kept |
| api | `INVITE_EMAILS` | none: comma-separated emails that may register. Empty means nobody can, and the form answers "Registration is currently invite-only" |
| api | `ADMIN_EMAILS` | none: comma-separated emails of the users who may open `/admin/queue` and `/admin/access` |
| api | `CORS_ORIGINS` | `http://localhost:3000` (comma-separated origins, no paths) |
| ml | `LOG_LEVEL` | `info` |
| web | `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` |
| web | `API_URL` | `http://localhost:4000` |
| web | `ML_URL` | `http://localhost:8000`; no default in production, where unset means the ML service isn't part of the deploy and `/status` lists it as not deployed |
| api, web | `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318` in development (the Jaeger that `pnpm infra:up` starts); unset anywhere else, which turns tracing off |

The api reads `apps/api/.env.local` (gitignored) when it starts under `pnpm dev`, so that is the place for the two lists above. To register the first account locally:

```bash
# apps/api/.env.local
INVITE_EMAILS=you@example.com
ADMIN_EMAILS=you@example.com
```

A variable set in the shell reaches the services only if `turbo.json` names it under `passThroughEnv`.

### Review accounts

An admin can give a company a sign-in at `/admin/access`: an email, a generated password shown once, a company name, and an end date. The account stops working at the end date or when it is revoked, and both end its sessions. Unless the account is marked as shared by several people, its first sign-in must set a new password before anything else. `INVITE_EMAILS` plays no part: it only decides who may register themselves.

### Traces

`pnpm infra:up` also starts Jaeger. With `pnpm dev` running, the web and the api send their spans to it, and <http://localhost:16686> shows them: pick the service `veracand-web`, find a trace, and it runs from the page or server action through the api's handler to each SQL statement. Placing an order adds two named spans, `order.submit` (web) and `order.place` (api). The api's request span carries `http.request.id`, the id in its log lines.

### Web

```bash
cd apps/web
pnpm install
pnpm dev
```

### Design system

```bash
pnpm dev:storybook
```

Storybook runs on `http://localhost:6006`.

### API

```bash
cd apps/api
pnpm install
pnpm dev
```

Swagger UI runs at `http://localhost:4000/api/docs` outside production.

Market data jobs run in a second process. It needs `pnpm infra:up` and a provider: Alpaca keys in `apps/api/.env.local`, or `MARKET_DATA_PROVIDER=yahoo` there for a keyless local database (`apps/api/.env.example`).

```bash
pnpm --filter @astraq/api worker                        # works the queue until stopped
pnpm --filter @astraq/api jobs backfill --tickers NVDA  # one symbol's history
pnpm --filter @astraq/api jobs eod-refresh              # the bars of every symbol that has any
pnpm --filter @astraq/api jobs actions-refresh          # their splits and dividends
pnpm --filter @astraq/api jobs quality-check            # check the stored bars; /status shows the result
pnpm --filter @astraq/api jobs status                   # also: schedule, dead, retry-dead
```

While the worker runs, nothing else is needed: half an hour after each close of the exchange it refreshes every symbol that has bars and checks them. A worker started after a missed close catches up by itself.

Two more jobs run inside Postgres, on TimescaleDB's scheduler: one compresses the daily bars older than 90 days, one keeps the weekly bars (`candles_weekly`) current. To see how they are doing:

```sql
SELECT j.proc_name, s.last_run_status, s.last_successful_finish, s.next_start, s.total_failures
FROM timescaledb_information.jobs j
JOIN timescaledb_information.job_stats s USING (job_id)
WHERE j.proc_name IN ('policy_compression', 'policy_refresh_continuous_aggregate');
```

Every answer a provider gives to ingestion is archived in MongoDB for 90 days (`raw_payloads`, [ADR 0011](docs/decisions/0011-mongodb-vs-jsonb-for-the-raw-payload-archive.md)), and can be run through its adapter again to see whether it still produces what is stored. If MongoDB is down, ingestion carries on and logs a warning.

```bash
pnpm --filter @astraq/api archive list --ticker AAPL    # the newest captures: one per provider call
pnpm --filter @astraq/api archive replay <capture id>   # re-read it and compare with the stored bars and actions
```

The queue is also at `/admin/queue` in the web app (running, retrying, scheduled, and given-up-on jobs, with a button to put the last ones back) for the users named in the api's `ADMIN_EMAILS`. Set it in `apps/api/.env.local`, to the email you registered with.

Backtests need a third process, the Python worker, beside the api and the api's worker (which stores the results):

```bash
pnpm worker:ml     # works the backtest-runs queue until stopped (needs uv, Redis, Postgres)
```

Then build a strategy at `/strategies` in the web app and run it from its page; the result opens at `/backtests/<id>`. The same through the api, with an access token from `POST /api/auth/login`:

```bash
curl -X POST localhost:4000/api/strategies -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "SMA 20/50", "definition": { ... }}'   # a strategy document: packages/shared/fixtures/strategies.json has valid ones
curl -X POST localhost:4000/api/backtests -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"strategyId": "<id>", "ticker": "AAPL", "from": "2019-01-02", "to": "2024-12-31", "startingCash": "10000"}'
curl localhost:4000/api/backtests/<run id> -H "Authorization: Bearer $TOKEN"   # queued, then completed or failed
```

A completed run has its `metrics` (CAGR, Sharpe, drawdown, and the rest) for the strategy and for buy-and-hold over the same bars, and both equity curves.

To let a strategy trade a paper portfolio, start it from its page ("Trade it on paper"). It decides after each close, with both workers running and a market data provider set ([ADR 0016](docs/decisions/0016-paper-trading-a-strategy.md)).

A run stays `queued` while either worker is down and finishes when both are back. How the engine keeps a backtest honest is in [ADR 0013](docs/decisions/0013-bias-guards-in-the-backtest-engine.md).

The latest closes and the symbol search are cached in Redis under `cache:*`. Rows written around the api (psql, a seed script) don't invalidate it; `redis-cli --scan --pattern 'cache:*' | xargs redis-cli del` empties it.

#### Changing an endpoint

The contract runs from a Zod schema in `packages/shared`, to the Nest DTO and handler (`@ZodResponse`), to `apps/api/openapi.json`, to the generated `packages/sdk/src/schema.ts`. After changing any of the first two, run at the root:

```bash
pnpm contract
```

and commit both regenerated files. CI runs the same command and fails if they differ. See [ADR 0004](./docs/decisions/0004-nestjs-openapi-generated-sdk-contract.md).

### ML service

Python 3.12 is pinned in `services/ml/.python-version`. From the repo root or `services/ml`:

```bash
cd services/ml
uv sync --group dev
uv run uvicorn app.main:app --reload --port 8000
```

`pnpm dev` at the root runs the same command.

#### Changing a shape Python reads

The strategy DSL is defined once, in Zod (`packages/shared/src/strategies.ts`), and Python's models are generated from it ([ADR 0012](./docs/decisions/0012-strategy-dsl-shape-and-versioning.md)). After changing it, run at the root:

```bash
pnpm contract      # also writes packages/shared/json-schema/*.json
pnpm contract:ml   # regenerates services/ml/app/contracts/ from that (needs uv)
```

and commit what they rewrote. CI runs both and fails on a diff. Add a case to `packages/shared/fixtures/strategies.json` for a new rule: both languages run that file.

The backtest engine lives in `services/ml/app/backtest/`. Its golden-file tests compare whole runs byte for byte; after a change that is meant to move the numbers, rewrite the file with `UPDATE_GOLDEN=1 uv run pytest` (PowerShell: `$env:UPDATE_GOLDEN=1; uv run pytest`) and read its diff.

## Testing

Recommended libraries:

- Web unit tests: Vitest + Testing Library
- API unit tests: Vitest
- Web E2E tests: Playwright
- ML service tests: pytest + FastAPI TestClient

Common commands:

```bash
pnpm test:unit:web
pnpm test:unit:api
pnpm test:e2e:web
pnpm test:unit:ml
```

Integration tests need `pnpm infra:up` and `pnpm db:deploy` first:

```bash
pnpm --filter @astraq/api test:integration
pnpm test:integration:ml   # the backtester on bars stored in Postgres
```

`pnpm test:unit:ml` runs `uv run --directory services/ml pytest`.

## Near-term priorities

- Phase 0: make CI required on `master` (everything else is done)
- Phase 1: walking skeleton — adjusted daily candles from provider to a deployed chart through the generated SDK (the contract pipeline — shared schemas, OpenAPI, SDK — is in place)
- see [ROADMAP.md](./ROADMAP.md) for the full phased plan
