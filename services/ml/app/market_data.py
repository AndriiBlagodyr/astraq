"""Reads one symbol's history from the api's database for a backtest.

Read-only, twice over: the service only ever SELECTs market data
(AGENTS.md), and every connection it opens is told to refuse a write, so
that stays true whatever role the URL names.

Bars come back raw, as stored. Adjusting them is the engine's job
(`backtest/adjustment.py`), from the corporate actions returned beside them.

A symbol is read by its id whether or not it is still active: a delisted
one keeps its bars, and a backtest over the years it traded must see them
(ADR 0013). Its series simply ends where its trading did.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

import psycopg

from app.backtest.events import Bar, CorporateAction, Dividend, Split

# A daily bar's `ts` is its session date at 00:00 UTC.
_BARS = """
    SELECT (ts AT TIME ZONE 'UTC')::date, open, high, low, close, volume
    FROM candles_daily
    WHERE symbol_id = %(symbol)s
      AND ts >= (%(start)s::date::timestamp AT TIME ZONE 'UTC')
      AND ts <= (%(end)s::date::timestamp AT TIME ZONE 'UTC')
    ORDER BY ts
"""

# An action on the first day is already in that day's prices.
_ACTIONS = """
    SELECT type::text, ex_date, split_from, split_to, cash_amount, pay_date
    FROM corporate_actions
    WHERE symbol_id = %(symbol)s
      AND ex_date > %(start)s::date
      AND ex_date <= %(end)s::date
    ORDER BY ex_date
"""


@dataclass(frozen=True, slots=True)
class History:
    """A symbol's raw bars over a range, oldest first, and what happened to
    its shares in that range."""

    bars: list[Bar]
    actions: list[CorporateAction]


# How long one address gets to answer. psycopg has no limit of its own, and
# without one a host that resolves to an address nothing listens on hangs
# the job for good: `localhost` is ::1 first on Windows, where the compose
# file binds 127.0.0.1 only. With a limit it moves on to the next address.
CONNECT_TIMEOUT_SECONDS = 5


def connect(url: str) -> psycopg.Connection:
    """A connection that can't write: Postgres refuses anything but a read.
    Each statement is its own transaction, so none is left open between runs."""
    return psycopg.connect(
        url,
        autocommit=True,
        connect_timeout=CONNECT_TIMEOUT_SECONDS,
        options="-c default_transaction_read_only=on",
    )


def load_history(connection: psycopg.Connection, symbol_id: int, start: date, end: date) -> History:
    """The symbol's bars from `start` to `end`, both included, with the
    splits and dividends that went ex after `start`."""
    params = {"symbol": symbol_id, "start": start, "end": end}
    with connection.cursor() as cursor:
        cursor.execute(_BARS, params)
        bars = [
            Bar(day, open_, high, low, close, Decimal(volume))
            for day, open_, high, low, close, volume in cursor.fetchall()
        ]
        cursor.execute(_ACTIONS, params)
        actions: list[CorporateAction] = []
        for kind, ex_date, split_from, split_to, cash, pay_date in cursor.fetchall():
            if kind == "split":
                actions.append(Split(ex_date, split_from, split_to))
            else:
                actions.append(Dividend(ex_date, cash, pay_date))
    return History(bars, actions)


class HistoryReader:
    """Reads histories over one connection, opened on first use and kept.

    A connection that broke (the database restarted) is dropped when a read
    fails on it, and the error is left to the caller: the job is retried,
    and the retry opens a new one. Not safe to share between threads; the
    worker runs one job at a time.
    """

    def __init__(self, url: str) -> None:
        self._url = url
        self._connection: psycopg.Connection | None = None

    def load(self, symbol_id: int, start: date, end: date) -> History:
        if self._connection is None or self._connection.closed:
            self._connection = connect(self._url)
        try:
            return load_history(self._connection, symbol_id, start, end)
        except psycopg.Error:
            self.close()
            raise

    def close(self) -> None:
        if self._connection is not None:
            self._connection.close()
            self._connection = None
