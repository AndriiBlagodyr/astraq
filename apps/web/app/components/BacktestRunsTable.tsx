import type { Route } from "next";
import Link from "next/link";
import {
  Badge,
  Table,
  TableCaption,
  TableWrap,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
} from "@astraq/ui";
import {
  metricRows,
  runStatus,
  type BacktestRunSummary,
} from "@/lib/backtest-view";
import { LocalTime } from "./LocalTime";

const dash = <span className="text-muted">—</span>;
const headline = ["Total return", "CAGR", "Sharpe", "Max drawdown"].map(
  (label) => metricRows.find((row) => row.label === label)!
);

/** Runs newest first, each headline figure over buy-and-hold's. */
export function BacktestRunsTable({
  runs,
  caption,
  showStrategy = true,
}: {
  runs: BacktestRunSummary[];
  caption: string;
  showStrategy?: boolean;
}) {
  return (
    <TableWrap scroll>
      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <Thead>
          <Tr>
            <Th>Run</Th>
            {showStrategy ? <Th>Strategy</Th> : null}
            <Th>Dates</Th>
            <Th>Status</Th>
            {headline.map((row) => (
              <Th key={row.label} align="end">
                {row.label}
              </Th>
            ))}
          </Tr>
        </Thead>
        <Tbody>
          {runs.map((run) => (
            <Tr key={run.id}>
              <Td>
                <Link
                  href={`/backtests/${run.id}` as Route}
                  className="font-semibold text-foreground underline-offset-4 hover:underline"
                >
                  {run.ticker}
                </Link>
                <LocalTime
                  value={run.createdAt}
                  className="block text-sm whitespace-nowrap text-muted"
                />
              </Td>
              {showStrategy ? <Td>{run.strategyName}</Td> : null}
              <Td className="whitespace-nowrap tabular-nums">
                {run.from}
                <span className="block text-muted">to {run.to}</span>
              </Td>
              <Td>
                <Badge tone={runStatus[run.status].tone}>
                  {runStatus[run.status].label}
                </Badge>
              </Td>
              {headline.map((row) => (
                <Td key={row.label} align="end" className="tabular-nums">
                  {run.metrics ? (
                    <>
                      {row.value(run.metrics.strategy) ?? dash}
                      <span className="block text-sm whitespace-nowrap text-muted">
                        {row.value(run.metrics.benchmark) ?? "—"} held
                      </span>
                    </>
                  ) : (
                    dash
                  )}
                </Td>
              ))}
            </Tr>
          ))}
        </Tbody>
      </Table>
    </TableWrap>
  );
}
