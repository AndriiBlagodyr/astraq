"""The golden file on stored bars (a Phase 5 exit criterion): the same
strategy and data give byte-identical results when the data comes from the
api's database, read the way the worker reads it.

Needs Postgres with the api's migrations applied, so it isn't part of a plain
`pytest`: `pnpm infra:up`, `pnpm db:deploy`, then `pnpm test:integration:ml`.
The database is the one `DATABASE_URL` names. The test adds symbols of its
own and removes them.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import psycopg
import pytest

from app.backtest.events import Bar, CorporateAction, Dividend, Split
from app.market_data import CONNECT_TIMEOUT_SECONDS, HistoryReader, connect, load_history
from app.settings import settings
from tests.stored_run import ACTIONS, FIRST, GOLDEN, LAST, history, produce

pytestmark = pytest.mark.integration

URL = str(settings.database_url)
TICKER, NEIGHBOUR = "ITGOLDA", "ITGOLDB"


def _add_symbol(
    writer: psycopg.Connection, ticker: str, bars: list[Bar], actions: list[CorporateAction]
) -> int:
    with writer.cursor() as cursor:
        # Inactive: a symbol that stopped trading is still backtested (ADR 0013).
        cursor.execute(
            """INSERT INTO symbols (ticker, name, exchange, active, updated_at)
               VALUES (%s, 'Golden file test', 'XNAS', false, now()) RETURNING id""",
            (ticker,),
        )
        row = cursor.fetchone()
        assert row is not None
        symbol_id = int(row[0])
        cursor.executemany(
            """INSERT INTO candles_daily (symbol_id, ts, open, high, low, close, volume)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            [
                (
                    symbol_id,
                    datetime(bar.date.year, bar.date.month, bar.date.day, tzinfo=UTC),
                    bar.open,
                    bar.high,
                    bar.low,
                    bar.close,
                    int(bar.volume),
                )
                for bar in bars
            ],
        )
        cursor.executemany(
            """INSERT INTO corporate_actions
                 (symbol_id, type, ex_date, split_from, split_to, cash_amount, pay_date)
               VALUES (%s, %s::corporate_action_type, %s, %s, %s, %s, %s)""",
            [
                (symbol_id, "split", action.ex_date, action.split_from, action.split_to, None, None)
                if isinstance(action, Split)
                else (
                    symbol_id,
                    "dividend",
                    action.ex_date,
                    None,
                    None,
                    action.cash_per_share,
                    action.pay_date,
                )
                for action in actions
            ],
        )
    return symbol_id


def _remove_symbols(writer: psycopg.Connection) -> None:
    # Bars and actions go with their symbol (ON DELETE CASCADE).
    writer.execute("DELETE FROM symbols WHERE ticker = ANY(%s)", ([TICKER, NEIGHBOUR],))


@pytest.fixture(scope="module")
def writer() -> Iterator[psycopg.Connection]:
    with psycopg.connect(
        URL, autocommit=True, connect_timeout=CONNECT_TIMEOUT_SECONDS
    ) as connection:
        yield connection


@pytest.fixture(scope="module")
def symbol_id(writer: psycopg.Connection) -> Iterator[int]:
    """The golden run's history, newest first, among rows the run must not
    see: days and actions outside its range, and another symbol's bars."""
    _remove_symbols(writer)
    stored = history()
    day = timedelta(days=1)
    wild = Decimal("9999")
    outside = [Bar(at, wild, wild, wild, wild, Decimal(1)) for at in (FIRST - day, LAST + day)]
    unseen: list[CorporateAction] = [
        # Already in the first day's prices.
        Split(FIRST, Decimal(1), Decimal(7)),
        Dividend(LAST + day, Decimal(5)),
    ]
    try:
        added = _add_symbol(
            writer, TICKER, [*reversed(stored.bars), *outside], [*reversed(ACTIONS), *unseen]
        )
        _add_symbol(
            writer,
            NEIGHBOUR,
            [Bar(bar.date, wild, wild, wild, wild, Decimal(1)) for bar in stored.bars],
            [Split(date(2025, 3, 5), Decimal(1), Decimal(3))],
        )
        yield added
    finally:
        _remove_symbols(writer)


def _stored_run(symbol_id: int) -> str:
    reader = HistoryReader(URL)
    try:
        produced = produce(reader.load, symbol_id)
        # The reader keeps its connection: a second run on it is the same run.
        assert produce(reader.load, symbol_id) == produced
        return produced
    finally:
        reader.close()


def test_the_reader_returns_the_history_that_was_stored(symbol_id: int) -> None:
    # The engine sorts actions and skips ones outside the run, so the golden
    # file alone would not notice the reader returning too many or unordered.
    with connect(URL) as connection:
        assert load_history(connection, symbol_id, FIRST, LAST) == history()


def test_stored_bars_give_the_golden_file(symbol_id: int) -> None:
    assert _stored_run(symbol_id).encode() == GOLDEN.read_bytes()


@pytest.mark.parametrize("zone", ["America/New_York", "Pacific/Auckland"])
def test_the_sessions_time_zone_moves_nothing(
    symbol_id: int, zone: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # libpq asks for this zone on every connection it opens.
    monkeypatch.setenv("PGTZ", zone)
    with connect(URL) as connection:
        assert connection.execute("SHOW timezone").fetchone() == (zone,)
    assert _stored_run(symbol_id).encode() == GOLDEN.read_bytes()


def test_compressed_bars_give_the_golden_file(writer: psycopg.Connection, symbol_id: int) -> None:
    # The storage policy compresses a year once it is 90 days old, so most
    # backtests read compressed chunks. Rolled back: a developer's database
    # keeps its chunks as they were.
    with writer.transaction(force_rollback=True):
        chunks = writer.execute(
            """SELECT compress_chunk(chunk, if_not_compressed => true)
               FROM show_chunks('candles_daily', newer_than => %s, older_than => %s) AS chunk""",
            # Whole chunks only, hence a chunk's length on either side.
            (FIRST - timedelta(days=365), LAST + timedelta(days=366)),
        ).fetchall()
        assert len(chunks) >= 2
        plan = writer.execute(
            "EXPLAIN SELECT * FROM candles_daily WHERE symbol_id = %s", (symbol_id,)
        ).fetchall()
        assert any("DecompressChunk" in line for (line,) in plan)
        produced = produce(
            lambda symbol, start, end: load_history(writer, symbol, start, end), symbol_id
        )
    assert produced.encode() == GOLDEN.read_bytes()


def test_the_workers_connection_refuses_a_write(symbol_id: int) -> None:
    with (
        connect(URL) as connection,
        pytest.raises(psycopg.errors.ReadOnlySqlTransaction),
    ):
        connection.execute("DELETE FROM candles_daily WHERE symbol_id = %s", (symbol_id,))
