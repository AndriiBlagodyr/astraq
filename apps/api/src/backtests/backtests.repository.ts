import { Injectable } from '@nestjs/common';
import type {
  BacktestComparison,
  BacktestOrder,
  BacktestResult,
  BacktestStatus,
  StrategyDefinition,
} from '@astraq/shared';
import { toIsoDate, utcMidnight } from '../common/dates';
import { lower, upper } from '../common/enum-case';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';

export interface NewBacktestRun {
  strategyId: string;
  strategyName: string;
  definition: StrategyDefinition;
  symbolId: number;
  from: string;
  to: string;
  startingCash: string;
  slippageBps: number;
  commissionPerOrder: string;
  commissionPerShare: string;
}

/** A run as stored, without its result rows. Amounts are decimal strings. */
export interface BacktestRunRow {
  id: string;
  strategyId: string | null;
  strategyName: string;
  ticker: string;
  from: string;
  to: string;
  startingCash: string;
  slippageBps: number;
  commissionPerOrder: string;
  commissionPerShare: string;
  status: BacktestStatus;
  error: string | null;
  bars: number | null;
  firstBar: string | null;
  lastBar: string | null;
  finalEquity: string | null;
  /** As stored: the worker's metrics, validated before they were written. */
  metrics: unknown;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface BacktestTradeRow {
  quantity: string;
  entryDate: string;
  entryPrice: string;
  cost: string;
  dividends: string;
  exitDate: string | null;
  exitPrice: string | null;
  exitReason: 'entry' | 'exit' | 'stop_loss' | 'take_profit' | null;
  pnl: string | null;
}

export interface BacktestEquityPointRow {
  date: string;
  cash: string;
  positionValue: string;
  dividendsReceivable: string;
  equity: string;
  benchmarkEquity: string | null;
}

/** A run with everything stored for it. */
export interface BacktestRunDetail extends BacktestRunRow {
  /** As stored: the document the run was asked to run. */
  definition: unknown;
  /** As stored: the worker's orders, validated before they were written. */
  orders: unknown;
  trades: BacktestTradeRow[];
  equityCurve: BacktestEquityPointRow[];
}

const columns = {
  id: true,
  strategyId: true,
  strategyName: true,
  fromDate: true,
  toDate: true,
  startingCash: true,
  slippageBps: true,
  commissionPerOrder: true,
  commissionPerShare: true,
  status: true,
  error: true,
  bars: true,
  firstBar: true,
  lastBar: true,
  finalEquity: true,
  metrics: true,
  createdAt: true,
  finishedAt: true,
  symbol: { select: { ticker: true } },
} as const;

type StoredRun = Prisma.BacktestRunGetPayload<{ select: typeof columns }>;

const toRow = (run: StoredRun): BacktestRunRow => ({
  id: run.id,
  strategyId: run.strategyId,
  strategyName: run.strategyName,
  ticker: run.symbol.ticker,
  from: toIsoDate(run.fromDate),
  to: toIsoDate(run.toDate),
  startingCash: run.startingCash.toFixed(2),
  slippageBps: run.slippageBps,
  commissionPerOrder: run.commissionPerOrder.toFixed(),
  commissionPerShare: run.commissionPerShare.toFixed(),
  status: lower(run.status),
  error: run.error,
  bars: run.bars,
  firstBar: run.firstBar === null ? null : toIsoDate(run.firstBar),
  lastBar: run.lastBar === null ? null : toIsoDate(run.lastBar),
  finalEquity: run.finalEquity?.toFixed(2) ?? null,
  metrics: run.metrics,
  createdAt: run.createdAt,
  finishedAt: run.finishedAt,
});

/** Postgres text can't hold NUL, and an error is shown on one screen. */
const storable = (error: string) =>
  error.replaceAll('\u0000', '').slice(0, 2000) || 'The backtest failed';

/**
 * Backtest runs and their results. The reads take the owner's `userId` and
 * put it in the WHERE clause. The two writes that end a run (`complete`,
 * `fail`) take only the run's id: they are called by the job that carries
 * the worker's answer, not by a user.
 */
@Injectable()
export class BacktestsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** A new run, `queued`. */
  async create(userId: string, run: NewBacktestRun): Promise<BacktestRunRow> {
    const created = await this.prisma.backtestRun.create({
      data: {
        userId,
        strategyId: run.strategyId,
        strategyName: run.strategyName,
        definition: run.definition as unknown as Prisma.InputJsonValue,
        symbolId: run.symbolId,
        fromDate: utcMidnight(run.from),
        toDate: utcMidnight(run.to),
        startingCash: run.startingCash,
        slippageBps: run.slippageBps,
        commissionPerOrder: run.commissionPerOrder,
        commissionPerShare: run.commissionPerShare,
      },
      select: columns,
    });
    return toRow(created);
  }

