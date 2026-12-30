import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BacktestIdParamSchema } from "@astraq/shared";
import {
  Badge,
  Card,
  EmptyState,
  Feedback,
  Stat,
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
import { BacktestChart } from "@/app/components/BacktestChart";
import { BacktestPoller } from "@/app/components/BacktestPoller";
import { CandleChart } from "@/app/components/CandleChart";
import { SignedMoney } from "@/app/components/SignedMoney";
import { StrategyRules } from "@/app/components/StrategyRules";
import {
  exitReasonText,
  metricRows,
  rerunHref,
  resultPoints,
  runFills,
  runStatus,
  tradeIndex,
  tradeWindow,
  type BacktestRun,
} from "@/lib/backtest-view";
import { getBacktest } from "@/lib/backtests";
import { formatMoney, formatPrice, formatShares } from "@/lib/format";
import { getCandles } from "@/lib/market-data";
import { fillCounts, placeFills, type SearchParams } from "@/lib/stock-chart";

type BacktestPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
};

const dash = <span className="text-muted">—</span>;
const heading =
  "m-0 font-display text-xl font-bold tracking-tight text-foreground";

async function load(params: BacktestPageProps["params"]) {
  const parsed = BacktestIdParamSchema.safeParse(await params);
  const run = parsed.success ? await getBacktest(parsed.data.id) : null;
  if (!run) notFound();
  return run;
}

export async function generateMetadata({
  params,
}: BacktestPageProps): Promise<Metadata> {
  const run = await load(params);
  return { title: `${run.strategyName} on ${run.ticker}` };
}

// One run (docs/ui-plan.md § Backtests): what was run and at what costs,
// always on the page, then the result beside buy-and-hold. `?trade=n` zooms
// the candle chart to one trade.
export default async function BacktestPage({
  params,
  searchParams,
}: BacktestPageProps) {
  const [run, query] = await Promise.all([load(params), searchParams]);

  return (
    <main className="grid gap-5">
      <Card className="grid gap-5 p-7">
        <div className="grid gap-2">
          <p className="m-0 text-sm text-muted">
            <Link
              href="/backtests"
              className="underline-offset-4 hover:underline"
            >
              Backtests
            </Link>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
                {run.strategyName} on {run.ticker}
              </h1>
              <Badge tone={runStatus[run.status].tone}>
                {runStatus[run.status].label}
              </Badge>
            </div>
            {run.strategyId ? (
              <Link
                href={rerunHref(run.strategyId, run) as Route}
                className={buttonVariants({ variant: "secondary" })}
              >
                Run again with changes
              </Link>
            ) : null}
          </div>
        </div>
        <RunSettingsList run={run} />
      </Card>

      {run.status === "queued" ? (
        <Card className="p-7">
          <BacktestPoller />
          <Feedback
            title="Waiting for the result"
            description="A run takes a few seconds, and this page shows it when it is done. If nothing happens for a minute, a worker isn't running: the run waits and finishes when it is."
          />
        </Card>
      ) : null}
      {run.status === "failed" ? (
        <Card className="p-7">
          <Feedback
            tone="danger"
            title="The backtest failed"
            description={run.error ?? "No reason was recorded."}
          />
        </Card>
      ) : null}
      {run.status === "completed" ? <Result run={run} query={query} /> : null}

      <Card className="grid gap-4 p-7">
        <h2 className={heading}>The rules it ran</h2>
        {run.strategyId ? null : (
          <p className="m-0 text-sm text-secondary">
            The strategy has been deleted since; this is the run&apos;s own
            copy.
          </p>
        )}
        <StrategyRules definition={run.definition} />
      </Card>
    </main>
  );
}

