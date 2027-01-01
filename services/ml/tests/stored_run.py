"""One backtest kept as a golden file, for two tests to agree on.

`test_backtest_job.py` runs it on bars made in memory, and
`test_stored_bars.py` on the same bars written to Postgres and read back the
way the worker reads them. Both are held to `golden/stored_run.json`, so a
difference that storage makes (a date, a rounding, an order) has nowhere to
hide.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.backtest.events import Bar, CorporateAction, Dividend, Split
from app.backtest.job import Loader, run_job
from app.market_data import History
from tests.test_backtest_engine import _wave
from tests.test_parity import _crossover, _raw

GOLDEN = Path(__file__).parent / "golden" / "stored_run.json"

FIRST, LAST = date(2024, 8, 1), date(2025, 9, 24)

# The crossover holds from 2024-11-04 to 12-03 and from 2025-02-24 to 03-25.
ACTIONS: list[CorporateAction] = [
    Split(date(2024, 11, 13), Decimal(1), Decimal(4)),
    # Earned while held, paid after the shares were sold.
    Dividend(date(2024, 11, 20), Decimal("0.205"), pay_date=date(2024, 12, 12)),
    # A reverse split between an order and its session.
    Split(date(2024, 12, 30), Decimal(2), Decimal(1)),
    # No pay date: paid on the ex-date.
    Dividend(date(2025, 3, 4), Decimal("0.4")),
]


def _weekdays() -> list[date]:
    days = (FIRST + timedelta(days=index) for index in range((LAST - FIRST).days + 1))
    return [day for day in days if day.weekday() < 5]


def history() -> History:
    """Over a year of weekdays, as raw prices: it crosses a year's chunk of
    the hypertable and both clock changes, and is long enough for a CAGR."""
    days = _weekdays()
    bars: list[Bar] = [
        replace(bar, date=day) for bar, day in zip(_wave(len(days)), days, strict=True)
    ]
    return History(_raw(bars, ACTIONS), ACTIONS)


def produce(load: Loader, symbol_id: int = 1) -> str:
    """The job's result as the golden file holds it."""
    payload: dict[str, Any] = {
        "runId": "019a0000-0000-7000-8000-000000000001",
        "strategy": _crossover(),
        "symbolId": symbol_id,
        "ticker": "TEST",
        "from": FIRST.isoformat(),
        "to": LAST.isoformat(),
        "startingCash": "25000",
        "costs": {"slippageBps": 5, "commissionPerOrder": "1", "commissionPerShare": "0.005"},
    }
    return json.dumps(run_job(payload, load), indent=1) + "\n"
