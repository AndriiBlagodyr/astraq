"""A backtest as a job (ROADMAP Phase 5 item 4): a payload in, a result out.

The api enqueues a `backtest-run` job with a `BacktestJob` payload; the
worker (`app/worker.py`) hands it here; what this returns travels back
through the job, and the api stores it. Nothing here knows about Redis or
writes to a database: `load` is how the bars arrive, so a test passes a
function and the worker passes a query.

Both shapes are generated from `packages/shared/src/backtests.ts`
(`app/contracts/backtest.py`). The payload is checked on the way in and the
result on the way out, so a change on either side that the other can't read
fails here, with a name, instead of in the api as a missing field.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Any

from pydantic import ValidationError

from app.backtest.benchmark import buy_and_hold
from app.backtest.engine import (
    BacktestConfig,
    BacktestResult,
    EquityPoint,
    OrderRecord,
    Trade,
    run_backtest,
)
from app.backtest.fill_model import FillCosts
from app.backtest.metrics import Metrics, measure
from app.backtest.numbers import (
    CASH_PLACES,
    PRICE_PLACES,
    QUANTITY_PLACES,
    RATIO_PLACES,
    ZERO,
    exact,
    quantize,
)
from app.backtest.strategy import parse_strategy
from app.contracts.backtest import BacktestJob
from app.contracts.backtest import BacktestResult as BacktestResultDocument
from app.market_data import History

# The bars and corporate actions of a symbol id between two dates, both included.
Loader = Callable[[int, date, date], History]


class JobError(Exception):
    """The job can't succeed however often it runs: its payload, its
    strategy, or the stored data is the problem. Not for a database that is
    away, which a retry may find back."""


def parse_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise JobError(f"Not a date: {value}") from error


def _amount(value: Decimal) -> str:
    return format(quantize(value, CASH_PLACES), "f")


def _price(value: Decimal) -> str:
    return format(quantize(value, PRICE_PLACES), "f")


def _quantity(value: Decimal) -> str:
    return format(quantize(value, QUANTITY_PLACES), "f")


def _ratio(value: Decimal | None) -> str | None:
    # Adding zero turns a "-0.000000" left by the rounding into "0.000000".
    return None if value is None else format(quantize(value, RATIO_PLACES) + ZERO, "f")


def _order(order: OrderRecord) -> dict[str, Any]:
    fill = order.fill
    return {
        "id": order.id,
        "placedOn": order.placed_on.isoformat(),
        "side": order.side,
        "reason": order.reason,
        "quantity": _quantity(order.quantity),
        "status": order.status,
        "rejection": order.rejection,
        "filledOn": None if order.filled_on is None else order.filled_on.isoformat(),
        "fill": None
        if fill is None
        else {
            "rule": fill.rule,
            "price": _price(fill.price),
            "notional": _amount(fill.notional),
            "commission": _amount(fill.commission),
        },
    }


def _trade(trade: Trade) -> dict[str, Any]:
    return {
        "quantity": _quantity(trade.quantity),
        "entryDate": trade.entry_date.isoformat(),
        "entryPrice": _price(trade.entry_price),
        "cost": _amount(trade.cost),
        "dividends": _amount(trade.dividends),
        "exitDate": None if trade.exit_date is None else trade.exit_date.isoformat(),
        "exitPrice": None if trade.exit_price is None else _price(trade.exit_price),
        "exitReason": trade.exit_reason,
        "pnl": None if trade.pnl is None else _amount(trade.pnl),
    }


def _metrics(metrics: Metrics) -> dict[str, Any]:
    return {
        "totalReturn": _ratio(metrics.total_return),
        "cagr": _ratio(metrics.cagr),
        "volatility": _ratio(metrics.volatility),
        "sharpe": _ratio(metrics.sharpe),
        "sortino": _ratio(metrics.sortino),
        "maxDrawdown": _ratio(metrics.max_drawdown),
        "maxDrawdownDays": metrics.max_drawdown_days,
        "closedTrades": metrics.closed_trades,
        "winRate": _ratio(metrics.win_rate),
        "exposure": _ratio(metrics.exposure),
        "turnover": _ratio(metrics.turnover),
    }


def _point(point: EquityPoint, benchmark: EquityPoint) -> dict[str, Any]:
    return {
        "date": point.date.isoformat(),
        "cash": _amount(point.cash),
        "positionValue": _amount(point.position_value),
        "dividendsReceivable": _amount(point.dividends_receivable),
        "equity": _amount(point.equity),
        "benchmarkEquity": _amount(benchmark.equity),
    }


@exact
def to_document(
    result: BacktestResult, benchmark: BacktestResult, starting_cash: Decimal
) -> dict[str, Any]:
    """The engine's result as the job returns it, measured beside buy-and-hold
    over the same bars: every number as text, at the places its kind always
    has. Checked against the contract."""
    curve = result.equity_curve
    if not curve:
        raise JobError("A run over no bars has no result")
    document = {
        "bars": len(curve),
        "firstBar": curve[0].date.isoformat(),
        "lastBar": curve[-1].date.isoformat(),
        "finalEquity": _amount(curve[-1].equity),
        "metrics": {
            "strategy": _metrics(measure(result, starting_cash)),
            "benchmark": _metrics(measure(benchmark, starting_cash)),
        },
        "orders": [_order(order) for order in result.orders],
        "trades": [_trade(trade) for trade in result.trades],
        "equityCurve": [
            _point(point, held) for point, held in zip(curve, benchmark.equity_curve, strict=True)
        ],
    }
    # Raises on a result the api's schema would refuse: a bug here, found here.
    BacktestResultDocument.model_validate(document)
    return document


def run_job(payload: object, load: Loader) -> dict[str, Any]:
    """Runs the backtest a `backtest-run` payload asks for.

    Raises `JobError` for a job no retry can fix; anything else (the loader
    failing to reach the database) is the caller's to retry.
    """
    try:
        job = BacktestJob.model_validate(payload)
        definition = parse_strategy(job.strategy)
    except ValidationError as error:
        raise JobError(f"Invalid backtest job: {error}") from error

    start, end = parse_date(job.from_), parse_date(job.to)
    if end < start:
        raise JobError(f"The run ends ({end}) before it starts ({start})")

    history = load(job.symbolId, start, end)
    if not history.bars:
        raise JobError(f"No bars stored for {job.ticker} from {start} to {end}")

    costs = FillCosts(
        slippage_bps=job.costs.slippageBps,
        commission_per_order=Decimal(job.costs.commissionPerOrder),
        commission_per_share=Decimal(job.costs.commissionPerShare),
    )
    config = BacktestConfig(Decimal(job.startingCash), costs)
    if config.starting_cash <= 0:
        raise JobError("A backtest needs starting cash above zero")
    try:
        result = run_backtest(definition, history.bars, config, history.actions)
        benchmark = buy_and_hold(history.bars, config, history.actions)
    except ValueError as error:
        # The engine refusing its input: bars out of order, a dividend
        # larger than the price. The same data gives the same refusal.
        raise JobError(f"{job.ticker}: {error}") from error
    return to_document(result, benchmark, config.starting_cash)
