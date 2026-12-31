import type { PositionSizing } from '@astraq/shared';
import {
  CASH_PLACES,
  type Decimal,
  decimal,
  divide,
  format,
  isZero,
  min,
  multiply,
  QUANTITY_PLACES,
  sign,
} from '../common/decimal';

// What a strategy's signal becomes as a paper order (ROADMAP Phase 5 item 7,
// ADR 0016), as pure functions. The backtester does the same in
// `services/ml/app/backtest/engine.py` (`Portfolio.on_signal`); the parity
// test (`parity.spec.ts`) holds the two to one result.

/** A run's order as it stands, with the fill if it has one. */
export interface RunOrder {
  side: 'buy' | 'sell';
  fill: { price: string; quantity: string; sessionDate: string } | null;
}

/** What a paper run bought and hasn't sold. */
export interface RunPosition {
  /** Per share, raw, as it filled. */
  entryPrice: string;
  /** The session it filled in. */
  entryDate: string;
  /** Shares, in those that trade today. */
  quantity: string;
}

/** A split of the run's symbol; ten for one is from 1, to 10. */
export interface RunSplit {
  exDate: string;
  from: string;
  to: string;
}

const ONE_MICRO_SHARE = decimal('0.000001');

/**
 * What the run holds, from its own orders (oldest first): the last buy that
 * filled, unless a sell filled after it. Null while it is flat.
 *
 * A portfolio is shared: its owner can hold more of the symbol than the run
 * bought, or have sold the run's shares by hand. So the count is the run's
 * own, converted for the splits since (one at a time, as the ledger does
 * it), and never more than `held`, what the portfolio has of the symbol.
 * With nothing left the run is flat again.
 */
export function runPosition(
  orders: readonly RunOrder[],
  splits: readonly RunSplit[],
  held: Decimal,
): RunPosition | null {
  let entry: NonNullable<RunOrder['fill']> | null = null;
  for (const { side, fill } of orders) {
    if (fill) entry = side === 'buy' ? fill : null;
  }
  if (!entry) return null;

  let quantity = decimal(entry.quantity);
  for (const { exDate, from, to } of splits) {
    if (exDate <= entry.sessionDate) continue;
    const scaled = divide(
      multiply(quantity, decimal(to)),
      decimal(from),
      QUANTITY_PLACES,
    );
    quantity = isZero(scaled) ? ONE_MICRO_SHARE : scaled;
  }
  const owned = min(quantity, held);
  if (sign(owned) <= 0) return null;
  return {
    entryPrice: entry.price,
    entryDate: entry.sessionDate,
    quantity: format(owned),
  };
}

/**
 * The dollars an entry is for, by the strategy's sizing: a fixed amount, or
 * a share of the portfolio's equity at the close, rounded down to the cent.
 * The order path turns them into shares (`sharesFor`).
 */
export function entryAmount(sizing: PositionSizing, equity: Decimal): string {
  if (sizing.type === 'fixed_notional') return sizing.amount;
  return format(
    divide(
      multiply(equity, decimal(sizing.percent)),
      decimal('100'),
      CASH_PLACES,
      'floor',
    ),
  );
}
