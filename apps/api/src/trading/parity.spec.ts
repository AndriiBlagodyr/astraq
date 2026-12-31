import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BacktestOrder, PositionSizing } from '@astraq/shared';
import { decimal, format, round, ZERO } from '../common/decimal';
import { deposit, positions, replay } from '../ledger/ledger';
import type { FillCosts } from './fill-model';
import {
  type Book,
  type CorporateAction,
  type OpenOrder,
  type Plan,
  place,
  preview,
  type SessionBar,
  settle,
} from './settlement';
import { sessionDate } from './market-hours';
import {
  entryAmount,
  type RunOrder,
  runPosition,
  type RunSplit,
} from './strategy-order';
import { valuePortfolio } from './valuation';

// The parity test (a Phase 5 exit criterion): the signals of whole backtests
// placed through the paper order path, one session at a time, fill as the
// backtest's did. `services/ml/tests/test_parity.py` writes the fixture and
// holds the engine to it; this holds paper trading to it. Nothing here
// decides a price, a size, or a fill: it is a portfolio's database played by
// an array, around the functions the api runs.

interface ParityCase {
  name: string;
  startingCash: string;
  costs: FillCosts;
  sizing: PositionSizing;
  bars: Omit<SessionBar, 'symbolId'>[];
  actions: Omit<CorporateAction, 'symbolId'>[];
  orders: BacktestOrder[];
  equity: {
    date: string;
    cash: string;
    dividendsReceivable: string;
    equity: string;
  }[];
}

const { cases } = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../packages/shared/fixtures/parity.json'),
    'utf8',
  ),
) as { cases: ParityCase[] };

const SYMBOL = 7;
/** Half an hour after a 16:00 close in New York's winter, when the job runs. */
const evening = (date: string) => new Date(`${date}T21:30:00.000Z`);

type Placed = Pick<
  BacktestOrder,
  'placedOn' | 'side' | 'reason' | 'quantity' | 'status' | 'rejection' | 'filledOn' | 'fill'
>;

/** A paper portfolio as the repository keeps one. */
class Paper {
  history: Book['history'] = [];
  open: OpenOrder[] = [];
  placed = new Map<string, Placed>();

  constructor(
    private readonly test: ParityCase,
    start: Date,
  ) {
    this.history.push({
      seq: 1,
      date: sessionDate(start),
      ...deposit(test.startingCash),
    });
  }

  /** What the api would read on the evening of `date`. */
  book(date: string): Book {
    return {
      history: this.history,
      orders: this.open,
      bars: this.test.bars
        .filter((bar) => bar.date <= date)
        .map((bar) => ({ ...bar, symbolId: SYMBOL })),
      actions: this.test.actions
        .filter((action) => action.exDate <= date)
        .map((action) => ({ ...action, symbolId: SYMBOL })),
      costs: this.test.costs,
    };
  }

  write(plan: Plan) {
    for (const { orderId, status, reason } of plan.closed) {
      const order = this.placed.get(orderId)!;
      order.status = status;
      order.rejection = reason as Placed['rejection'];
    }
    for (const { posting, occurredAt, fill } of plan.postings) {
      this.history.push({
        seq: this.history.length + 1,
        date: sessionDate(occurredAt),
        ...posting,
      });
      if (!fill) continue;
      const order = this.placed.get(fill.orderId!)!;
      order.status = 'filled';
      order.filledOn = fill.sessionDate;
      order.fill = {
        rule: fill.rule,
        price: fill.price,
        notional: fill.notional,
        commission: fill.commission,
      };
    }
    this.open = this.open.filter(
      (order) => this.placed.get(order.id)!.status === 'open',
    );
  }
}

