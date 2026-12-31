import { type JobOutcome, OutcomeWorker } from '../common/outcome-worker';
import {
  type DecidePayload,
  DecidePayloadSchema,
  PAPER_DECIDE_JOB,
  PAPER_DECISIONS_QUEUE,
} from './paper-run.jobs';

/** The work of one job: `PaperTradingService.decide`. */
export type Decide = (payload: DecidePayload, outcome: JobOutcome) => Promise<unknown>;

/** Takes `paper-decide` jobs off their queue: each has a strategy's signal to act on. */
export class PaperDecisionsWorker extends OutcomeWorker<DecidePayload> {
  constructor(decide: Decide) {
    super({
      queue: PAPER_DECISIONS_QUEUE,
      job: PAPER_DECIDE_JOB,
      payload: DecidePayloadSchema,
      handle: decide,
    });
  }
}
