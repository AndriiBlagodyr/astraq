import { Injectable } from '@nestjs/common';
import type {
  PaperDecision,
  PaperRunListQuerySchema,
  StrategyDefinition,
} from '@astraq/shared';
import type { z } from 'zod';
import { toIsoDate, utcMidnight } from '../common/dates';
import { ConflictError, NotFoundError } from '../common/domain-errors';
import { lower, upper } from '../common/enum-case';
import { isUniqueViolation } from '../common/prisma-errors';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import {
  orderColumns,
  type OrderRow,
  toOrderRow,
} from '../portfolios/orders.repository';
import type { RunOrder, RunSplit } from '../trading/strategy-order';

/** Thrown when the portfolio already trades the symbol for a run: a 409. */
export class PaperRunExistsError extends ConflictError {
  constructor(ticker: string) {
    super(`A strategy is already trading ${ticker} in this portfolio. Stop it first.`);
    this.name = 'PaperRunExistsError';
  }
}

/** Thrown when the run doesn't exist or belongs to someone else: a 404. */
export class PaperRunNotFoundError extends NotFoundError {
  constructor(id: string) {
    super(`Paper run ${id} not found`);
    this.name = 'PaperRunNotFoundError';
  }
}

export interface NewPaperRun {
  strategyId: string;
  strategyName: string;
  definition: StrategyDefinition;
  portfolioId: string;
  symbolId: number;
  ticker: string;
  startedOn: string;
}

export type PaperRunFilter = z.infer<typeof PaperRunListQuerySchema>;

export interface PaperDecisionRow {
  session: string;
  outcome: PaperDecision['outcome'];
  reason: PaperDecision['reason'];
  detail: string | null;
  order: OrderRow | null;
  decidedAt: Date;
}

/** A run as its owner reads it, with its newest decisions, newest first. */
export interface PaperRunRow {
  id: string;
  strategyId: string | null;
  strategyName: string;
  /** As stored: the document the run trades. */
  definition: unknown;
  /** As stored: what the strategy says now; null once it is deleted. */
  currentDefinition: unknown;
  portfolioId: string;
  portfolioName: string;
  ticker: string;
  startedOn: string;
  createdAt: Date;
  stoppedAt: Date | null;
  decisions: PaperDecisionRow[];
}

/** A run as the worker trades it. */
export interface TradingRun {
  id: string;
  userId: string;
  portfolioId: string;
  symbolId: number;
  ticker: string;
  definition: unknown;
  startedOn: string;
}

/** What to record about a session. */
export type NewDecision =
  | { outcome: 'hold' }
  | { outcome: 'failed'; detail: string }
  | {
      outcome: 'refused' | 'missed';
      reason: NonNullable<PaperDecision['reason']>;
      detail: string;
    }
  | {
      outcome: 'ordered';
      reason: NonNullable<PaperDecision['reason']>;
      orderId: string;
    };

const LISTED_DECISIONS = 10;

const runColumns = {
  id: true,
  strategyId: true,
  strategyName: true,
  definition: true,
  portfolioId: true,
  startedOn: true,
  createdAt: true,
  stoppedAt: true,
  strategy: { select: { definition: true } },
  portfolio: { select: { name: true } },
  symbol: { select: { ticker: true } },
  decisions: {
    orderBy: { session: 'desc' },
    take: LISTED_DECISIONS,
    select: {
      session: true,
      outcome: true,
      reason: true,
      detail: true,
      decidedAt: true,
      order: { select: orderColumns },
    },
  },
} as const satisfies Prisma.PaperRunSelect;

type StoredRun = Prisma.PaperRunGetPayload<{ select: typeof runColumns }>;

const toRow = ({
  strategy,
  portfolio,
  symbol,
  decisions,
  ...run
}: StoredRun): PaperRunRow => ({
  ...run,
  currentDefinition: strategy?.definition ?? null,
  portfolioName: portfolio.name,
  ticker: symbol.ticker,
  startedOn: toIsoDate(run.startedOn),
  decisions: decisions.map((decision) => ({
    session: toIsoDate(decision.session),
    outcome: lower(decision.outcome),
    reason: decision.reason && lower(decision.reason),
    detail: decision.detail,
    decidedAt: decision.decidedAt,
    order: decision.order && toOrderRow(decision.order),
  })),
});

const tradingColumns = {
  id: true,
  userId: true,
  portfolioId: true,
  symbolId: true,
  definition: true,
  startedOn: true,
  symbol: { select: { ticker: true } },
} as const satisfies Prisma.PaperRunSelect;

const toTrading = ({
  symbol,
  ...run
}: Prisma.PaperRunGetPayload<{ select: typeof tradingColumns }>): TradingRun => ({
  ...run,
  ticker: symbol.ticker,
  startedOn: toIsoDate(run.startedOn),
});

/** Postgres text can't hold NUL, and a detail is shown in a table cell. */
const storable = (detail: string) =>
  detail.replaceAll('\u0000', '').slice(0, 500) || 'No reason given';

