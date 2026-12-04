import type { JobsOptions } from 'bullmq';
import { z } from 'zod';

// The backtest jobs (ROADMAP Phase 5 item 4): their queues, names, and
// options. Everything here is pure; the producer is in `backtest.queue.ts`
// and the consumer of the result in `backtest-results.worker.ts`.
//
// One backtest is a BullMQ flow of two jobs on two queues, because two
// languages work them:
//
//   backtest-persist   on `backtest-results`   worked by the api's worker
//     └─ backtest-run  on `backtest-runs`      worked by Python (services/ml)
//
// The parent waits for its child. Python runs the backtest and returns the
// result as the child's return value; the parent then runs here, reads that
// value, and stores it. "Returns through the job" is that hand-over: Redis
// holds the result until the api has written it, so neither side has to be
// up when the other finishes, and the worker never touches a domain table.
//
// The queue and job names are also in `services/ml/app/worker.py`. Change
// them in both places.

/** Worked by the Python worker. */
export const BACKTEST_RUNS_QUEUE = 'backtest-runs';
/** Worked by the api's worker process. */
export const BACKTEST_RESULTS_QUEUE = 'backtest-results';

export const BACKTEST_RUN_JOB = 'backtest-run';
export const BACKTEST_PERSIST_JOB = 'backtest-persist';

/**
 * Payload of `backtest-persist`: only the run to store a result for. The
 * result itself is the child's return value. `backtest-run`'s payload is
 * `BacktestJobSchema` in `@astraq/shared`, since Python reads it too.
 */
export const PersistPayloadSchema = z.object({ runId: z.uuid() });

const DAY_SECONDS = 24 * 60 * 60;
const KEEP = {
  removeOnComplete: { age: 7 * DAY_SECONDS, count: 1000 },
  removeOnFail: { age: 30 * DAY_SECONDS },
} satisfies JobsOptions;

/**
 * A run gets three tries, for a database or a worker that went away
 * mid-run; a job that can't succeed (no bars, a document the engine
 * refuses) is failed at once by the worker and uses one.
 *
 * `ignoreDependencyOnFailure`: a run that fails for good stops counting as
 * something its parent waits for, so the parent still runs and records the
 * failure. Without it the parent would wait forever and the run would stay
 * `queued`.
 */
export const RUN_OPTIONS = {
  ...KEEP,
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  ignoreDependencyOnFailure: true,
} satisfies JobsOptions;

/** Storing a result is retried for a database that is away: about 20 minutes. */
export const PERSIST_OPTIONS = {
  ...KEEP,
  attempts: 8,
  backoff: { type: 'exponential', delay: 5_000 },
} satisfies JobsOptions;

/** One job per run, ever: enqueueing a run twice adds nothing. */
export const runJobId = (runId: string) => runId;
export const persistJobId = (runId: string) => `persist-${runId}`;
