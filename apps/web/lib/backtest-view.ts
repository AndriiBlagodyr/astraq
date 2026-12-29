import type { components } from "@astraq/sdk";
import type { BadgeProps } from "@astraq/ui";
import { isIsoDate } from "./dates";
import { plainPercent, signedPercent, twoDecimals } from "./format";
import type { ChartFill, SearchParams } from "./stock-chart";

// Backtest runs as the pages show them. Pure; the reads are in
// lib/backtests.ts. The worker measures the run; the one series derived here
// is the drawdown at each close, a ratio to draw and nothing else.

export type BacktestRun = components["schemas"]["BacktestRun_Output"];
export type BacktestRunSummary =
  components["schemas"]["BacktestRunSummary_Output"];
export type BacktestTrade = BacktestRun["trades"][number];
export type BacktestMetrics = NonNullable<
  BacktestRunSummary["metrics"]
>["strategy"];

/** How many runs the api lists at most (`GET /api/backtests`). */
export const LISTED_RUNS = 100;

export const runStatus: Record<
  BacktestRunSummary["status"],
  { label: string; tone: BadgeProps["tone"] }
> = {
  queued: { label: "Queued", tone: "brand" },
  completed: { label: "Done", tone: "positive" },
  failed: { label: "Failed", tone: "negative" },
};

export const exitReasonText: Record<
  NonNullable<BacktestTrade["exitReason"]>,
  string
> = {
  entry: "Entry rule",
  exit: "Exit rule",
  stop_loss: "Stop-loss",
  take_profit: "Take-profit",
};

// --- Metrics ----------------------------------------------------------------

/** A ratio string through a percent format; null stays null (undefined, not zero). */
const percent = (value: string | null, format: Intl.NumberFormat) =>
  value === null ? null : format.format(Number(value));
const figure = (value: string | null) =>
  value === null ? null : twoDecimals.format(Number(value));

export type MetricRow = {
  label: string;
  /** What the figure means, in a few words. */
  hint?: string;
  value: (metrics: BacktestMetrics) => string | null;
};

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** Every metric in reading order: made, risked, then how it traded. */
export const metricRows: readonly MetricRow[] = [
  {
    label: "Total return",
    value: (m) => percent(m.totalReturn, signedPercent),
  },
  {
    label: "CAGR",
    hint: "Growth per year; needs about a year",
    value: (m) => percent(m.cagr, signedPercent),
  },
  {
    label: "Volatility",
    hint: "Of daily returns, per year",
    value: (m) => percent(m.volatility, plainPercent),
  },
  {
    label: "Sharpe",
    hint: "Return per unit of volatility, over a zero rate",
    value: (m) => figure(m.sharpe),
  },
  {
    label: "Sortino",
    hint: "The same, counting losing days only",
    value: (m) => figure(m.sortino),
  },
  {
    label: "Max drawdown",
    hint: "Deepest fall from a peak",
    value: (m) => percent(m.maxDrawdown, plainPercent),
  },
  {
    label: "Drawdown length",
    hint: "Peak to recovery, or to the last bar",
    value: (m) => plural(m.maxDrawdownDays, "day"),
  },
  {
    label: "Closed trades",
    value: (m) => String(m.closedTrades),
  },
  {
    label: "Win rate",
    hint: "Of closed trades, after costs",
    value: (m) => percent(m.winRate, plainPercent),
  },
  {
    label: "Exposure",
    hint: "Sessions that closed with shares held",
    value: (m) => percent(m.exposure, plainPercent),
  },
  {
    label: "Turnover",
    hint: "Times the average equity, per year",
    value: (m) => figure(m.turnover),
  },
];

// --- Curves -----------------------------------------------------------------

/** A session of the result chart; the benchmark is null on an old run. */
export type ResultPoint = {
  date: string;
  equity: string;
  benchmark: string | null;
  /** Zero at a peak, -0.25 a quarter below it. */
  drawdown: number;
  benchmarkDrawdown: number | null;
};

/**
 * The fall from the highest value so far at each point, zero or negative.
 * The starting cash is the first peak, as in the worker's `max_drawdown`.
 */
export function drawdowns(values: number[], start: number): number[] {
  let peak = start;
  return values.map((value) => {
    peak = Math.max(peak, value);
    return peak > 0 ? value / peak - 1 : 0;
  });
}

