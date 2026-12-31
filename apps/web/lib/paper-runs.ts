import { apiFailure, fresh, requireSession, userApi } from "./api";
import type { PaperRun } from "./paper-view";

// Server-side reads of the strategies trading on paper. Server components
// only; starting and stopping are server actions beside the strategies'.

/** The user's paper runs, the trading ones first; of one strategy or portfolio when given. */
export async function listPaperRuns(
  filter: { strategyId?: string; portfolioId?: string } = {}
): Promise<PaperRun[]> {
  const api = await userApi();
  const { data, response } = await api.GET("/api/paper-runs", {
    params: { query: filter },
    ...fresh,
  });
  requireSession(response);
  if (!data) throw apiFailure("Listing paper runs", response.status);
  return data.runs;
}
