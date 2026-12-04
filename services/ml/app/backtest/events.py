"""The events the backtest loop passes between its parts.

A trading day is up to three kinds of event, in this order:

1. `CorporateActionEvent`, one per split or dividend that went ex since the
   bar before: the shares held and the orders resting are from before it.
2. `SessionEvent`: the session trades. Only the broker and the portfolio's
   cash hear it; orders that were resting before the session meet its
   prices, in the shares that trade that day.
3. `BarEvent`: the session is over and its bar is known. The portfolio marks
   its position at the raw close and the strategy decides on the adjusted
   one (`adjustment.py`, ADR 0013).

A decision made on a `BarEvent` becomes an order after that day's
`SessionEvent` has been handled, so the first prices it can meet are the next
day's. That ordering is the look-ahead guard (ADR 0008): there is no code
path from a bar's close back to its own open.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal

from app.backtest.fill_model import Fill, FillOrder

# What made the strategy act: its entry rule, its exit rule, the stop, or the target.
SignalReason = Literal["entry", "exit", "stop_loss", "take_profit"]


@dataclass(frozen=True, slots=True)
class Bar:
    """One session of one symbol. Raw as the exchange printed it, or the
    same session adjusted for the strategy to read: the type is one, the
    engine keeps the two apart (`BarEvent`)."""

    date: date
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: Decimal


@dataclass(frozen=True, slots=True)
class Order:
    id: int
    # The bar whose close the order was decided on.
    placed_on: date
    reason: SignalReason
    details: FillOrder


@dataclass(frozen=True, slots=True)
class Split:
    """`split_from` old shares became `split_to` new ones on `ex_date`
    (NVDA 2024: from 1, to 10). A reverse split has from > to."""

    ex_date: date
    split_from: Decimal
    split_to: Decimal


@dataclass(frozen=True, slots=True)
class Dividend:
    """Cash per share, to whoever held the shares before `ex_date`."""

    ex_date: date
    # In the shares that trade on the ex-date.
    cash_per_share: Decimal
    # When the cash arrives; None means on the ex-date.
    pay_date: date | None = None


CorporateAction = Split | Dividend


@dataclass(frozen=True, slots=True)
class CorporateActionEvent:
    """`action` takes effect before the session of `date` trades: its
    ex-date, or the first session after it."""

    date: date
    action: CorporateAction


@dataclass(frozen=True, slots=True)
class SessionEvent:
    bar: Bar
    # What turns this session's raw prices into the strategy's (ADR 0013).
    price_factor: Decimal


@dataclass(frozen=True, slots=True)
class BarEvent:
    # Raw: what the portfolio is marked at and the next order is sized at.
    bar: Bar
    # The same session adjusted: all the strategy ever sees.
    view: Bar


@dataclass(frozen=True, slots=True)
class SignalEvent:
    """The strategy wants in (`buy`) or out (`sell`), as of the close of
    `date`. It names no price: the strategy's are adjusted, and an order is
    sized at the raw close the portfolio was last marked at."""

    date: date
    side: Literal["buy", "sell"]
    reason: SignalReason


@dataclass(frozen=True, slots=True)
class OrderEvent:
    order: Order


@dataclass(frozen=True, slots=True)
class FillEvent:
    order: Order
    # The session the order filled in.
    date: date
    fill: Fill
    # The fill's price in the strategy's prices: what a stop is measured from.
    signal_price: Decimal


Event = CorporateActionEvent | SessionEvent | BarEvent | SignalEvent | OrderEvent | FillEvent
