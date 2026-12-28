from __future__ import annotations

import math
import statistics
from datetime import date, timedelta
from decimal import Decimal, localcontext

import pytest

from app.backtest.benchmark import buy_and_hold
from app.backtest.engine import (
    BacktestConfig,
    BacktestResult,
    EquityPoint,
    OrderRecord,
    Trade,
    run_backtest,
)
from app.backtest.events import Bar, Dividend, Split
from app.backtest.fill_model import Fill, FillCosts
from app.backtest.metrics import Metrics, measure
from app.backtest.strategy import parse_strategy
from tests.fixtures import strategy
from tests.test_backtest_engine import CASH, START, _bars, _wave

# Metrics and the benchmark (ROADMAP Phase 5 item 5).

HUNDRED = Decimal(100)


def _curve(*equity: str, held: bool = True, step: int = 1) -> list[EquityPoint]:
    """One point per amount, `step` days apart, all in shares or all in cash."""
    points = []
    for index, amount in enumerate(equity):
        value = Decimal(amount)
        cash, position = (Decimal(0), value) if held else (value, Decimal(0))
        day = START + timedelta(days=index * step)
        points.append(EquityPoint(day, cash, position, Decimal(0), value))
    return points


def _measure(*equity: str, step: int = 1) -> Metrics:
    return measure(BacktestResult([], [], _curve(*equity, step=step)), HUNDRED)


def _near(value: Decimal | None, expected: float) -> bool:
    return value is not None and math.isclose(float(value), expected, rel_tol=1e-9)


# --- The numbers, against values worked by hand --------------------------------


def test_returns_and_ratios() -> None:
    # Daily returns: +10%, -10%, 0. Mean 0; the first is over the starting cash.
    flat = _measure("110", "99", "99")
    assert flat.total_return == Decimal("-0.01")
    assert flat.sharpe == 0 and flat.sortino == 0
    # Sample deviation: sqrt((0.01 + 0.01) / 2) = 0.1, over sqrt(252) sessions.
    assert _near(flat.volatility, 0.1 * math.sqrt(252))

    # +10%, -5%: mean 0.025, deviation sqrt(2 * 0.075^2), downside sqrt(0.05^2 / 2).
    up = _measure("110", "104.5")
    assert _near(up.sharpe, 0.025 / math.sqrt(2 * 0.075**2) * math.sqrt(252))
    assert _near(up.sortino, 0.025 / math.sqrt(0.05**2 / 2) * math.sqrt(252))


def test_the_growth_rate_is_per_year_and_only_for_a_year() -> None:
    # Two points 1461 days apart: four years to the day, and 1.1^4 = 1.4641.
    assert _near(_measure("100", "146.41", step=1461).cagr, 0.1)
    assert _measure("100", "0", step=1461).cagr == -1
    assert _measure("100", "105", step=349).cagr is None
    assert _measure("100", "105", step=350).cagr is not None


def test_the_drawdown_is_the_deepest_and_lasts_until_recovery() -> None:
    # Down 10% for two days, then down 25% from 120 and back at 120 four days on.
    curve = _measure("100", "90", "100", "120", "90", "96", "110", "120", "119")
    assert (curve.max_drawdown, curve.max_drawdown_days) == (Decimal("0.25"), 4)

    # A deep fall that recovered isn't stretched by a shallow one that didn't.
    shallow = _measure("100", "50", "100", "99", "98", "97")
    assert (shallow.max_drawdown, shallow.max_drawdown_days) == (Decimal("0.5"), 2)

    # Never recovered: until the last bar.
    open_ended = _measure("100", "80", "90", "85")
    assert (open_ended.max_drawdown, open_ended.max_drawdown_days) == (Decimal("0.2"), 3)

    # A loss on the first day is a fall from the starting cash.
    first_day = _measure("90", "95")
    assert (first_day.max_drawdown, first_day.max_drawdown_days) == (Decimal("0.1"), 1)

    assert _measure("100", "101").max_drawdown == 0
    assert _measure("100").max_drawdown_days == 0


def test_what_is_undefined_is_none_not_zero() -> None:
    never_traded = measure(BacktestResult([], [], _curve("100", "100", held=False)), HUNDRED)
    assert (never_traded.sharpe, never_traded.sortino, never_traded.win_rate) == (None,) * 3
    assert never_traded.volatility == 0 and never_traded.exposure == 0
    assert never_traded.turnover == 0

    one_session = _measure("99")
    assert (one_session.volatility, one_session.sharpe, one_session.sortino) == (None,) * 3

    # No losing day: no downside to divide by.
    assert _measure("101", "103").sortino is None

    # All of it lost: no return after the last cent, and nothing divides by zero.
    ruined = _measure("50", "0", "0")
    assert ruined.total_return == -1 and ruined.max_drawdown == 1
    assert measure(BacktestResult([], [], _curve("0")), HUNDRED).turnover is None

    with pytest.raises(ValueError, match="starting cash"):
        measure(BacktestResult([], [], _curve("1")), Decimal(0))
    with pytest.raises(ValueError, match="no bars"):
        measure(BacktestResult([], [], []), HUNDRED)


