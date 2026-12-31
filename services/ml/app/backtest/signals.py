"""One session of a strategy trading on paper (ROADMAP Phase 5 item 7, ADR
0016): what does it want at this close?

A backtest asks a strategy that on every bar and trades the answers itself.
A paper run is asked once a day, by the api, which holds the portfolio and
places the order. The strategy is the same object (`strategy.Strategy`) fed
the same adjusted bars one at a time, so a day decided here is the day the
backtest would have decided: `test_signals.py` compares the two bar by bar.

Nothing is kept between days. The indicators are rebuilt from stored bars
each time, from a start date that never moves for a run, so a job that runs
twice, or on another machine, gives the same answer.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import date
from decimal import Decimal
from typing import Any

from pydantic import ValidationError

from app.backtest.adjustment import Adjuster
from app.backtest.engine import sessions
from app.backtest.events import Bar, CorporateAction, SignalEvent
from app.backtest.job import JobError, Loader, parse_date
from app.backtest.numbers import PRICE_PLACES, exact, quantize
from app.backtest.strategy import Position, Strategy, parse_strategy
from app.contracts.backtest import SignalJob, SignalResult
from app.contracts.strategy import StrategyDefinition


def _anchor(bars: Iterable[Bar], actions: Sequence[CorporateAction], on: date) -> Adjuster:
    """The adjustment as it stood on `on`: the splits and dividends up to that
    day, and none after it."""
    adjuster = Adjuster()
    for bar, due in sessions(bars, actions):
        if bar.date > on:
            break
        for action in due:
            adjuster.apply(action)
        adjuster.view(bar)
    return adjuster


@exact
def decide(
    definition: StrategyDefinition,
    bars: Sequence[Bar],
    actions: Sequence[CorporateAction],
    started_on: date,
    entry: tuple[date, Decimal] | None = None,
) -> SignalEvent | None:
    """The strategy's decision at the close of the last of `bars`.

    `bars` are raw, oldest first, and reach back before `started_on` to warm
    the indicators up. Prices read as printed on `started_on`: what a price
    level in a rule is held against (ADR 0013). `entry` is the session and
    the raw price per share the run's open position filled at.
    """
    strategy = Strategy(definition)
    adjuster = Adjuster(anchor=_anchor(bars, actions, started_on))
    position: Position | None = None
    signal: SignalEvent | None = None
    for bar, due in sessions(bars, actions):
        for action in due:
            adjuster.apply(action)
        if entry is not None and bar.date == entry[0]:
            position = Position(quantize(entry[1] * adjuster.price_factor, PRICE_PLACES))
        # Every bar is fed, for the indicators; only the last answer is used,
        # and by then the position is the one held now.
        signal = strategy.on_bar(adjuster.view(bar), position)
    if entry is not None and position is None:
        raise ValueError(f"No bar on {entry[0]}, the day the position was bought")
    return signal


def run_signal_job(payload: object, load: Loader) -> dict[str, Any]:
    """Answers a `strategy-signal` payload.

    Raises `JobError` for a job no retry can fix; anything else (the loader
    failing to reach the database) is the caller's to retry.
    """
    try:
        job = SignalJob.model_validate(payload)
        definition = parse_strategy(job.strategy)
    except ValidationError as error:
        raise JobError(f"Invalid signal job: {error}") from error

    session = parse_date(job.session)
    history = load(job.symbolId, parse_date(job.from_), session)
    # Without the session's own bar the last one is an older day, and its
    # decision has been made already.
    if not history.bars or history.bars[-1].date != session:
        raise JobError(f"No bar stored for {job.ticker} on {session}")

    held = job.position
    entry = None if held is None else (parse_date(held.entryDate), Decimal(held.entryPrice))
    try:
        signal = decide(definition, history.bars, history.actions, parse_date(job.startedOn), entry)
    except ValueError as error:
        raise JobError(f"{job.ticker}: {error}") from error

    document = {
        "session": session.isoformat(),
        "signal": None if signal is None else {"side": signal.side, "reason": signal.reason},
    }
    SignalResult.model_validate(document)
    return document
