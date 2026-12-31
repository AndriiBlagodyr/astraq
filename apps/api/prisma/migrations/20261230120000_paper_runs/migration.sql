-- Strategies trading on paper (ROADMAP Phase 5 item 7, ADR 0016).
--
-- `paper_runs` says which strategy trades which symbol in which portfolio;
-- `paper_decisions` what it did about each session's close. The orders are
-- ordinary rows of `orders`, placed through the ordinary order path.

-- CreateEnum
CREATE TYPE "paper_decision_outcome" AS ENUM ('hold', 'ordered', 'refused', 'missed', 'failed');

-- CreateTable
CREATE TABLE "paper_runs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "strategy_id" UUID,
    "strategy_name" VARCHAR(64) NOT NULL,
    "definition" JSONB NOT NULL,
    "portfolio_id" UUID NOT NULL,
    "symbol_id" INTEGER NOT NULL,
    "started_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopped_at" TIMESTAMPTZ(6),

    CONSTRAINT "paper_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "paper_decisions" (
    "run_id" UUID NOT NULL,
    "session" DATE NOT NULL,
    "outcome" "paper_decision_outcome" NOT NULL,
    "reason" "backtest_signal_reason",
    "detail" TEXT,
    "order_id" UUID,
    "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_decisions_pkey" PRIMARY KEY ("run_id","session")
);

-- CreateIndex
CREATE INDEX "paper_runs_user_id_created_at_idx" ON "paper_runs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "paper_decisions_order_id_key" ON "paper_decisions"("order_id");

-- AddForeignKey
ALTER TABLE "paper_runs" ADD CONSTRAINT "paper_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paper_runs" ADD CONSTRAINT "paper_runs_strategy_id_fkey" FOREIGN KEY ("strategy_id") REFERENCES "strategies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paper_runs" ADD CONSTRAINT "paper_runs_portfolio_id_fkey" FOREIGN KEY ("portfolio_id") REFERENCES "portfolios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paper_runs" ADD CONSTRAINT "paper_runs_symbol_id_fkey" FOREIGN KEY ("symbol_id") REFERENCES "symbols"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paper_decisions" ADD CONSTRAINT "paper_decisions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "paper_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paper_decisions" ADD CONSTRAINT "paper_decisions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One strategy at a time trades a symbol in a portfolio: two would each take
-- the other's shares for their own.
CREATE UNIQUE INDEX "paper_runs_trading_key" ON "paper_runs"("portfolio_id", "symbol_id")
  WHERE "stopped_at" IS NULL;

-- An outcome has what belongs to it and nothing else.
ALTER TABLE "paper_decisions" ADD CONSTRAINT "paper_decisions_outcome_check"
  CHECK (
    ("outcome" = 'ordered') = ("order_id" IS NOT NULL)
    AND ("outcome" IN ('refused', 'missed', 'failed')) = ("detail" IS NOT NULL)
    AND ("outcome" IN ('ordered', 'refused', 'missed')) = ("reason" IS NOT NULL)
  );
