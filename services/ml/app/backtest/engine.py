"""The event-driven backtester (ROADMAP Phase 5 item 2), built by hand.

One loop, one queue, four parts that only talk through events:

    bars ─► CorporateActionEvent ─► Portfolio (shares, dividends), Broker (cancel)
         ├► SessionEvent ─► Portfolio (dividends paid) ─► Broker ─► FillEvent ─► Portfolio
         └► BarEvent ─► Portfolio (mark) ─► Strategy ─► SignalEvent
                        SignalEvent ─► Portfolio (size) ─► OrderEvent ─► Broker

The broker fills with the fill model paper trading uses (`fill_model.py`,
ADR 0008), and the portfolio refuses what the paper ledger refuses: no
buying on credit, no selling what isn't held. An order decided on one bar
first meets the next bar's session (see `events.py`).

Two price series, kept apart (ADR 0013). The strategy reads adjusted bars
(`adjustment.py`); everything that touches money reads raw ones. Orders
are sized and filled at the day's raw prices, a split changes the shares
held, and a dividend arrives as cash, each the way paper trading books it
(`apps/api/src/trading/settlement.ts`).

Scope of this version: one symbol, long-only, market orders.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Literal

from app.backtest.adjustment import Adjuster, split_ratio
from app.backtest.events import (
    Bar,
    BarEvent,
    CorporateAction,
    CorporateActionEvent,
    Dividend,
    Event,
    FillEvent,
    Order,
    OrderEvent,
    SessionEvent,
    SignalEvent,
    SignalReason,
    Split,
)
from app.backtest.fill_model import Fill, FillBar, FillCosts, FillOrder, fill_on_bar, shares_for
from app.backtest.numbers import (
    CASH_PLACES,
    HUNDRED,
    PRICE_PLACES,
    QUANTITY_PLACES,
    ROUND_FLOOR,
    ZERO,
    exact,
    places,
    quantize,
)
from app.backtest.strategy import Position, Strategy
from app.contracts.strategy import FixedNotionalSizing, PositionSizing, StrategyDefinition

OrderStatus = Literal["open", "filled", "rejected", "cancelled"]
# Why an order ended without a fill. The first two are the paper ledger's
# refusals at the fill; `unsized` is the api's refusal at placement, for an
# amount that buys less than a millionth of a share; `split` is paper
# trading's cancellation of an order that was waiting when the symbol
# split, its quantity being in the old shares.
RejectionReason = Literal["insufficient_cash", "too_small", "unsized", "split"]

ONE_MICRO_SHARE = Decimal(1).scaleb(-QUANTITY_PLACES)
# Zero dollars, written in cents like every other amount in a result.
NO_CASH = Decimal("0.00")

FREE = FillCosts(slippage_bps=0, commission_per_order=ZERO, commission_per_share=ZERO)


@dataclass(frozen=True, slots=True)
class BacktestConfig:
    starting_cash: Decimal
    costs: FillCosts = FREE


@dataclass(slots=True)
class OrderRecord:
    """An order and what became of it."""

    id: int
    placed_on: date
    side: Literal["buy", "sell"]
    reason: SignalReason
    quantity: Decimal
    status: OrderStatus = "open"
    rejection: RejectionReason | None = None
    filled_on: date | None = None
    fill: Fill | None = None


@dataclass(slots=True)
class Trade:
    """A round trip: one entry, and its exit once there is one."""

    # Shares bought. A split in between changes how many are sold: the
    # exit's order has that number.
    quantity: Decimal
    entry_date: date
    # Per share, raw, in the shares of the entry's day.
    entry_price: Decimal
    # What the entry took from cash: notional plus commission.
    cost: Decimal
    # Dividends the shares earned while held, in cents.
    dividends: Decimal = NO_CASH
    exit_date: date | None = None
    exit_price: Decimal | None = None
    exit_reason: SignalReason | None = None
    # Proceeds less commission, plus `dividends`, less `cost`. None while
    # the trade is open.
    pnl: Decimal | None = None


@dataclass(frozen=True, slots=True)
class EquityPoint:
    """The portfolio at a bar's close."""

    date: date
    cash: Decimal
    # Shares held at the raw close, in cents.
    position_value: Decimal
    # Dividends that have gone ex and aren't paid yet.
    dividends_receivable: Decimal
    # `cash + position_value + dividends_receivable`, as paper trading counts it.
    equity: Decimal


@dataclass(frozen=True, slots=True)
class BacktestResult:
    orders: list[OrderRecord]
    trades: list[Trade]
    equity_curve: list[EquityPoint]

    @property
    def final_equity(self) -> Decimal | None:
        return self.equity_curve[-1].equity if self.equity_curve else None


