import type { SignalJob, StrategyDefinition, StrategySignal } from '@astraq/shared';
import { utcMidnight } from '../common/dates';
import type { JobOutcome } from '../common/outcome-worker';
import { PrismaService } from '../database/prisma.service';
import { LedgerRepository } from '../ledger/ledger.repository';
import type { MarketCalendarService } from '../market-data/market-calendar.service';
import { MarketDataRepository } from '../market-data/market-data.repository';
import type { OnDemandCandlesService } from '../market-data/on-demand-candles.service';
import { OrdersRepository } from '../portfolios/orders.repository';
import { OrdersService } from '../portfolios/orders.service';
import { PortfoliosRepository } from '../portfolios/portfolios.repository';
import { PortfoliosService } from '../portfolios/portfolios.service';
import {
  StrategiesRepository,
  StrategyTradingError,
} from '../strategies/strategies.repository';
import { StrategiesService } from '../strategies/strategies.service';
import { SymbolsRepository } from '../symbols/symbols.repository';
import { paperOrderKey } from './paper-run.jobs';
import type { PaperRunQueue } from './paper-run.queue';
import { PaperRunExistsError, PaperRunsRepository } from './paper-runs.repository';
import { PaperRunsService } from './paper-runs.service';
import { PaperTradingService } from './paper-trading.service';

