# Veracand: where we stand and what is left

As of 2026-12-04, on branch `phase-5-bias-guards-job-flow` (Phase 5 items 3 and 4, not yet merged).

[ROADMAP.md](../ROADMAP.md) is the source of truth for what runs and what each phase contains. This document is the short version of one question: **what has to be closed, and what has to be built, to finish what is started.**

## Where we stand

**Phase 5 (Strategy DSL and backtesting), items 1 to 4 of 7 done.** The next item to build is Phase 5 item 5, metrics.

| Phase | State | Open |
|---|---|---|
| 0 — Foundation | done but one setting | CI as a required check |
| 1 — Walking skeleton | code-complete | first deploy, phone check |
| 2 — Accounts, watchlists | code-complete | two checks on the deployed app |
| 3 — Paper trading | items 1 to 7 of 8 | backups (item 8), two checks on the deployed app |
| 4 — Market data pipeline | code-complete | two weeks of the deployed worker, the Alpaca replay, product check |
| 5 — Strategy DSL and backtesting | items 1 to 4 of 7 | items 5 to 7, the parity test, product check |
| Side track — Review access | items 1 and 2 of 4 | items 3 and 4, browser click-through |
| 6 to 10 | not started | — |

Every phase from 1 on was started before the one before it exited. Nothing in the code blocks that; what the open exits share is that they need a deployed app or Alpaca keys.

## To close: things already built that are not finished

These need no new feature. They are grouped by what unblocks them.

### 1. The deploy (yours: the accounts are yours)

It is the largest single blocker: phases 1 to 4 and the review-access side track all wait on a real URL. [docs/deploy.md](deploy.md) has the steps.

