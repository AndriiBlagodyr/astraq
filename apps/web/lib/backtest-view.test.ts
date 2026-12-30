import { CreateBacktestBodySchema } from "@astraq/shared";
import { describe, expect, it } from "vitest";
import {
  drawdowns,
  metricRows,
  rerunHref,
  resultPoints,
  runFieldIssue,
  runFills,
  runSettings,
  tradeIndex,
  tradeWindow,
  type BacktestMetrics,
  type BacktestRun,
  type BacktestRunSummary,
} from "./backtest-view";

const point = (
  date: string,
  equity: string,
  benchmarkEquity: string | null
) => ({
  date,
  cash: "0.00",
  positionValue: equity,
  dividendsReceivable: "0.00",
  equity,
  benchmarkEquity,
});

describe("drawdowns", () => {
  it("measures from the highest value so far, the starting cash included", () => {
    expect(drawdowns([90, 120, 60, 120, 150], 100)).toEqual([
      0.9 - 1,
      0,
      -0.5,
      0,
      0,
    ]);
  });
});

describe("resultPoints", () => {
  it("measures the strategy and the benchmark apart", () => {
    const points = resultPoints({
      startingCash: "100.00",
      equityCurve: [
        point("2024-01-02", "100.00", "110.00"),
        point("2024-01-03", "75.00", "55.00"),
      ],
    });
    expect(points[1]).toEqual({
      date: "2024-01-03",
      equity: "75.00",
      benchmark: "55.00",
      drawdown: -0.25,
      benchmarkDrawdown: -0.5,
    });
  });

  it("leaves the benchmark out of a run stored without one", () => {
    const [only] = resultPoints({
      startingCash: "100.00",
      equityCurve: [point("2024-01-02", "100.00", null)],
    });
    expect(only).toMatchObject({ benchmark: null, benchmarkDrawdown: null });
  });
});

describe("metricRows", () => {
  it("keeps an undefined metric null, not zero", () => {
    const metrics: BacktestMetrics = {
      totalReturn: "-0.012345",
      cagr: null,
      volatility: "0.200000",
      sharpe: null,
      sortino: "-0.700000",
      maxDrawdown: "0.250000",
      maxDrawdownDays: 1,
      closedTrades: 0,
      winRate: null,
      exposure: "0.500000",
      turnover: null,
    };
    const shown = Object.fromEntries(
      metricRows.map((row) => [row.label, row.value(metrics)])
    );
    expect(shown).toEqual({
      "Total return": "-1.23%",
      CAGR: null,
      Volatility: "20.0%",
      Sharpe: null,
      Sortino: "-0.70",
      "Max drawdown": "25.0%",
      "Drawdown length": "1 day",
      "Closed trades": "0",
      "Win rate": null,
      Exposure: "50.0%",
      Turnover: null,
    });
  });
});

describe("runFills", () => {
  it("marks filled orders on the session they filled in", () => {
    const order: BacktestRun["orders"][number] = {
      id: 1,
      placedOn: "2024-01-02",
      side: "buy",
      reason: "entry",
      quantity: "10.000000",
      status: "filled",
      rejection: null,
      filledOn: "2024-01-03",
      fill: {
        rule: "market_open",
        price: "75.000000",
        notional: "750.00",
        commission: "0.00",
      },
    };
    const rejected: typeof order = {
      ...order,
      id: 2,
      status: "rejected",
      rejection: "insufficient_cash",
      filledOn: null,
      fill: null,
    };
    expect(runFills([order, rejected])).toEqual([
      {
        side: "buy",
        quantity: "10.000000",
        price: "75.000000",
        sessionDate: "2024-01-03",
      },
    ]);
  });
});

describe("a trade in the URL", () => {
  it("reads ?trade= from 1 and refuses anything else", () => {
    expect(tradeIndex("1", 3)).toBe(0);
    expect(tradeIndex("3", 3)).toBe(2);
    for (const bad of ["0", "4", "-1", "1.5", "x", "", undefined, ["1"]]) {
      expect(tradeIndex(bad, 3)).toBeNull();
    }
  });

  it("shows some days around the trade, inside the run", () => {
    const run = { firstBar: "2024-01-02", lastBar: "2024-12-31" };
    expect(
      tradeWindow({ entryDate: "2024-06-03", exitDate: "2024-06-10" }, run)
    ).toEqual({ from: "2024-04-19", to: "2024-07-25" });
    expect(
      tradeWindow({ entryDate: "2024-01-10", exitDate: null }, run)
    ).toEqual({ from: "2024-01-02", to: "2024-12-31" });
  });
});

describe("the run form's settings", () => {
  it("come back from a rerun link as the run had them", () => {
    const run = {
      ticker: "AAPL",
      from: "2019-01-02",
      to: "2024-12-31",
      startingCash: "2500.00",
      costs: {
        slippageBps: 7,
        commissionPerOrder: "1",
        commissionPerShare: "0.005",
      },
    } as BacktestRunSummary;
    const url = new URL(rerunHref("abc", run), "http://localhost");
    expect(url.pathname).toBe("/strategies/abc");
    expect(
      runSettings(Object.fromEntries(url.searchParams), "2026-12-28")
    ).toEqual({
      ticker: "AAPL",
      from: "2019-01-02",
      to: "2024-12-31",
      startingCash: "2500.00",
      slippageBps: "7",
      commissionPerOrder: "1",
      commissionPerShare: "0.005",
    });
  });

  it("say what to type for every field the schema refuses", () => {
    const refused = CreateBacktestBodySchema.safeParse({
      strategyId: "019a0000-0000-7000-8000-0000000000aa",
      ticker: "$",
      from: "",
      to: "",
      startingCash: "abc",
      slippageBps: 5.5,
      commissionPerOrder: "x",
      commissionPerShare: "-1",
    });
    const fields = refused.error!.issues.map((issue) => issue.path[0]);
    expect(new Set(fields).size).toBe(7);
    for (const field of fields) {
      expect(runFieldIssue(field)).toMatch(/^[A-Z][a-z ]+: [a-z]/);
    }
    expect(runFieldIssue("strategyId")).toBeNull();
    expect(runFieldIssue("toString")).toBeNull();
    expect(runFieldIssue(undefined)).toBeNull();
  });

  it("fall back to five years on a missing or reversed range", () => {
    expect(
      runSettings({ from: "2024-02-01", to: "2024-01-01" }, "2026-12-28")
    ).toMatchObject({ ticker: "", from: "2021-12-29", to: "2026-12-28" });
  });
});