// A strategy trading on paper against a real database: from "start" to an
// order, its fill, and the exit, a day at a time. The queue is a stub that
// keeps the questions, and the answers are written here: what Python answers
// is `services/ml/tests/test_signals.py`'s to check.
describe('Paper trading a strategy (database)', () => {
  const prisma = new PrismaService();
  const calendar = { around: async () => null } as unknown as MarketCalendarService;
  const onDemand = { ensureCandles: async () => {} } as unknown as OnDemandCandlesService;
  const symbols = new SymbolsRepository(prisma);
  const orderRows = new OrdersRepository(prisma, new LedgerRepository());
  const orders = new OrdersService(orderRows, symbols, onDemand, calendar);
  const portfolioRows = new PortfoliosRepository(prisma, new LedgerRepository());
  const portfolios = new PortfoliosService(portfolioRows, orders);
  const strategies = new StrategiesService(new StrategiesRepository(prisma));
  const rows = new PaperRunsRepository(prisma);
  const runs = new PaperRunsService(
    rows,
    strategies,
    portfolioRows,
    orders,
    symbols,
    new MarketDataRepository(prisma),
    onDemand,
    calendar,
  );
  const asked: SignalJob[] = [];
  const enqueue = vi.fn(async (job: SignalJob) => {
    asked.push(job);
  });
  const paper = new PaperTradingService(rows, portfolios, orders, orderRows, calendar, {
    enqueue,
  } as unknown as PaperRunQueue);

  const EMAIL = 'itest-paper@veracand.test';
  const TICKER = 'ITPAP';
  const DEAD = 'ITPAPX';
  // The first week of June 2026: the session runs from 13:30 to 20:00 UTC.
  const [MON, TUE, WED, THU] = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04'];
  const at = (date: string, time: string) => new Date(`${date}T${time}:00Z`);
  const evening = (date: string) => at(date, '20:35');

  const definition = {
    version: 1,
    entry: {
      type: 'compare',
      left: { type: 'bar', field: 'close' },
      operator: 'gt',
      right: { type: 'constant', value: '50' },
    },
    exit: null,
    stopLoss: { percent: '10' },
    takeProfit: null,
    sizing: { type: 'percent_of_equity', percent: '50' },
  } as StrategyDefinition;

  let userId: string;
  let symbolId: number;
  let strategyId: string;
  let count = 0;

  const answer = (session: string, signal: StrategySignal | null): JobOutcome => ({
    values: [{ session, signal }],
    failures: [],
  });
  const buy: StrategySignal = { side: 'buy', reason: 'entry' };
  const stop: StrategySignal = { side: 'sell', reason: 'stop_loss' };

  async function cleanup() {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    await prisma.symbol.deleteMany({ where: { ticker: { in: [TICKER, DEAD] } } });
  }
  const bar = (date: string, price: string) =>
    prisma.candleDaily.create({
      data: {
        symbolId,
        ts: utcMidnight(date),
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1000n,
      },
    });
  /** A portfolio of 10,000 with the strategy started in it on Monday morning. */
  async function started(limit: string | null = null) {
    const portfolio = await portfolios.create(
      userId,
      {
        name: `Paper ${(count += 1)}`,
        startingCash: '10000',
        slippageBps: 0,
        commissionPerOrder: '0',
        commissionPerShare: '0',
        ...(limit === null ? {} : { maxOrderNotional: limit }),
      },
      at(MON, '12:00'),
    );
    const run = await runs.start(
      userId,
      { strategyId, portfolioId: portfolio.id, ticker: TICKER },
      at(MON, '15:00'),
    );
    return { portfolio, run };
  }
  const latest = async (portfolioId: string) =>
    (await runs.list(userId, { portfolioId })).runs[0]!.decisions[0]!;

  beforeAll(async () => {
    await cleanup();
    const user = await prisma.user.create({
      data: { email: EMAIL, passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$dGVzdA$dGVzdGhhc2g' },
    });
    userId = user.id;
    const [symbol] = await Promise.all([
      prisma.symbol.create({ data: { ticker: TICKER, name: 'Paper test', exchange: 'XTST' } }),
      prisma.symbol.create({ data: { ticker: DEAD, name: 'No bars', exchange: 'XTST' } }),
    ]);
    symbolId = symbol.id;
    strategyId = (await strategies.create(userId, 'Above fifty', definition)).id;
  });
  beforeEach(async () => {
    asked.length = 0;
    enqueue.mockClear();
    await prisma.paperRun.deleteMany({ where: { userId } });
    await prisma.corporateAction.deleteMany({ where: { symbolId } });
    await prisma.candleDaily.deleteMany({ where: { symbolId } });
    await bar(MON, '100');
  });
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('buys on a signal, holds, and sells its own shares across a split', async () => {
    const { portfolio, run } = await started();
    expect(run).toMatchObject({ startedOn: MON, strategyEdited: false, decisions: [] });

    // Monday evening: flat, so Python is told there is no position.
    expect(await paper.ask(MON, evening(MON))).toEqual({ session: MON, asked: 1 });
    expect(asked[0]).toMatchObject({
      runId: run.id,
      session: MON,
      startedOn: MON,
      ticker: TICKER,
      position: null,
    });
    expect(await paper.decide({ runId: run.id, session: MON }, answer(MON, buy), evening(MON))).toMatchObject({
      outcome: 'ordered',
    });
    // Half of 10,000 at 100, waiting for Tuesday's open.
    expect(await latest(portfolio.id)).toMatchObject({
      session: MON,
      outcome: 'ordered',
      reason: 'entry',
      order: { side: 'buy', quantity: '50', amount: '5000.00', status: 'open' },
    });

    // The owner buys five of their own on Tuesday; the run's 50 fill at 102.
    await bar(TUE, '102');
    await orders.place(
      userId,
      portfolio.id,
      'by-hand',
      { ticker: TICKER, side: 'buy', type: 'market', quantity: '5' },
      at(TUE, '15:00'),
    );
    await paper.ask(TUE, evening(TUE));
    expect(asked[1]!.position).toEqual({ entryPrice: '102.000000', entryDate: TUE });
    await paper.decide({ runId: run.id, session: TUE }, answer(TUE, null), evening(TUE));
    expect(await latest(portfolio.id)).toMatchObject({ outcome: 'hold', reason: null, order: null });

    // Ten for one on Wednesday, then the stop: 500 new shares, not 550.
    await prisma.corporateAction.create({
      data: { symbolId, type: 'SPLIT', exDate: utcMidnight(WED), splitFrom: '1', splitTo: '10' },
    });
    await bar(WED, '9');
    await paper.ask(WED, evening(WED));
    expect(asked[2]!.position).toEqual({ entryPrice: '102.000000', entryDate: TUE });
    await paper.decide({ runId: run.id, session: WED }, answer(WED, stop), evening(WED));
    expect(await latest(portfolio.id)).toMatchObject({
      reason: 'stop_loss',
      order: { side: 'sell', quantity: '500', status: 'open' },
    });

    await bar(THU, '8.5');
    await paper.ask(THU, evening(THU));
    expect(asked[3]!.position).toBeNull();
    const books = await portfolios.get(userId, portfolio.id, evening(THU));
    expect(books.positions).toMatchObject([{ ticker: TICKER, quantity: '50.000000' }]);
  });

  it('places one order however often a session is worked', async () => {
    const { portfolio, run } = await started();
    const decide = () =>
      paper.decide({ runId: run.id, session: MON }, answer(MON, buy), evening(MON));

    // A try that died after placing the order and before recording it.
    const { order } = await orders.place(
      userId,
      portfolio.id,
      paperOrderKey(run.id, MON),
      { ticker: TICKER, side: 'buy', type: 'market', quantity: '7' },
      evening(MON),
    );
    expect(await decide()).toMatchObject({ outcome: 'ordered' });
    expect(await decide()).toMatchObject({ outcome: 'skipped' });
    expect((await latest(portfolio.id)).order!.id).toBe(order.id);
    expect(await prisma.order.count({ where: { portfolioId: portfolio.id } })).toBe(1);
    // And a session that has its decision isn't asked about again.
    expect(await paper.ask(MON, evening(MON))).toEqual({ session: MON, asked: 0 });
  });

  it('places nothing on an answer that comes after the next open', async () => {
    const { portfolio, run } = await started();
    const late = at(TUE, '14:00');
    await paper.decide({ runId: run.id, session: MON }, answer(MON, buy), late);
    expect(await latest(portfolio.id)).toMatchObject({
      outcome: 'missed',
      reason: 'entry',
      order: null,
    });
    // Before that open it is still in time, in the small hours too.
    const other = await started();
    await paper.decide(
      { runId: other.run.id, session: MON },
      answer(MON, buy),
      at(TUE, '13:29'),
    );
    expect(await latest(other.portfolio.id)).toMatchObject({ outcome: 'ordered' });
    // A day after it was asked, the evening of another session, it is not.
    const third = await started();
    await paper.decide({ runId: third.run.id, session: MON }, answer(MON, buy), evening(TUE));
    expect(await latest(third.portfolio.id)).toMatchObject({ outcome: 'missed' });
  });

  it('records why there is no order', async () => {
    const limited = await started('1000');
    await paper.decide({ runId: limited.run.id, session: MON }, answer(MON, buy), evening(MON));
    expect(await latest(limited.portfolio.id)).toMatchObject({
      outcome: 'refused',
      reason: 'entry',
      detail: expect.stringContaining('limit of 1000.00 per order'),
    });

    const { portfolio, run } = await started();
    await paper.decide(
      { runId: run.id, session: MON },
      { values: [], failures: [`No bar stored for ${TICKER} on ${MON}`] },
      evening(MON),
    );
    expect(await latest(portfolio.id)).toMatchObject({
      outcome: 'failed',
      reason: null,
      detail: `No bar stored for ${TICKER} on ${MON}`,
    });

    const sold = await started();
    await paper.decide({ runId: sold.run.id, session: MON }, answer(MON, stop), evening(MON));
    expect(await latest(sold.portfolio.id)).toMatchObject({
      outcome: 'refused',
      detail: 'The portfolio no longer holds the shares',
    });
  });

  it('asks about the other runs when one can’t be asked, and fails for the retry', async () => {
    const first = await started();
    const second = await started();
    enqueue.mockRejectedValueOnce(new Error('Redis is away'));
    await expect(paper.ask(MON, evening(MON))).rejects.toThrow('1 of 2 paper runs not asked');
    expect(asked.map((job) => job.runId)).toEqual([second.run.id]);
    expect(first.run.id).not.toBe(second.run.id);
  });

  it('starts from the next close, once per symbol and portfolio, and stops', async () => {
    const { portfolio, run } = await started();
    const again = { strategyId, portfolioId: portfolio.id, ticker: TICKER };
    await expect(runs.start(userId, again, at(MON, '15:00'))).rejects.toBeInstanceOf(
      PaperRunExistsError,
    );
    await expect(
      runs.start(userId, { ...again, ticker: DEAD }, at(MON, '15:00')),
    ).rejects.toThrow('no daily prices');
    await expect(strategies.delete(userId, strategyId)).rejects.toBeInstanceOf(
      StrategyTradingError,
    );

    // The rules are edited: the run says so, and keeps its own.
    await strategies.update(userId, strategyId, 'Above fifty', {
      ...definition,
      stopLoss: null,
    });
    expect((await runs.list(userId, { strategyId })).runs[0]).toMatchObject({
      strategyEdited: true,
    });
    await strategies.update(userId, strategyId, 'Above fifty', definition);

    const stopped = await runs.stop(userId, run.id, at(MON, '16:00'));
    expect(stopped.stoppedAt).toBe('2026-06-01T16:00:00.000Z');
    expect((await runs.stop(userId, run.id, at(MON, '17:00'))).stoppedAt).toBe(stopped.stoppedAt);
    expect(await paper.ask(MON, evening(MON))).toMatchObject({ asked: 0 });
    // An answer to a question asked before the stop is dropped.
    expect(
      await paper.decide({ runId: run.id, session: MON }, answer(MON, buy), evening(MON)),
    ).toMatchObject({ outcome: 'skipped' });

    // Started again after Monday's close, it waits for Tuesday's.
    expect(await runs.start(userId, again, evening(MON))).toMatchObject({ startedOn: TUE });
    // Another user sees and stops nothing.
    const stranger = '019a0000-0000-7000-8000-00000000ffff';
    expect(await runs.list(stranger, {})).toEqual({ runs: [] });
    await expect(runs.stop(stranger, run.id)).rejects.toThrow('not found');
  });
});
