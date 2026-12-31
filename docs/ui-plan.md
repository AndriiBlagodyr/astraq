# UI Plan — Pages, Navigation, and Home

What the web app shows, where it lives, and when each page ships. It pairs with the [ROADMAP](../ROADMAP.md), which says what each phase builds, and the [motion plan](motion-and-delight-plan.md), which says how it moves. Components come from `@astraq/ui` ([design-system-plan.md](design-system-plan.md)). Page composition and trading patterns stay in `apps/web`.

## Principles

1. **The menu follows the core loop:** watchlist → chart → strategy → backtest → paper trade → review. Every page is a step in that loop or supports one.
2. **A page ships with its phase, never before.** No placeholder routes, mock charts, or sample metrics. A menu item appears in the phase that gives it real data.
3. **The stock page is the hub.** Everything about one symbol (chart, backtests, notes, news, forecasts) is a tab on `/stocks/[symbol]`, not a separate section.
4. **Honest numbers.** A result always shows its context: backtests next to buy-and-hold, forecasts next to their out-of-sample score, prices with their as-of time.
5. **The URL is the state.** Tabs, filters, date ranges, and sort orders live in the path or search params, so any view can be bookmarked, shared, or reopened.

## Navigation

### App shell

A sidebar on desktop, plus a top bar.

| Group | Item | Route | Phase |
|---|---|---|---|
| — | **Today** | `/` | 1 |
| Markets | **Watchlists** | `/watchlists` | 2 |
| Markets | **Stocks** | `/stocks` | 1 |
| Trading | **Portfolio** | `/portfolios` | 3 |
| Trading | **Strategies** | `/strategies` | 5 |
| Trading | **Backtests** | `/backtests` | 5 |
| Research | **Analysis** | `/analysis/returns` → `/analysis` | 2 → 6 |
| Research | **Journal** | `/journal` | 6 |
| Research | **Alerts** | `/alerts` | 9 |
| Bottom of sidebar | **Settings** | `/settings` | 2 |
| Bottom of sidebar | **Status** | `/status` | 0 (admin-only from 7) |

