"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import {
  CreateBacktestBodySchema,
  CreatePaperRunBodySchema,
  CreateStrategyBodySchema,
  PaperRunIdParamSchema,
  StrategyIdParamSchema,
} from "@astraq/shared";
import {
  type ActionResult,
  done,
  failed,
  failure,
  firstIssue,
} from "@/lib/action-result";
import { userApi } from "@/lib/api";
import { runFieldIssue, type RunSettings } from "@/lib/backtest-view";

// The strategy and backtest writes, as server actions: validated with the
// shared schemas before they reach the api, like the portfolios'.

const indexPath = "/strategies";
const detailPath = (id: string) => `/strategies/${id}` as Route;

/**
 * Stores the builder's document: a new strategy when `id` is null, else the
 * whole of an existing one. The builder has shown each field's own error
 * already, so a document refused here gets one line.
 */
export async function saveStrategy(
  id: string | null,
  strategy: { name: string; definition: unknown }
): Promise<ActionResult<{ id: string }>> {
  const body = CreateStrategyBodySchema.safeParse(strategy);
  if (!body.success) {
    const field = body.error.issues[0]?.path[0];
    return failed(
      field === "name"
        ? `Name: ${firstIssue(body.error)}`
        : "The rules aren't a valid strategy yet"
    );
  }

  const client = await userApi();
  if (id === null) {
    const { data, response } = await client.POST("/api/strategies", {
      body: body.data,
    });
    if (!data) return failure(response, "Couldn't save the strategy");
    revalidatePath(indexPath);
    return { ok: true, value: { id: data.id } };
  }

  const path = StrategyIdParamSchema.safeParse({ id });
  if (!path.success) return failed(firstIssue(path.error));
  const { data, response } = await client.PUT("/api/strategies/{id}", {
    params: { path: path.data },
    body: body.data,
  });
  if (!data) return failure(response, "Couldn't save the strategy");
  revalidatePath(indexPath);
  revalidatePath(detailPath(data.id));
  return { ok: true, value: { id: data.id } };
}

/** Deletes a strategy. Its runs stay, with the rules they ran. */
export async function deleteStrategy(id: string): Promise<ActionResult> {
  const path = StrategyIdParamSchema.safeParse({ id });
  if (!path.success) return failed(firstIssue(path.error));

  const client = await userApi();
  const { response } = await client.DELETE("/api/strategies/{id}", {
    params: { path: path.data },
  });
  if (!response.ok) return failure(response, "Couldn't delete the strategy");
  revalidatePath(indexPath);
  revalidatePath("/backtests");
  return done;
}

/** A typed amount as the api takes it: "1,000.50" is "1000.5". */
const amount = (value: string) => value.replace(/[\s,]/g, "");
/** An optional field: undefined when left empty, so the schema's default applies. */
const optional = (value: string) => (value === "" ? undefined : value);

/** Queues a run of a stored strategy and answers with its id. */
export async function startBacktest(
  strategyId: string,
  settings: RunSettings
): Promise<ActionResult<{ id: string }>> {
  const slippage = amount(settings.slippageBps);
  const body = CreateBacktestBodySchema.safeParse({
    strategyId,
    ticker: settings.ticker.trim().toUpperCase(),
    from: settings.from,
    to: settings.to,
    startingCash: amount(settings.startingCash),
    slippageBps: slippage === "" ? undefined : Number(slippage),
    commissionPerOrder: optional(amount(settings.commissionPerOrder)),
    commissionPerShare: optional(amount(settings.commissionPerShare)),
  });
  if (!body.success) {
    return failed(
      runFieldIssue(body.error.issues[0]?.path[0]) ?? firstIssue(body.error)
    );
  }

  const client = await userApi();
  const { data, response } = await client.POST("/api/backtests", {
    body: body.data,
  });
  // Also after a failure: a run whose job couldn't be queued is stored as failed.
  revalidatePath("/backtests");
  revalidatePath(detailPath(strategyId));
  if (!data) return failure(response, "Couldn't start the backtest");
  return { ok: true, value: { id: data.id } };
}

/** Every page that shows what trades on paper. */
function revalidatePaperRuns(portfolioId: string) {
  revalidatePath("/");
  // The index and each strategy's own page.
  revalidatePath(indexPath, "layout");
  revalidatePath(`/portfolios/${portfolioId}`);
}

/** Starts a strategy trading a symbol in a paper portfolio. */
export async function startPaperRun(
  strategyId: string,
  settings: { portfolioId: string; ticker: string }
): Promise<ActionResult<{ ticker: string; startedOn: string }>> {
  const body = CreatePaperRunBodySchema.safeParse({
    strategyId,
    portfolioId: settings.portfolioId,
    ticker: settings.ticker.trim().toUpperCase(),
  });
  if (!body.success) {
    const field = body.error.issues[0]?.path[0];
    return failed(
      field === "portfolioId"
        ? "Portfolio: pick one"
        : (runFieldIssue(field) ?? firstIssue(body.error))
    );
  }

  const client = await userApi();
  const { data, response } = await client.POST("/api/paper-runs", {
    body: body.data,
  });
  if (!data) return failure(response, "Couldn't start the strategy");
  revalidatePaperRuns(data.portfolioId);
  return {
    ok: true,
    value: { ticker: data.ticker, startedOn: data.startedOn },
  };
}

/** Stops one trading. Its shares and any waiting order stay. */
export async function stopPaperRun(id: string): Promise<ActionResult> {
  const path = PaperRunIdParamSchema.safeParse({ id });
  if (!path.success) return failed(firstIssue(path.error));

  const client = await userApi();
  const { data, response } = await client.POST("/api/paper-runs/{id}/stop", {
    params: { path: path.data },
  });
  if (!data) return failure(response, "Couldn't stop the strategy");
  revalidatePaperRuns(data.portfolioId);
  return done;
}