class Broker:
    """Holds the orders waiting for a session and fills them when one comes."""

    def __init__(self, costs: FillCosts) -> None:
        self._costs = costs
        self._resting: list[Order] = []

    def submit(self, order: Order) -> None:
        self._resting.append(order)

    def cancel_all(self) -> list[Order]:
        """Takes back every resting order: the symbol split under them."""
        cancelled, self._resting = self._resting, []
        return cancelled

    def on_session(self, event: SessionEvent) -> list[FillEvent]:
        bar = event.bar
        prices = FillBar(open=bar.open, high=bar.high, low=bar.low, close=bar.close)
        fills: list[FillEvent] = []
        waiting: list[Order] = []
        for order in self._resting:
            fill = fill_on_bar(order.details, prices, self._costs)
            if fill is None:
                waiting.append(order)
            else:
                signal_price = quantize(fill.price * event.price_factor, PRICE_PLACES)
                fills.append(FillEvent(order, bar.date, fill, signal_price))
        self._resting = waiting
        return fills


@dataclass(slots=True)
class Portfolio:
    """Cash and at most one position, with the record of how they got there."""

    cash: Decimal
    costs: FillCosts
    # How big an entry is; None for buy-and-hold, which sizes its one order itself.
    sizing: PositionSizing | None
    quantity: Decimal = ZERO
    # Dividends gone ex and not yet paid, and when each is due.
    receivable: Decimal = NO_CASH
    owed: list[tuple[date, Decimal]] = field(default_factory=list)
    # The raw close the portfolio was last marked at: what an order is sized at.
    last_close: Decimal | None = None
    # The entry's fill in the strategy's prices; None while flat.
    entry_signal_price: Decimal | None = None
    orders: dict[int, OrderRecord] = field(default_factory=dict)
    trades: list[Trade] = field(default_factory=list)
    equity_curve: list[EquityPoint] = field(default_factory=list)

    @property
    def position(self) -> Position | None:
        if self.quantity == 0 or self.entry_signal_price is None:
            return None
        return Position(self.quantity, self.entry_signal_price, self.trades[-1].entry_date)

    def on_action(self, action: CorporateAction) -> None:
        """A split or a dividend going ex, before that day's session trades.

        As paper trading books them (`splitLots` and `dividend` in the api's
        ledger): a split rescales the shares held and leaves their cost; a
        dividend is earned by the shares held before the ex-date, counted
        after a split of the same day, and is owed until its pay date.
        """
        if self.quantity == 0:
            return
        if isinstance(action, Split):
            scaled = quantize(self.quantity * split_ratio(action), QUANTITY_PLACES)
            # A position never rounds to nothing: its cost needs shares to belong to.
            self.quantity = scaled if scaled > 0 else ONE_MICRO_SHARE
            return
        amount = quantize(self.quantity * action.cash_per_share, CASH_PLACES)
        if amount == 0:
            return
        paid_on = action.pay_date
        due = paid_on if paid_on is not None and paid_on > action.ex_date else action.ex_date
        self.receivable += amount
        self.owed.append((due, amount))
        self.trades[-1].dividends += amount

    def on_cancel(self, order: Order) -> None:
        """The symbol split while `order` was waiting for its session."""
        record = self.orders[order.id]
        record.status, record.rejection = "cancelled", "split"

    def pay_due(self, session: date) -> None:
        """Dividends whose pay date has come arrive in cash."""
        waiting: list[tuple[date, Decimal]] = []
        for due, amount in self.owed:
            if due > session:
                waiting.append((due, amount))
                continue
            self.cash += amount
            self.receivable -= amount
        self.owed = waiting

    def mark(self, bar: Bar) -> None:
        self.last_close = bar.close
        value = quantize(self.quantity * bar.close, CASH_PLACES)
        equity = self.cash + value + self.receivable
        self.equity_curve.append(EquityPoint(bar.date, self.cash, value, self.receivable, equity))

    def on_signal(self, signal: SignalEvent) -> OrderEvent | None:
        """Sizes the signal into a market order for the next session.

        A market order is over, filled, rejected, or cancelled, by the next
        bar's close, so no order is ever waiting when a signal arrives.
        """
        quantity = self.quantity if signal.side == "sell" else self._entry_size()
        record = OrderRecord(
            id=len(self.orders) + 1,
            placed_on=signal.date,
            side=signal.side,
            reason=signal.reason,
            quantity=quantity,
        )
        self.orders[record.id] = record
        if quantity == 0:
            record.status, record.rejection = "rejected", "unsized"
            return None
        details = FillOrder(side=signal.side, type="market", quantity=quantity)
        return OrderEvent(Order(record.id, signal.date, signal.reason, details))

    def _entry_size(self) -> Decimal:
        """Shares for an entry, the way a paper order asked for in dollars is
        sized: at the latest raw close with slippage, rounded down."""
        if self.last_close is None or self.sizing is None:
            raise RuntimeError("A signal before any bar closed, or without a sizing rule")
        spec = self.sizing.root
        if isinstance(spec, FixedNotionalSizing):
            amount = Decimal(spec.amount)
        else:
            equity = self.equity_curve[-1].equity
            amount = quantize(equity * Decimal(spec.percent) / HUNDRED, CASH_PLACES, ROUND_FLOOR)
        return shares_for(amount, "buy", self.last_close, self.costs) if amount > 0 else ZERO

    def on_fill(self, event: FillEvent) -> None:
        """Books a fill, or rejects the order when the books can't take it."""
        record, fill = self.orders[event.order.id], event.fill

        def reject(reason: RejectionReason) -> None:
            record.status, record.rejection = "rejected", reason

        if fill.notional == 0:
            return reject("too_small")
        if record.side == "buy":
            cost = fill.notional + fill.commission
            if cost > self.cash:
                return reject("insufficient_cash")
            self.cash -= cost
            self.quantity = record.quantity
            self.entry_signal_price = event.signal_price
            self.trades.append(Trade(record.quantity, event.date, fill.price, cost))
        else:
            proceeds = fill.notional - fill.commission
            if self.cash + proceeds < 0:
                return reject("insufficient_cash")
            self.cash += proceeds
            self.quantity = ZERO
            self.entry_signal_price = None
            trade = self.trades[-1]
            trade.exit_date, trade.exit_price = event.date, fill.price
            trade.exit_reason, trade.pnl = record.reason, proceeds + trade.dividends - trade.cost
        record.status, record.filled_on, record.fill = "filled", event.date, fill
        return None


