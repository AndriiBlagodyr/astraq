"""A paper run's daily question (ROADMAP Phase 5 item 7) against the
backtest that asks it on every bar."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from app.backtest.engine import BacktestConfig, run_backtest
from app.backtest.events import Bar, CorporateAction, Dividend, Split
from app.backtest.job import JobError
from app.backtest.signals import decide, run_signal_job
from app.backtest.strategy import parse_strategy
from app.contracts.backtest import SignalResult
from app.market_data import History
from tests.fixtures import strategy
from tests.test_backtest_engine import START, _bars, _close, _wave
from tests.test_parity import _raw

SPLIT = Split(date(2024, 2, 8), Decimal(1), Decimal(4))
DIVIDEND = Dividend(date(2024, 2, 12), Decimal("0.21"))


def _crossover(**overrides: Any) -> Any:
    document = strategy("sma crossover")
    for rule in (document["entry"], document["exit"]):
        rule["left"]["period"], rule["right"]["period"] = 5, 15
    return document | overrides


def _levels(**overrides: Any) -> Any:
    return {
        "version": 1,
        "entry": _close("gt", "10"),
        "exit": None,
        "stopLoss": None,
        "takeProfit": None,
        "sizing": {"type": "fixed_notional", "amount": "1000"},
    } | overrides


@pytest.mark.parametrize(
    "document",
    [
        _crossover(),
        # Leaves by its stop and its target, both measured from the fill.
        _crossover(exit=None, stopLoss={"percent": "3"}, takeProfit={"percent": "4"}),
    ],
    ids=["exit rule", "stop and target"],
)
def test_a_day_at_a_time_decides_what_the_backtest_decided(document: Any) -> None:
    """The whole of a run, asked one session at a time with only the bars up
    to that day and the position its own fills left, gives the backtest's
    signals: same days, same reasons."""
    definition = parse_strategy(document)
    actions: list[CorporateAction] = [SPLIT, DIVIDEND]
    bars = _raw(_wave(200), actions)
    run = run_backtest(definition, bars, BacktestConfig(Decimal("25000")), actions)
    fills = {order.filled_on: order for order in run.orders if order.fill is not None}

    entry: tuple[date, Decimal] | None = None
    asked = []
    for index, bar in enumerate(bars):
        filled = fills.get(bar.date)
        if filled is not None and filled.fill is not None:
            entry = (bar.date, filled.fill.price) if filled.side == "buy" else None
        known = [action for action in actions if action.ex_date <= bar.date]
        signal = decide(definition, bars[: index + 1], known, bars[0].date, entry)
        if signal is not None:
            asked.append((signal.date, signal.side, signal.reason))

    assert asked == [(order.placed_on, order.side, order.reason) for order in run.orders]
    assert len(asked) > 4


def test_a_price_level_is_in_the_shares_of_the_first_session_not_of_the_warm_up() -> None:
    # 4:1 during the warm-up. "Above 10" asked from day 3 on means 10 of the
    # new shares: 11 is above it, 9 is not, whatever the old shares traded at.
    split = Split(START + timedelta(days=2), Decimal(1), Decimal(4))
    bars = _bars(("60", "60"), ("60", "60"), ("15", "9"), ("9", "9"), ("9", "11"))
    definition = parse_strategy(_levels())

    assert decide(definition, bars[:4], [split], bars[3].date) is None
    signal = decide(definition, bars, [split], bars[3].date)
    assert signal is not None and signal.side == "buy"
    # Anchored before the split the same 9 is 36 of the old ones.
    assert decide(definition, bars[:4], [split], bars[0].date) is not None


def test_warm_up_bars_let_a_run_decide_on_its_first_day() -> None:
    definition = parse_strategy(_crossover())
    bars = _wave(200)
    entered = run_backtest(definition, bars, BacktestConfig(Decimal("25000"))).orders[0].placed_on
    until = [bar for bar in bars if bar.date <= entered]

    signal = decide(definition, until, [], entered)
    assert signal is not None and (signal.date, signal.reason) == (entered, "entry")
    # Cold, an average has nothing to say yet.
    assert decide(definition, until[-1:], [], entered) is None


def _payload(**overrides: Any) -> dict[str, Any]:
    return {
        "runId": "019a0000-0000-7000-8000-000000000001",
        "strategy": _levels(stopLoss={"percent": "10"}),
        "symbolId": 7,
        "ticker": "TEST",
        "from": "2024-01-02",
        "startedOn": "2024-01-02",
        "session": "2024-01-04",
        "position": None,
    } | overrides


BARS = _bars(("9", "9"), ("9", "9"), ("9", "11"))


def _stored(_symbol: int, start: date, end: date) -> History:
    return History([bar for bar in BARS if start <= bar.date <= end], [])


def test_a_signal_job_answers_in_the_contracts_shape() -> None:
    held = {"entryPrice": "12.500000", "entryDate": "2024-01-03"}
    enter = run_signal_job(_payload(), _stored)
    stop = run_signal_job(_payload(position=held), _stored)
    nothing = run_signal_job(_payload(session="2024-01-03"), _stored)

    for document in (enter, stop, nothing):
        SignalResult.model_validate(document)
    assert enter == {"session": "2024-01-04", "signal": {"side": "buy", "reason": "entry"}}
    # Held at 12.50, the close of 11 is 12% down.
    assert stop["signal"] == {"side": "sell", "reason": "stop_loss"}
    assert nothing["signal"] is None


def test_a_signal_job_no_retry_can_fix_says_so() -> None:
    def broken(_symbol: int, _start: date, _end: date) -> History:
        bars: list[Bar] = [BARS[0], BARS[0], BARS[2]]
        return History(bars, [])

    # The refresh didn't bring the day's bar: yesterday's answer isn't today's.
    with pytest.raises(JobError, match="No bar stored for TEST on 2024-01-05"):
        run_signal_job(_payload(session="2024-01-05"), _stored)
    with pytest.raises(JobError, match="Invalid signal job"):
        run_signal_job(_payload(strategy={"version": 2}), _stored)
    with pytest.raises(JobError, match="TEST: Bars out of order"):
        run_signal_job(_payload(), broken)
    with pytest.raises(JobError, match="No bar on 2023-12-29"):
        run_signal_job(
            _payload(position={"entryPrice": "9.000000", "entryDate": "2023-12-29"}), _stored
        )