function RunSettingsList({ run }: { run: BacktestRun }) {
  const { slippageBps, commissionPerOrder, commissionPerShare } = run.costs;
  const settings = [
    ["Asked for", `${run.from} to ${run.to}`],
    [
      "Bars used",
      run.bars === null
        ? "—"
        : `${run.bars}, ${run.firstBar} to ${run.lastBar}`,
    ],
    ["Starting cash", formatMoney(run.startingCash)],
    ["Slippage", `${slippageBps} bps`],
    [
      "Commission",
      `${formatPrice(commissionPerOrder)} per order, ${formatPrice(commissionPerShare)} per share`,
    ],
    ["Fills", "At the open after the signal"],
  ];
  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-4 text-sm">
      {settings.map(([label, value]) => (
        <div key={label} className="grid gap-0.5">
          <dt className="text-muted">{label}</dt>
          <dd className="m-0 text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

async function Result({
  run,
  query,
}: {
  run: BacktestRun;
  query: SearchParams;
}) {
  const { metrics, firstBar, lastBar } = run;
  const picked = tradeIndex(query.trade, run.trades.length);
  const trade = picked === null ? null : run.trades[picked]!;
  // A completed run always has both; the types can't say so.
  const whole = { firstBar: firstBar ?? run.from, lastBar: lastBar ?? run.to };
  const window = trade
    ? tradeWindow(trade, whole)
    : { from: whole.firstBar, to: whole.lastBar };
  const series = await getCandles(run.ticker, {
    ...window,
    adjustment: "split",
    interval: "1d",
  });
  const candles = series?.candles ?? [];
  const fills = placeFills(runFills(run.orders), candles, window.to);
  const unfilled = run.orders.filter(
    (order) => order.status === "rejected" || order.status === "cancelled"
  ).length;
  const totalReturn = metricRows[0]!;

  return (
    <>
      <Card className="grid gap-6 p-7">
        <div className="flex flex-wrap gap-x-12 gap-y-6">
          <Stat
            size="lg"
            label="Final equity"
            value={run.finalEquity ? formatMoney(run.finalEquity) : "—"}
            description={
              metrics
                ? `${totalReturn.value(metrics.strategy)} total return`
                : undefined
            }
          />
          {metrics ? (
            <Stat
              size="lg"
              label="Buy and hold"
              value={totalReturn.value(metrics.benchmark)}
              description="Total return, same bars and costs"
            />
          ) : null}
        </div>
        <BacktestChart
          points={resultPoints(run)}
          label={`Equity of ${run.strategyName} on ${run.ticker} against buy-and-hold, with the drawdown of each below`}
        />
        <p className="m-0 text-sm text-muted">
          Solid is the strategy, dashed is buy and hold. Below: how far each is
          under its highest value so far.
        </p>
      </Card>

      {metrics ? (
        <TableWrap scroll>
          <Table>
            <TableCaption className="sr-only">
              The strategy&apos;s metrics beside buy-and-hold&apos;s
            </TableCaption>
            <Thead>
              <Tr>
                <Th>Metric</Th>
                <Th align="end">Strategy</Th>
                <Th align="end">Buy and hold</Th>
              </Tr>
            </Thead>
            <Tbody>
              {metricRows.map((row) => (
                <Tr key={row.label}>
                  <Td>
                    <span className="text-foreground">{row.label}</span>
                    {row.hint ? (
                      <span className="block text-sm text-muted">
                        {row.hint}
                      </span>
                    ) : null}
                  </Td>
                  <Td align="end" className="tabular-nums">
                    {row.value(metrics.strategy) ?? dash}
                  </Td>
                  <Td align="end" className="tabular-nums">
                    {row.value(metrics.benchmark) ?? dash}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableWrap>
      ) : (
        <Card className="p-7">
          <Feedback
            title="No metrics on this run"
            description="It was made before runs were measured against buy-and-hold. Run it again to get them."
          />
        </Card>
      )}

      <Card id="chart" className="grid gap-4 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={heading}>
            {trade
              ? `Trade ${picked! + 1} on the chart`
              : "Trades on the chart"}
          </h2>
          {trade ? (
            <Link
              href={`/backtests/${run.id}#chart` as Route}
              scroll={false}
              className="text-sm text-brand-strong-fg underline"
            >
              Show the whole run
            </Link>
          ) : null}
        </div>
        {candles.length > 0 ? (
          <>
            <CandleChart
              candles={candles}
              label={`${run.ticker} daily candles, split-adjusted, ${window.from} to ${window.to}, with the run's fills`}
              fills={fills}
            />
            <p className="m-0 text-sm text-muted">
              {/* Said on every run: the candles are adjusted for splits after
                  the range too, and the api lists only those inside it. */}
              {fills.length > 0
                ? `${fillCounts(fills)}, marked B and S on the session each filled in. The candles are adjusted for every split since; fill prices are as traded.`
                : "Nothing filled in this range."}
            </p>
          </>
        ) : (
          <EmptyState
            title="No candles to show"
            description="The bars this run used are no longer stored."
          />
        )}
      </Card>

      {run.trades.length > 0 ? (
        <TableWrap scroll>
          <Table>
            <TableCaption className="sr-only">
              The run&apos;s trades, oldest first
            </TableCaption>
            <Thead>
              <Tr>
                <Th>Trade</Th>
                <Th>Bought</Th>
                <Th>Sold</Th>
                <Th>Sold by</Th>
                <Th align="end">Shares bought</Th>
                <Th align="end">Dividends</Th>
                <Th align="end">PnL</Th>
              </Tr>
            </Thead>
            <Tbody>
              {run.trades.map((row, index) => (
                <Tr key={index}>
                  <Td>
                    <Link
                      href={
                        `/backtests/${run.id}?trade=${index + 1}#chart` as Route
                      }
                      aria-current={index === picked ? "true" : undefined}
                      aria-label={`Show trade ${index + 1} on the chart`}
                      className="font-semibold text-foreground underline underline-offset-4"
                    >
                      {index + 1}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums">
                    {row.entryDate}
                    <span className="block text-muted">
                      at {formatPrice(row.entryPrice)}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums">
                    {row.exitDate && row.exitPrice ? (
                      <>
                        {row.exitDate}
                        <span className="block text-muted">
                          at {formatPrice(row.exitPrice)}
                        </span>
                      </>
                    ) : (
                      "Still held"
                    )}
                  </Td>
                  <Td>
                    {row.exitReason ? exitReasonText[row.exitReason] : dash}
                  </Td>
                  <Td align="end" className="tabular-nums">
                    {formatShares(row.quantity)}
                  </Td>
                  <Td align="end" className="tabular-nums">
                    {formatMoney(row.dividends)}
                  </Td>
                  <Td align="end">
                    <SignedMoney value={row.pnl} />
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableWrap>
      ) : (
        <Card className="p-7">
          <EmptyState
            title="It never traded"
            description="The entry rule didn't hold on any bar, or no entry could fill. Indicators need as many bars as they look back over before they have a value."
          />
        </Card>
      )}
      {unfilled > 0 ? (
        <p className="m-0 text-sm text-secondary">
          {unfilled === 1 ? "1 order" : `${unfilled} orders`} didn&apos;t fill:
          the cash couldn&apos;t cover the next open, the size was too small, or
          the symbol split while the order waited.
        </p>
      ) : null}
    </>
  );
}
