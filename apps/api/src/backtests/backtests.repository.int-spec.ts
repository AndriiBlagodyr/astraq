import type { BacktestMetrics, BacktestResult } from '@astraq/shared';
import { PrismaService } from '../database/prisma.service';
import {
  StrategiesRepository,
  StrategyNameTakenError,
  StrategyNotFoundError,
} from '../strategies/strategies.repository';
import { BacktestsRepository, type NewBacktestRun } from './backtests.repository';

// Runs against a real database (`pnpm --filter @astraq/api test:integration`).
// Verifies that a result comes back as it was stored, the metrics and the
// benchmark included, and what the CHECK constraints refuse.
describe('BacktestsRepository (database)', () => {
  const prisma = new PrismaService();
  const repo = new BacktestsRepository(prisma);
  const EMAIL = 'itest-backtests@veracand.test';
  const TICKER = 'ITBTA';

  let userId: string;
  let run: NewBacktestRun;

  const strategy: BacktestMetrics = {
    totalReturn: '-0.012345',
    cagr: null,
    volatility: '0.200000',
    sharpe: '-0.500000',
    sortino: '-0.700000',
    maxDrawdown: '0.050000',
    maxDrawdownDays: 1,
    closedTrades: 1,
    winRate: '0.000000',
    exposure: '0.500000',
    turnover: '12.000000',
  };
  const result: BacktestResult = {
    bars: 1,
    firstBar: '2024-01-02',
    lastBar: '2024-01-02',
    finalEquity: '9876.55',
    metrics: {
      strategy,
      benchmark: { ...strategy, winRate: null, closedTrades: 0 },
    },
    orders: [],
    trades: [],
    equityCurve: [
      {
        date: '2024-01-02',
        cash: '9876.55',
        positionValue: '0.00',
        dividendsReceivable: '0.00',
        equity: '9876.55',
        benchmarkEquity: '10100.10',
      },
    ],
  };

  async function cleanup() {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    await prisma.symbol.deleteMany({ where: { ticker: TICKER } });
  }

  beforeAll(async () => {
    await cleanup();
    const user = await prisma.user.create({
      data: {
        email: EMAIL,
        passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$dGVzdA$dGVzdGhhc2g',
      },
    });
    userId = user.id;
    const symbol = await prisma.symbol.create({
      data: { ticker: TICKER, name: 'Test', exchange: 'XTST' },
    });
    // The repository stores the document as given; what it says is not its concern.
    const definition = {} as NewBacktestRun['definition'];
    const stored = await prisma.strategy.create({
      data: { userId, name: 'Stored', definition: {} },
    });
    run = {
      strategyId: stored.id,
      strategyName: 'Stored',
      definition,
      symbolId: symbol.id,
      from: '2024-01-02',
      to: '2024-01-03',
      startingCash: '10000',
      slippageBps: 0,
      commissionPerOrder: '0',
      commissionPerShare: '0',
    };
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('stores a result once and reads it back, metrics and benchmark included', async () => {
    const { id, metrics } = await repo.create(userId, run);
    expect(metrics).toBeNull();

    await expect(repo.complete(id, result)).resolves.toBe(true);
    await expect(repo.complete(id, result)).resolves.toBe(false);

    const stored = await repo.findOne(userId, id);
    expect(stored).toMatchObject({
      status: 'completed',
      finalEquity: '9876.55',
      metrics: result.metrics,
      equityCurve: result.equityCurve,
    });
    const [listed] = await repo.findAll(userId);
    expect(listed!.metrics).toEqual(result.metrics);
  });

  it('refuses metrics on a run that did not complete', async () => {
    const { id } = await repo.create(userId, run);

    await expect(
      prisma.backtestRun.update({ where: { id }, data: { metrics: {} } }),
    ).rejects.toThrow('backtest_runs_metrics_check');

    await repo.fail(id, 'No bars stored');
    const failed = await repo.findOne(userId, id);
    expect(failed).toMatchObject({ status: 'failed', metrics: null, equityCurve: [] });
  });

  it('updates and deletes a strategy, and keeps its runs as they ran', async () => {
    const strategies = new StrategiesRepository(prisma);
    const definition = {} as NewBacktestRun['definition'];
    const other = '019a0000-0000-7000-8000-00000000dead';
    const { id } = await strategies.create(userId, 'Mine', definition);
    const mine = await repo.create(userId, {
      ...run,
      strategyId: id,
      strategyName: 'Mine',
    });
    expect((await repo.findAll(userId, id)).map((row) => row.id)).toEqual([mine.id]);

    await expect(
      strategies.update(userId, id, 'Stored', definition),
    ).rejects.toThrow(StrategyNameTakenError);
    await expect(
      strategies.update(other, id, 'Theirs', definition),
    ).rejects.toThrow(StrategyNotFoundError);
    await expect(
      strategies.update(userId, id, 'Renamed', definition),
    ).resolves.toMatchObject({ id, name: 'Renamed' });

    await expect(strategies.delete(other, id)).rejects.toThrow(StrategyNotFoundError);
    await strategies.delete(userId, id);
    await expect(strategies.findOne(userId, id)).resolves.toBeNull();
    await expect(repo.findOne(userId, mine.id)).resolves.toMatchObject({
      strategyId: null,
      strategyName: 'Mine',
    });
  });
});