/** The stored equity curve as the chart draws it. */
export function resultPoints(
  run: Pick<BacktestRun, "equityCurve" | "startingCash">
): ResultPoint[] {
  const start = Number(run.startingCash);
  const curve = run.equityCurve;
  const strategy = drawdowns(
    curve.map((point) => Number(point.equity)),
    start
  );
  const measured = curve.every((point) => point.benchmarkEquity !== null);
  const benchmark = measured
    ? drawdowns(
        curve.map((point) => Number(point.benchmarkEquity)),
        start
      )
    : null;
  return curve.map((point, index) => ({
    date: point.date,
    equity: point.equity,
    benchmark: measured ? point.benchmarkEquity : null,
    drawdown: strategy[index]!,
    benchmarkDrawdown: benchmark?.[index] ?? null,
  }));
}

// --- Trades on the candle chart ---------------------------------------------

/** Every filled order as the candle chart marks one. */
export function runFills(orders: BacktestRun["orders"]): ChartFill[] {
  return orders.flatMap((order): ChartFill[] =>
    order.fill && order.filledOn
      ? [
          {
            side: order.side,
            quantity: order.quantity,
            price: order.fill.price,
            sessionDate: order.filledOn,
          },
        ]
      : []
  );
}

const DAY_MS = 86_400_000;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** Calendar days shown on either side of a trade. */
const TRADE_MARGIN_DAYS = 45;

/** The dates the candle chart shows for one trade, inside the run's own. */
export function tradeWindow(
  trade: Pick<BacktestTrade, "entryDate" | "exitDate">,
  run: { firstBar: string; lastBar: string }
): { from: string; to: string } {
  const from = shift(trade.entryDate, -TRADE_MARGIN_DAYS);
  const to = shift(trade.exitDate ?? run.lastBar, TRADE_MARGIN_DAYS);
  return {
    from: from < run.firstBar ? run.firstBar : from,
    to: to > run.lastBar ? run.lastBar : to,
  };
}

/** `?trade=3` as an index into the trades, or null for the whole run. */
export function tradeIndex(
  param: string | string[] | undefined,
  count: number
): number | null {
  if (typeof param !== "string" || !/^[1-9][0-9]*$/.test(param)) return null;
  const number = Number(param);
  return number <= count ? number - 1 : null;
}

// --- The run form's settings in the URL -------------------------------------

/** What the run form asks for besides the strategy, as typed. */
export type RunSettings = {
  ticker: string;
  from: string;
  to: string;
  startingCash: string;
  slippageBps: string;
  commissionPerOrder: string;
  commissionPerShare: string;
};

const runFieldIssues: Record<keyof RunSettings, string> = {
  ticker: "Symbol: enter a ticker, like AAPL",
  from: "Dates: pick a first and a last day",
  to: "Dates: pick a first and a last day",
  startingCash: "Starting cash: an amount above zero, up to 2 decimals",
  slippageBps: "Slippage: a whole number of basis points from 0 to 1000",
  commissionPerOrder:
    "Commission per order: an amount of zero or more, up to 2 decimals",
  commissionPerShare:
    "Commission per share: an amount of zero or more, up to 6 decimals",
};

/**
 * What to type in a run setting the shared schema refused, by its field, or
 * null for a field the form doesn't have. The schema's own message for an
 * amount is its pattern, which tells nobody that.
 */
export function runFieldIssue(field: PropertyKey | undefined): string | null {
  return typeof field === "string" && Object.hasOwn(runFieldIssues, field)
    ? runFieldIssues[field as keyof RunSettings]
    : null;
}

/** A link that opens the strategy with the form filled in as `run` was. */
export function rerunHref(strategyId: string, run: BacktestRunSummary): string {
  const settings: RunSettings = {
    ticker: run.ticker,
    from: run.from,
    to: run.to,
    startingCash: run.startingCash,
    slippageBps: String(run.costs.slippageBps),
    commissionPerOrder: run.costs.commissionPerOrder,
    commissionPerShare: run.costs.commissionPerShare,
  };
  return `/strategies/${strategyId}?${new URLSearchParams(settings)}#run`;
}

/** The run form's starting values: the URL's where it has them. */
export function runSettings(params: SearchParams, today: string): RunSettings {
  const text = (key: keyof RunSettings, fallback: string) => {
    const value = params[key];
    return typeof value === "string" && value.length <= 32 ? value : fallback;
  };
  const { from, to } = params;
  const dated = isIsoDate(from) && isIsoDate(to) && from <= to;
  return {
    ticker: text("ticker", "").toUpperCase(),
    // Five years: long enough for a 200-bar average and a few regimes.
    from: dated ? from : shift(today, -5 * 365),
    to: dated ? to : today,
    startingCash: text("startingCash", "10000"),
    slippageBps: text("slippageBps", "5"),
    commissionPerOrder: text("commissionPerOrder", "0"),
    commissionPerShare: text("commissionPerShare", "0"),
  };
}
