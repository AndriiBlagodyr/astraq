import type { BacktestJob } from '@astraq/shared';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { FlowProducer } from 'bullmq';
import Redis from 'ioredis';
import { env } from '../common/env';
import {
  BACKTEST_PERSIST_JOB,
  BACKTEST_RESULTS_QUEUE,
  BACKTEST_RUN_JOB,
  BACKTEST_RUNS_QUEUE,
  PERSIST_OPTIONS,
  persistJobId,
  RUN_OPTIONS,
  runJobId,
} from './backtest.jobs';

/**
 * Enqueues backtests: the one place the api server puts a job on a queue.
 *
 * Made on first use, not at boot, like `QueueAdminService`: BullMQ connects
 * as soon as a producer exists, and the server (and `openapi:emit`) must
 * start without Redis.
 *
 * Its connection gives up after one retry where the workers' never do
 * (`queueConnection`): a worker should wait out a Redis restart, a request
 * should fail while someone is still there to read the error.
 */
@Injectable()
export class BacktestQueue implements OnModuleDestroy {
  private readonly logger = new Logger(BacktestQueue.name);
  private connection: Redis | null = null;
  private flows: FlowProducer | null = null;

  /** `runs` and `results` are overridden by the integration tests only. */
  constructor(
    private readonly runs: string = BACKTEST_RUNS_QUEUE,
    private readonly results: string = BACKTEST_RESULTS_QUEUE,
  ) {}

  private get producer(): FlowProducer {
    if (this.flows === null) {
      this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
      this.connection.on('error', (error) => {
        this.logger.warn(`Redis: ${error.message}`);
      });
      this.flows = new FlowProducer({ connection: this.connection });
    }
    return this.flows;
  }

  /**
   * Adds the run and the job that stores its result, in one Redis
   * transaction (see `backtest.jobs.ts`). Both ids come from the run's, so
   * a second call for the same run adds nothing.
   */
  async enqueue(job: BacktestJob): Promise<void> {
    await this.producer.add({
      name: BACKTEST_PERSIST_JOB,
      queueName: this.results,
      data: { runId: job.runId },
      opts: { ...PERSIST_OPTIONS, jobId: persistJobId(job.runId) },
      children: [
        {
          name: BACKTEST_RUN_JOB,
          queueName: this.runs,
          data: job,
          opts: { ...RUN_OPTIONS, jobId: runJobId(job.runId) },
        },
      ],
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.flows?.close();
    await this.connection?.quit().catch(() => undefined);
  }
}