def test_trades_exposure_and_turnover() -> None:
    def trade(pnl: str | None) -> Trade:
        result = Decimal(pnl) if pnl is not None else None
        return Trade(Decimal(1), START, Decimal(1), Decimal(1), pnl=result)

    def order(notional: str | None) -> OrderRecord:
        record = OrderRecord(1, START, "buy", "entry", Decimal(1))
        if notional is not None:
            record.fill = Fill("market_open", Decimal(1), Decimal(notional), Decimal(0))
        return record

    curve = [*_curve("100", "100", held=False), *_curve("100", "100")]
    curve = [
        EquityPoint(START + timedelta(days=i), p.cash, p.position_value, p.cash * 0, p.equity)
        for i, p in enumerate(curve)
    ]
    # Won, broke even (not a win), lost, still open (not counted).
    trades = [trade("5"), trade("0.00"), trade("-1"), trade(None)]
    # The order that never filled moved no money.
    metrics = measure(
        BacktestResult([order("100"), order("60"), order(None)], trades, curve), HUNDRED
    )

    assert metrics.closed_trades == 3 and _near(metrics.win_rate, 1 / 3)
    assert metrics.exposure == Decimal("0.5")
    # Half of 160, over 100 of equity, in 4 sessions of a 252-session year.
    assert metrics.turnover == Decimal("50.4")


def test_a_whole_run_agrees_with_the_standard_library() -> None:
    """The same formulas in floats, by a different implementation."""
    document = strategy("sma crossover")
    for rule in (document["entry"], document["exit"]):
        rule["left"]["period"], rule["right"]["period"] = 5, 15
    config = BacktestConfig(Decimal("25000"), FillCosts(5, Decimal(1), Decimal("0.005")))
    result = run_backtest(parse_strategy(document), _wave(200), config)

    metrics = measure(result, config.starting_cash)

    equity = [25000.0, *(float(point.equity) for point in result.equity_curve)]
    returns = [b / a - 1 for a, b in zip(equity, equity[1:], strict=False)]
    deviation = statistics.stdev(returns)
    assert _near(metrics.volatility, deviation * math.sqrt(252))
    assert _near(metrics.sharpe, statistics.fmean(returns) / deviation * math.sqrt(252))
    deepest = max(1 - e / max(equity[: i + 1]) for i, e in enumerate(equity))
    assert _near(metrics.max_drawdown, deepest)

    with localcontext() as context:
        context.prec = 9
        assert measure(result, config.starting_cash) == metrics


# --- The benchmark -------------------------------------------------------------


def _final(bars: list[Bar], config: BacktestConfig = CASH, *actions: Split | Dividend) -> str:
    return str(buy_and_hold(bars, config, actions).equity_curve[-1].equity)


def test_the_benchmark_buys_at_the_first_open_and_never_sells() -> None:
    bars = _bars(("10", "11"), ("11", "9"), ("9", "12"))

    result = buy_and_hold(bars, CASH)

    assert [str(point.equity) for point in result.equity_curve] == [
        "11000.00",
        "9000.00",
        "12000.00",
    ]
    (order,), (trade,) = result.orders, result.trades
    assert (order.filled_on, str(order.quantity)) == (bars[0].date, "1000.000000")
    assert trade.pnl is None
    metrics = measure(result, CASH.starting_cash)
    assert metrics.exposure == 1
    assert (metrics.win_rate, metrics.closed_trades) == (None, 0)


def test_the_benchmark_gets_splits_and_dividends() -> None:
    bars = _bars(("100", "100"), ("50", "50"), ("49", "49"), ("49", "49"))
    split = Split(bars[1].date, Decimal(1), Decimal(2))
    dividend = Dividend(bars[2].date, Decimal(1), bars[3].date)

    result = buy_and_hold(bars, CASH, [dividend, split])

    # 100 shares, then 200; a dollar each is owed on day 3 and paid on day 4.
    assert [str(point.equity) for point in result.equity_curve] == ["10000.00"] * 4
    assert [str(p.dividends_receivable) for p in result.equity_curve[2:]] == ["200.00", "0.00"]
    assert str(result.equity_curve[-1].cash) == "200.00"


@pytest.mark.parametrize("cents", range(1, 200, 7))
@pytest.mark.parametrize("cash", ["10000.00", "137.41", "3.02"])
def test_the_benchmark_spends_all_it_can_and_no_more(cash: str, cents: int) -> None:
    """Costs come out of the cash, whatever the cents round to."""
    price = str(10 + Decimal(cents) / 100)
    costs = FillCosts(7, Decimal("1.00"), Decimal("0.005"))

    result = buy_and_hold(_bars((price, price)), BacktestConfig(Decimal(cash), costs))

    (order,) = result.orders
    assert order.status == "filled"
    assert 0 <= result.equity_curve[0].cash <= Decimal("0.02")


def test_a_benchmark_that_cannot_buy_stays_in_cash() -> None:
    costs = FillCosts(0, Decimal("20.00"), Decimal(0))
    bars = _bars(("10", "11"), ("11", "20"))

    result = buy_and_hold(bars, BacktestConfig(Decimal("15.00"), costs))

    assert result.orders == [] and _final(bars, BacktestConfig(Decimal("15.00"), costs)) == "15.00"


def test_the_benchmark_has_a_point_for_each_of_the_strategys() -> None:
    bars = _wave(60)
    run = run_backtest(parse_strategy(strategy("sma crossover")), bars, CASH)
    dates: list[date] = [point.date for point in buy_and_hold(bars, CASH).equity_curve]
    assert dates == [point.date for point in run.equity_curve]