def _checked(bars: Iterable[Bar]) -> Iterable[Bar]:
    """Bars as given, refusing a series that isn't one: dates must rise."""
    previous: date | None = None
    for bar in bars:
        if previous is not None and bar.date <= previous:
            raise ValueError(f"Bars out of order: {bar.date} after {previous}")
        previous = bar.date
        yield bar


def _in_order(actions: Sequence[CorporateAction]) -> Iterator[CorporateAction]:
    """By ex-date, a split before a dividend of the same day: a dividend is
    quoted in the shares that trade on its ex-date."""
    return iter(sorted(actions, key=lambda a: (a.ex_date, isinstance(a, Dividend))))


def sessions(
    bars: Iterable[Bar], actions: Sequence[CorporateAction]
) -> Iterator[tuple[Bar, list[CorporateAction]]]:
    """Each bar with the actions that take effect before it trades.

    An action is read when a bar reaches its ex-date and not before. One on
    or before the first bar's date is already in that bar's prices and is
    skipped.
    """
    upcoming = _in_order(actions)
    next_action = next(upcoming, None)
    first = True
    for bar in _checked(bars):
        due: list[CorporateAction] = []
        while next_action is not None and next_action.ex_date <= bar.date:
            if not first:
                due.append(next_action)
            next_action = next(upcoming, None)
        first = False
        yield bar, due


@exact
def run_backtest(
    definition: StrategyDefinition,
    bars: Iterable[Bar],
    config: BacktestConfig,
    actions: Sequence[CorporateAction] = (),
) -> BacktestResult:
    """Runs one strategy over one symbol's raw bars, oldest first, with the
    symbol's splits and dividends.

    `bars` is consumed one at a time and nothing downstream keeps a
    reference to the iterable: the strategy can't see a bar before the loop
    hands it over. Actions arrive the same way (`sessions`), so nothing a
    later one says can reach an earlier decision. The same strategy, bars,
    actions, and config give the same result to the last digit; there is no
    clock and no randomness in here.
    """
    if config.starting_cash < 0 or places(config.starting_cash) > CASH_PLACES:
        raise ValueError("starting_cash must be zero or more, in cents")

    strategy = Strategy(definition)
    broker = Broker(config.costs)
    portfolio = Portfolio(cash=config.starting_cash, costs=config.costs, sizing=definition.sizing)
    adjuster = Adjuster()
    queue: deque[Event] = deque()

    for bar, due in sessions(bars, actions):
        for action in due:
            adjuster.apply(action)
            queue.append(CorporateActionEvent(bar.date, action))
        queue.append(SessionEvent(bar, adjuster.price_factor))
        queue.append(BarEvent(bar, adjuster.view(bar)))
        while queue:
            event = queue.popleft()
            match event:
                case CorporateActionEvent():
                    portfolio.on_action(event.action)
                    if isinstance(event.action, Split):
                        for resting in broker.cancel_all():
                            portfolio.on_cancel(resting)
                case SessionEvent():
                    portfolio.pay_due(event.bar.date)
                    # Fills go to the front: they happened during the
                    # session, before the BarEvent that says it is over.
                    queue.extendleft(reversed(broker.on_session(event)))
                case FillEvent():
                    portfolio.on_fill(event)
                case BarEvent():
                    portfolio.mark(event.bar)
                    signal = strategy.on_bar(event.view, portfolio.position)
                    if signal is not None:
                        queue.append(signal)
                case SignalEvent():
                    order = portfolio.on_signal(event)
                    if order is not None:
                        queue.append(order)
                case OrderEvent():
                    broker.submit(event.order)

    return BacktestResult(
        orders=list(portfolio.orders.values()),
        trades=portfolio.trades,
        equity_curve=portfolio.equity_curve,
    )
