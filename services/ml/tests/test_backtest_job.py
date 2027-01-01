from __future__ import annotations

import os
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from app.backtest.events import Split
from app.backtest.job import JobError, run_job
from app.contracts.backtest import BacktestResult
from app.market_data import History
from tests.fixtures import strategy
from tests.stored_run import GOLDEN, history, produce
from tests.test_backtest_engine import _wave

# The job's two ends (ROADMAP Phase 5 item 4): a payload as the api
# enqueues it, and a result the api's schema accepts. The loader is a
# function here; the worker passes a query.


def _payload(**overrides: Any) -> dict[str, Any]:
    document = strategy("sma crossover")
    for rule in (document["entry"], document["exit"]):
        rule["left"]["period"], rule["right"]["period"] = 5, 15
    return {
        "runId": "019a0000-0000-7000-8000-000000000001",
        "strategy": document,
        "symbolId": 7,
        "ticker": "TEST",
        "from": "2024-01-02",
        "to": "2024-07-19",
        "startingCash": "25000",
        "costs": {"slippageBps": 5, "commissionPerOrder": "1", "commissionPerShare": "0.005"},
    } | overrides


def _stored(symbol_id: int, start: date, end: date) -> History:
    assert (symbol_id, start, end) == (7, date(2024, 1, 2), date(2024, 7, 19))
    return History(_wave(200), [])


def test_a_job_returns_a_result_the_contract_accepts() -> None:
    result = run_job(_payload(), _stored)

    # Every number is text at the places its kind always has, so the api's
    # patterns hold and nothing is a float on the way.
    document = BacktestResult.model_validate(result)
    assert (document.bars, document.firstBar, document.lastBar) == (200, "2024-01-02", "2024-07-19")
    assert result["finalEquity"] == result["equityCurve"][-1]["equity"]
    assert result["equityCurve"][0] == {
        "date": "2024-01-02",
        "cash": "25000.00",
        "positionValue": "0.00",
        "dividendsReceivable": "0.00",
        "equity": "25000.00",
        # In since the open: 24,999 / (99.85 * 1.0005 + 0.005) shares at the close of 106.
        "benchmarkEquity": "26524.16",
    }
    filled = [order for order in result["orders"] if order["status"] == "filled"]
    assert len(filled) == 9 and filled[0]["fill"]["rule"] == "market_open"

    # Measured beside buy-and-hold, each from its own curve.
    measured, benchmark = result["metrics"]["strategy"], result["metrics"]["benchmark"]
    for metrics, key in ((measured, "equity"), (benchmark, "benchmarkEquity")):
        final = Decimal(result["equityCurve"][-1][key])
        assert abs(Decimal(metrics["totalReturn"]) - (final / 25000 - 1)) < Decimal("0.000001")
    assert measured["closedTrades"] == 4 and measured["cagr"] is None
    assert (benchmark["exposure"], benchmark["winRate"]) == ("1.000000", None)


def test_a_job_no_retry_can_fix_says_so() -> None:
    def nothing(_symbol_id: int, _start: date, _end: date) -> History:
        return History([], [])

    def broken(_symbol_id: int, _start: date, _end: date) -> History:
        bars = _wave(30)
        return History(bars, [Split(bars[10].date, Decimal(0), Decimal(2))])

    with pytest.raises(JobError, match="No bars stored for TEST"):
        run_job(_payload(), nothing)
    with pytest.raises(JobError, match="Invalid backtest job"):
        run_job(_payload(strategy={"version": 2}), _stored)
    with pytest.raises(JobError, match="Invalid backtest job"):
        run_job(_payload(startingCash=25000), _stored)
    with pytest.raises(JobError, match="starting cash above zero"):
        run_job(_payload(startingCash="0"), _stored)
    with pytest.raises(JobError, match="ends .* before it starts"):
        run_job(_payload(to="2023-12-29"), _stored)
    with pytest.raises(JobError, match="TEST: Split"):
        run_job(_payload(), broken)


def test_a_loader_that_fails_is_left_to_the_retry() -> None:
    def away(_symbol_id: int, _start: date, _end: date) -> History:
        raise ConnectionError("database is away")

    with pytest.raises(ConnectionError):
        run_job(_payload(), away)


def test_a_job_gives_its_golden_file() -> None:
    """The whole document: metrics, benchmark, splits, and dividends too.
    `UPDATE_GOLDEN=1 uv run pytest` rewrites it; `test_stored_bars.py` then
    has to get the same bytes from Postgres."""
    produced = produce(lambda _symbol, _start, _end: history())
    if os.environ.get("UPDATE_GOLDEN"):
        GOLDEN.write_bytes(produced.encode())
    assert produced.encode() == GOLDEN.read_bytes()
    # What the run is there to exercise, so a rewrite can't quietly lose it.
    assert '"rejection": "split"' in produced
    assert '"cagr": null' not in produced
