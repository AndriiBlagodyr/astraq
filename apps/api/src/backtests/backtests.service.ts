import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BacktestComparisonSchema,
  BacktestJobSchema,
  BacktestOrderSchema,
  type BacktestRun,
  type BacktestRunList,
  type BacktestRunSummary,
  BacktestTradeSchema,
  type CreateBacktestBody,
  StoredBacktestEquityPointSchema,
} from '@astraq/shared';
import { z } from 'zod';
import { errorMessage } from '../common/error-message';
import { storedDefinition, StrategiesService } from '../strategies/strategies.service';
import { resolveTicker } from '../symbols/resolve-ticker';
import { SymbolsRepository } from '../symbols/symbols.repository';
import { BacktestQueue } from './backtest.queue';
import {
  type BacktestRunRow,
  BacktestsRepository,
} from './backtests.repository';

const toSummary = (row: BacktestRunRow): BacktestRunSummary => ({
  id: row.id,
  strategyId: row.strategyId,
  strategyName: row.strategyName,
  ticker: row.ticker,
  from: row.from,
  to: row.to,
  startingCash: row.startingCash,
  costs: {
    slippageBps: row.slippageBps,
    commissionPerOrder: row.commissionPerOrder,
    commissionPerShare: row.commissionPerShare,
  },
  status: row.status,
  error: row.error,
  bars: row.bars,
  firstBar: row.firstBar,
  lastBar: row.lastBar,
  finalEquity: row.finalEquity,
  metrics: BacktestComparisonSchema.nullable().parse(row.metrics),
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

const ResultRowsSchema = z.object({
  orders: z.array(BacktestOrderSchema),
  trades: z.array(BacktestTradeSchema),
  equityCurve: z.array(StoredBacktestEquityPointSchema),
});

/**
 * Backtest runs (ROADMAP Phase 5 item 4). The api's part of a run is its
 * two ends: it validates the request and enqueues the job here, and stores
 * what the Python worker returns (`BacktestResultsProcessor`). The run
 * itself is `services/ml`'s, the one backtest engine.
 */
@Injectable()
export class BacktestsService {
  private readonly logger = new Logger(BacktestsService.name);

  constructor(
    private readonly backtests: BacktestsRepository,
    private readonly strategies: StrategiesService,
    private readonly symbols: SymbolsRepository,
    private readonly queue: BacktestQueue,
  ) {}

  /** The newest runs, of one strategy when `strategyId` is given. */
  async list(userId: string, strategyId?: string): Promise<BacktestRunList> {
    const rows = await this.backtests.findAll(userId, strategyId);
    return { runs: rows.map(toSummary) };
  }

  /** A run with its result; 404 when it isn't the user's. */
  async get(userId: string, id: string): Promise<BacktestRun> {
    const run = await this.backtests.findOne(userId, id);
    if (!run) throw new NotFoundException(`Backtest ${id} not found`);
    const rows = ResultRowsSchema.parse({
      orders: run.orders,
      trades: run.trades,
      equityCurve: run.equityCurve,
    });
    return {
      ...toSummary(run),
      definition: storedDefinition({ id: run.id, definition: run.definition }),
      ...rows,
    };
  }

  /**
   * Stores a `queued` run and enqueues its job. The run keeps the strategy's
   * document as it is now: editing the strategy later doesn't change what
   * this result was the result of.
   *
   * A symbol is taken whether or not it is still active: a delisted one
   * keeps its bars, and a backtest over the years it traded is the point
   * (ADR 0013). Whether the range holds any bars is the worker's to say,
   * as a failed run, since it is the one that reads them.
   */
  async create(
    userId: string,
    body: CreateBacktestBody,
  ): Promise<BacktestRunSummary> {
    if (body.from > body.to) {
      throw new BadRequestException('`from` is after `to`');
    }
    const strategy = await this.strategies.find(userId, body.strategyId);
    const definition = storedDefinition(strategy);
    const { ticker, symbolId } = await resolveTicker(this.symbols, body.ticker);

    const run = await this.backtests.create(userId, {
      strategyId: strategy.id,
      strategyName: strategy.name,
      definition,
      symbolId,
      from: body.from,
      to: body.to,
      startingCash: body.startingCash,
      slippageBps: body.slippageBps,
      commissionPerOrder: body.commissionPerOrder,
      commissionPerShare: body.commissionPerShare,
    });

    try {
      await this.queue.enqueue(
        // Parsed on the way out: the worker reads this in another language,
        // and a payload it would refuse should fail here, in the request.
        BacktestJobSchema.parse({
          runId: run.id,
          strategy: definition,
          symbolId,
          ticker,
          from: body.from,
          to: body.to,
          startingCash: body.startingCash,
          costs: {
            slippageBps: body.slippageBps,
            commissionPerOrder: body.commissionPerOrder,
            commissionPerShare: body.commissionPerShare,
          },
        }),
      );
    } catch (error) {
      // A run nobody will work must not sit there as `queued`.
      this.logger.error(`Backtest ${run.id} not enqueued: ${errorMessage(error)}`);
      await this.backtests.fail(run.id, 'The job queue could not be reached');
      throw new ServiceUnavailableException(
        'The job queue could not be reached; the backtest was not started',
      );
    }
    return toSummary(run);
  }
}
