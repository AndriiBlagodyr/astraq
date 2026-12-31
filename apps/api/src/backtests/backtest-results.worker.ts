import { type JobOutcome, OutcomeWorker } from '../common/outcome-worker';
import {
  BACKTEST_PERSIST_JOB,
  BACKTEST_RESULTS_QUEUE,
  PersistPayloadSchema,
} from './backtest.jobs';
import type { PersistResult } from './backtest-results.processor';

/** The work of one job; `BacktestResultsProcessor.persist` outside the tests. */
export type Persist = (runId: string, outcome: JobOutcome) => Promise<PersistResult>;

/**
 * Takes `backtest-persist` jobs off the results queue (ROADMAP Phase 5
 * item 4): each is the parent of a `backtest-run` job the Python worker ran.
 */
export class BacktestResultsWorker extends OutcomeWorker<{ runId: string }> {
  /** `queue` is overridden by the integration tests only. */
  constructor(persist: Persist, queue: string = BACKTEST_RESULTS_QUEUE) {
    super({
      queue,
      job: BACKTEST_PERSIST_JOB,
      payload: PersistPayloadSchema,
      handle: ({ runId }, outcome) => persist(runId, outcome),
    });
  }
}
