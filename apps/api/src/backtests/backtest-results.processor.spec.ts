import { BacktestResultsProcessor } from './backtest-results.processor';
import type { BacktestsRepository } from './backtests.repository';

// What the api does with whatever a backtest job left behind. The job
// itself, against Redis and the Python worker, is run by hand (ROADMAP).
describe('BacktestResultsProcessor', () => {
  const RUN = '019a0000-0000-7000-8000-0000000000bb';
  const complete = vi.fn();
  const fail = vi.fn();
  const processor = new BacktestResultsProcessor({
    complete,
    fail,
  } as unknown as BacktestsRepository);

  const metrics = {
    totalReturn: '0.000000',
    cagr: null,
    volatility: null,
    sharpe: null,
    sortino: null,
    maxDrawdown: '0.000000',
    maxDrawdownDays: 0,
    closedTrades: 0,
    winRate: null,
    exposure: '0.000000',
    turnover: '0.000000',
  };
  const result = {
    bars: 1,
    firstBar: '2020-03-03',
    lastBar: '2020-03-03',
    finalEquity: '10000.00',
    metrics: { strategy: metrics, benchmark: metrics },
    orders: [],
    trades: [],
    equityCurve: [
      {
        date: '2020-03-03',
        cash: '10000.00',
        positionValue: '0.00',
        dividendsReceivable: '0.00',
        equity: '10000.00',
        benchmarkEquity: '10000.00',
      },
    ],
  };

  beforeEach(() => {
    vi.resetAllMocks();
    complete.mockResolvedValue(true);
    fail.mockResolvedValue(true);
  });

  it('stores a result the contract accepts', async () => {
    await expect(
      processor.persist(RUN, { values: [result], failures: [] }),
    ).resolves.toEqual({ runId: RUN, outcome: 'completed' });
    expect(complete).toHaveBeenCalledWith(RUN, result);
    expect(fail).not.toHaveBeenCalled();
  });

  it('records why a run failed for good', async () => {
    await expect(
      processor.persist(RUN, {
        values: [],
        failures: ['No bars stored for AAPL from 1990-01-01 to 1990-12-31'],
      }),
    ).resolves.toEqual({ runId: RUN, outcome: 'failed' });
    expect(fail).toHaveBeenCalledWith(
      RUN,
      'No bars stored for AAPL from 1990-01-01 to 1990-12-31',
    );
  });

  it('fails the run, storing nothing, when the result is not the contract’s', async () => {
    // A float where a decimal string belongs: the one thing that must not
    // reach a numeric column by way of JSON.
    const unreadable = { ...result, finalEquity: 10000.0 };

    await processor.persist(RUN, { values: [unreadable], failures: [] });

    expect(complete).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(
      RUN,
      expect.stringContaining("a result this build can't read"),
    );
  });

  it('writes nothing the second time the job runs', async () => {
    complete.mockResolvedValueOnce(false);

    await expect(
      processor.persist(RUN, { values: [result], failures: [] }),
    ).resolves.toEqual({ runId: RUN, outcome: 'already_stored' });
  });

  it('fails a run whose job left neither a result nor a reason', async () => {
    await processor.persist(RUN, { values: [], failures: [] });

    expect(fail).toHaveBeenCalledWith(RUN, 'The backtest job ended without a result');
  });
});
