import {
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import type Redis from 'ioredis';
import type { z } from 'zod';
import { queueConnection } from '../market-data/jobs/market-data.queue';

/** What the Python child of a flow left behind. */
export interface JobOutcome {
  /** The return values of the children that completed: one, or none. */
  values: unknown[];
  /** The reasons of the children that failed for good. */
  failures: string[];
}

export interface OutcomeWork<Payload> {
  queue: string;
  /** The parent job's name; any other on the queue is a mistake. */
  job: string;
  payload: z.ZodType<Payload>;
  handle: (payload: Payload, outcome: JobOutcome) => Promise<unknown>;
}

/**
 * Works the api's half of a job Python does (backtests, paper signals).
 * Each job here is the parent of one the Python worker ran, and becomes
 * runnable when that child is over: completed, with the result as its
 * return value, or failed for good, with a reason. Either way this reads
 * what the child left and hands it to `handle`.
 *
 * Part of the api's worker process (`WorkerModule`), not the api server.
 */
export abstract class OutcomeWorker<Payload>
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(this.constructor.name);
  private connection: Redis | null = null;
  private worker: Worker | null = null;

  constructor(private readonly work: OutcomeWork<Payload>) {}

  onApplicationBootstrap(): void {
    const { queue } = this.work;
    this.connection = queueConnection();
    this.worker = new Worker(queue, (job) => this.run(job), {
      connection: this.connection,
      concurrency: 2,
    });
    this.worker.on('completed', (job, result: unknown) => {
      this.logger.log(`${job.name} ${job.id} done: ${JSON.stringify(result)}`);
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
    this.logger.log(`Working the "${queue}" queue`);
  }

  private async run(job: Job): Promise<unknown> {
    if (job.name !== this.work.job) {
      throw new UnrecoverableError(`Unknown job "${job.name}"`);
    }
    const payload = this.work.payload.safeParse(job.data);
    if (!payload.success) {
      throw new UnrecoverableError(
        `Invalid payload for ${job.name}: ${payload.error.message}`,
      );
    }
    // Keyed by the child's Redis key; a flow here has one child, so only
    // the values matter.
    const [values, failures] = await Promise.all([
      job.getChildrenValues<unknown>(),
      job.getIgnoredChildrenFailures(),
    ]);
    return this.work.handle(payload.data, {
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
