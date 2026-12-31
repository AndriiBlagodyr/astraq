# ADR 0016: Paper trading a strategy

- Status: Accepted
- Date: 2026-12-30

## Context

ROADMAP Phase 5 item 7: a daily job evaluates saved strategies after the close and places paper orders through the Phase 3 order path. Two things already exist and must not be written a second time: the one strategy engine (Python, ADR 0012 and 0013) and the one place an order is made and filled (the api's `OrdersService` and ledger, ADR 0009). The Python service may not write domain tables.

A backtest is only useful as a forecast of the paper run if the two follow the same rules, so the phase's exit criteria ask for a parity test.

## Decision

1. **Python decides, the api orders.** After the refreshes that follow a close, the market data worker runs a `paper-session` job. For each active run it settles the portfolio and enqueues a BullMQ flow of two jobs, like a backtest's: the child `strategy-signal` goes to the Python worker, which answers "buy", "sell", or nothing with the rule that asked; the parent `paper-decide` turns the answer into an order in the api's worker. Signals have their own queue, so a long backtest can't hold them past the next open.
2. **A run is a strategy, a symbol, and a portfolio.** It keeps a copy of the strategy's document, as a backtest does; the pages say when the strategy was edited since. One active run per symbol and portfolio, enforced by a partial unique index. A strategy that is trading can't be deleted.
3. **The first decision is at the first close after the start.** Bars from the four years before it warm the indicators up. Prices are adjusted forwards from the day the run started (ADR 0013), so a rule's price levels are in that day's shares.
4. **The position is the run's own orders,** converted for splits and capped by what the portfolio holds. Shares bought by hand are never sold by a strategy.
5. **One decision per run and session,** stored with what became of it: `hold`, `ordered`, `refused` (the order path said no, with its reason), `missed`, or `failed`. The order's idempotency key is made of the run and the session, so a retry after a crash finds the order it placed.
6. **An answer that arrives after the next open is `missed`,** and no order is placed. A market order placed then would fill at the latest close, a price a backtest never gets.
7. **Stopping leaves the shares and any waiting order to the owner.** Selling is a trade, and stopping a strategy isn't asking for one.
8. **Parity is tested through a shared fixture.** `services/ml/tests/test_parity.py` runs backtests and writes `packages/shared/fixtures/parity.json` with their signals, orders, fills, and equity; `apps/api/src/trading/parity.spec.ts` replays the signals through the paper settlement and compares every one to the cent, with splits, dividends, a cancelled order, and rejections among the cases.

## Where a paper run still differs from a backtest

- **Orders are checked when placed.** Sizing at 100% of equity with a commission is refused on paper, while the backtest checks only at the fill and may get a lower open. A portfolio's order limits, its other holdings, and its open orders count too.
- **A missed or refused crossing isn't asked for again.** A `cross` rule is true for one session. A stop-loss is asked for again at the next close, as it still holds.
- **Sessions the worker slept through get no decision.** Only the last closed one is caught up.
- **Averages with a long memory (EMA, RSI) start in a different place,** so their values can differ slightly from those of a backtest that starts elsewhere.

## Consequences

- Paper trading needs three processes: the api's worker with a market data provider, the Python worker, and Redis. With the Python worker down, decisions wait in the queue and those answered after the next open are recorded as missed.
- A change to a rule of settlement, sizing, or fills in one language breaks the parity spec in the other. Rewrite the fixture with `UPDATE_GOLDEN=1 uv run pytest tests/test_parity.py`.
- Running one strategy over a list of symbols means one run per symbol; ranking across a universe stays out of scope, as it does for the DSL.
