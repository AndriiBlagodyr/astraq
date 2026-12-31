import type { SignalJob } from '@astraq/shared';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { FlowProducer } from 'bullmq';
import type Redis from 'ioredis';
import { PERSIST_OPTIONS, RUN_OPTIONS } from '../backtests/backtest.jobs';
import { queueConnection } from '../market-data/jobs/market-data.queue';
import {
  decideJobId,
  PAPER_DECIDE_JOB,
  PAPER_DECISIONS_QUEUE,
  signalJobId,
  STRATEGY_SIGNAL_JOB,
  STRATEGY_SIGNALS_QUEUE,
} from './paper-run.jobs';

/**
 * Enqueues the signal jobs. Used by the worker process only, which waits
 * out a Redis restart (`queueConnection`). Connects on first use.
 */
@Injectable()
export class PaperRunQueue implements OnModuleDestroy {
  private connection: Redis | null = null;
  private flows: FlowProducer | null = null;

  private get producer(): FlowProducer {
    this.connection ??= queueConnection();
    this.flows ??= new FlowProducer({ connection: this.connection });
    return this.flows;
  }

  /** The question to Python and the job that acts on the answer, in one transaction. */
  async enqueue(job: SignalJob): Promise<void> {
    const { runId, session } = job;
    await this.producer.add({
      name: PAPER_DECIDE_JOB,
      queueName: PAPER_DECISIONS_QUEUE,
      data: { runId, session },
      // The same tries as a backtest's two jobs, for the same reasons.
      opts: { ...PERSIST_OPTIONS, jobId: decideJobId(runId, session) },
      children: [
        {
          name: STRATEGY_SIGNAL_JOB,
          queueName: STRATEGY_SIGNALS_QUEUE,
          data: job,
          opts: { ...RUN_OPTIONS, jobId: signalJobId(runId, session) },
        },
      ],
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.flows?.close();
    await this.connection?.quit();
  }
}
