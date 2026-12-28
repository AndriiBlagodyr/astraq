"""What a finished run amounts to, in the numbers people compare (ROADMAP
Phase 5 item 5).

One function measures a run, whether it is the strategy's or
buy-and-hold's (`benchmark.py`), so the two are never measured differently.
Everything is computed from what the engine returned: nothing here reads a
price, and nothing here can change a run.

Conventions, since each of these has more than one definition in use:

- **Ratios, not percentages:** 0.25 is 25%.
- **A daily return** is a close's equity over the one before it, less one.
  The first session's is over the starting cash, so a run of n sessions has
  n returns and a cost paid on the first day counts.
- **A year** is 252 sessions where sessions are counted (volatility,
  Sharpe, Sortino, turnover) and 365.25 days where dates are (CAGR).
- **The risk-free rate is zero.** Cash earns nothing in the engine either,
  so a strategy isn't charged for interest it was never paid.
- **None means undefined,** never zero: a run that never traded has no
  Sharpe ratio, and one that closed no trade has no win rate.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from app.backtest.engine import BacktestResult, EquityPoint
from app.backtest.numbers import ZERO, exact

ONE = Decimal(1)
SESSIONS_PER_YEAR = Decimal(252)
DAYS_PER_YEAR = Decimal("365.25")
# Below about a year there is no annual growth rate, only an extrapolation:
# 5% in a week would read as 1,200% a year. Not 365, because a calendar
# year's first and last sessions are some 360 days apart.
MIN_CAGR_DAYS = 350


@dataclass(frozen=True, slots=True)
class Metrics:
    # Final equity over the starting cash, less one.
    total_return: Decimal
    # The yearly growth rate that gives `total_return`. None for a run
    # shorter than about a year.
    cagr: Decimal | None
    # Sample standard deviation of daily returns, annualised. None for one session.
    volatility: Decimal | None
    # Mean daily return over their standard deviation, annualised. None when
    # the equity never moved.
    sharpe: Decimal | None
    # As Sharpe, over the downside deviation: the root mean square of the
    # returns with every gain counted as zero. None when no day lost.
    sortino: Decimal | None
    # The deepest fall from a previous peak, as a share of the peak: 0.25
    # for a quarter lost. The starting cash is the first peak.
    max_drawdown: Decimal
    # Calendar days from that fall's peak until equity was back at it, or
    # until the last bar when it never was.
    max_drawdown_days: int
    # Trades with an exit. An open one is neither won nor lost.
    closed_trades: int
    # Share of the closed trades that made money after costs. None without any.
    win_rate: Decimal | None
    # Share of the sessions that closed with shares held.
    exposure: Decimal
    # Half of what was bought and sold, over the average equity, per year:
    # 1 is the whole portfolio replaced once a year. None when the equity
    # was zero throughout.
    turnover: Decimal | None


def _daily_returns(starting_cash: Decimal, curve: Sequence[EquityPoint]) -> list[Decimal]:
    returns = []
    previous = starting_cash
    for point in curve:
        # Equity that reached zero has nothing left to gain or lose.
        returns.append(point.equity / previous - ONE if previous > 0 else ZERO)
        previous = point.equity
    return returns


def _drawdown(starting_cash: Decimal, curve: Sequence[EquityPoint]) -> tuple[Decimal, int]:
    """The deepest fall from a peak, and how many days it lasted. Of two
    equally deep, the first."""
    peak, peak_date = starting_cash, curve[0].date
    deepest, deepest_from, deepest_until = ZERO, peak_date, peak_date
    # Whether the equity is still below the peak the deepest fall began at.
    under = False
    for point in curve:
        if point.equity >= peak:
            if under:
                deepest_until, under = point.date, False
            peak, peak_date = point.equity, point.date
            continue
        depth = ONE - point.equity / peak
        if depth > deepest:
            deepest, deepest_from, under = depth, peak_date, True
    if under:
        deepest_until = curve[-1].date
    return deepest, (deepest_until - deepest_from).days


def _cagr(growth: Decimal, first: date, last: date) -> Decimal | None:
    days = (last - first).days
    if days < MIN_CAGR_DAYS:
        return None
    return growth ** (DAYS_PER_YEAR / days) - ONE


@exact
def measure(result: BacktestResult, starting_cash: Decimal) -> Metrics:
    """The metrics of a run that began with `starting_cash`."""
    curve = result.equity_curve
    if not curve:
        raise ValueError("A run over no bars has no metrics")
    if starting_cash <= 0:
        raise ValueError("A return needs starting cash above zero")

    count = Decimal(len(curve))
    growth = curve[-1].equity / starting_cash
    returns = _daily_returns(starting_cash, curve)
    mean = sum(returns, ZERO) / count
    year = SESSIONS_PER_YEAR.sqrt()

    deviation = (
        (sum(((r - mean) ** 2 for r in returns), ZERO) / (count - 1)).sqrt()
        if len(returns) > 1
        else None
    )
    downside = (sum((min(r, ZERO) ** 2 for r in returns), ZERO) / count).sqrt()

    max_drawdown, max_drawdown_days = _drawdown(starting_cash, curve)
    pnls = [trade.pnl for trade in result.trades if trade.pnl is not None]
    traded = sum((o.fill.notional for o in result.orders if o.fill is not None), ZERO)
    average_equity = sum((point.equity for point in curve), ZERO) / count

    return Metrics(
        total_return=growth - ONE,
        cagr=_cagr(growth, curve[0].date, curve[-1].date),
        volatility=None if deviation is None else deviation * year,
        sharpe=mean / deviation * year if deviation else None,
        sortino=mean / downside * year if deviation is not None and downside else None,
        max_drawdown=max_drawdown,
        max_drawdown_days=max_drawdown_days,
        closed_trades=len(pnls),
        win_rate=Decimal(sum(pnl > 0 for pnl in pnls)) / len(pnls) if pnls else None,
        exposure=Decimal(sum(point.position_value > 0 for point in curve)) / count,
        turnover=traded / 2 / average_equity * SESSIONS_PER_YEAR / count
        if average_equity
        else None,
    )
