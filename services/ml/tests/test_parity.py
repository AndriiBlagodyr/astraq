"""The backtest's half of the parity test (a Phase 5 exit criterion, ADR
0008 and 0016): the engine's fills equal the fills paper trading gives the
same signals.

Whole runs of the engine are kept in `packages/shared/fixtures/parity.json`:
the bars, splits, and dividends that went in, the signals the strategy gave,
and the orders and the equity that came out. This file holds the engine to
it; `apps/api/src/trading/parity.spec.ts` places the same signals through
the paper order path, a session at a time, and expects the same orders and
the same equity to the cent.
"""

from __future__ import annotations

import json
import os
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from app.backtest.engine import FREE, BacktestConfig, run_backtest
from app.backtest.events import Bar, CorporateAction, Dividend, Split
from app.backtest.fill_model import FillCosts
from app.backtest.job import run_job
from app.backtest.strategy import parse_strategy
from app.market_data import History
from tests.fixtures import SHARED_FIXTURES, strategy
from tests.test_backtest_engine import _bars, _close, _wave

FIXTURE = SHARED_FIXTURES / "parity.json"


def _raw(bars: list[Bar], actions: list[CorporateAction]) -> list[Bar]:
    """A series without splits in it as it would have printed with them."""
    result = []
    for bar in bars:
        ratio = Decimal(1)
        for action in actions:
            if isinstance(action, Split) and action.ex_date <= bar.date:
                ratio *= action.split_to / action.split_from
        open_, high, low, close = (
            value / ratio for value in (bar.open, bar.high, bar.low, bar.close)
        )
        result.append(Bar(bar.date, open_, high, low, close, bar.volume))
    return result


def _crossover() -> dict[str, Any]:
    document = strategy("sma crossover")
    for rule in (document["entry"], document["exit"]):
        rule["left"]["period"], rule["right"]["period"] = 5, 15
    document["sizing"] = {"type": "percent_of_equity", "percent": "95"}
    return dict(document)


def _levels(**overrides: Any) -> dict[str, Any]:
    return {
        "version": 1,
        "entry": _close("gt", "10"),
        "exit": _close("lt", "5"),
        "stopLoss": None,
        "takeProfit": None,
        "sizing": {"type": "percent_of_equity", "percent": "100"},
    } | overrides


def _case(
    name: str,
    document: dict[str, Any],
    bars: list[Bar],
    actions: list[CorporateAction],
    cash: str,
    costs: FillCosts = FREE,
) -> dict[str, Any]:
    result = run_job(
        {
            "runId": "019a0000-0000-7000-8000-000000000001",
            "strategy": document,
            "symbolId": 7,
            "ticker": "TEST",
            "from": bars[0].date.isoformat(),
            "to": bars[-1].date.isoformat(),
            "startingCash": cash,
            "costs": {
                "slippageBps": costs.slippage_bps,
                "commissionPerOrder": str(costs.commission_per_order),
                "commissionPerShare": str(costs.commission_per_share),
            },
        },
        lambda _symbol, _start, _end: History(bars, actions),
    )
    return {
        "name": name,
        "startingCash": cash,
        "costs": {
            "slippageBps": costs.slippage_bps,
            "commissionPerOrder": str(costs.commission_per_order),
            "commissionPerShare": str(costs.commission_per_share),
        },
        "sizing": document["sizing"],
        "bars": [
            {
                "date": bar.date.isoformat(),
                **{key: str(getattr(bar, key)) for key in ("open", "high", "low", "close")},
            }
            for bar in bars
        ],
        "actions": [
            {
                "type": "split",
                "exDate": action.ex_date.isoformat(),
                "splitFrom": str(action.split_from),
                "splitTo": str(action.split_to),
                "cashAmount": None,
                "payDate": None,
            }
            if isinstance(action, Split)
            else {
                "type": "dividend",
                "exDate": action.ex_date.isoformat(),
                "splitFrom": None,
                "splitTo": None,
                "cashAmount": str(action.cash_per_share),
                "payDate": None if action.pay_date is None else action.pay_date.isoformat(),
            }
            for action in actions
        ],
        # A signal is an order's: what the strategy asked for, and when.
        "orders": result["orders"],
        "equity": [
            {key: point[key] for key in ("date", "cash", "dividendsReceivable", "equity")}
            for point in result["equityCurve"]
        ],
    }


def _cases() -> list[dict[str, Any]]:
    # The crossover enters on 2024-01-28 and 2024-03-08, leaves on 02-18.
    actions: list[CorporateAction] = [
        Split(date(2024, 2, 8), Decimal(1), Decimal(4)),
        # Earned while held, paid after the shares were sold.
        Dividend(date(2024, 2, 12), Decimal("0.21"), pay_date=date(2024, 2, 25)),
        # A reverse split between an order and its session.
        Split(date(2024, 3, 9), Decimal(2), Decimal(1)),
        Dividend(date(2024, 4, 25), Decimal("0.4")),
    ]
    start = date(2024, 1, 2)
    return [
        _case(
            "a crossover with costs, through splits and dividends",
            _crossover(),
            _raw(_wave(200), actions),
            actions,
            "25000",
            FillCosts(5, Decimal("1.00"), Decimal("0.005")),
        ),
        _case(
            "all in, refused when the open gaps over the cash",
            _levels(),
            # Up at every open until the last two: rejected, then filled.
            _bars(("9", "11"), ("11.5", "12"), ("12.7", "13"), ("12.9", "13"), ("13.1", "13.3")),
            [],
            "10000",
        ),
        _case(
            "a stop-loss and a take-profit, across a split",
            _levels(
                stopLoss={"percent": "10"},
                takeProfit={"percent": "20"},
                sizing={"type": "fixed_notional", "amount": "1000"},
            ),
            _bars(
                ("9", "11"),
                ("11.5", "12"),
                ("1.2", "1.25"),
                ("1.25", "1.4"),
                ("1.41", "1.3"),
                ("1.3", "1.1"),
                ("1.09", "1.05"),
                ("1.05", "1.05"),
            ),
            [Split(start + timedelta(days=2), Decimal(1), Decimal(10))],
            "10000",
            FillCosts(10, Decimal("0"), Decimal("0")),
        ),
    ]


def test_the_engine_gives_the_orders_paper_trading_is_held_to() -> None:
    """`UPDATE_GOLDEN=1 uv run pytest` rewrites the fixture; then run the
    api's `parity.spec.ts`, which must agree with the new numbers."""
    produced = json.dumps({"cases": _cases()}, indent=1) + "\n"
    if os.environ.get("UPDATE_GOLDEN"):
        FIXTURE.write_bytes(produced.encode())
    assert produced.encode() == FIXTURE.read_bytes()


def test_the_cases_cover_what_can_end_an_order() -> None:
    orders = [order for case in _cases() for order in case["orders"]]
    assert {order["rejection"] for order in orders} >= {None, "split", "insufficient_cash"}
    assert {order["reason"] for order in orders} == {"entry", "exit", "stop_loss", "take_profit"}


def test_the_split_series_is_the_same_strategy() -> None:
    # What `_raw` undoes, the engine's adjustment redoes: the signals of the
    # plain series, on the same days.
    split: list[CorporateAction] = [Split(date(2024, 2, 8), Decimal(1), Decimal(4))]
    config = BacktestConfig(Decimal("25000"))
    definition = parse_strategy(_crossover())
    plain = run_backtest(definition, _wave(200), config)
    across = run_backtest(definition, _raw(_wave(200), split), config, split)
    assert [(o.placed_on, o.side) for o in across.orders] == [
        (o.placed_on, o.side) for o in plain.orders
    ]
