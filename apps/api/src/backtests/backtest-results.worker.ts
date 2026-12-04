import {
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import type Redis from 'ioredis';
import { queueConnection } from '../market-data/jobs/market-data.queue';
import {
  BACKTEST_PERSIST_JOB,
  BACKTEST_RESULTS_QUEUE,
  PersistPayloadSchema,
} from './backtest.jobs';
import type {
  PersistResult,
  RunOutcome,
} from './backtest-results.processor';

/** The work of one job; `BacktestResultsProcessor.persist` outside the tests. */
export type Persist = (runId: string, outcome: RunOutcome) => Promise<PersistResult>;

/**
 * Takes `backtest-persist` jobs off the results queue (ROADMAP Phase 5
 * item 4). Each is the parent of a `backtest-run` job the Python worker
 * ran, and becomes runnable when that child is over: completed, with the
 * result as its return value, or failed for good, with a reason. Either
 * way this reads what the child left and hands it to `persist`.
 *
 * Part of the api's worker process (`WorkerModule`), not the api server:
 * the server enqueues and reads, the worker works queues.
 */
export class BacktestResultsWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(BacktestResultsWorker.name);
  private connection: Redis | null = null;
  private worker: Worker | null = null;

  /** `queue` is overridden by the integration tests only. */
  constructor(
    private readonly persist: Persist,
    private readonly queue: string = BACKTEST_RESULTS_QUEUE,
  ) {}

  onApplicationBootstrap(): void {
    this.connection = queueConnection();
    this.worker = new Worker(this.queue, (job) => this.run(job), {
      connection: this.connection,
      concurrency: 2,
    });
    this.worker.on('completed', (job, result: PersistResult) => {
      this.logger.log(`${job.name} ${job.id}: run ${result.runId} ${result.outcome}`);
    });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(
        `${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade} of ` +
          `${job?.opts.attempts ?? 1}): ${error.message}`,
      );
    });
    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${error.message}`);
    });
    this.logger.log(`Working the "${this.queue}" queue`);
  }

  private async run(job: Job): Promise<PersistResult> {
    if (job.name !== BACKTEST_PERSIST_JOB) {
      throw new UnrecoverableError(`Unknown job "${job.name}"`);
    }
    const payload = PersistPayloadSchema.safeParse(job.data);
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid payload for ${job.name}: ${payload.error.message}`,
      );
    }
    // Keyed by the child's Redis key; a run has one child, so only the
    // values matter.
    const [values, failures] = await Promise.all([
      job.getChildrenValues<unknown>(),
      job.getIgnoredChildrenFailures(),
    ]);
    return this.persist(payload.data.runId, {
      values: Object.values(values),
      failures: Object.values(failures),
    });
  }

  /** Lets the jobs in flight finish, then disconnects. */
  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.connection?.quit();
  }
}
