import { readFileSync } from "node:fs";
import path from "node:path";
import {
  StrategyDefinitionSchema,
  type StrategyDefinition,
} from "@astraq/shared";
import { describe, expect, it } from "vitest";
import {
  describeCondition,
  describeStrategy,
  draftIssues,
  namesPriceLevel,
  relationOf,
  relations,
  seriesOfType,
  strategyTemplates,
  withRelation,
  type LeafCondition,
  type Relation,
} from "./strategy-rules";

const { valid } = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      "../../../packages/shared/fixtures/strategies.json"
    ),
    "utf8"
  )
) as { valid: Record<string, StrategyDefinition> };

const crossover = strategyTemplates[0]!.definition;

describe("strategy templates", () => {
  it("are documents the DSL accepts", () => {
    for (const { definition } of strategyTemplates) {
      expect(StrategyDefinitionSchema.parse(definition)).toEqual(definition);
      expect(draftIssues(definition).size).toBe(0);
    }
  });
});

describe("draftIssues", () => {
  it("finds nothing in the shared fixtures' valid documents", () => {
    for (const definition of Object.values(valid)) {
      expect([...draftIssues(definition)]).toEqual([]);
    }
  });

  it("names each bad field by its path, inside groups too", () => {
    const draft: StrategyDefinition = {
      ...crossover,
      entry: {
        type: "all",
        conditions: [
          crossover.entry,
          {
            type: "compare",
            left: { type: "rsi", period: 0 },
            operator: "lt",
            right: { type: "constant", value: "thirty" },
          },
        ],
      },
      stopLoss: { percent: "120" },
      takeProfit: { percent: "" },
      sizing: { type: "fixed_notional", amount: "0" },
    };
    expect([...draftIssues(draft).keys()].sort()).toEqual([
      "entry.1.left.period",
      "entry.1.right.value",
      "sizing.amount",
      "stopLoss.percent",
      "takeProfit.percent",
    ]);
    expect(draftIssues(draft).get("entry.1.left.period")).toBe(
      "A whole number from 2 to 400"
    );
  });
});

describe("relations", () => {
  it("round-trips every relation through compare and cross", () => {
    const leaf = crossover.entry as LeafCondition;
    for (const relation of Object.keys(relations) as Relation[]) {
      const next = withRelation(leaf, relation);
      expect(relationOf(next)).toBe(relation);
      expect(next.left).toEqual(leaf.left);
      expect(next.right).toEqual(leaf.right);
    }
  });
});

describe("seriesOfType", () => {
  it("keeps the look-back between indicators and always makes a valid series", () => {
    const types = [
      "bar",
      "constant",
      "sma",
      "ema",
      "rsi",
      "atr",
      "bollinger",
    ] as const;
    for (const type of types) {
      const right = seriesOfType(type, {
        type: "sma",
        period: 33,
        source: "high",
      });
      expect(right.type).toBe(type);
      if ("period" in right) expect(right.period).toBe(33);
      const entry = { ...(crossover.entry as LeafCondition), right };
      expect(draftIssues({ ...crossover, entry }).size).toBe(0);
    }
  });
});

describe("in words", () => {
  it("reads a crossover and a nested group", () => {
    expect(describeCondition(valid["sma crossover"]!.entry)).toBe(
      "SMA(20) crosses above SMA(50)"
    );
    expect(describeCondition(valid.breakout!.entry)).toBe(
      "the close is above the upper Bollinger band (20, 2) and (ATR(14) is at or above 0.5 or volume is above 1000000)"
    );
  });

  it("says what is absent", () => {
    const lines = describeStrategy({ ...crossover, exit: null });
    expect(lines.map((line) => line.text)).toEqual([
      "SMA(20) crosses above SMA(50)",
      "no exit rule",
      "none",
      "none",
      "95% of equity",
    ]);
  });
});

describe("namesPriceLevel", () => {
  const against = (left: LeafCondition["left"]): LeafCondition => ({
    type: "compare",
    left,
    operator: "gt",
    right: { type: "constant", value: "50" },
  });
  it("is true for a price and false for RSI or volume", () => {
    expect(namesPriceLevel(against({ type: "bar", field: "close" }))).toBe(
      true
    );
    expect(namesPriceLevel(against({ type: "atr", period: 14 }))).toBe(true);
    expect(namesPriceLevel(against({ type: "rsi", period: 14 }))).toBe(false);
    expect(namesPriceLevel(against({ type: "bar", field: "volume" }))).toBe(
      false
    );
    expect(namesPriceLevel(crossover.entry as LeafCondition)).toBe(false);
  });
});
