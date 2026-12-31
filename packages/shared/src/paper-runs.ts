import { z } from "zod";
import { BacktestSignalReasonSchema } from "./backtests";
import { TickerParamSchema } from "./market-data";
import { OrderSchema } from "./portfolios";

// A strategy trading on paper (ROADMAP Phase 5 item 7, ADR 0016), as the api
// serves it (`/api/paper-runs`). The job that asks Python for a session's
// signal is in `backtests.ts`, beside the backtest's.

/** Path of `/api/paper-runs/{id}`. */
export const PaperRunIdParamSchema = z.object({ id: z.uuid() });

/** Query of `GET /api/paper-runs`. */
export const PaperRunListQuerySchema = z.object({
  /** Only the runs of this strategy. */
  strategyId: z.uuid().optional(),
  /** Only the runs in this portfolio. */
  portfolioId: z.uuid().optional(),
});

/** Body of `POST /api/paper-runs`: a stored strategy, a symbol, a portfolio. */
export const CreatePaperRunBodySchema = z
  .object({
    strategyId: z.uuid(),
    portfolioId: z.uuid(),
    ticker: TickerParamSchema.shape.ticker,
  })
  .meta({ id: "CreatePaperRunBody" });
export type CreatePaperRunBody = z.infer<typeof CreatePaperRunBodySchema>;

/**
 * What came of one session's close:
 * - `hold`: no rule asked for anything;
 * - `ordered`: a rule did, and `order` is what it placed;
 * - `refused`: a rule did, and the portfolio's guards refused the order;
 * - `missed`: a rule did, but the answer came after the next session had
 *   opened, too late to trade on;
 * - `failed`: the strategy couldn't be asked (no bar for the session).
 */
export const PaperDecisionOutcomeSchema = z
  .enum(["hold", "ordered", "refused", "missed", "failed"])
  .meta({ id: "PaperDecisionOutcome" });
export type PaperDecisionOutcome = z.infer<typeof PaperDecisionOutcomeSchema>;

export const PaperDecisionSchema = z
  .object({
    /** The session whose close it was made on. */
    session: z.iso.date(),
    outcome: PaperDecisionOutcomeSchema,
    /** The rule that asked for a trade; null on `hold` and `failed`. */
    reason: BacktestSignalReasonSchema.nullable(),
    /** Why there is no order, on `refused`, `missed`, and `failed`. */
    detail: z.string().nullable(),
    /** The order as it stands now; null unless `ordered`. */
    order: OrderSchema.nullable(),
    decidedAt: z.iso.datetime(),
  })
  .meta({ id: "PaperDecision" });
export type PaperDecision = z.infer<typeof PaperDecisionSchema>;

/** A strategy trading one symbol in one paper portfolio. */
export const PaperRunSchema = z
  .object({
    id: z.uuid(),
    /** Null once the strategy was deleted. */
    strategyId: z.uuid().nullable(),
    /** The strategy's name when the run was started. */
    strategyName: z.string(),
    /** True when the strategy's rules were edited since: the run keeps its own. */
    strategyEdited: z.boolean(),
    portfolioId: z.uuid(),
    portfolioName: z.string(),
    ticker: z.string(),
    /** The first session whose close it decides on. */
    startedOn: z.iso.date(),
    createdAt: z.iso.datetime(),
    /** Null while it is trading. */
    stoppedAt: z.iso.datetime().nullable(),
    /** The newest 10, newest first. */
    decisions: z.array(PaperDecisionSchema),
  })
  .meta({ id: "PaperRun" });
export type PaperRun = z.infer<typeof PaperRunSchema>;

/** Body of `GET /api/paper-runs`: the trading ones first, then newest first. */
export const PaperRunListSchema = z
  .object({ runs: z.array(PaperRunSchema) })
  .meta({ id: "PaperRunList" });
export type PaperRunList = z.infer<typeof PaperRunListSchema>;