- [ ] Create the Railway and Vercel projects and deploy. `docs/deploy.md` describes four Railway services (Postgres, Redis, the api, the api's worker) and the web on Vercel. This branch adds a fifth that it does not describe yet: the Python backtest worker. Without it the app works and a backtest stays `queued`.
- [ ] Make CI a required check on `master` (GitHub branch protection). Closes Phase 0.
- [ ] Phone check of the deployed app. Closes Phase 1.
- [ ] End-to-end auth check and product check on the deployed app. Closes Phase 2.
- [ ] Nightly Postgres backups on the host (Phase 3 item 8), then open an order's trace on the deployed app and do the product check. Closes Phase 3.
- [ ] Let the deployed worker keep symbols fresh for two weeks and do the product check. Closes Phase 4 together with the Alpaca replay below.

### 2. Alpaca keys

Everything below ran on Yahoo data or on fixtures built by hand from the documented response shapes.

- [ ] `calendar:sync` once, and compare a known holiday and a half day.
- [ ] Record the Alpaca contract fixture: `pnpm --filter @astraq/api fixtures:record --provider alpaca`, then the unit tests.
- [ ] Run the worker over one real close and read `/status` the next morning.
- [ ] Refresh, then replay one archived payload (`archive list`, `archive replay <id>`). This is Phase 4's exit criterion on Alpaca data.

### 3. Things to look at in a browser

Each was checked through the served HTML or the api, not clicked.

- [ ] The order ticket: open it, watch the preview and a refusal, place an order, cancel one; then from the palette, sized in dollars.
- [ ] The equity chart on a portfolio's Holdings tab, in a light and a dark theme.
- [ ] Fill markers on a stock you traded.
- [ ] Weekly bars on a stock page, on raw prices too.
- [ ] Keyboard reorder on a watchlist.
- [ ] `/admin/queue` with a dead-lettered job in it, and the retry button.
- [ ] `/admin/access`: the form, the copy buttons, the row actions; and a revoked account's open tab signing out within ten minutes.
- [ ] An order's trace in Jaeger (`order.submit`, service `veracand-web`).

### 4. Left open by this branch

- [ ] Run a backtest with the real worker process. The flow was run end to end here with the api server, the Python worker, and the results consumer started alone. `pnpm --filter @astraq/api worker` itself was not started, because it also refreshes market data from the provider.
- [ ] The api's integration tests (`test:integration`) were not run here: the local database holds loaded bars and those tests write to it. CI runs them against empty containers.
- [ ] `docs/deploy.md` needs the Python worker as a service.

## To implement: what is not built yet

In roadmap order. The first three finish Phase 5.

### Phase 5, item 5 — Metrics

CAGR, volatility, Sharpe, Sortino, max drawdown and its duration, win rate, exposure, turnover, each beside a buy-and-hold benchmark over the same range.

- Computed in `services/ml` from the equity curve and the trades the engine already returns.
- Added to the job's result (`BacktestResultSchema`), stored on `backtest_runs`, served by `GET /api/backtests/{id}`.
- The benchmark is a second equity curve: buy at the first open, hold to the last close, with the same costs and the same dividends.

### Phase 5, item 6 — Pages

The first time any of Phase 5 is visible in the web app.

- A strategy builder form with templates (SMA crossover, RSI threshold, breakout). One control per DSL node.
- The run list and a result page: equity curve against the benchmark, a drawdown pane, trade markers on the candle chart.
- `/strategies` and `/backtests` come back as routes.
- The api needs what a form needs and doesn't have yet: update and delete for a strategy.
- The form should say, beside a constant compared with a price, that the level is in the shares of the run's first bar ([ADR 0013](decisions/0013-bias-guards-in-the-backtest-engine.md)).

### Phase 5, item 7 — Paper-trade a strategy

A daily job evaluates saved strategies after the close and places paper orders through the Phase 3 order path. It is the third reader of the strategy document, after the api and the backtester.

### Phase 5 exit criteria still open

- [ ] **Parity test:** backtest fills equal the fills from replaying the same signals through the paper-trading engine. Both sides pass the fill model's fixtures; nothing compares a whole run yet. It becomes straightforward once item 7 exists, and could be written before it against `settlement.ts` directly.
- [ ] The golden-file test repeated on stored bars. Done by hand on this branch (the same request twice gave identical rows); not automated.
- [ ] Product check: a strategy you care about running on a paper portfolio for two weeks. Needs item 7 and the deploy.

### Side track — Review access, items 3 and 4

Independent of Phase 5, and only useful once the app is deployed.

- **Item 3, activity recording:** the `activity_events` table, a page-view reporter in the app layout, an interceptor in the api that records successful writes for review accounts only, and deletion 90 days after access ends.
- **Item 4, the activity page** `/admin/access/[id]`: first sign-in, last seen, visits and devices, a checklist of the app's areas, and the timeline.

### After Phase 5

The goals are the roadmap's own; the notes are what earlier phases have already pushed into each.

| Phase | Goal | Carried into it |
|---|---|---|
| 6 — Analysis dashboard and research journal | Make Veracand the tab you open every morning | A keyboard way to inspect a bar on the chart; the row-to-header morph from Phase 2 |
| 7 — Account hardening | Make accounts safe enough to invite someone else | Roles (an admin is an email in `ADMIN_EMAILS` today); password reset by email; ADR 0014 |
| 8 — Forecasting and signals | Add research depth without faking predictive power | Survivorship across a universe ([docs/forecasting-plan.md](forecasting-plan.md)) |
| 9 — Realtime and alerts | Make Veracand feel alive without making it fragile | A retention policy, with the 1-minute bars |
| 10 — Operate | Run Veracand like a small production system | A trace backend for the deployed app; the NestJS Observe evaluation |

## Suggested order

1. **Deploy.** It closes more than any feature would, and every product check needs it.
2. **Phase 5 items 5 and 6** (metrics, then pages). Until item 6 a backtest can only be run with `curl`.
3. **The Alpaca checks**, whenever keys are at hand: an afternoon, and Phase 4 exits.
4. **Phase 5 item 7 and the parity test**, then the two-week product check.
5. **Review access items 3 and 4**, before the first company is sent a link.
