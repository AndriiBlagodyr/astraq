import type { Route } from "next";
import Link from "next/link";
import {
  Card,
  EmptyState,
  Table,
  TableCaption,
  TableWrap,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  buttonVariants,
} from "@astraq/ui";
import { LISTED_RUNS, metricRows, runStatus } from "@/lib/backtest-view";
import { listBacktests, listStrategies } from "@/lib/backtests";
import { listPaperRuns } from "@/lib/paper-runs";
import { describeCondition } from "@/lib/strategy-rules";

export const metadata = {
  title: "Strategies",
};

const totalReturn = metricRows[0]!;
const dash = <span className="text-muted">—</span>;

// The strategy index (docs/ui-plan.md § Strategies): each rule in a line,
// with its latest backtest against buy-and-hold and where it trades on paper.
export default async function StrategiesPage() {
  const [strategies, runs, paperRuns] = await Promise.all([
    listStrategies(),
    listBacktests(),
    listPaperRuns(),
  ]);

  return (
    <main className="grid gap-5">
      <Card className="flex flex-wrap items-start justify-between gap-4 p-7">
        <div className="grid gap-2">
          <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
            Strategies
          </h1>
          <p className="m-0 max-w-2xl leading-7 text-secondary">
            Rules that say when to buy and when to sell one symbol. Write one,
            test it on stored history against buying and holding, then let it
            trade a paper portfolio.
          </p>
        </div>
        {strategies.length > 0 ? (
          <Link href="/strategies/new" className={buttonVariants()}>
            New strategy
          </Link>
        ) : null}
      </Card>

      {strategies.length === 0 ? (
        <Card className="p-7">
          <EmptyState
            title="No strategies yet"
            description="Start from a template: a moving average crossover, an RSI threshold, or a breakout."
            action={
              <Link href="/strategies/new" className={buttonVariants()}>
                New strategy
              </Link>
            }
          />
        </Card>
      ) : (
        <TableWrap scroll>
          <Table>
            <TableCaption className="sr-only">
              Your strategies, newest first, with the latest backtest of each
              and the paper portfolios it trades in
            </TableCaption>
            <Thead>
              <Tr>
                <Th>Name</Th>
                <Th>Buys when</Th>
                <Th>Latest backtest</Th>
                <Th align="end">Total return</Th>
                <Th>On paper</Th>
              </Tr>
            </Thead>
            <Tbody>
              {strategies.map((strategy) => {
                // Runs come newest first.
                const latest = runs.find(
                  (run) => run.strategyId === strategy.id
                );
                const trading = paperRuns.filter(
                  (run) =>
                    run.strategyId === strategy.id && run.stoppedAt === null
                );
                return (
                  <Tr key={strategy.id}>
                    <Td>
                      <Link
                        href={`/strategies/${strategy.id}` as Route}
                        className="font-semibold text-foreground underline-offset-4 hover:underline"
                      >
                        {strategy.name}
                      </Link>
                    </Td>
                    <Td className="text-secondary">
                      {describeCondition(strategy.definition.entry)}
                    </Td>
                    <Td>
                      {latest ? (
                        <Link
                          href={`/backtests/${latest.id}` as Route}
                          className="underline-offset-4 hover:underline"
                        >
                          {latest.ticker}, {latest.from} to {latest.to}
                          {latest.status === "completed"
                            ? null
                            : ` (${runStatus[latest.status].label.toLowerCase()})`}
                        </Link>
                      ) : (
                        <span className="text-muted">
                          {/* The list is cut off: an older run may exist. */}
                          {runs.length >= LISTED_RUNS
                            ? `None in your newest ${LISTED_RUNS} runs`
                            : "—"}
                        </span>
                      )}
                    </Td>
                    <Td align="end" className="tabular-nums">
                      {latest?.metrics ? (
                        <>
                          {totalReturn.value(latest.metrics.strategy)}
                          <span className="block text-sm whitespace-nowrap text-muted">
                            {totalReturn.value(latest.metrics.benchmark)} held
                          </span>
                        </>
                      ) : (
                        dash
                      )}
                    </Td>
                    <Td>
                      {trading.length > 0
                        ? trading.map((run) => (
                            <Link
                              key={run.id}
                              href={`/portfolios/${run.portfolioId}` as Route}
                              className="block underline-offset-4 hover:underline"
                            >
                              {run.ticker} in {run.portfolioName}
                            </Link>
                          ))
                        : dash}
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </TableWrap>
      )}
    </main>
  );
}
