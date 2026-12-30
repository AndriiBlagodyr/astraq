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
import { describeCondition } from "@/lib/strategy-rules";

export const metadata = {
  title: "Strategies",
};

const totalReturn = metricRows[0]!;

// The strategy index (docs/ui-plan.md § Strategies): each rule in a line,
// with its latest backtest against buy-and-hold.
export default async function StrategiesPage() {
  const [strategies, runs] = await Promise.all([
    listStrategies(),
    listBacktests(),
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
            then test it on stored history against buying and holding.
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
            </TableCaption>
            <Thead>
              <Tr>
                <Th>Name</Th>
                <Th>Buys when</Th>
                <Th>Latest backtest</Th>
                <Th align="end">Total return</Th>
              </Tr>
            </Thead>
            <Tbody>
              {strategies.map((strategy) => {
                // Runs come newest first.
                const latest = runs.find(
                  (run) => run.strategyId === strategy.id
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
                        <span className="text-muted">—</span>
                      )}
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