function replayCase(test: ParityCase) {
  const signals = new Map(test.orders.map((order) => [order.placedOn, order]));
  const splits: RunSplit[] = test.actions
    .filter((action) => action.type === 'split')
    .map((action) => ({
      exDate: action.exDate,
      from: action.splitFrom!,
      to: action.splitTo!,
    }));
  const paper = new Paper(test, evening(test.bars[0]!.date));
  const equity: ParityCase['equity'] = [];

  for (const bar of test.bars) {
    const now = evening(bar.date);
    const settled = settle(paper.book(bar.date), now);
    paper.write(settled.plan);
    const { state } = settled;
    const held = positions(state);
    const value = valuePortfolio(
      state.cash,
      state.receivable,
      held.map((position) => ({ ...position, price: decimal(bar.close) })),
    );
    const cents = (amount: typeof ZERO) => format(round(amount, 2));
    equity.push({
      date: bar.date,
      cash: cents(state.cash),
      dividendsReceivable: cents(state.receivable),
      equity: cents(value.equity!),
    });

    const signal = signals.get(bar.date);
    if (!signal) continue;
    const orders = [...paper.placed.values()].map(
      (order): RunOrder => ({
        side: order.side,
        fill: order.fill && {
          price: order.fill.price,
          quantity: order.quantity,
          sessionDate: order.filledOn!,
        },
      }),
    );
    const position = runPosition(
      orders,
      splits.filter((split) => split.exDate <= bar.date),
      held[0]?.quantity ?? ZERO,
    );
    // A signal to buy finds the run flat, and one to sell finds it holding.
    expect(position === null).toBe(signal.side === 'buy');

    const ask = {
      symbolId: SYMBOL,
      side: signal.side,
      type: 'market' as const,
      limitPrice: null,
      quantity: position?.quantity ?? null,
      amount: position ? null : entryAmount(test.sizing, value.equity!),
    };
    const last = { date: bar.date, close: bar.close };
    const answer = preview(
      paper.book(bar.date),
      ask,
      new Map([[SYMBOL, last]]),
      now,
      null,
      null,
    );
    expect(answer.refusal).toBeNull();
    const plan = place(
      paper.book(bar.date),
      { ...ask, quantity: answer.quantity! },
      last,
      now,
    );
    const id = String(paper.placed.size + 1);
    paper.placed.set(id, {
      placedOn: bar.date,
      side: signal.side,
      reason: signal.reason,
      quantity: answer.quantity!,
      status: 'open',
      rejection: null,
      filledOn: null,
      fill: null,
    });
    paper.open.push({
      id,
      symbolId: SYMBOL,
      side: signal.side,
      type: 'market',
      quantity: answer.quantity!,
      limitPrice: null,
      placedAt: now,
    });
    paper.write(plan);
  }
  return { orders: [...paper.placed.values()], equity, history: paper.history };
}

describe('Backtest and paper trading parity (shared fixture)', () => {
  it.each(cases)('$name', (test) => {
    const paper = replayCase(test);

    // Every order: its size, whether it filled, the session, and the price.
    expect(paper.orders.map((order, index) => ({ id: index + 1, ...order }))).toEqual(
      test.orders,
    );
    // Cash, dividends owed, and equity at every close, to the cent.
    expect(paper.equity).toEqual(test.equity);
    // And the ledger that got there passes its own audit.
    expect(() => replay(paper.history)).not.toThrow();
  });
});

describe('runPosition', () => {
  const buy: RunOrder = {
    side: 'buy',
    fill: { price: '100', quantity: '10', sessionDate: '2026-06-02' },
  };
  const waiting: RunOrder = { side: 'sell', fill: null };

  it('is flat before a fill and after the exit filled', () => {
    const sold: RunOrder = {
      side: 'sell',
      fill: { price: '110', quantity: '10', sessionDate: '2026-06-04' },
    };
    expect(runPosition([{ side: 'buy', fill: null }], [], decimal('10'))).toBeNull();
    expect(runPosition([buy, sold], [], decimal('10'))).toBeNull();
    expect(runPosition([buy, waiting], [], decimal('10'))).toMatchObject({
      entryPrice: '100',
      entryDate: '2026-06-02',
    });
  });

  it('never sells shares its owner bought, or has already sold', () => {
    const split = { exDate: '2026-06-03', from: '1', to: '4' };
    expect(runPosition([buy], [split], decimal('100'))?.quantity).toBe('40.000000');
    expect(runPosition([buy], [split], decimal('25'))?.quantity).toBe('25');
    expect(runPosition([buy], [split], ZERO)).toBeNull();
    // A split of the entry's own day was in the price it filled at.
    expect(
      runPosition([buy], [{ ...split, exDate: '2026-06-02' }], decimal('100'))?.quantity,
    ).toBe('10');
  });
});
