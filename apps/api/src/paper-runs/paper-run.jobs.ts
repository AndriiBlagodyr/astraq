import { z } from 'zod';

// The jobs of a strategy trading on paper (ROADMAP Phase 5 item 7, ADR
// 0016): their queues, names, and ids. Pure; the producer is in
// `paper-run.queue.ts` and the consumer in `paper-decisions.worker.ts`.
//
// A session's close sets off one `paper-session` job on the market data
// queue. For each strategy trading it adds a flow of two, as a backtest is:
//
//   paper-decide          on `paper-decisions`   worked by the api's worker
//     └─ strategy-signal  on `strategy-signals`  worked by Python (services/ml)
//
// Python says what the strategy wants; the parent then runs here, reads
// that, and places the order. The strategy is read by one engine, and an
// order is placed by one path.
//
// The signal's queue and job names are also in `services/ml/app/worker.py`.
// Change them in both places.

/** Worked by the Python worker. */
export const STRATEGY_SIGNALS_QUEUE = 'strategy-signals';
/** Worked by the api's worker process. */
export const PAPER_DECISIONS_QUEUE = 'paper-decisions';

export const STRATEGY_SIGNAL_JOB = 'strategy-signal';
export const PAPER_DECIDE_JOB = 'paper-decide';

/** Payload of `paper-decide`; `strategy-signal`'s is `SignalJobSchema` in `@astraq/shared`. */
export const DecidePayloadSchema = z.object({
  runId: z.uuid(),
  session: z.iso.date(),
});
export type DecidePayload = z.infer<typeof DecidePayloadSchema>;

/** One of each per run and session, ever: asking twice adds nothing. */
export const signalJobId = (runId: string, session: string) =>
  `signal-${runId}-${session}`;
export const decideJobId = (runId: string, session: string) =>
  `decide-${runId}-${session}`;

/**
 * The idempotency key of the order a run places for a session. With it a
 * job that died between placing the order and recording it finds the order
 * instead of placing a second one.
 */
export const paperOrderKey = (runId: string, session: string) =>
  `paper-${runId}-${session}`;

/**
 * How far before a run's first session its signals read bars, in calendar
 * days: about 1,000 sessions. The longest indicator period is 400 bars, and
 * an EMA or RSI of that length has forgotten its seed by then.
 */
export const WARM_UP_DAYS = 4 * 365;
