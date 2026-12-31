import { z } from "zod";
import { TickerParamSchema } from "./market-data";
import { FillRuleSchema, OrderSideSchema } from "./portfolios";
import { oneLineName } from "./primitives";
import { StrategyDefinitionSchema } from "./strategies";

// Stored strategies and backtest runs (ROADMAP Phase 5 item 4).
//
// Two kinds of shape live here:
//
// - what the api and the Python worker pass each other through the job: the
//   payload (`BacktestJobSchema`) and the result (`BacktestResultSchema`).
//   `pnpm contract` writes them to `json-schema/backtest.schema.json` and
//   `pnpm contract:ml` generates the Pydantic models from that, so they
//   keep the rules of `strategies.ts`: strict objects, every key required,
//   no `.refine`, `.default`, or formats, and `[0-9]` in patterns;
// - what the api serves over HTTP (`/api/strategies`, `/api/backtests`),
//   which only TypeScript reads.

// --- The job: api to worker and back -----------------------------------------

/** A session date. A pattern, not a format: it stays a string in Python too. */
const dateString = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  .describe("A session date, YYYY-MM-DD");

/** Cash that is zero or more, up to 2 decimal places. */
const cashString = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,12})(?:\.[0-9]{1,2})?$/)
  .describe("A cash amount of zero or more with at most 2 decimal places");

/** An amount in a result: always in cents, negative for a loss. */
const amountString = z
  .string()
  .regex(/^-?[0-9]+\.[0-9]{2}$/)
  .describe("An amount in cents, negative for a loss");

/** A price per share in a result: always 6 decimal places. */
const priceString = z
  .string()
  .regex(/^[0-9]+\.[0-9]{6}$/)
  .describe("A price per share with 6 decimal places");

/** A share count in a result: always 6 decimal places. */
const quantityString = z
  .string()
  .regex(/^[0-9]+\.[0-9]{6}$/)
  .describe("A share count with 6 decimal places");

/** A ratio in a result, always 6 decimal places: 0.250000 is 25%. */
const ratioString = z
  .string()
  .regex(/^-?[0-9]+\.[0-9]{6}$/)
  .describe("A ratio with 6 decimal places: 0.250000 is 25%");

/** The fill model's cost settings (ADR 0008), as a paper portfolio has them. */
export const BacktestCostsSchema = z
  .strictObject({
    /** Slippage on market-priced fills, in basis points (1 bp = 0.01%). */
    slippageBps: z.int().min(0).max(1000),
    /** Charged once per filled order. */
    commissionPerOrder: cashString,
    /** Charged per share filled, up to 6 decimal places. */
    commissionPerShare: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,6})?$/)
      .describe("A commission per share with at most 6 decimal places"),
  })
  .meta({ id: "BacktestCosts" });
export type BacktestCosts = z.infer<typeof BacktestCostsSchema>;

/**
 * The payload of a `backtest-run` job: everything a run depends on except
 * the bars, which the worker reads from the database by `symbolId`.
 *
 * `strategy` is the stored strategy document. It is left open here on
 * purpose: the worker validates it with the generated strategy models
 * (`parse_strategy`), the same check a document gets anywhere else in
 * Python, instead of a second copy of those models generated from this file.
 */
export const BacktestJobSchema = z
  .strictObject({
    /** The `backtest_runs` row this job is for. */
    runId: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    strategy: z.record(z.string(), z.unknown()),
    symbolId: z.int().min(1),
    /** For the worker's log and its errors; the bars are found by `symbolId`. */
    ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,15}$/),
    /** First and last session dates of the run, both included. */
    from: dateString,
    to: dateString,
    startingCash: cashString,
    costs: BacktestCostsSchema,
  })
  .meta({ id: "BacktestJob" });
export type BacktestJob = z.infer<typeof BacktestJobSchema>;

/** What made the strategy act: its entry rule, its exit rule, the stop, or the target. */
export const BacktestSignalReasonSchema = z
  .enum(["entry", "exit", "stop_loss", "take_profit"])
  .meta({ id: "BacktestSignalReason" });

/**
 * - `open`: decided on the run's last bar, with no session left to fill in;
 * - `filled`;
 * - `rejected`: the books couldn't take its fill, or it had no size;
 * - `cancelled`: the symbol split while it waited.
 */
export const BacktestOrderStatusSchema = z
  .enum(["open", "filled", "rejected", "cancelled"])
  .meta({ id: "BacktestOrderStatus" });

