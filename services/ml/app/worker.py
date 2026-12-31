"""The strategy worker: `uv run python -m app.worker` (`pnpm worker:ml`).

Works the two queues the api fills for the strategy engine, and returns
each result through its job:

- `backtest-run`: a whole backtest (`app/backtest/job.py`);
- `strategy-signal`: what a strategy trading on paper wants at one
  session's close (`app/backtest/signals.py`).

They are two queues so that a line of long backtests never holds up the
day's signals, which have to be answered before the next open.

A process of its own, like the api's worker: a long run can't slow a
request to the FastAPI app, and the two restart independently. Needs Redis
and read access to the api's database.

The queues are BullMQ's, shared with Node through the `bullmq` Python
package: same Redis keys, same scripts. The names below are the api's
(`apps/api/src/backtests/backtest.jobs.ts` and
`apps/api/src/paper-runs/paper-run.jobs.ts`); change them in both places.

What a failure means is decided here:

- `JobError` (a bad payload, no bars, data the engine refuses) ends the job
  at once: `UnrecoverableError` is the one error BullMQ doesn't retry.
- Anything else, a database that is away, is retried with the attempts and
  backoff the api gave the job.

Either way the api hears of it: a failed run is not a missing one.
"""

from __future__ import annotations

import asyncio
import logging
import signal
from collections.abc import Awaitable, Callable
from typing import Any

from bullmq import Job, UnrecoverableError, Worker

from app.backtest.job import JobError, Loader, run_job
from app.backtest.signals import run_signal_job
from app.market_data import HistoryReader
from app.settings import settings

BACKTEST_RUNS_QUEUE = "backtest-runs"
BACKTEST_RUN_JOB = "backtest-run"
STRATEGY_SIGNALS_QUEUE = "strategy-signals"
STRATEGY_SIGNAL_JOB = "strategy-signal"

logger = logging.getLogger("veracand.worker")

# What a job does: its payload and a way to read bars in, its result out.
Work = Callable[[object, Loader], dict[str, Any]]


def processor(
    name: str, work: Work, history: HistoryReader
) -> Callable[[Job, str], Awaitable[dict[str, Any]]]:
    """The BullMQ handler that runs `work` for every job called `name`."""

    async def process(job: Job, _token: str) -> dict[str, Any]:
        if job.name != name:
            raise UnrecoverableError(f'Unknown job "{job.name}"')
        try:
            # The engine is CPU-bound and the query blocks: off the event
            # loop, which has the job's lock to keep renewing.
            result = await asyncio.to_thread(work, job.data, history.load)
        except JobError as error:
            raise UnrecoverableError(str(error)) from error
        logger.info("%s %s done", job.name, job.id)
        return result

    return process


async def main() -> None:
    logging.basicConfig(
        level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for name in ("SIGINT", "SIGTERM"):
        # Windows' event loop has no add_signal_handler; signal.signal runs
        # in the main thread there, hence the thread-safe hop.
        signal.signal(getattr(signal, name), lambda *_: loop.call_soon_threadsafe(stop.set))

    queues: list[tuple[str, str, Work]] = [
        (BACKTEST_RUNS_QUEUE, BACKTEST_RUN_JOB, run_job),
        (STRATEGY_SIGNALS_QUEUE, STRATEGY_SIGNAL_JOB, run_signal_job),
    ]
    workers: list[Worker] = []
    # One connection per queue: a reader isn't safe to share between threads.
    readers: list[HistoryReader] = []
    for queue, name, work in queues:
        history = HistoryReader(str(settings.database_url))
        worker = Worker(
            queue,
            processor(name, work, history),
            # One job at a time per queue: a run is one core's work, and a
            # second process is how to get a second core.
            {"connection": str(settings.redis_url), "concurrency": 1},
        )
        worker.on("failed", lambda job, error: logger.warning("%s failed: %s", job.id, error))
        workers.append(worker)
        readers.append(history)
        logger.info('Working the "%s" queue', queue)

    await stop.wait()
    # Lets the jobs in flight finish, then disconnects.
    await asyncio.gather(*(worker.close() for worker in workers))
    for history in readers:
        history.close()


if __name__ == "__main__":
    asyncio.run(main())
