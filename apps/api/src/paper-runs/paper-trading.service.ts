import {
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type PlaceOrderBody,
  type Portfolio,
  SignalJobSchema,
  SignalResultSchema,
  type StrategyDefinition,
  type StrategySignal,
} from '@astraq/shared';
import { shiftDays } from '../common/dates';
import { decimal, format, PRICE_PLACES, round, ZERO } from '../common/decimal';
import { errorMessage } from '../common/error-message';
import type { JobOutcome } from '../common/outcome-worker';
import {
  LAST_CLOSE_DAYS_BACK,
  MarketCalendarService,
} from '../market-data/market-calendar.service';
import { OrdersRepository } from '../portfolios/orders.repository';
import { OrdersService } from '../portfolios/orders.service';
import { PortfoliosService } from '../portfolios/portfolios.service';
import { storedDefinition } from '../strategies/strategies.service';
import {
  isRegularSession,
  lastClosedSession,
  sessionDate,
} from '../trading/market-hours';
import {
  entryAmount,
  runPosition,
  type RunPosition,
} from '../trading/strategy-order';
import {
  type DecidePayload,
  paperOrderKey,
  WARM_UP_DAYS,
} from './paper-run.jobs';
import { PaperRunQueue } from './paper-run.queue';
import {
  type NewDecision,
  PaperRunsRepository,
  type TradingRun,
} from './paper-runs.repository';

/** What a `paper-decide` job did, kept on it in Redis. */
export type DecideResult = {
  runId: string;
  session: string;
  /** `skipped`: the run was stopped, or the session already has its decision. */
  outcome: NewDecision['outcome'] | 'skipped';
};

/**
 * The daily work of strategies trading on paper (ROADMAP Phase 5 item 7,
 * ADR 0016), in the worker process. After a session's bars are stored,
 * `ask` puts a question to the Python engine for each run; when the answer
 * is back, `decide` turns it into an order through the order path everyone
 * uses, guards included. Both are safe to run twice.
 */
@Injectable()
export class PaperTradingService {
  private readonly logger = new Logger(PaperTradingService.name);

  constructor(
    private readonly runs: PaperRunsRepository,
    private readonly portfolios: PortfoliosService,
    private readonly orders: OrdersService,
    private readonly orderRows: OrdersRepository,
    private readonly calendar: MarketCalendarService,
    private readonly queue: PaperRunQueue,
  ) {}

