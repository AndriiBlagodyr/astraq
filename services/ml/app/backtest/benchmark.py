"""Buy-and-hold: what a strategy's result is always shown beside (ROADMAP
Phase 5 item 5).

All of the starting cash goes into the symbol at the first session's open,
and the shares are held to the last close. It is the same portfolio the
strategy trades (`engine.Portfolio`) with the same fill model, costs,
splits, and dividends, so any difference between the two curves is the
strategy's doing. It isn't written as a strategy document because no
document can say it: a strategy decides on a close, so the earliest it can
buy is the second session's open.

Dividends arrive as cash and stay cash, as they do for the strategy. The
shares are never sold, so the exit's cost isn't in the curve, just as it
isn't in that of a strategy still holding at the end.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from decimal import Decimal

from app.backtest.engine import (
    BacktestConfig,
    BacktestResult,
    OrderRecord,
    Portfolio,
    sessions,
)
from app.backtest.events import Bar, CorporateAction, FillEvent, Order
from app.backtest.fill_model import Fill, FillBar, FillCosts, FillOrder, fill_on_bar, quoted_price
from app.backtest.numbers import QUANTITY_PLACES, ROUND_FLOOR, ZERO, exact, quantize

ONE_CENT = Decimal("0.01")


def _all_in(cash: Decimal, bar: Bar, costs: FillCosts) -> tuple[FillOrder, Fill] | None:
    """The biggest buy `cash` covers at the bar's open, commission included.
    None when it covers none.

    The notional and the commission are each rounded to the cent, which can
    put their sum up to a cent over the cash the size was worked out from;
    the second try sizes with that cent set aside.
    """
    per_share = quoted_price("buy", bar.open, costs) + costs.commission_per_share
    prices = FillBar(open=bar.open, high=bar.high, low=bar.low, close=bar.close)
    for set_aside in (ZERO, ONE_CENT):
        spendable = cash - costs.commission_per_order - set_aside
        quantity = quantize(spendable / per_share, QUANTITY_PLACES, ROUND_FLOOR)
        if quantity <= 0:
            return None
        order = FillOrder(side="buy", type="market", quantity=quantity)
        fill = fill_on_bar(order, prices, costs)
        if fill is not None and fill.notional + fill.commission <= cash:
            return order, fill
    return None


@exact
def buy_and_hold(
    bars: Iterable[Bar],
    config: BacktestConfig,
    actions: Sequence[CorporateAction] = (),
) -> BacktestResult:
    """The benchmark over the bars, actions, and config a strategy ran on.
    Its curve has a point for each of the strategy's."""
    portfolio = Portfolio(cash=config.starting_cash, costs=config.costs, sizing=None)
    for bar, due in sessions(bars, actions):
        for action in due:
            portfolio.on_action(action)
        portfolio.pay_due(bar.date)
        if not portfolio.equity_curve:
            bought = _all_in(portfolio.cash, bar, config.costs)
            if bought is not None:
                details, fill = bought
                order = Order(1, bar.date, "entry", details)
                portfolio.orders[order.id] = OrderRecord(
                    order.id, bar.date, "buy", "entry", details.quantity
                )
                portfolio.on_fill(FillEvent(order, bar.date, fill, fill.price))
        portfolio.mark(bar)
    return BacktestResult(
        orders=list(portfolio.orders.values()),
        trades=portfolio.trades,
        equity_curve=portfolio.equity_curve,
    )
