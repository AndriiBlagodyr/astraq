import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { signJwt } from '../auth/jwt';
import { CacheStore, NoCacheStore } from '../common/cache-store';
import { env } from '../common/env';
import { AllExceptionsFilter } from '../common/filters/http-exception.filter';
import { PrismaService } from '../database/prisma.service';
import {
  StrategiesRepository,
  StrategyNameTakenError,
  StrategyNotFoundError,
} from '../strategies/strategies.repository';
import { SymbolsRepository } from '../symbols/symbols.repository';
import { BacktestQueue } from './backtest.queue';
import { BacktestsModule } from './backtests.module';
import { BacktestsRepository } from './backtests.repository';

// The HTTP layer of `/strategies` and `/backtests`: the guard, validation,
// what is enqueued, and how each outcome maps to a status. The queue and
// the Python worker are covered where they run for real.
describe('StrategiesController and BacktestsController', () => {
  let app: INestApplication;
  const strategies = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  const backtests = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    fail: vi.fn(),
  };
  const symbols = { findIdByTicker: vi.fn() };
  const queue = { enqueue: vi.fn() };

  const USER = '019a0000-0000-7000-8000-000000000001';
  const STRATEGY = '019a0000-0000-7000-8000-0000000000aa';
  const RUN = '019a0000-0000-7000-8000-0000000000bb';
  const bearer = `Bearer ${signJwt(USER, 'sid', env.JWT_SECRET, Math.floor(Date.now() / 1000))}`;

  const definition = (
    JSON.parse(
      readFileSync(
        resolve(__dirname, '../../../../packages/shared/fixtures/strategies.json'),
        'utf8',
      ),
    ) as { valid: Record<string, unknown> }
  ).valid['sma crossover'];
  const at = new Date('2026-12-04T10:00:00Z');
  const strategyRow = {
    id: STRATEGY,
    name: 'Crossover',
    definition,
    createdAt: at,
    updatedAt: at,
  };
  const runRow = {
    id: RUN,
    strategyId: STRATEGY,
    strategyName: 'Crossover',
    ticker: 'AAPL',
    from: '2020-01-02',
    to: '2024-12-31',
    startingCash: '10000.00',
    slippageBps: 5,
    commissionPerOrder: '1',
    commissionPerShare: '0',
    status: 'queued' as const,
    error: null,
    bars: null,
    firstBar: null,
    lastBar: null,
    finalEquity: null,
    metrics: null,
    createdAt: at,
    finishedAt: null,
  };
  const body = {
    strategyId: STRATEGY,
    ticker: 'aapl',
    from: '2020-01-02',
    to: '2024-12-31',
    startingCash: '10000',
    slippageBps: 5,
    commissionPerOrder: '1',
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [BacktestsModule],
      providers: [{ provide: APP_PIPE, useClass: ZodValidationPipe }],
    })
      .overrideProvider(CacheStore)
      .useValue(new NoCacheStore())
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(StrategiesRepository)
      .useValue(strategies)
      .overrideProvider(BacktestsRepository)
      .useValue(backtests)
      .overrideProvider(SymbolsRepository)
      .useValue(symbols)
      .overrideProvider(BacktestQueue)
      .useValue(queue)
      .compile();

    app = module.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    strategies.findOne.mockResolvedValue(strategyRow);
    symbols.findIdByTicker.mockResolvedValue(7);
    backtests.create.mockResolvedValue(runRow);
  });

  it('rejects requests without a bearer token', async () => {
    await request(app.getHttpServer()).get('/strategies').expect(401);
    await request(app.getHttpServer()).post('/backtests').send(body).expect(401);
    expect(backtests.create).not.toHaveBeenCalled();
  });

  it('stores a valid strategy document under the user', async () => {
    strategies.create.mockResolvedValueOnce(strategyRow);

    const res = await request(app.getHttpServer())
      .post('/strategies')
      .set('Authorization', bearer)
      .send({ name: '  Crossover ', definition })
      .expect(201);

    expect(strategies.create).toHaveBeenCalledWith(USER, 'Crossover', definition);
    expect(res.body).toEqual({
      id: STRATEGY,
      name: 'Crossover',
      definition,
      createdAt: '2026-12-04T10:00:00.000Z',
      updatedAt: '2026-12-04T10:00:00.000Z',
    });
  });

  it('refuses a document the DSL refuses, and a name already taken', async () => {
    await request(app.getHttpServer())
      .post('/strategies')
      .set('Authorization', bearer)
      .send({ name: 'Leaky', definition: { ...(definition as object), version: 2 } })
      .expect(400);
    expect(strategies.create).not.toHaveBeenCalled();

    strategies.create.mockRejectedValueOnce(new StrategyNameTakenError('Crossover'));
    await request(app.getHttpServer())
      .post('/strategies')
      .set('Authorization', bearer)
      .send({ name: 'Crossover', definition })
      .expect(409);
  });

  it('lists and reads strategies, and hides one that is not the user’s', async () => {
    strategies.findAll.mockResolvedValueOnce([strategyRow]);
    const list = await request(app.getHttpServer())
      .get('/strategies')
      .set('Authorization', bearer)
      .expect(200);
    expect(strategies.findAll).toHaveBeenCalledWith(USER);
    expect(list.body.strategies).toHaveLength(1);

    await request(app.getHttpServer())
      .get(`/strategies/${STRATEGY}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(strategies.findOne).toHaveBeenCalledWith(USER, STRATEGY);

    strategies.findOne.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .get(`/strategies/${STRATEGY}`)
      .set('Authorization', bearer)
      .expect(404);
  });

  it('replaces a strategy, and maps a taken name and a missing row', async () => {
    const put = (change: object = {}) =>
      request(app.getHttpServer())
        .put(`/strategies/${STRATEGY}`)
        .set('Authorization', bearer)
        .send({ name: ' Faster ', definition, ...change });

    strategies.update.mockResolvedValueOnce({ ...strategyRow, name: 'Faster' });
    const res = await put().expect(200);
    expect(strategies.update).toHaveBeenCalledWith(
      USER,
      STRATEGY,
      'Faster',
      definition,
    );
    expect(res.body.name).toBe('Faster');

    strategies.update.mockClear();
    await put({ definition: { version: 1 } }).expect(400);
    expect(strategies.update).not.toHaveBeenCalled();

    strategies.update.mockRejectedValueOnce(new StrategyNameTakenError('Faster'));
    await put().expect(409);
    strategies.update.mockRejectedValueOnce(new StrategyNotFoundError(STRATEGY));
    await put().expect(404);
  });

  it('deletes a strategy, and 404s one that is not the user’s', async () => {
    const remove = () =>
      request(app.getHttpServer())
        .delete(`/strategies/${STRATEGY}`)
        .set('Authorization', bearer);

    await request(app.getHttpServer())
      .delete(`/strategies/${STRATEGY}`)
      .expect(401);
    strategies.delete.mockResolvedValueOnce(undefined);
    await remove().expect(204);
    expect(strategies.delete).toHaveBeenCalledWith(USER, STRATEGY);

    strategies.delete.mockRejectedValueOnce(new StrategyNotFoundError(STRATEGY));
    await remove().expect(404);
  });

  it('lists the runs of one strategy', async () => {
    backtests.findAll.mockResolvedValueOnce([runRow]);
    await request(app.getHttpServer())
      .get(`/backtests?strategyId=${STRATEGY}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(backtests.findAll).toHaveBeenCalledWith(USER, STRATEGY);

    await request(app.getHttpServer())
      .get('/backtests?strategyId=nope')
      .set('Authorization', bearer)
      .expect(400);
  });

  it('stores a queued run and enqueues the job the worker reads', async () => {
    const res = await request(app.getHttpServer())
      .post('/backtests')
      .set('Authorization', bearer)
      .send(body)
      .expect(202);

    expect(symbols.findIdByTicker).toHaveBeenCalledWith('AAPL');
    expect(backtests.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        strategyId: STRATEGY,
        strategyName: 'Crossover',
        definition,
        symbolId: 7,
        commissionPerShare: '0',
      }),
    );
    expect(queue.enqueue).toHaveBeenCalledWith({
      runId: RUN,
      strategy: definition,
      symbolId: 7,
      ticker: 'AAPL',
      from: '2020-01-02',
      to: '2024-12-31',
      startingCash: '10000',
      costs: { slippageBps: 5, commissionPerOrder: '1', commissionPerShare: '0' },
    });
    expect(res.body).toMatchObject({
      id: RUN,
      status: 'queued',
      ticker: 'AAPL',
      costs: { slippageBps: 5, commissionPerOrder: '1', commissionPerShare: '0' },
      finalEquity: null,
      metrics: null,
    });
  });

  it('refuses a backtest it cannot run before storing anything', async () => {
    const post = (change: object) =>
      request(app.getHttpServer())
        .post('/backtests')
        .set('Authorization', bearer)
        .send({ ...body, ...change });

    await post({ from: '2025-01-01' }).expect(400);
    await post({ startingCash: '0' }).expect(400);
    await post({ slippageBps: 5000 }).expect(400);

    strategies.findOne.mockResolvedValueOnce(null);
    await post({}).expect(404);
    symbols.findIdByTicker.mockResolvedValueOnce(null);
    await post({}).expect(404);

    expect(backtests.create).not.toHaveBeenCalled();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('marks the run failed when the queue cannot be reached', async () => {
    queue.enqueue.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await request(app.getHttpServer())
      .post('/backtests')
      .set('Authorization', bearer)
      .send(body)
      .expect(503);

    expect(backtests.fail).toHaveBeenCalledWith(RUN, 'The job queue could not be reached');
  });

  it('serves a completed run with its result, and 404s another user’s', async () => {
    const order = {
      id: 1,
      placedOn: '2020-03-02',
      side: 'buy',
      reason: 'entry',
      quantity: '10.000000',
      status: 'filled',
      rejection: null,
      filledOn: '2020-03-03',
      fill: {
        rule: 'market_open',
        price: '75.000000',
        notional: '750.00',
        commission: '1.00',
      },
    };
    const trade = {
      quantity: '10.000000',
      entryDate: '2020-03-03',
      entryPrice: '75.000000',
      cost: '751.00',
      dividends: '2.05',
      exitDate: null,
      exitPrice: null,
      exitReason: null,
      pnl: null,
    };
    const point = {
      date: '2020-03-03',
      cash: '9249.00',
      positionValue: '760.00',
      dividendsReceivable: '0.00',
      equity: '10009.00',
      benchmarkEquity: '10133.33',
    };
    const strategyMetrics = {
      totalReturn: '0.000900',
      cagr: null,
      volatility: null,
      sharpe: null,
      sortino: null,
      maxDrawdown: '0.000000',
      maxDrawdownDays: 0,
      closedTrades: 0,
      winRate: null,
      exposure: '1.000000',
      turnover: '9.441502',
    };
    const metrics = {
      strategy: strategyMetrics,
      benchmark: { ...strategyMetrics, totalReturn: '0.013333' },
    };
    backtests.findOne.mockResolvedValueOnce({
      ...runRow,
      status: 'completed',
      bars: 1,
      firstBar: '2020-03-03',
      lastBar: '2020-03-03',
      finalEquity: '10009.00',
      metrics,
      finishedAt: at,
      definition,
      orders: [order],
      trades: [trade],
      equityCurve: [point],
    });

    const res = await request(app.getHttpServer())
      .get(`/backtests/${RUN}`)
      .set('Authorization', bearer)
      .expect(200);

    expect(backtests.findOne).toHaveBeenCalledWith(USER, RUN);
    expect(res.body).toMatchObject({
      status: 'completed',
      finalEquity: '10009.00',
      metrics,
      definition,
      orders: [order],
      trades: [trade],
      equityCurve: [point],
    });

    // Stored before metrics existed: served without them, not a 500.
    backtests.findOne.mockResolvedValueOnce({
      ...runRow,
      status: 'completed',
      definition,
      orders: [],
      trades: [],
      equityCurve: [{ ...point, benchmarkEquity: null }],
    });
    const old = await request(app.getHttpServer())
      .get(`/backtests/${RUN}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(old.body.metrics).toBeNull();
    expect(old.body.equityCurve[0].benchmarkEquity).toBeNull();

    backtests.findOne.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .get(`/backtests/${RUN}`)
      .set('Authorization', bearer)
      .expect(404);

    backtests.findAll.mockResolvedValueOnce([runRow]);
    const list = await request(app.getHttpServer())
      .get('/backtests')
      .set('Authorization', bearer)
      .expect(200);
    expect(list.body.runs).toHaveLength(1);
  });
});
