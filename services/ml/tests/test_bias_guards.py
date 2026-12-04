"""The bias guards of ROADMAP Phase 5 item 3 (ADR 0013).

Two kinds of test. The first kind shows the engine keeps two price series
apart: the strategy reads adjusted bars, money moves at raw ones, and a
split or a dividend is booked the way paper trading books it. The second
kind shows nothing from after a bar can reach a decision made on it.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from app.backtest.adjustment import Adjuster
from app.backtest.engine import BacktestConfig, run_backtest
from app.backtest.events import Bar, CorporateAction, Dividend, Split
from app.backtest.strategy import Position, Strategy, parse_strategy
from tests.fixtures import strategy
from tests.test_backtest_engine import _wave

START = date(2024, 1, 2)
CASH = BacktestConfig(starting_cash=Decimal("10000.00"))
TEN_FOR_ONE = Split(START + timedelta(days=2), Decimal(1), Decimal(10))


def _day(index: int) -> date:
    return START + timedelta(days=index)


def _bars(*rows: tuple[str, str]) -> list[Bar]:
    """One raw bar per (open, close), on consecutive days."""
    bars = []
    for index, (open_, close) in enumerate(rows):
        low, high = sorted((Decimal(open_), Decimal(close)))
        bars.append(Bar(_day(index), Decimal(open_), high, low, Decimal(close), Decimal(1000)))
    return bars


def _close(operator: str, level: str) -> dict[str, Any]:
    return {
        "type": "compare",
        "left": {"type": "bar", "field": "close"},
        "operator": operator,
        "right": {"type": "constant", "value": level},
    }


def _definition(**overrides: Any) -> Any:
    """In above 10, out below 10, a thousand dollars at a time."""
    document = {
        "version": 1,
        "entry": _close("gt", "10"),
        "exit": _close("lt", "10"),
        "stopLoss": None,
        "takeProfit": None,
        "sizing": {"type": "fixed_notional", "amount": "1000"},
    }
    return parse_strategy(document | overrides)


# --- Two price series ---------------------------------------------------------


def test_the_strategy_reads_a_series_without_the_split_or_the_dividend_in_it() -> None:
    adjuster = Adjuster()
    before, split_day, ex_day = _bars(("100", "110"), ("11.2", "11.5"), ("11", "11.27"))

    assert adjuster.view(before) == before
    adjuster.apply(Split(split_day.date, Decimal(1), Decimal(10)))
    seen = adjuster.view(split_day)
    # Ten new shares at 11.5 are the one old share at 115, on a tenth of the volume.
    assert (seen.open, seen.close, seen.volume) == (Decimal("112"), Decimal("115"), Decimal(100))
    # 0.23 a share against a close of 11.5 is 2%: the drop to 11.27 is the dividend.
    adjuster.apply(Dividend(ex_day.date, Decimal("0.23")))
    assert adjuster.view(ex_day).close == Decimal("115.000000")


def test_a_split_changes_the_shares_held_and_is_not_a_loss() -> None:
    # In at 11.5 with a 10% stop. The split's day closes at 1.25 raw, 12.5 as
    # the strategy sees it: no stop. The day after closes at 9 adjusted: out.
    bars = _bars(("9", "11"), ("11.5", "12"), ("1.2", "1.25"), ("1.25", "0.9"), ("0.95", "0.95"))

    result = run_backtest(_definition(stopLoss={"percent": "10"}), bars, CASH, [TEN_FOR_ONE])

    buy, sell = result.orders
    assert (str(buy.quantity), str(sell.quantity)) == ("90.909090", "909.090900")
    assert (sell.reason, sell.placed_on, sell.filled_on) == ("stop_loss", _day(3), _day(4))
    # 909.0909 shares at the raw 1.25, where 90.90909 at 1.25 would read as a crash.
    assert [str(point.position_value) for point in result.equity_curve] == [
        "0.00",
        "1090.91",
        "1136.36",
        "818.18",
        "0.00",
    ]
    (trade,) = result.trades
    # Sold at the raw open of 0.95: 863.64 against the 1045.45 paid.
    assert (str(trade.exit_price), str(trade.pnl)) == ("0.950000", "-181.81")


def test_an_order_waiting_when_the_symbol_splits_is_cancelled_as_on_paper() -> None:
    # Decided at 11, in the old shares; the next session trades the new ones.
    bars = _bars(("9", "11"), ("1.15", "1.2"), ("1.2", "1.2"))
    split = Split(_day(1), Decimal(1), Decimal(10))

    result = run_backtest(_definition(), bars, CASH, [split])

    first, second = result.orders
    assert (first.status, first.rejection, first.fill) == ("cancelled", "split", None)
    # Still flat and still above 10 as the strategy sees it, so it asks again,
    # sized at the raw close of 1.2.
    assert (second.status, str(second.quantity)) == ("filled", "833.333333")


def test_a_dividend_is_owed_from_its_ex_date_and_cash_on_its_pay_date() -> None:
    bars = _bars(("9", "11"), ("11.5", "12"), ("11.5", "11.5"), ("11.5", "11.5"), ("11.5", "11.5"))
    dividend = Dividend(_day(2), Decimal("0.5"), pay_date=_day(4))

    result = run_backtest(_definition(), bars, CASH, [dividend])

    # 90.90909 shares earn 45.45. Equity doesn't fall with the price on the
    # ex-date: what the share lost, the portfolio is owed.
    assert [
        (str(point.cash), str(point.dividends_receivable), str(point.equity))
        for point in result.equity_curve[1:]
    ] == [
        ("8954.55", "0.00", "10045.46"),
        ("8954.55", "45.45", "10045.45"),
        ("8954.55", "45.45", "10045.45"),
        ("9000.00", "0.00", "10045.45"),
    ]
    assert str(result.trades[0].dividends) == "45.45"
    # No exit: 11.5 after 0.5 a share is still 12 to the strategy.
    assert len(result.orders) == 1

    # Shares bought on the ex-date itself were bought without the dividend.
    late = run_backtest(_definition(), bars, CASH, [replace(dividend, ex_date=_day(1))])
    assert late.trades[0].dividends == 0


# --- Nothing from after a bar reaches it ---------------------------------------


def _history() -> tuple[list[Bar], list[CorporateAction]]:
    """200 made-up bars with a 2:1 split at bar 60 and a dividend at bar 100."""
    bars = [
        bar
        if index < 60
        else replace(
            bar, open=bar.open / 2, high=bar.high / 2, low=bar.low / 2, close=bar.close / 2
        )
        for index, bar in enumerate(_wave(200))
    ]
    actions: list[CorporateAction] = [
        Split(bars[60].date, Decimal(1), Decimal(2)),
        Dividend(bars[100].date, Decimal("0.4"), pay_date=bars[105].date),
    ]
    return bars, actions


def _crossover() -> Any:
    document = strategy("sma crossover")
    for rule in (document["entry"], document["exit"]):
        rule["left"]["period"], rule["right"]["period"] = 5, 15
    return parse_strategy(document)


@pytest.mark.parametrize("cut", [40, 60, 61, 100, 137])
def test_a_run_cut_short_is_the_start_of_the_whole_run(cut: int) -> None:
    """If any decision read ahead, stopping the data early would change it."""
    bars, actions = _history()
    config = BacktestConfig(Decimal("25000"))

    whole = run_backtest(_crossover(), bars, config, actions)
    part = run_backtest(_crossover(), bars[:cut], config, actions)

    assert part.equity_curve == whole.equity_curve[:cut]
    assert [(order.placed_on, order.side, order.quantity) for order in part.orders] == [
        (order.placed_on, order.side, order.quantity)
        for order in whole.orders
        if order.placed_on <= bars[cut - 1].date
    ]
    assert len(whole.trades) > 3


def test_an_action_still_to_come_changes_nothing_before_it() -> None:
    """The adjusted series is anchored at the first bar, not the last: a
    split in the future can't move a price the strategy has already read."""
    bars, actions = _history()
    config = BacktestConfig(Decimal("25000"))

    with_actions = run_backtest(_crossover(), bars[:60], config, actions)
    without = run_backtest(_crossover(), bars[:60], config, [])

    assert with_actions == without


def test_the_strategy_is_handed_one_bar_and_only_once_the_loop_reached_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bars = _wave(30)
    pulled = 0
    seen: list[tuple[date, int]] = []

    def feed() -> Any:
        nonlocal pulled
        for bar in bars:
            pulled += 1
            yield bar

    decide = Strategy.on_bar

    def spy(self: Strategy, bar: Bar, position: Position | None) -> Any:
        # A strategy that wanted tomorrow's close has nowhere to get it: it
        # holds this one bar, and the feed hasn't produced the next.
        seen.append((bar.date, pulled))
        return decide(self, bar, position)

    monkeypatch.setattr(Strategy, "on_bar", spy)
    run_backtest(_crossover(), feed(), CASH)

    assert seen == [(bar.date, index + 1) for index, bar in enumerate(bars)]
