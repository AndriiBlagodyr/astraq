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
import { formatSession } from "@/lib/orders";
import {
  decisionView,
  type PaperDecision,
  type PaperRun,
} from "@/lib/paper-view";
import { StopPaperRunButton } from "./StopPaperRunButton";

const link = "underline-offset-4 hover:underline";

/** One session's decision: what was wanted, and what became of it. */
function Decision({ decision }: { decision: PaperDecision }) {
  const { label, tone, detail } = decisionView(decision);
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{label}</Badge>
        <time
          dateTime={decision.session}
          className="text-sm whitespace-nowrap text-muted"
        >
          {formatSession(decision.session)}
        </time>
      </span>
      {detail ? (
        <span className="mt-1 block text-sm text-secondary">{detail}</span>
      ) : null}
    </>
  );
}

/**
 * Strategies trading on paper (docs/ui-plan.md § Strategies, § Portfolio,
 * § Today): the symbol, where it trades, and what it decided at the last
 * closes. `show` leaves out what the page already names.
 */
export function PaperRunsTable({
  runs,
  caption,
  show,
}: {
  runs: PaperRun[];
  caption: string;
  show: "strategy" | "portfolio" | "both";
}) {
  return (
    <TableWrap scroll>
      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <Thead>
          <Tr>
            <Th>Symbol</Th>
            {show !== "portfolio" ? <Th>Strategy</Th> : null}
            {show !== "strategy" ? <Th>Portfolio</Th> : null}
            <Th>Latest decision</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {runs.map((run) => {
            const [latest, ...earlier] = run.decisions;
            return (
              <Tr key={run.id}>
                <Td>
                  <Link
                    href={`/stocks/${run.ticker}`}
                    className={`font-semibold text-foreground ${link}`}
                  >
                    {run.ticker}
                  </Link>
                  <span className="block text-sm whitespace-nowrap text-muted">
                    since {formatSession(run.startedOn)}
                  </span>
                </Td>
                {show !== "portfolio" ? (
                  <Td>
                    {run.strategyId ? (
                      <Link
                        href={`/strategies/${run.strategyId}` as Route}
                        className={link}
                      >
                        {run.strategyName}
                      </Link>
                    ) : (
                      run.strategyName
                    )}
                  </Td>
                ) : null}
                {show !== "strategy" ? (
                  <Td>
                    <Link
                      href={`/portfolios/${run.portfolioId}` as Route}
                      className={link}
                    >
                      {run.portfolioName}
                    </Link>
                  </Td>
                ) : null}
                <Td>
                  {latest ? (
                    <Decision decision={latest} />
                  ) : (
                    <span className="text-sm text-muted">
                      {run.stoppedAt
                        ? "Stopped before its first close"
                        : `First one after the close on ${formatSession(run.startedOn)}`}
                    </span>
                  )}
                  {earlier.length > 0 ? (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-muted">
                        Earlier
                      </summary>
                      <ol className="m-0 mt-2 grid list-none gap-2 p-0">
                        {earlier.map((decision) => (
                          <li key={decision.session}>
                            <Decision decision={decision} />
                          </li>
                        ))}
                      </ol>
                    </details>
                  ) : null}
                  {run.strategyEdited && !run.stoppedAt ? (
                    <span className="mt-2 block text-sm text-muted">
                      Trades the rules from before your last edit. Stop it and
                      start again to use the new ones.
                    </span>
                  ) : null}
                </Td>
                <Td align="end">
                  {run.stoppedAt ? (
                    <Badge tone="neutral">Stopped</Badge>
                  ) : (
                    <StopPaperRunButton
                      id={run.id}
                      strategyName={run.strategyName}
                      ticker={run.ticker}
                    />
                  )}
                </Td>
              </Tr>
            );
          })}
        </Tbody>
      </Table>
    </TableWrap>
  );
}
