import { Injectable } from '@nestjs/common';
import { BacktestResultSchema } from '@astraq/shared';
import { BacktestsRepository } from './backtests.repository';

/** What the `backtest-run` child of a `backtest-persist` job left behind. */
export interface RunOutcome {
  /** The return values of the children that completed: one, or none. */
  values: unknown[];
  /** The reasons of the children that failed for good. */
  failures: string[];
}

/** What a `backtest-persist` job did, kept on it in Redis. */
export type PersistResult = {
  runId: string;
  /** `already_stored`: the run had ended before this job ran (a second run of it). */
  outcome: 'completed' | 'failed' | 'already_stored';
};

/**
 * Stores what a backtest job returned (ROADMAP Phase 5 item 4): the api's
 * half of "the result returns through the job". It knows nothing of Redis;
 * `BacktestResultsWorker` reads the job and calls this.
 *
 * The result was written by another program in another language, so it is
 * parsed again here before a row is written. One that doesn't parse is a
 * failed run with the reason, not a half-stored one.
 *
 * Safe to run twice: the repository writes only while the run is `queued`.
 */
@Injectable()
export class BacktestResultsProcessor {
  constructor(private readonly backtests: BacktestsRepository) {}

  async persist(runId: string, outcome: RunOutcome): Promise<PersistResult> {
    const done = (stored: boolean, as: 'completed' | 'failed'): PersistResult => ({
      runId,
      outcome: stored ? as : 'already_stored',
    });

    if (outcome.values.length === 0) {
      const reason = outcome.failures[0] ?? 'The backtest job ended without a result';
      return done(await this.backtests.fail(runId, reason), 'failed');
    }

    const parsed = BacktestResultSchema.safeParse(outcome.values[0]);
    if (!parsed.success) {
      const reason = `The worker returned a result this build can't read: ${parsed.error.message}`;
      return done(await this.backtests.fail(runId, reason), 'failed');
    }
    return done(await this.backtests.complete(runId, parsed.data), 'completed');
  }
}