/**
 * Why an order ended without a fill. `insufficient_cash`, `too_small`, and
 * `split` are paper trading's reasons; `unsized` is an entry whose amount
 * buys less than a millionth of a share, which paper trading refuses when
 * the order is placed.
 */
export const BacktestRejectionSchema = z
  .enum(["insufficient_cash", "too_small", "unsized", "split"])
  .meta({ id: "BacktestRejection" });

export const BacktestFillSchema = z
  .strictObject({
    rule: FillRuleSchema,
    /** Per share, raw: the price of the session it filled in. */
    price: priceString,
    /** `quantity × price`; never includes the commission. */
    notional: amountString,
    commission: amountString,
  })
  .meta({ id: "BacktestFill" });

/** An order the strategy's signal became, and what happened to it. */
export const BacktestOrderSchema = z
  .strictObject({
    /** Its place in the run, from 1. */
    id: z.int().min(1),
    /** The session whose close it was decided on. */
    placedOn: dateString,
    side: OrderSideSchema,
    reason: BacktestSignalReasonSchema,
    quantity: quantityString,
    status: BacktestOrderStatusSchema,
    rejection: BacktestRejectionSchema.nullable(),
    filledOn: dateString.nullable(),
    fill: BacktestFillSchema.nullable(),
  })
  .meta({ id: "BacktestOrder" });
export type BacktestOrder = z.infer<typeof BacktestOrderSchema>;

/** A round trip: one entry, and its exit once there is one. */
export const BacktestTradeSchema = z
  .strictObject({
    /** Shares bought. A split while held changes how many are sold. */
    quantity: quantityString,
    entryDate: dateString,
    /** Per share, raw, in the shares of the entry's day. */
    entryPrice: priceString,
    /** What the entry took from cash: notional plus commission. */
    cost: amountString,
    /** Dividends the shares earned while held. */
    dividends: amountString,
    exitDate: dateString.nullable(),
    exitPrice: priceString.nullable(),
    exitReason: BacktestSignalReasonSchema.nullable(),
    /** Proceeds less commission, plus dividends, less cost; null while open. */
    pnl: amountString.nullable(),
  })
  .meta({ id: "BacktestTrade" });
export type BacktestTrade = z.infer<typeof BacktestTradeSchema>;

/** The portfolio at one session's close. */
export const BacktestEquityPointSchema = z
  .strictObject({
    date: dateString,
    cash: amountString,
    /** Shares held at the raw close. */
    positionValue: amountString,
    /** Dividends that have gone ex and aren't paid yet. */
    dividendsReceivable: amountString,
    /** `cash + positionValue + dividendsReceivable`. */
    equity: amountString,
    /** What buy-and-hold is worth at the same close. */
    benchmarkEquity: amountString,
  })
  .meta({ id: "BacktestEquityPoint" });
export type BacktestEquityPoint = z.infer<typeof BacktestEquityPointSchema>;

/**
 * One curve measured (`services/ml/app/backtest/metrics.py` has the
 * definitions). A year is 252 sessions, the risk-free rate is zero, and
 * null means undefined, not zero.
 */
export const BacktestMetricsSchema = z
  .strictObject({
    /** Final equity over the starting cash, less one. */
    totalReturn: ratioString,
    /** Yearly growth rate; null for a run shorter than about a year. */
    cagr: ratioString.nullable(),
    /** Standard deviation of daily returns, annualised; null for one session. */
    volatility: ratioString.nullable(),
    /** Null when the equity never moved. */
    sharpe: ratioString.nullable(),
    /** Null when no session lost. */
    sortino: ratioString.nullable(),
    /** The deepest fall from a previous peak, zero or more: 0.25 is a quarter lost. */
    maxDrawdown: ratioString,
    /** Calendar days that fall lasted, peak to recovery, or to the last bar without one. */
    maxDrawdownDays: z.int().min(0),
    /** Trades with an exit: what `winRate` is a share of. */
    closedTrades: z.int().min(0),
    /** Share of them that made money after costs; null when none closed. */
    winRate: ratioString.nullable(),
    /** Share of the sessions that closed with shares held. */
    exposure: ratioString,
    /** Half of what was bought and sold over the average equity, per year. */
    turnover: ratioString.nullable(),
  })
  .meta({ id: "BacktestMetrics" });
export type BacktestMetrics = z.infer<typeof BacktestMetricsSchema>;

