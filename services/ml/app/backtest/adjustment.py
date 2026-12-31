"""Adjusted prices for the strategy, a bar at a time (ADR 0013).

A stored bar is raw: what the exchange printed that day. A raw series
breaks at every split (NVDA closes at 1,200 and opens at 120) and steps
down at every dividend, and an indicator fed those reads a crash that
never happened. So the strategy reads an adjusted series, while orders
fill, and cash moves, at the raw prices of the day (`engine.py`).

The usual adjusted series is anchored at its newest bar: every older bar is
multiplied by the ratio of each action after it. That is what the api
serves a chart, and it can't be used here. The value it gives a bar depends
on actions that hadn't happened yet on that bar's date, so "close above 50"
would know in 2019 about a split in 2024.

This one is anchored at the first bar instead and runs forwards. The first
bar is as printed, and each action multiplies the bars from its ex-date on:

- a split `from:to` multiplies prices by `to / from` (and volume by the
  inverse), so ten new shares at 120 read as the one old share at 1,200;
- a cash dividend multiplies them by `previous / (previous - cash)`,
  `previous` being the last raw close before the ex-date: the drop the
  dividend caused is taken back out (the CRSP / Yahoo ratio, inverted).

A bar's adjusted value then depends on nothing after its own date, which a
test holds the engine to: actions added after a bar never move a decision
made on or before it. The ratios between any two bars are the same as in
the chart's series, so a rule that compares series with each other decides
the same either way. A rule that names a price level names it in the shares
of the run's first bar.
"""

from __future__ import annotations

from decimal import Decimal

from app.backtest.events import Bar, CorporateAction, Split
from app.backtest.numbers import PRICE_PLACES, quantize

ONE = Decimal(1)


def split_ratio(split: Split) -> Decimal:
    """New shares per old share: 10 for a 1:10 split."""
    if split.split_from <= 0 or split.split_to <= 0:
        raise ValueError(f"Split on {split.ex_date} has a side that isn't above zero")
    return split.split_to / split.split_from


class Adjuster:
    """Holds the factors as of the last action applied. Feed it each action
    before the first bar it changes, and every bar in order.

    The first bar is as printed, unless `anchor` is given: an adjuster that
    was run over the same bars up to a later one, which is then the bar
    whose prices read as printed (a paper run's first session, `signals.py`).
    """

    def __init__(self, anchor: Adjuster | None = None) -> None:
        # Raw price × this = the strategy's price.
        self.price_factor: Decimal = ONE if anchor is None else ONE / anchor.price_factor
        self._volume_factor: Decimal = ONE if anchor is None else ONE / anchor._volume_factor
        # The last raw close, in the shares that trade now.
        self._previous_close: Decimal | None = None

    def apply(self, action: CorporateAction) -> None:
        if isinstance(action, Split):
            ratio = split_ratio(action)
            self.price_factor *= ratio
            self._volume_factor /= ratio
            if self._previous_close is not None:
                self._previous_close /= ratio
            return
        if action.cash_per_share <= 0:
            raise ValueError(f"Dividend on {action.ex_date} isn't above zero")
        previous = self._previous_close
        if previous is None:
            # No bar before it: nothing the strategy has seen needs joining up.
            return
        if action.cash_per_share >= previous:
            raise ValueError(
                f"Dividend of {action.cash_per_share} on {action.ex_date} "
                f"is not below the close before it ({previous})"
            )
        self.price_factor *= previous / (previous - action.cash_per_share)
        # A second dividend on the same day starts from what the first left.
        self._previous_close = previous - action.cash_per_share

    def view(self, bar: Bar) -> Bar:
        """`bar` as the strategy sees it. Call once per bar, in order."""
        self._previous_close = bar.close
        factor = self.price_factor
        return Bar(
            date=bar.date,
            open=quantize(bar.open * factor, PRICE_PLACES),
            high=quantize(bar.high * factor, PRICE_PLACES),
            low=quantize(bar.low * factor, PRICE_PLACES),
            close=quantize(bar.close * factor, PRICE_PLACES),
            volume=quantize(bar.volume * self._volume_factor, 0),
        )
