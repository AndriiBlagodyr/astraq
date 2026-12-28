-- Backtest metrics and the buy-and-hold benchmark (ROADMAP Phase 5 item 5).
--
-- Both columns are nullable: runs stored before this have neither, and the
-- api can't compute them (the engine is Python's). Running the backtest
-- again gives a run that has them.

-- AlterTable
ALTER TABLE "backtest_runs" ADD COLUMN "metrics" JSONB;

-- AlterTable
ALTER TABLE "backtest_equity_points" ADD COLUMN "benchmark_equity" DECIMAL(20,2);

-- Metrics are part of a result: only a completed run has them.
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_metrics_check"
  CHECK ("metrics" IS NULL OR "status" = 'completed');