- A group header appears only once it has an item. Until Phase 3 the sidebar is Today, Watchlists, Stocks, Analysis, and Status. Since 2026-11-17 Portfolio sits after Stocks (done); the list is still flat, without group headers. Analysis points at the returns distribution until Phase 6 adds the `/analysis` index.
- **Top bar:** symbol search (Phase 1, done: a GET form to `/stocks`), which became the ⌘K / Ctrl+K command palette in Phase 2 (done: pages, symbols, actions, recent items; the search box is now the palette's trigger, `PaletteTrigger`, and `CommandPaletteProvider` in the app layout owns the palette, the shortcut overlay, and the key listener). After it come the theme menu (theme, mode, density) and the user menu (Settings, Sign out; Phase 2). Done: `ThemeMenu` (a quick light/dark button plus a menu of mode, theme, and density radio groups) sits in both shells, and `UserMenu` (an initials avatar; Settings, Keyboard shortcuts, Sign out) in the app shell, which loads the account for it.
- **Keyboard:** `/` opens the palette with focus in its search, `g` + a letter jumps to a page (t Today, w Watchlists, s Stocks, p Portfolio, r Strategies, b Backtests, a Analysis, e Settings, u Status), `?` lists the shortcuts (Phase 2, motion plan). Done: the list and the matcher are `lib/shortcuts.ts`; plain keys are ignored inside fields, dialogs, and menus.
- **Phone (Phase 6 mobile pass):** a bottom tab bar with Today, Watchlists, Portfolio, and Search. The rest live in a "More" sheet (`Drawer`).

### Public shell

Phase 2 onward, for visitors who aren't signed in: the logo, Sign in, and the theme menu. No product menu, because there's nothing public to browse.

### Removed from the current app

- **Market Data** merges into Stocks; data health moves to Status.
- **Predictions** and **Experiments** stop being sections. Forecasts are an overlay and a tab on the stock page (Phase 8), and ML signals become strategy rules.
- **`/stocks/[symbol]/compare`, `/custom`, `/tradingview`** go away. Comparison becomes `/analysis/compare`, and the chart has one implementation (`lightweight-charts`).

## Route map

| Route | Page | Phase | Access |
|---|---|---|---|
| `/` | Today (signed in) / Landing (signed out) | 0 → 1 → 2 | public until 2, then split |
| `/login` | Sign in | 2 | public |
| `/register` | Create account (invite-only) | 2 | public |
| `/change-password` | Change password; the only page a review account sees until its handed-out password is replaced | side track | signed in |
| `/forgot-password`, `/reset-password` | Password reset | 7 | public |
| `/verify-email` | Email verification | 7 | public |
| `/stocks` | Stock search and browse | 1 | public until 2, then signed in |
| `/stocks/[symbol]` | Stock page — Chart tab | 1 | same |
| `/stocks/[symbol]/backtests` | Stock page — Backtests tab | 5 | signed in |
| `/stocks/[symbol]/notes` | Stock page — Notes tab | 6 | signed in |
| `/stocks/[symbol]/news` | Stock page — News tab | 6 | signed in |
| `/stocks/[symbol]/forecast` | Stock page — Forecast tab | 8 | signed in |
| `/watchlists`, `/watchlists/[id]` | Watchlists | 2 | signed in |
| `/portfolios` | Portfolio list | 3 | signed in |
| `/portfolios/[id]` | Portfolio — Holdings | 3 | signed in |
| `/portfolios/[id]/orders` | Portfolio — Orders | 3 | signed in |
| `/portfolios/[id]/activity` | Portfolio — Activity (fills, cash, dividends) | 3 | signed in |
| `/strategies`, `/strategies/new`, `/strategies/[id]` | Strategies | 5 | signed in |
| `/backtests`, `/backtests/[id]` | Backtests | 5 | signed in |
| `/analysis/returns` | Returns distribution (`d3`) | 2 | signed in |
| `/analysis`, `/analysis/*` | Analysis index and the other views | 6 | signed in |
| `/analysis/models` | Model lab | 8 | signed in |
| `/journal`, `/journal/[id]` | Research journal | 6 | signed in |
| `/alerts` | Alerts | 9 | signed in |
| `/settings/*` | Settings | 2, 7 | signed in |
| `/status` | System and data status | 0, 4 | public until 7, then admin |
| `/admin/queue` | Job queue | 4 | admin (the api's `ADMIN_EMAILS`); not found for everyone else |
| `/admin/access` | Review accounts: make a sign-in for a company, extend, revoke, reset its password (ADR 0015) | side track | admin; not found for everyone else |
| `/admin/users` | User admin | 7 | admin |

## Pages

Each page lists what it's for and what it does in each phase. Every data page has a `loading.tsx` with `Skeleton`, an empty state (`EmptyState` with one action), and an error state with a retry.

### Today — `/`

**For:** the page you open every morning. It answers "what changed since I last looked?"

| Phase | Adds |
|---|---|
| 0 | No data yet. A short text page: what Veracand is and what's being built. No mock charts or metrics. |
| 1 | Symbol search, plus a table of the bootstrapped tickers (~20) with last close, day change, and as-of date, each linking to its chart. |
| 2 | Watchlist summary: each watchlist's symbols with sparklines and day change. Recently viewed stocks. Done: a card per watchlist (`WatchlistSummaryCard`, read-only, in the user's order) replaces the table of loaded symbols, which stays with the search as the view for an account without a watchlist; "Recently viewed" lists the last eight stock pages opened in this browser (localStorage, `lib/recent-stocks.ts`). |
| 3 | Portfolio card: equity, day PnL, cash, open orders. Market status: open or closed, and the next session from the exchange calendar. Done (2026-11-20): a card per paper portfolio above the watchlists (`PortfolioSummaryCard`: equity with the total return, day PnL with its day, cash, and the open order count linking to the Orders tab), and under the intro a badge and a sentence from `GET /api/market/status` (`MarketStatusLine`): "Market closed. Opens Friday, Nov 27 at 9:30 AM ET, closing early at 1:00 PM ET." Times are New York's. Where the exchange calendar isn't loaded it says that weekday hours are assumed. The status is as of the page's load. |
| 4 | Data freshness: "Updated after Tuesday's close", or a warning that links to Status. |
| 5 | Strategies trading on paper, with their latest signals (done 2026-12-30: `PaperRunsTable`, shown while something trades). Recent backtest runs, each next to its buy-and-hold benchmark. |
| 6 | Biggest moves across your watchlists, news for watched symbols, and the latest journal notes. Panels can be reordered (drag or keyboard). |
| 9 | Triggered alerts and live prices with the tick flash. |

**Landing (signed out, Phase 2 onward):** one sentence on what Veracand is, the honesty pitch (one fill model, always a benchmark, no look-ahead by construction), and Sign in. Registration is invite-only, so there's no sign-up push. A real screenshot can replace the text later; never a mock.

### Stocks — `/stocks`

**For:** finding a symbol and opening its page.

- **Phase 1:** search by ticker or name over the bootstrapped symbols (`GET /api/symbols?query=`). Results show ticker, name, exchange, last close, and day change, best match first (ticker matches, then name matches). Enter opens the top result when it's an exact ticker or the only match; a looser query keeps the list.
- **Phase 2:** the same search over every listed US equity (`symbols:sync`); a result without candles shows no close until it's watched, which loads its history. The table without a query lists the symbols with candles, not the universe.
- **Phase 2:** search covers the full active US equity universe. A symbol without stored candles shows "Loading history…" while the on-demand fetch runs. "Add to watchlist" on each result.
- **Phase 6:** filters (exchange, sector if the provider supplies it) and sortable columns (`DataTable`).

### Stock page — `/stocks/[symbol]`

**For:** everything about one symbol. A header (ticker, name, last price, day change, as-of time) sits above tabs. Each tab appears in the phase that fills it.

- **Header (Phase 1):** last price and day change come from the symbol's latest stored session, not the chart's range, so a custom range or raw prices never turn them into a historical quote.
- **Chart tab (Phase 1):**
  - Candles plus a volume pane (`lightweight-charts`) from `GET /api/symbols/:ticker/candles?from&to&adjusted=true`.
  - A range picker (1M, 6M, 1Y, 5Y, Max, custom via `DateRangePicker`) and an adjusted / raw toggle. Split days are marked when showing raw prices.
  - The draw-in animation runs on first load only, and the crosshair tooltip shows OHLCV.
  - **Phase 4, done (2026-11-25):** a Bars switch, Daily or Weekly (`?interval=1w`; daily stays out of the URL). Weekly bars come from the api under the same price modes. A weekly bar is dated by its week's first session ("Week of 2024-06-03" in the readout); a fill or a raw-price split marker sits on the week it fell in. Not yet seen in a browser.
- **Phase 2:** "Add to watchlist" in the header, and a "Returns" link to `/analysis/returns?symbol=`. Done.
- **Phase 3:** "Trade" in the header opens the order ticket (below). Your fills show as markers on the chart. A position summary (quantity, average cost, unrealized PnL) appears when you hold the symbol. Done (2026-11-18): Trade, with the ticker fixed and a choice of portfolio when there are several; without a portfolio it links to `/portfolios`. Done (2026-11-20): "Your position" between the header and the chart, a section per portfolio that holds the symbol (shares, average cost with the total cost, market value at the latest close, unrealized PnL with its percentage of the cost); and fill markers on the chart, B under the bar of a buy's session and S over a sell's, across all portfolios, on adjusted and raw prices alike. The readout lists the fills of the bar under the crosshair ("Bought 10 at 121.00", the price as traded), and a sentence under the chart counts the fills in the range, so they don't exist on the canvas only. A fill whose session has no bar yet is marked on the latest bar.
- **Backtests tab (Phase 5):** runs that included this symbol, plus "Backtest a strategy on this symbol". Strategy signals can be overlaid on the chart.
- **Phase 6, on the Chart tab:** indicator overlays (SMA, EMA, Bollinger) and RSI / MACD panes with synced crosshairs. Saved chart layouts.
- **Notes tab (Phase 6):** journal notes attached to this symbol, plus "New note".
- **News tab (Phase 6):** headlines for the symbol with source and time.
- **Forecast tab (Phase 8):** price bands (50% and 80%) for 1, 5, and 20 sessions ahead, the model card for each forecast (data window, validation method, out-of-sample score vs naive), and the scorecard: how past forecasts for this symbol held against what happened. The time machine: pick a past date and the chart shows the band forecast that day with the candles that followed, read from the stored forecasts. Forecast bands can be turned on as a chart overlay. A model that doesn't beat naive says so. The models and their order are in [forecasting-plan.md](forecasting-plan.md).
- **Phase 9:** a live price in the header, plus "Create alert".

### Order ticket (Phase 3)

A `Drawer`, not a page. It opens from the stock page, holdings rows, and the command palette.

- **Fields:** portfolio, side (buy / sell), quantity or notional, and order type (market / limit) with a limit price.
- **Preview before submitting:** estimated cost, commission, and when it fills under the shared fill model, e.g. "Market closed — fills at Wednesday's open".
- **Guards shown inline:** insufficient cash, max order notional, short selling not allowed.
- **Submitting:** an idempotency key is created when the ticket opens, so a double submit places one order. The order appears optimistically and rolls back with a toast if rejected.
- **Api (done):** `POST /api/portfolios/{id}/orders` with an `Idempotency-Key` header. The response is the order, already `filled` or `rejected` (with `closeReason`) for a market order placed during the session, `open` otherwise; an order the portfolio can't cover, or over its limit per order, is a 422 whose `detail` says why. `POST /api/portfolios/{id}/orders/preview` takes the same body and returns `timing` (`immediate` or `next_session`), `fillSession` (from the exchange calendar), the estimated price, notional, and commission, `cashAfter`, and `refusal` (`insufficient_cash`, `insufficient_shares`, `max_notional`, with a message) or null. That is everything the preview and the inline guards show.
- **Done (2026-11-18):** `OrderTicket.tsx`, opened by Trade on the portfolio pages (any symbol, with search), on a holdings row and the stock page (that symbol). Fields: portfolio when there are several, symbol, side, market or limit with a limit price, shares. The preview is debounced and shows the timing, estimated price, cost or proceeds, commission, and cash after; a refusal shows inline and disables the button. A submitted order shows on the Orders tab as "Placing" until the api answers, and a failure removes it with a toast and leaves the ticket open with the reason.
- **Done (2026-11-21):** a dollar amount, and the palette. A Shares / Dollars switch sits above the size field; in dollars the field is the amount to buy or sell before commission, the api turns it into shares at the latest close (or the limit) when the order is placed, and the preview shows the shares it comes to. An amount the api can't size (no price yet, or less than a millionth of a share) shows as a refusal. On the Orders tab such an order reads in shares with "sized from 500.00" under it. In the command palette, "New paper order" opens the ticket on any page (`OrderTicketDrawer`, which loads the portfolios when it opens, and offers to open a portfolio when there is none); on a stock page the command reads "Trade NVDA" and the symbol is fixed.

### Watchlists — `/watchlists`, `/watchlists/[id]` (Phase 2)

**For:** keeping the symbols you follow, grouped your way.

- **List:** your watchlists, each with a symbol count and its best and worst movers today. Create, rename, delete (with undo). Done: the movers column shows the biggest gain and the biggest loss of the list's latest session as ticker and day change (`WatchlistMovers`, from `movers` on `GET /api/watchlists`); a list with one moving symbol shows that one, and a list without candles a dash.
- **Detail:** a row per symbol with last close, day change, and a sparkline from stored candles. Add symbols by search, remove them, and reorder by drag or keyboard (done: the row's grip; Space lifts, arrows move, Space drops, Escape cancels). A row opens the stock page with the shared-element morph (Phase 6), and its menu links to the symbol's returns distribution.
- **Phase 6:** a watchlist performance view over a chosen range links to `/analysis/watchlist/[id]`.
- **Phase 9:** live prices and tick flash in the rows.

### Portfolio — `/portfolios`, `/portfolios/[id]` (Phase 3)

**For:** paper portfolios whose numbers reconcile to the cent. "Portfolio" in the menu opens the last one you used, and the list appears only when you have more than one.

- **List:** each portfolio with equity, total return, and day PnL. Create a portfolio with starting cash and commission settings. Done (2026-11-17; day PnL since 2026-11-19, the last day's gain or loss on the equity curve): `/portfolios` lists each portfolio's equity, cash, position count, day PnL, and total return (equity less the cash paid in, and that as a percentage), above a form that opens a new one with its starting cash, slippage, commissions, and largest order. With exactly one portfolio `/portfolios` redirects to it, and `/portfolios?all` shows the list anyway (the portfolio page's link back). "The last one you used" isn't remembered yet: with several, the menu opens the list.
- **Holdings tab:** positions (quantity, average cost, market value, unrealized PnL, weight), cash, and totals. An equity curve over time. Realized PnL uses FIFO lots, and expanding a row shows its lots. Done (2026-11-17), without the curve and the lots: `/portfolios/[id]` shows equity with the total return, cash, market value with unrealized PnL, realized PnL, dividends, and fees, each price with its as-of date; a table of positions with cash as its last row, so the weights add up; and a form that deposits or withdraws paper cash. Since 2026-11-18 a row opens to its FIFO lots (bought on, shares, cost per share, cost) and has a Trade button, and the page has the tab bar. Since 2026-11-19 the figures include Day PnL, and the equity curve sits between them and the positions: equity at each day's close as an area over a dashed line of the cash paid in (`EquityChart.tsx`, `lightweight-charts`), with a readout of the day under the crosshair (date, equity, paid in, the day's PnL). A portfolio with one day so far shows a note instead of a one-point chart.
- **Orders tab:** open and past orders with status (pending, filled, cancelled, rejected) and the reason for any rejection. Cancel an open order. Done (2026-11-18): `/portfolios/[id]/orders`, newest first, with each fill's price, amount, commission, and the rule and session that priced it.
- **Activity tab:** the ledger as a readable timeline of fills, cash deposits, commissions, dividends, and split adjustments. Every balance on the Holdings tab can be traced to entries here. Done (2026-11-18): `/portfolios/[id]/activity`, newest first, each line with its change in cash and the cash after it; the top line's cash after is the Holdings cash. Times are in the viewer's zone.
- **Api so far:** `GET` / `POST /api/portfolios`, `GET /api/portfolios/{id}` (cash, realized PnL, fees, dividends, and each position at cost and at its latest close: last price, market value, unrealized PnL, with the portfolio's market value and equity), `POST /api/portfolios/{id}/transfers`, and `GET /api/portfolios/{id}/orders` with `POST .../orders/{orderId}/cancel`. `POST .../orders/preview` and the guards at placement are described under the order ticket. `GET /api/portfolios/{id}/activity` is the timeline, and each position carries its `lots`. `GET /api/portfolios/{id}/equity` is the curve: a point per day with `equity`, `capital`, and `pnl` (the day's change in equity less the cash paid in or out); the last point's `pnl` is the day PnL.
- **Phase 5:** strategies attached to the portfolio, and which orders they placed.

### Strategies — `/strategies` (Phase 5)

**For:** rule-based strategies defined in the versioned DSL.

- **List:** your strategies, with version, the paper portfolio each trades in (if any), and the latest backtest result vs benchmark.
- **New (`/strategies/new`):** start from a template (SMA crossover, RSI threshold, breakout) or from scratch. A form builds entry and exit rules, stop-loss and take-profit, and position sizing. The form validates with the same Zod schema as the API, and a JSON view shows the exact DSL.
- **Detail (`/strategies/[id]`):** the rules in plain language, version history (editing creates a new version), "Run backtest", "Trade on paper" (pick a portfolio), and recent runs and paper orders.
- **Phase 8:** ML signals appear as rule inputs, next to indicators.

- **Done (2026-12-28):** the list, the builder with templates and the JSON view, and the detail page with "Run backtest" and recent runs. Different: an edit replaces the document, with no version history (each run keeps what it ran). 
- **Done (2026-12-30):** "Trade it on paper" on the detail page (a symbol and a portfolio), its runs with the latest decision, the earlier ones, and Stop; the list's "On paper" column; and the same table on the portfolio's Holdings tab. The rules a run trades are the ones it started with, and the row says when they were edited since.

### Backtests — `/backtests` (Phase 5)

**For:** honest results, always next to buy-and-hold.

- **List:** runs with strategy and version, symbols, date range, status (queued, running, done, failed), and headline metrics (CAGR, Sharpe, max drawdown) beside the benchmark's. Filter by strategy, symbol, or status.
- **Result (`/backtests/[id]`):**
  - The equity curve vs benchmark draws progressively while the job runs.
  - A drawdown pane, and a metrics table (CAGR, volatility, Sharpe, Sortino, max drawdown and duration, win rate, exposure, turnover) for the strategy and the benchmark.
  - A trades table. Clicking a trade shows it on the candle chart.
  - Run settings (fill model, commissions, slippage, data range) are always visible, so a result can't be read out of context.
  - Re-run with changed parameters creates a new run; it doesn't overwrite.
- **Done (2026-12-28):** the list and the result page, with every item above but two: the list has no filters, and the curve appears when the run is over instead of drawing while it runs. The stock page's Backtests tab isn't built.
- **Phase 6:** hovering a trade highlights it on the chart (linked views).

### Analysis — `/analysis/*` (Phase 2, Phase 6)

**For:** questions across symbols or time, not about one stock. The index page (Phase 6) lists the views. Each is its own route, with inputs in search params.

- `/analysis/compare`: relative performance of several symbols (rebased to 100) over a range.
- `/analysis/watchlist/[id]`: a performance table for one watchlist.
- `/analysis/drawdowns`: drawdown chart for a symbol or portfolio.
- `/analysis/returns` (Phase 2): daily-returns histogram for one symbol over a range, with a normal-curve overlay and a stats table (mean, standard deviation, skew, best and worst day, share of up days). The first `d3` view; see ROADMAP Phase 2 item 7 and ADR 0007. Done: the range presets and date picker are the stock chart's, the basis toggles total return (dividends included, the default) and price only, and without a symbol the page asks for one.
- `/analysis/seasonality`: monthly or weekday seasonality heatmap (`d3`).
- `/analysis/years`: one symbol's years on one January-to-December axis, one line per year from 0% at its first session, the current year over the median and the middle half of the past ones. Each week or month says "up in N of M years", and a toggle shows the return relative to the index. See [forecasting-plan.md](forecasting-plan.md), "What you look at".
- `/analysis/after-move`: every past time a symbol moved as much as it just did (or a chosen size), and what the next 5 and 20 sessions brought, with the count of cases.
- `/analysis/models` (Phase 8): the Model lab. Every served model's score against naive, out of sample and live, over time and per regime, with a calibration chart. A model that stops beating naive is marked so. An analysis view, not a sidebar section.

### Journal — `/journal`, `/journal/[id]` (Phase 6)

**For:** research notes that stay attached to what they're about.

- **List:** notes with tags and full-text search. Filter by symbol, trade, backtest run, or tag.
- **Note:** a title, a body, tags, and links to a symbol, trade, or backtest run. The note shows on that object's page too (Notes tab, trade row, run result).

### Alerts — `/alerts` (Phase 9)

**For:** being told when something you care about happens.

- **Rules:** price and indicator conditions and strategy signals. For each: delivery (in-app, email, Telegram), a cool-down, and on / off.
- **History:** triggered alerts with the time and value that triggered them, and a link to the chart at that moment.
- New rules are also created from the stock page header and a chart's price line.

### Settings — `/settings/*`

| Section | Route | Phase | Does |
|---|---|---|---|
| Profile | `/settings` | 2 | Name, email (read-only until verification exists). Done: a display name form (`PATCH /api/me`), the email, and the member-since date. |
| Sessions | `/settings/sessions` | 2 | Signed-in devices, plus "Log out everywhere". Done: one row per live session (device from its User-Agent, IP, signed in, last used), the current one marked, sign-out per device, and "Log out everywhere" behind an `AlertDialog`. |
| Security | `/settings/security` | 7 | Change password, TOTP 2FA setup, and recovery codes. |
| API keys | `/settings/api-keys` | 7 | Create scoped keys (shown once), list them, and revoke them. |

Appearance (theme, mode, density) stays in the top-bar theme menu, not Settings, because it works before sign-in.

### Status — `/status`

**For:** whether the system and the data can be trusted right now.

- **Phase 0:** live API and ML service health (`/health/ready`, `/health`) with response and latency, checked on every request. `/health/ready` checks the database from Phase 1. The deployed version (web and api commit) is shown from Phase 1; service addresses are listed only outside production.
- **Phase 4:** data quality results (missing sessions, duplicate bars, OHLC sanity, stale symbols) with when and for which session they were checked, and a warning when the check is older than the last close: built. The job queue: built (2026-11-25), by hand instead of Bull Board. An admin (a user named in the api's `ADMIN_EMAILS`; roles come in Phase 7) gets a Jobs card on `/status` with one badge (healthy, retrying, given up on, or nothing scheduled) and a link to `/admin/queue`. That page lists what is running, what is waiting out a retry and when it tries next, the scheduled after-close refresh, the jobs that were given up on with their errors and a button to put them back, and the recent failures. For anyone else the card isn't rendered and the page is the not-found page. It shows the queue as of the page's load; it doesn't poll.
- **Phase 7:** becomes admin-only. `/admin/users` joins it.
- **Phase 10:** SLO status (candle freshness, API p95, alert delivery time) and links to the dashboards.

### Auth pages

- **`/login`, `/register` (Phase 2):** registration accepts only invited emails and says so up front. Errors never reveal whether an email exists.
- **`/forgot-password`, `/reset-password`, `/verify-email` (Phase 7):** they depend on email delivery.

## Shared patterns

- **Formatting:** money uses `Intl.NumberFormat` from decimal strings, never floats. Times show the exchange-local session date for daily bars and the user's time zone for events (orders, alerts). Changes show sign, color, and an arrow, never color alone.
- **As-of labels:** every price or metric derived from market data shows when its data ends.
- **Tables:** `DataTable` for anything sortable or long. Numbers are right-aligned with tabular numerals.
- **Charts:** `lightweight-charts` for anything with a time axis and price scale, and `d3` for distributions and heatmaps. Colors come from the `chart-*` tokens.
- **Destructive actions:** undo via toast where possible (remove from watchlist, delete note). `AlertDialog` only for actions that can't be undone (delete portfolio, revoke API key).

## Phase 0 cleanup

Done. What the current app needed to match this plan:

1. **Deleted** `/market-data`, `/experiments`, `/predictions/**`, `/stocks/**` (including `compare`, `custom`, `tradingview`), and every route listed above for a later phase (`/watchlists`, `/portfolio/**`, `/strategies/**`, `/backtests/**`, `/account`). `/stocks` was a placeholder too; it comes back with real data in Phase 1, the others in their phase.
2. **One shell.** `/` moved into the app shell as Today, and the `(marketing)` layout and page are gone. Nothing is public-only before Phase 2, so the signed-out landing returns with auth.
3. **Home page:** the mock chart, sample backtest and forecast numbers, and stale phase status are replaced by the short Phase 0 text page.
4. **Brand:** the product is **Veracand** everywhere people read it: UI copy, metadata, logo title, and docs. "astraq" survives only as the repo name and the `@astraq/*` package scope. The flagship theme shares the brand's name. The product was called Forelume until 2026-10-03; it was renamed because forelume.com is an existing crypto trading-signals business (see the ROADMAP revision log).
5. **Navigation:** `apps/web/lib/navigation.ts` is a flat list, Today and Status. The "Current focus" card and the header's Home and Experiments links are gone.
6. **Status:** the hand-written phase table is replaced by live checks of the API (`/health/ready`) and the ML service (`/health`), with response and latency, rendered per request. The deployed version joins it with the first deployment in Phase 1.
7. **Env:** `apps/web/lib/env.ts` validates `NEXT_PUBLIC_APP_URL`, `API_URL`, and `ML_URL` with Zod. `instrumentation.ts` imports it at server start, so an invalid value stops the server.
8. **Auth screens:** `/login`, `/register`, and `/forgot-password` stay, as the ROADMAP says, with their copy updated to the current phases. Nothing links to them until Phase 2 makes them work. Since 2026-11-11 `/forgot-password` is gone: it explained a reset that doesn't exist, which the no-placeholder-routes rule forbids, and the sign-in form linked to it. It returns in Phase 7 with email delivery.
9. **CSS:** `(app)/layout.module.css` keeps only the shell's classes (374 → 83 lines), and the 815 lines of marketing CSS are deleted with their pages. New pages use Tailwind and `@astraq/ui`. Later in Phase 0 the shells, navigation, and the error, not-found, and loading screens moved to `Card`, `Button`, and `Spinner` compositions, and their CSS modules were deleted. Only `VeracandLogo.module.css` stays, for the logo's SVG keyframes and per-mode colors.

## Decisions

- **Public market data in Phase 1 (resolved 2026-10-09).** Today and the stock page have no auth until Phase 2, and the ROADMAP's data licensing rule says no public redistribution. The Phase 1 deploy sat behind a shared password: with `SITE_PASSWORD` set, `apps/web/proxy.ts` asked for it with HTTP Basic auth on every page. Phase 2's sessions replaced it (2026-11-09): the same file now sends visitors without a session to `/login`, and `SITE_PASSWORD` is gone. The api's own domain stays reachable without it (the web server calls it server to server); it serves JSON, not pages, and only to someone who knows the URL. Phase 2 puts the data endpoints behind auth.

## Open questions

- **One portfolio or several by default.** The plan supports several (each with its own commission settings). If one is enough for v1, `/portfolios` collapses to `/portfolio`.