/**
 * The strategy measured beside its benchmark: all the starting cash in the
 * symbol from the first open to the last close, with the same costs and
 * dividends. One object, so neither is ever served without the other.
 */
export const BacktestComparisonSchema = z
  .strictObject({
    strategy: BacktestMetricsSchema,
    benchmark: BacktestMetricsSchema,
  })
  .meta({ id: "BacktestComparison" });
export type BacktestComparison = z.infer<typeof BacktestComparisonSchema>;

/**
 * What a `backtest-run` job returns. `firstBar` and `lastBar` say what the
 * run actually covered: a symbol listed after `from`, or delisted before
 * `to`, has fewer sessions than were asked for.
 */
export const BacktestResultSchema = z
  .strictObject({
    /** How many sessions the run saw: at least one. */
    bars: z.int().min(1),
    firstBar: dateString,
    lastBar: dateString,
    finalEquity: amountString,
    metrics: BacktestComparisonSchema,
    orders: z.array(BacktestOrderSchema),
    trades: z.array(BacktestTradeSchema),
    /** One point per session, oldest first. */
    equityCurve: z.array(BacktestEquityPointSchema),
  })
  .meta({ id: "BacktestResult" });
export type BacktestResult = z.infer<typeof BacktestResultSchema>;

// --- The signal job: one session of a strategy trading on paper ---------------

/**
 * The payload of a `strategy-signal` job (ROADMAP Phase 5 item 7, ADR
 * 0016): what does this strategy want at the close of `session`? The same
 * Python engine that backtests a strategy answers it, so the two can't
 * read a rule differently.
 */
export const SignalJobSchema = z
  .strictObject({
    /** The `paper_runs` row this job is for. */
    runId: BacktestJobSchema.shape.runId,
    strategy: BacktestJobSchema.shape.strategy,
    symbolId: BacktestJobSchema.shape.symbolId,
    ticker: BacktestJobSchema.shape.ticker,
    /** The first bar date to read: far enough back to warm the indicators up. */
    from: dateString,
    /**
     * The first session the paper run decides on. A price level in a rule
     * is in the shares that traded then (ADR 0013's anchor).
     */
    startedOn: dateString,
    /** The session whose close is decided on; its bar must be stored. */
    session: dateString,
    /** What the run bought and still holds; null while flat. */
    position: z
      .strictObject({
        /** Per share, raw, as it filled. */
        entryPrice: priceString,
        /** The session it filled in. */
        entryDate: dateString,
      })
      .meta({ id: "SignalPosition" })
      .nullable(),
  })
  .meta({ id: "SignalJob" });
export type SignalJob = z.infer<typeof SignalJobSchema>;

/** What the strategy wants done at the next open, and which rule said so. */
export const StrategySignalSchema = z
  .strictObject({
    side: OrderSideSchema,
    reason: BacktestSignalReasonSchema,
  })
  .meta({ id: "StrategySignal" });
export type StrategySignal = z.infer<typeof StrategySignalSchema>;

/** What a `strategy-signal` job returns; a null signal is "do nothing". */
export const SignalResultSchema = z
  .strictObject({
    session: dateString,
    signal: StrategySignalSchema.nullable(),
  })
  .meta({ id: "SignalResult" });
export type SignalResult = z.infer<typeof SignalResultSchema>;

/**
 * Both ends of the two jobs Python works, in one document, so one JSON
 * Schema file (and one generated Python module) carries them. Nothing
 * sends this shape.
 */
export const BacktestContractSchema = z
  .strictObject({
    job: BacktestJobSchema,
    result: BacktestResultSchema,
    signalJob: SignalJobSchema,
    signalResult: SignalResultSchema,
  })
  .meta({ id: "BacktestContract" });

// --- Strategies over HTTP -----------------------------------------------------

/** Path of `/api/strategies/{id}`. */
export const StrategyIdParamSchema = z.object({ id: z.uuid() });

/** Body of `POST /api/strategies`. */
export const CreateStrategyBodySchema = z
  .object({
    /** Trimmed, one line; unique among the user's strategies. */
    name: oneLineName(64),
    definition: StrategyDefinitionSchema,
  })
  .meta({ id: "CreateStrategyBody" });

/**
 * Body of `PUT /api/strategies/{id}`: the whole strategy, name and document.
 * Runs already made keep the document they ran.
 */
export const UpdateStrategyBodySchema = CreateStrategyBodySchema.meta({
  id: "UpdateStrategyBody",
});

