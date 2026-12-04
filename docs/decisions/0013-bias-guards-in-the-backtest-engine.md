# ADR 0013: Bias guards in the backtest engine

- Status: Accepted
- Date: 2026-12-04

## Context

A backtest is only worth reading if it could have been traded. The ways it usually couldn't have are well known, and each makes the result look better than the strategy is:

- **Look-ahead:** a decision uses a price that wasn't known yet. Filling at the close that produced the signal is the classic case.
- **Adjusted prices used as if they had traded:** an adjusted series is the right input for an indicator and the wrong one for a fill. Nobody bought NVDA at 12 in 2020.
- **Adjustment that knows the future:** the usual adjusted series is rebuilt from the newest bar backwards, so the value it gives an old bar depends on splits and dividends that came later.
- **Survivorship:** testing only on symbols that still trade today removes every company that failed.

ROADMAP Phase 5 item 3 asks for these to be closed "by construction": the engine should be built so that the mistake can't be written, instead of being checked for afterwards.

Two were already closed by how the engine is built (ADR 0008, ADR 0012, Phase 5 item 2): an order decided on one bar first meets the next bar's session, and indicators are state machines fed one bar at a time. What was open: the engine read one price series for everything and knew nothing of splits or dividends, so a split inside a run looked like a crash to it.

Paper trading already answers the second half. It keeps raw bars, applies a split to the lots held, and books a dividend as a receivable on the ex-date and as cash on the pay date (ADR 0009, `apps/api/src/trading/settlement.ts`). AGENTS.md requires backtesting and paper trading to share one fill model, and a backtest that booked a dividend differently from paper would break the parity the fill model was shared for.

### Options considered for the strategy's price series

| Option | Verdict |
|---|---|
| **Forward adjustment: anchored at the run's first bar, each action multiplying the bars from its ex-date on** | **Chosen.** A bar's adjusted value depends on nothing after its own date. |
| Back adjustment, anchored at the newest bar (what `GET /api/symbols/{ticker}/candles` serves) | The series a chart should show, and a leak here: the 2019 close is divided by a split from 2024. A rule that compares two series is unaffected (the factor cancels); a rule with a price level in it (`close > 50`, an ATR against a constant) decides differently depending on what happens later. |
| Back adjustment recomputed at every bar, "as of" that bar | Correct and point-in-time, and it rewrites history on every ex-date: an indicator that has already consumed 200 bars would have to be fed them again, rescaled. It ends the one-bar-at-a-time rule that keeps indicators from indexing ahead. |
| Raw prices for everything, with the engine patching indicators at each action | Every indicator would need to know how to rescale its own state for a split. Five indicators today, and each new one a new way to get it wrong. |
| Adjusted prices for everything, fills included | Simple, common, and wrong where it matters: share counts, commissions per share, and "can the cash cover it" are all off, and the trades can't be compared with paper ones. |

## Decision

### 1. Two series, kept apart

The engine reads raw bars and the symbol's corporate actions. From them it makes a second, adjusted bar for each session (`services/ml/app/backtest/adjustment.py`):

- **The strategy reads only adjusted bars.** Conditions, indicators, and the stop and target see nothing else.
- **Everything that touches money reads only raw bars.** An order is sized at the raw close, fills at the next raw open by the shared fill model, and the position is marked at the raw close.

The two never meet in one comparison. A `BarEvent` carries both and each part takes its own; a `SignalEvent` names no price at all, so the portfolio can't size an order at an adjusted one by accident.

