import { isDeepStrictEqual } from 'node:util';
import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { CreatePaperRunBody, PaperRun, PaperRunList } from '@astraq/shared';
import { MarketCalendarService } from '../market-data/market-calendar.service';
import { MarketDataRepository } from '../market-data/market-data.repository';
import { OnDemandCandlesService } from '../market-data/on-demand-candles.service';
import { OrdersService, toOrder } from '../portfolios/orders.service';
import { PortfoliosRepository } from '../portfolios/portfolios.repository';
import { storedDefinition, StrategiesService } from '../strategies/strategies.service';
import { resolveTicker } from '../symbols/resolve-ticker';
import { SymbolsRepository } from '../symbols/symbols.repository';
import { nextSessionToClose } from '../trading/market-hours';
import {
  type PaperRunFilter,
  type PaperRunRow,
  PaperRunsRepository,
} from './paper-runs.repository';

const toRun = ({ definition, currentDefinition, ...row }: PaperRunRow): PaperRun => ({
  ...row,
  strategyEdited:
    currentDefinition !== null && !isDeepStrictEqual(definition, currentDefinition),
  createdAt: row.createdAt.toISOString(),
  stoppedAt: row.stoppedAt?.toISOString() ?? null,
  decisions: row.decisions.map((decision) => ({
    ...decision,
    order: decision.order && toOrder(decision.order),
    decidedAt: decision.decidedAt.toISOString(),
  })),
});

/**
 * Starting, stopping, and reading strategies that trade on paper (ROADMAP
 * Phase 5 item 7). The trading itself is `PaperTradingService`, in the
 * worker process.
 */
@Injectable()
export class PaperRunsService {
  constructor(
    private readonly runs: PaperRunsRepository,
    private readonly strategies: StrategiesService,
    private readonly portfolios: PortfoliosRepository,
    private readonly orders: OrdersService,
    private readonly symbols: SymbolsRepository,
    private readonly marketData: MarketDataRepository,
    private readonly onDemand: OnDemandCandlesService,
    private readonly calendar: MarketCalendarService,
  ) {}

  /**
   * The user's runs, of one strategy or in one portfolio. A portfolio where
   * a run's order is still waiting is settled first, so an order that has
   * met its session reads as filled.
   */
  async list(userId: string, filter: PaperRunFilter): Promise<PaperRunList> {
    for (const portfolioId of await this.runs.findUnsettled(userId, filter)) {
      await this.orders.settle(userId, portfolioId);
    }
    const rows = await this.runs.findAll(userId, filter);
    return { runs: rows.map(toRun) };
  }

  /**
   * Starts a strategy on a symbol in a portfolio. The run keeps the document
   * as it is now, as a backtest does. It decides from the next close on:
   * today's while the market is open or before it opens, else the next day's.
   *
   * A symbol that gets no bars could never be decided on: a 422.
   */
  async start(
    userId: string,
    body: CreatePaperRunBody,
    now = new Date(),
  ): Promise<PaperRun> {
    const strategy = await this.strategies.find(userId, body.strategyId);
    const portfolio = await this.portfolios.findOne(userId, body.portfolioId);
    if (!portfolio) {
      throw new NotFoundException(`Portfolio ${body.portfolioId} not found`);
    }
    const { ticker, symbolId } = await resolveTicker(this.symbols, body.ticker);
    await this.onDemand.ensureCandles(symbolId);
    if (
      !(await this.runs.isListed(symbolId)) ||
      !(await this.marketData.hasCandles(symbolId))
    ) {
      throw new UnprocessableEntityException(
        `${ticker} has no daily prices coming in, so a strategy can't trade it`,
      );
    }

    const calendar = await this.calendar.around(now);
    return toRun(
      await this.runs.create(userId, {
        strategyId: strategy.id,
        strategyName: strategy.name,
        definition: storedDefinition(strategy),
        portfolioId: portfolio.id,
        symbolId,
        ticker,
        startedOn: nextSessionToClose(now, calendar).date,
      }),
    );
  }

  /**
   * Stops a run: no more decisions. What it holds stays in the portfolio,
   * and an order it has waiting stays an order; both are the owner's now.
   */
  async stop(userId: string, id: string, now = new Date()): Promise<PaperRun> {
    return toRun(await this.runs.stop(userId, id, now));
  }
}
