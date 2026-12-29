import { cache } from "react";
import type { components } from "@astraq/sdk";
import { apiFailure, fresh, requireSession, userApi } from "./api";
import type { BacktestRun, BacktestRunSummary } from "./backtest-view";

// Server-side reads of the user's strategies and backtest runs. Server
// components only; the writes are server actions beside the pages.

export type Strategy = components["schemas"]["Strategy_Output"];

/** Every strategy of the signed-in user, newest first. */
export async function listStrategies(): Promise<Strategy[]> {
  const api = await userApi();
  const { data, response } = await api.GET("/api/strategies", fresh);
  requireSession(response);
  if (!data) throw apiFailure("Listing strategies", response.status);
  return data.strategies;
}

/** One strategy, or null when it isn't this user's. Shared with the metadata. */
export const getStrategy = cache(
  async (id: string): Promise<Strategy | null> => {
    const api = await userApi();
    const { data, response } = await api.GET("/api/strategies/{id}", {
      params: { path: { id } },
      ...fresh,
    });
    requireSession(response);
    if (response.status === 404) return null;
    if (!data) throw apiFailure(`Strategy ${id}`, response.status);
    return data;
  }
);

/** The newest runs (the api stops at 100), of one strategy when given. */
export async function listBacktests(
  strategyId?: string
): Promise<BacktestRunSummary[]> {
  const api = await userApi();
  const { data, response } = await api.GET("/api/backtests", {
    params: { query: { strategyId } },
    ...fresh,
  });
  requireSession(response);
  if (!data) throw apiFailure("Listing backtests", response.status);
  return data.runs;
}

/** One run with its result, or null when it isn't this user's. */
export const getBacktest = cache(
  async (id: string): Promise<BacktestRun | null> => {
    const api = await userApi();
    const { data, response } = await api.GET("/api/backtests/{id}", {
      params: { path: { id } },
      ...fresh,
    });
    requireSession(response);
    if (response.status === 404) return null;
    if (!data) throw apiFailure(`Backtest ${id}`, response.status);
    return data;
  }
);
