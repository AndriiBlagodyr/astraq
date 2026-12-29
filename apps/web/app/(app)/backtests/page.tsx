import Link from "next/link";
import { Card, EmptyState, buttonVariants } from "@astraq/ui";
import { BacktestRunsTable } from "@/app/components/BacktestRunsTable";
import { LISTED_RUNS } from "@/lib/backtest-view";
import { listBacktests } from "@/lib/backtests";

export const metadata = {
  title: "Backtests",
};

// Every run (docs/ui-plan.md § Backtests), each beside buy-and-hold over the
// same bars. A run is started from its strategy's page.
export default async function BacktestsPage() {
  const runs = await listBacktests();

  return (
    <main className="grid gap-5">
      <Card className="grid gap-2 p-7">
        <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
          Backtests
        </h1>
        <p className="m-0 max-w-2xl leading-7 text-secondary">
          What your strategies would have made on stored history, after costs.
          The figure under each is buying at the first open and holding.
        </p>
      </Card>

      {runs.length === 0 ? (
        <Card className="p-7">
          <EmptyState
            title="No backtests yet"
            description="Open a strategy and run it over a symbol's history."
            action={
              <Link href="/strategies" className={buttonVariants()}>
                Your strategies
              </Link>
            }
          />
        </Card>
      ) : (
        <>
          <BacktestRunsTable
            runs={runs}
            caption="Your backtests, newest first, beside buy-and-hold"
          />
          {runs.length >= LISTED_RUNS ? (
            <p className="m-0 text-sm text-muted">
              The newest {LISTED_RUNS}. A strategy&apos;s page lists its own
              newest {LISTED_RUNS}.
            </p>
          ) : null}
        </>
      )}
    </main>
  );
}