/**
 * Strategies trading on paper. What a user asks for takes their `userId` in
 * the WHERE clause; what the worker reads and writes takes the run's id.
 */
@Injectable()
export class PaperRunsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Starts a run; the caller has checked that everything it names is the user's. */
  async create(userId: string, run: NewPaperRun): Promise<PaperRunRow> {
    const { ticker, definition, startedOn, ...data } = run;
    try {
      const created = await this.prisma.paperRun.create({
        data: {
          ...data,
          userId,
          definition: definition as unknown as Prisma.InputJsonValue,
          startedOn: utcMidnight(startedOn),
        },
        select: runColumns,
      });
      return toRow(created);
    } catch (error) {
      if (isUniqueViolation(error)) throw new PaperRunExistsError(ticker);
      throw error;
    }
  }

  /** The user's runs: the trading ones first, then newest first. */
  async findAll(userId: string, filter: PaperRunFilter): Promise<PaperRunRow[]> {
    const runs = await this.prisma.paperRun.findMany({
      where: { ...filter, userId },
      select: runColumns,
      orderBy: [{ stoppedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 100,
    });
    return runs.map(toRow);
  }

  /** The portfolios where one of these runs has an order that may have filled since. */
  async findUnsettled(userId: string, filter: PaperRunFilter): Promise<string[]> {
    const runs = await this.prisma.paperRun.findMany({
      where: {
        ...filter,
        userId,
        decisions: { some: { order: { status: 'OPEN' } } },
      },
      select: { portfolioId: true },
      distinct: ['portfolioId'],
    });
    return runs.map((run) => run.portfolioId);
  }

  /** Stops a run, once: stopping a stopped one changes nothing. */
  async stop(userId: string, id: string, at: Date): Promise<PaperRunRow> {
    await this.prisma.paperRun.updateMany({
      where: { id, userId, stoppedAt: null },
      data: { stoppedAt: at },
    });
    const run = await this.prisma.paperRun.findFirst({
      where: { id, userId },
      select: runColumns,
    });
    if (!run) throw new PaperRunNotFoundError(id);
    return toRow(run);
  }

  /** Whether the symbol is one that still gets daily bars. */
  async isListed(symbolId: number): Promise<boolean> {
    const count = await this.prisma.symbol.count({
      where: { id: symbolId, active: true },
    });
    return count === 1;
  }

  /** The runs that are to decide on a session and haven't, oldest first. */
  async findUndecided(session: string): Promise<TradingRun[]> {
    const date = utcMidnight(session);
    const runs = await this.prisma.paperRun.findMany({
      where: {
        stoppedAt: null,
        startedOn: { lte: date },
        decisions: { none: { session: date } },
      },
      select: tradingColumns,
      orderBy: { id: 'asc' },
    });
    return runs.map(toTrading);
  }

  /** One run, if it is still to decide on the session; null otherwise. */
  async findToDecide(id: string, session: string): Promise<TradingRun | null> {
    const run = await this.prisma.paperRun.findFirst({
      where: {
        id,
        stoppedAt: null,
        decisions: { none: { session: utcMidnight(session) } },
      },
      select: tradingColumns,
    });
    return run && toTrading(run);
  }

  /** The orders a run has placed, oldest first, with their fills. */
  async findOrders(runId: string): Promise<RunOrder[]> {
    const decisions = await this.prisma.paperDecision.findMany({
      where: { runId, orderId: { not: null } },
      orderBy: { session: 'asc' },
      select: { order: { select: orderColumns } },
    });
    return decisions.map(({ order }) => {
      const { side, quantity, fill } = toOrderRow(order!);
      return {
        side,
        fill: fill && { price: fill.price, quantity, sessionDate: fill.sessionDate },
      };
    });
  }

  /** The symbol's splits that have gone ex by `today`, oldest first. */
  async findSplits(symbolId: number, today: string): Promise<RunSplit[]> {
    const splits = await this.prisma.corporateAction.findMany({
      where: {
        symbolId,
        type: 'SPLIT',
        exDate: { lte: utcMidnight(today) },
        splitFrom: { gt: 0 },
        splitTo: { gt: 0 },
      },
      orderBy: { exDate: 'asc' },
    });
    return splits.map((split) => ({
      exDate: toIsoDate(split.exDate),
      from: split.splitFrom!.toFixed(),
      to: split.splitTo!.toFixed(),
    }));
  }

  /** Records a session's decision, once; false when it already has one. */
  async record(
    runId: string,
    session: string,
    decision: NewDecision,
  ): Promise<boolean> {
    const { count } = await this.prisma.paperDecision.createMany({
      data: {
        runId,
        session: utcMidnight(session),
        outcome: upper(decision.outcome),
        reason: 'reason' in decision ? upper(decision.reason) : null,
        detail: 'detail' in decision ? storable(decision.detail) : null,
        orderId: 'orderId' in decision ? decision.orderId : null,
      },
      skipDuplicates: true,
    });
    return count === 1;
  }
}
