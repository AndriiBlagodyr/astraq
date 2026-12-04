-- Stored strategies and backtest runs (ROADMAP Phase 5 item 4).
--
-- The api writes all four tables. The Python worker that runs a backtest
-- reads market data only and returns its result through the job; the api
-- stores it here in one transaction (`BacktestsRepository.complete`).

-- CreateEnum
CREATE TYPE "backtest_status" AS ENUM ('queued', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "backtest_signal_reason" AS ENUM ('entry', 'exit', 'stop_loss', 'take_profit');

-- CreateTable
CREATE TABLE "strategies" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "definition" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "strategies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_runs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "strategy_id" UUID,
    "strategy_name" VARCHAR(64) NOT NULL,
    "definition" JSONB NOT NULL,
    "symbol_id" INTEGER NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "starting_cash" DECIMAL(18,2) NOT NULL,
    "slippage_bps" INTEGER NOT NULL,
    "commission_per_order" DECIMAL(18,2) NOT NULL,
    "commission_per_share" DECIMAL(18,6) NOT NULL,
    "status" "backtest_status" NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "bars" INTEGER,
    "first_bar" DATE,
    "last_bar" DATE,
    "final_equity" DECIMAL(20,2),
    "orders" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "backtest_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_trades" (
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "quantity" DECIMAL(24,6) NOT NULL,
    "entry_date" DATE NOT NULL,
    "entry_price" DECIMAL(18,6) NOT NULL,
    "cost" DECIMAL(20,2) NOT NULL,
    "dividends" DECIMAL(20,2) NOT NULL,
    "exit_date" DATE,
    "exit_price" DECIMAL(18,6),
    "exit_reason" "backtest_signal_reason",
    "pnl" DECIMAL(20,2),

    CONSTRAINT "backtest_trades_pkey" PRIMARY KEY ("run_id","seq")
);

-- CreateTable
CREATE TABLE "backtest_equity_points" (
    "run_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "cash" DECIMAL(20,2) NOT NULL,
    "position_value" DECIMAL(20,2) NOT NULL,
    "dividends_receivable" DECIMAL(20,2) NOT NULL,
    "equity" DECIMAL(20,2) NOT NULL,

    CONSTRAINT "backtest_equity_points_pkey" PRIMARY KEY ("run_id","date")
);

-- CreateIndex
CREATE UNIQUE INDEX "strategies_user_id_name_key" ON "strategies"("user_id", "name");

-- CreateIndex
CREATE INDEX "backtest_runs_user_id_created_at_idx" ON "backtest_runs"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "strategies" ADD CONSTRAINT "strategies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_strategy_id_fkey" FOREIGN KEY ("strategy_id") REFERENCES "strategies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_symbol_id_fkey" FOREIGN KEY ("symbol_id") REFERENCES "symbols"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_trades" ADD CONSTRAINT "backtest_trades_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_equity_points" ADD CONSTRAINT "backtest_equity_points_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A run's range is a range.
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_dates_check"
  CHECK ("from_date" <= "to_date");

-- A run has its result when it completed and only then, and an error when
-- it failed and only then: no half-stored outcome can be read as a result.
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_outcome_check"
  CHECK (
    ("status" = 'completed') = ("final_equity" IS NOT NULL)
    AND ("status" = 'completed') = ("bars" IS NOT NULL)
    AND ("status" = 'completed') = ("first_bar" IS NOT NULL)
    AND ("status" = 'completed') = ("last_bar" IS NOT NULL)
    AND ("status" = 'failed') = ("error" IS NOT NULL)
    AND ("status" = 'queued') = ("finished_at" IS NULL)
  );
