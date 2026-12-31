import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StrategyIdParamSchema } from "@astraq/shared";
import { Card, EmptyState, buttonVariants } from "@astraq/ui";
import { BacktestRunsTable } from "@/app/components/BacktestRunsTable";
import { DeleteStrategyButton } from "@/app/components/DeleteStrategyButton";
import { PaperRunsTable } from "@/app/components/PaperRunsTable";
import { RunBacktestForm } from "@/app/components/RunBacktestForm";
import { StrategyRules } from "@/app/components/StrategyRules";
import { TradeOnPaperForm } from "@/app/components/TradeOnPaperForm";
import { LISTED_RUNS, runSettings } from "@/lib/backtest-view";
import { getStrategy, listBacktests } from "@/lib/backtests";
import { listPaperRuns } from "@/lib/paper-runs";
import { listPortfolios } from "@/lib/portfolios";
import { marketDate, type SearchParams } from "@/lib/stock-chart";

type StrategyPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
};

async function load(params: StrategyPageProps["params"]) {
  const parsed = StrategyIdParamSchema.safeParse(await params);
  const strategy = parsed.success ? await getStrategy(parsed.data.id) : null;
  if (!strategy) notFound();
  return strategy;
}

export async function generateMetadata({
  params,
}: StrategyPageProps): Promise<Metadata> {
  return { title: (await load(params)).name };
}

// One strategy (docs/ui-plan.md § Strategies): its rules in words, the form
// that backtests it, its runs, and where it trades on paper. The backtest
// form's settings can come in the URL.
export default async function StrategyPage({
  params,
  searchParams,
}: StrategyPageProps) {
  const [strategy, query] = await Promise.all([load(params), searchParams]);
  const [runs, paperRuns, portfolios] = await Promise.all([
    listBacktests(strategy.id),
    listPaperRuns({ strategyId: strategy.id }),
    listPortfolios(),
  ]);
  const today = marketDate();
  const settings = runSettings(query, today);

  return (
    <main className="grid gap-5">
      <Card className="grid gap-5 p-7">
        <div className="grid gap-2">
          <p className="m-0 text-sm text-muted">
            <Link
              href="/strategies"
              className="underline-offset-4 hover:underline"
            >
              Strategies
            </Link>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
              {strategy.name}
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <DeleteStrategyButton id={strategy.id} name={strategy.name} />
              <Link
                href={`/strategies/${strategy.id}/edit` as Route}
                className={buttonVariants({ variant: "secondary" })}
              >
                Edit
              </Link>
            </div>
          </div>
        </div>
        <StrategyRules definition={strategy.definition} />
      </Card>

      <Card id="run" className="grid gap-5 p-7">
        <h2 className="m-0 font-display text-xl font-bold tracking-tight text-foreground">
          Backtest it
        </h2>
        <RunBacktestForm
          // A link with other settings starts the form over.
          key={JSON.stringify(settings)}
          strategyId={strategy.id}
          initial={settings}
          today={today}
        />
      </Card>

      {runs.length > 0 ? (
        <section className="grid gap-3">
          <h2 className="m-0 font-display text-xl font-bold tracking-tight text-foreground">
            Runs
          </h2>
          <p className="m-0 text-sm text-secondary">
            Each ran the rules as they were then: a run from before an edit
            keeps the old ones, shown on its page.
            {runs.length >= LISTED_RUNS
              ? ` These are the newest ${LISTED_RUNS}.`
              : null}
          </p>
          <BacktestRunsTable
            runs={runs}
            caption={`Backtests of ${strategy.name}, newest first`}
            showStrategy={false}
          />
        </section>
      ) : (
        <Card className="p-7">
          <EmptyState
            title="Not tested yet"
            description="Pick a symbol above and run it over some history."
          />
        </Card>
      )}

      <Card id="paper" className="grid gap-5 p-7">
        <div className="grid gap-2">
          <h2 className="m-0 font-display text-xl font-bold tracking-tight text-foreground">
            Trade it on paper
          </h2>
          <p className="m-0 max-w-2xl text-sm leading-6 text-secondary">
            After each close the rules are read again, and what they ask for is
            ordered in the portfolio for the next open, with its costs and
            limits. The rules are the ones the strategy has when you start it.
          </p>
        </div>
        {portfolios.length > 0 ? (
          <TradeOnPaperForm
            strategyId={strategy.id}
            portfolios={portfolios.map(({ id, name }) => ({ id, name }))}
            initialTicker={runs[0]?.ticker ?? ""}
          />
        ) : (
          <EmptyState
            title="No paper portfolio yet"
            description="A strategy trades with a portfolio's cash. Make one, then come back here."
            action={
              <Link href="/portfolios" className={buttonVariants()}>
                New portfolio
              </Link>
            }
          />
        )}
        {paperRuns.length > 0 ? (
          <PaperRunsTable
            runs={paperRuns}
            caption={`Where ${strategy.name} trades on paper`}
            show="portfolio"
          />
        ) : null}
      </Card>
    </main>
  );
}