The stop-loss and take-profit compare the adjusted close with the entry fill expressed in adjusted prices (the fill's raw price times the factor of its day). So they measure the return including dividends, and a 10:1 split is not a 90% loss. With no corporate actions the factor is 1 and this is exactly ADR 0012's rule.

### 2. Forward adjustment

The first bar of a run is as printed. Each action multiplies every later bar:

- a split `from:to` multiplies prices by `to / from` and volume by `from / to`;
- a cash dividend multiplies prices by `previous / (previous - cash)`, where `previous` is the last raw close before the ex-date, in the shares that trade on the ex-date. This is the CRSP / Yahoo dividend ratio, inverted because the series runs forwards.

A split and a dividend on the same day apply in that order, as the dividend is quoted in the new shares. (The api's SQL adjustment treats that case slightly wrong, a gap carried since Phase 1; the engine doesn't share it.)

An action on or before the first bar's date is already in that bar's prices and is skipped. The engine reads an action when a bar reaches its ex-date, never before.

What follows from the anchor:

- **The ratios between any two bars are the same as in the chart's series.** A rule that compares series with each other (a crossover, close against a band) decides identically either way.
- **A rule that names a price level names it in the shares of the run's first bar.** `close > 50` on a run that starts before a 4:1 split means 12.50 in today's shares. That is a property of asking a price-level question across a split, not of this choice: back adjustment answers it in today's shares and leaks; this answers it in the starting shares and doesn't.
- **The same strategy over a different start date reads different absolute values**, and the same decisions for scale-free rules.

### 3. Corporate actions on the books, as paper trading books them

Before a session trades, in this order (the order of `settlement.ts`):

1. **A split going ex** rescales the shares held (`quantity × to / from`, half up to a millionth of a share, never to nothing) and leaves their cost. **An order waiting for that session is cancelled** with the reason `split`: its quantity was in the old shares. The strategy is asked again at that day's close.
2. **A dividend going ex** is earned by the shares held before the ex-date: `shares × cash per share`, half up to the cent, booked as a receivable. Shares bought on the ex-date were bought without it.
3. **A dividend whose pay date has come** becomes cash. Without a pay date it is paid on the ex-date.
4. Then the session's fills.

Equity is `cash + position value + dividends receivable`, which is what `valuePortfolio` computes for a paper portfolio. A trade's PnL includes the dividends its shares earned.

A cancelled entry can be missed for good when the entry rule is a cross, which holds for one bar. That is what paper trading does with the same order on the same day, and matching it is the point; the order is in the result with its reason.

### 4. Delisted symbols

The engine has one symbol and no universe to drop anything from, so survivorship here is a property of the data path:

- A backtest is asked for by ticker and run by symbol id. Neither the api (`BacktestsService.create`) nor the worker's query (`services/ml/app/market_data.py`) looks at `symbols.active`. A symbol that stopped trading keeps its bars (`symbol.active = false` only stops ingestion), and a backtest over the years it traded runs on them.
- A series that ends before the run's `to` simply ends. The result says what the run covered (`firstBar`, `lastBar`, `bars`), and a position still open at the last bar is reported open, at that last close, not sold at a price that never existed.

What this doesn't do: the engine does not model the delisting itself. A position held into a delisting keeps its last marked value instead of going to the liquidation price or to zero. Screening or ranking across a universe (Phase 8) is where survivorship has to be handled as a universe question; the note for it is in `docs/forecasting-plan.md`.

### 5. How each guard is held

| Guard | Held by | Test |
|---|---|---|
| A signal on bar *t* fills at *t+1* or later | The event order: a bar's `SessionEvent` is handled before its `BarEvent`, and an order is submitted after both | `test_a_signal_fills_at_the_next_bars_open` |
| The strategy sees data only up to the current bar | Bars are pulled from an iterator one at a time; the strategy is handed one bar per call and never the series | `test_the_strategy_is_handed_one_bar_and_only_once_the_loop_reached_it` |
| Nothing later changes an earlier decision | No part reads ahead, and the adjusted series is forward-anchored | `test_a_run_cut_short_is_the_start_of_the_whole_run` (a run over the first *k* bars equals the first *k* points of the whole run), `test_an_action_still_to_come_changes_nothing_before_it` |
| Adjusted prices for signals, raw for fills | Two bars on the `BarEvent`, no price on the `SignalEvent` | `test_a_split_changes_the_shares_held_and_is_not_a_loss`, `test_a_dividend_is_owed_from_its_ex_date_and_cash_on_its_pay_date` |
| A leaky strategy can't be written | The DSL has no node that names another bar: strict objects refuse an unknown key, an unknown field, a negative period | three `a leak: ...` cases in `packages/shared/fixtures/strategies.json`, run by both languages |

The "cut short" test is the general one. It doesn't look for a particular leak; any decision that depended on a later bar would differ when that bar is missing.

## Consequences

- A backtest's trades are in the prices and share counts that traded, with the cash a paper portfolio would have had. They can be compared with paper fills one for one, which the parity test (a Phase 5 exit criterion, not yet written) needs.
- A strategy with a price level in it means something different from what the chart shows across a split. The strategy form (Phase 5 item 6) should say so beside a constant compared with a price.
- The engine's golden file gained two fields (`dividends`, `dividends_receivable`) and no number in it moved: with no actions the adjusted series is the raw one.
- A run starts cold: indicators warm up inside the range, so a 200-bar average gives no signal for the first 200 sessions of a run. Reading bars from before `from` to warm up is possible and not done.
- The dividend ratio needs the close before the ex-date. A dividend at or above that close is refused as bad data and fails the run, with the date in the message.
- Delisting is half handled: the bars are used, the event isn't modelled. A strategy that holds losers to the end looks better than it would have been.
- The adjustment is computed twice in the codebase now: in SQL for charts (backwards) and in Python for signals (forwards). They agree on ratios and are not meant to agree on values.