/** A stored strategy: a name and the document (ADR 0012). */
export const StrategySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    definition: StrategyDefinitionSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Strategy" });
export type Strategy = z.infer<typeof StrategySchema>;

/** Body of `GET /api/strategies`, newest first. */
export const StrategyListSchema = z
  .object({ strategies: z.array(StrategySchema) })
  .meta({ id: "StrategyList" });
export type StrategyList = z.infer<typeof StrategyListSchema>;

// --- Backtest runs over HTTP --------------------------------------------------

/** Query of `GET /api/backtests`. */
export const BacktestListQuerySchema = z.object({
  /** Only the runs of this strategy. */
  strategyId: z.uuid().optional(),
});

/** Path of `/api/backtests/{id}`. */
export const BacktestIdParamSchema = z.object({ id: z.uuid() });

/**
 * Body of `POST /api/backtests`: one stored strategy over one symbol's
 * history. The cost settings default to free trading without slippage, as
 * a new paper portfolio's do.
 */
export const CreateBacktestBodySchema = z
  .object({
    strategyId: z.uuid(),
    ticker: TickerParamSchema.shape.ticker,
    /** First and last session dates, both included. */
    from: z.iso.date(),
    to: z.iso.date(),
    startingCash: cashString.refine(
      (value) => /[1-9]/.test(value),
      "Must be above zero",
    ),
    slippageBps: BacktestCostsSchema.shape.slippageBps.default(0),
    commissionPerOrder: BacktestCostsSchema.shape.commissionPerOrder.default("0"),
    commissionPerShare: BacktestCostsSchema.shape.commissionPerShare.default("0"),
  })
  .meta({ id: "CreateBacktestBody" });
export type CreateBacktestBody = z.infer<typeof CreateBacktestBodySchema>;

/**
 * - `queued`: waiting for the worker, or running in it;
 * - `completed`: its result is stored;
 * - `failed`: the worker gave up on it; `error` says why.
 */
export const BacktestStatusSchema = z
  .enum(["queued", "completed", "failed"])
  .meta({ id: "BacktestStatus" });
export type BacktestStatus = z.infer<typeof BacktestStatusSchema>;

/** A run without its result rows: what a list shows. */
export const BacktestRunSummarySchema = z
  .object({
    id: z.uuid(),
    /** Null once the strategy it ran was deleted. */
    strategyId: z.uuid().nullable(),
    /** The strategy's name when the run was asked for. */
    strategyName: z.string(),
    ticker: z.string(),
    from: z.iso.date(),
    to: z.iso.date(),
    startingCash: amountString,
    costs: BacktestCostsSchema,
    status: BacktestStatusSchema,
    /** Why it failed; null otherwise. */
    error: z.string().nullable(),
    /** The four below are null until the run has completed. */
    bars: z.int().nullable(),
    firstBar: z.iso.date().nullable(),
    lastBar: z.iso.date().nullable(),
    finalEquity: amountString.nullable(),
    /** Null until the run has completed, and for one stored before metrics existed. */
    metrics: BacktestComparisonSchema.nullable(),
    createdAt: z.iso.datetime(),
    /** When its result, or its failure, was stored. */
    finishedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "BacktestRunSummary" });
export type BacktestRunSummary = z.infer<typeof BacktestRunSummarySchema>;

/** An equity point as stored: a run from before metrics existed has no benchmark. */
export const StoredBacktestEquityPointSchema = BacktestEquityPointSchema.extend({
  benchmarkEquity: amountString.nullable(),
}).meta({ id: "StoredBacktestEquityPoint" });

/**
 * Body of `GET /api/backtests/{id}`: the run, the document it ran (as it
 * was then, whatever the strategy says now), and its result. The three
 * lists are empty until the run has completed.
 */
export const BacktestRunSchema = BacktestRunSummarySchema.extend({
  definition: StrategyDefinitionSchema,
  orders: z.array(BacktestOrderSchema),
  trades: z.array(BacktestTradeSchema),
  equityCurve: z.array(StoredBacktestEquityPointSchema),
}).meta({ id: "BacktestRun" });
export type BacktestRun = z.infer<typeof BacktestRunSchema>;

/** Body of `GET /api/backtests`, newest first. */
export const BacktestRunListSchema = z
  .object({ runs: z.array(BacktestRunSummarySchema) })
  .meta({ id: "BacktestRunList" });
export type BacktestRunList = z.infer<typeof BacktestRunListSchema>;
