"""The backtest worker: `uv run python -m app.worker` (`pnpm worker:ml`).

Takes `backtest-run` jobs off the queue the api fills, runs each, and
returns the result through the job. A process of its own, like the api's
worker: a long run can't slow a request to the FastAPI app, and the two
restart independently. Needs Redis and read access to the api's database.

The queue is BullMQ's, shared with Node through the `bullmq` Python
package: same Redis keys, same scripts. The names below are the api's
(`apps/api/src/backtests/backtest.jobs.ts`); change them in both places.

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
from typing import Any

from bullmq import Job, UnrecoverableError, Worker

from app.backtest.job import JobError, run_job
from app.market_data import HistoryReader
from app.settings import settings

BACKTEST_RUNS_QUEUE = "backtest-runs"
BACKTEST_RUN_JOB = "backtest-run"

logger = logging.getLogger("veracand.worker")


# One connection for the process: the worker runs one job at a time.
history = HistoryReader(str(settings.database_url))


async def process(job: Job, _token: str) -> dict[str, Any]:
    if job.name != BACKTEST_RUN_JOB:
        raise UnrecoverableError(f'Unknown job "{job.name}"')
    try:
        # The engine is CPU-bound and the query blocks: off the event loop,
        # which has the job's lock to keep renewing.
        result = await asyncio.to_thread(run_job, job.data, history.load)
    except JobError as error:
        raise UnrecoverableError(str(error)) from error
    logger.info("%s %s done: %s bars", job.name, job.id, result["bars"])
    return result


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

    worker = Worker(
        BACKTEST_RUNS_QUEUE,
        process,
        # One run at a time: a run is one core's work, and a second process
        # is how to get a second core.
        {"connection": str(settings.redis_url), "concurrency": 1},
    )
    worker.on("failed", lambda job, error: logger.warning("%s failed: %s", job.id, error))
    logger.info('Working the "%s" queue', BACKTEST_RUNS_QUEUE)

    await stop.wait()
    # Lets the run in flight finish, then disconnects.
    await worker.close()
    history.close()


if __name__ == "__main__":
    asyncio.run(main())