  /**
   * The user's newest runs, without their result rows; of one strategy when
   * `strategyId` is given.
   */
  async findAll(userId: string, strategyId?: string): Promise<BacktestRunRow[]> {
    const runs = await this.prisma.backtestRun.findMany({
      // Prisma reads an undefined filter as no filter.
      where: { userId, strategyId },
      select: columns,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return runs.map(toRow);
  }

  /** One of the user's runs with its trades and equity curve, or null. */
  async findOne(userId: string, id: string): Promise<BacktestRunDetail | null> {
    const run = await this.prisma.backtestRun.findFirst({
      where: { id, userId },
      select: {
        ...columns,
        definition: true,
        orders: true,
        trades: { orderBy: { seq: 'asc' } },
        equityPoints: { orderBy: { date: 'asc' } },
      },
    });
    if (!run) return null;
    return {
      ...toRow(run),
      definition: run.definition,
      orders: run.orders,
      trades: run.trades.map((trade) => ({
        quantity: trade.quantity.toFixed(6),
        entryDate: toIsoDate(trade.entryDate),
        entryPrice: trade.entryPrice.toFixed(6),
        cost: trade.cost.toFixed(2),
        dividends: trade.dividends.toFixed(2),
        exitDate: trade.exitDate === null ? null : toIsoDate(trade.exitDate),
        exitPrice: trade.exitPrice?.toFixed(6) ?? null,
        exitReason: trade.exitReason === null ? null : lower(trade.exitReason),
        pnl: trade.pnl?.toFixed(2) ?? null,
      })),
      equityCurve: run.equityPoints.map((point) => ({
        date: toIsoDate(point.date),
        cash: point.cash.toFixed(2),
        positionValue: point.positionValue.toFixed(2),
        dividendsReceivable: point.dividendsReceivable.toFixed(2),
        equity: point.equity.toFixed(2),
        benchmarkEquity: point.benchmarkEquity?.toFixed(2) ?? null,
      })),
    };
  }

  /**
   * Stores a run's result and marks it completed, all or nothing. Returns
   * false, writing nothing, when the run is no longer `queued` (or is
   * gone): the job that calls this may run twice, and the second time must
   * not add the trades again.
   */
  async complete(runId: string, result: BacktestResult): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.backtestRun.updateMany({
        where: { id: runId, status: 'QUEUED' },
        data: {
          status: 'COMPLETED',
          bars: result.bars,
          firstBar: utcMidnight(result.firstBar),
          lastBar: utcMidnight(result.lastBar),
          finalEquity: result.finalEquity,
          metrics: result.metrics satisfies BacktestComparison as Prisma.InputJsonValue,
          orders: result.orders satisfies BacktestOrder[] as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      });
      if (count === 0) return false;

      await tx.backtestTrade.createMany({
        data: result.trades.map((trade, index) => ({
          runId,
          seq: index + 1,
          quantity: trade.quantity,
          entryDate: utcMidnight(trade.entryDate),
          entryPrice: trade.entryPrice,
          cost: trade.cost,
          dividends: trade.dividends,
          exitDate: trade.exitDate === null ? null : utcMidnight(trade.exitDate),
          exitPrice: trade.exitPrice,
          exitReason: trade.exitReason === null ? null : upper(trade.exitReason),
          pnl: trade.pnl,
        })),
      });
      await tx.backtestEquityPoint.createMany({
        data: result.equityCurve.map((point) => ({
          runId,
          date: utcMidnight(point.date),
          cash: point.cash,
          positionValue: point.positionValue,
          dividendsReceivable: point.dividendsReceivable,
          equity: point.equity,
          benchmarkEquity: point.benchmarkEquity,
        })),
      });
      return true;
    });
  }

  /** Marks a `queued` run failed. False when it had already ended. */
  async fail(runId: string, error: string): Promise<boolean> {
    const { count } = await this.prisma.backtestRun.updateMany({
      where: { id: runId, status: 'QUEUED' },
      data: { status: 'FAILED', error: storable(error), finishedAt: new Date() },
    });
    return count === 1;
  }
}