  /**
   * Enqueues a signal job for every run that is to decide on `session`.
   * Reading a run's portfolio settles it, so the order it placed yesterday
   * has met today's bar before anyone asks what it holds.
   *
   * One run that fails doesn't stop the others. The job then fails, and its
   * retry asks again for the ones still undecided; asking twice for one
   * adds nothing.
   */
  async ask(
    session: string,
    now = new Date(),
  ): Promise<{ session: string; asked: number }> {
    const runs = await this.runs.findUndecided(session);
    const failures: string[] = [];
    for (const run of runs) {
      try {
        const { position } = await this.books(run, now);
        await this.queue.enqueue(
          // Parsed on the way out: another language reads it.
          SignalJobSchema.parse({
            runId: run.id,
            strategy: definitionOf(run),
            symbolId: run.symbolId,
            ticker: run.ticker,
            from: shiftDays(run.startedOn, -WARM_UP_DAYS),
            startedOn: run.startedOn,
            session,
            position: position && {
              entryPrice: format(round(decimal(position.entryPrice), PRICE_PLACES)),
              entryDate: position.entryDate,
            },
          }),
        );
      } catch (error) {
        this.logger.error(`Paper run ${run.id}: ${errorMessage(error)}`);
        failures.push(`${run.id}: ${errorMessage(error)}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `${failures.length} of ${runs.length} paper runs not asked: ${failures[0]}`,
      );
    }
    return { session, asked: runs.length };
  }

  /** Acts on what the signal job left behind, and records it. */
  async decide(
    { runId, session }: DecidePayload,
    outcome: JobOutcome,
    now = new Date(),
  ): Promise<DecideResult> {
    const run = await this.runs.findToDecide(runId, session);
    if (!run) return { runId, session, outcome: 'skipped' };
    const decision = await this.decision(run, session, outcome, now);
    const recorded = await this.runs.record(runId, session, decision);
    return { runId, session, outcome: recorded ? decision.outcome : 'skipped' };
  }

  private async decision(
    run: TradingRun,
    session: string,
    outcome: JobOutcome,
    now: Date,
  ): Promise<NewDecision> {
    if (outcome.values.length === 0) {
      return {
        outcome: 'failed',
        detail: outcome.failures[0] ?? 'The signal job ended without an answer',
      };
    }
    const parsed = SignalResultSchema.safeParse(outcome.values[0]);
    if (!parsed.success) {
      return {
        outcome: 'failed',
        detail: `The worker gave an answer this build can't read: ${parsed.error.message}`,
      };
    }
    const { signal } = parsed.data;
    if (signal === null) return { outcome: 'hold' };
    const { reason } = signal;

    // An earlier try of this job placed the order and died before saying so.
    const key = paperOrderKey(run.id, session);
    const placed = await this.orderRows.findIdByKey(run.portfolioId, key);
    if (placed !== null) return { outcome: 'ordered', reason, orderId: placed };

    // Decided on `session`'s close, an order belongs in the next open. Once
    // that has passed, a market order would fill at a price the backtest
    // never gets (yesterday's close), so there is none.
    if (!(await this.isNight(session, now))) {
      return {
        outcome: 'missed',
        reason,
        detail: 'The answer came after the next session had opened, too late to trade on',
      };
    }

    const body = await this.order(run, signal, now);
    if (typeof body === 'string') return { outcome: 'refused', reason, detail: body };
    try {
      const { order } = await this.orders.place(
        run.userId,
        run.portfolioId,
        key,
        body,
        now,
      );
      return { outcome: 'ordered', reason, orderId: order.id };
    } catch (error) {
      // The guards at placement, the same ones the ticket meets.
      if (!(error instanceof UnprocessableEntityException)) throw error;
      return { outcome: 'refused', reason, detail: error.message };
    }
  }

  /** Whether `now` is between `session`'s close and the next open. */
  private async isNight(session: string, now: Date): Promise<boolean> {
    const calendar = await this.calendar.around(now, LAST_CLOSE_DAYS_BACK);
    return (
      !isRegularSession(now, calendar) &&
      lastClosedSession(now, calendar).date === session
    );
  }

  /** The order a signal asks for, or why there can't be one. */
  private async order(
    run: TradingRun,
    { side }: StrategySignal,
    now: Date,
  ): Promise<PlaceOrderBody | string> {
    const { portfolio, position } = await this.books(run, now);
    const market = { ticker: run.ticker, side, type: 'market' as const };
    if (side === 'sell') {
      // Sold by hand since the question was asked.
      if (!position) return 'The portfolio no longer holds the shares';
      return { ...market, quantity: position.quantity };
    }
    if (portfolio.equity === null) {
      return 'A position in the portfolio has no price, so its equity is unknown';
    }
    const amount = entryAmount(definitionOf(run).sizing, decimal(portfolio.equity));
    return { ...market, amount };
  }

  /** The run's portfolio, settled, and what of it is the run's. */
  private async books(
    run: TradingRun,
    now: Date,
  ): Promise<{ portfolio: Portfolio; position: RunPosition | null }> {
    const portfolio = await this.portfolios.get(run.userId, run.portfolioId, now);
    const [orders, splits] = await Promise.all([
      this.runs.findOrders(run.id),
      this.runs.findSplits(run.symbolId, sessionDate(now)),
    ]);
    const held = portfolio.positions.find(({ ticker }) => ticker === run.ticker);
    return {
      portfolio,
      position: runPosition(orders, splits, held ? decimal(held.quantity) : ZERO),
    };
  }
}

const definitionOf = (run: TradingRun): StrategyDefinition =>
  storedDefinition({ id: run.id, definition: run.definition });
