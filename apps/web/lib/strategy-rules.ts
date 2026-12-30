import {
  PositionSizingSchema,
  STRATEGY_VERSION,
  StrategyDefinitionSchema,
  StrategySeriesSchema,
  type PositionSizing,
  type StrategyCondition,
  type StrategyDefinition,
  type StrategySeries,
} from "@astraq/shared";

// The strategy document (ADR 0012) as the builder edits it and the pages
// word it: templates, sentences, and what is wrong with a draft. Pure. The
// draft is a `StrategyDefinition` whose leaves may not be valid yet, so
// there is no second shape to keep in step with the DSL.

const close: StrategySeries = { type: "bar", field: "close" };
const sma = (period: number): StrategySeries => ({
  type: "sma",
  period,
  source: "close",
});

export type StrategyTemplate = {
  id: string;
  name: string;
  description: string;
  definition: StrategyDefinition;
};

export const strategyTemplates: readonly StrategyTemplate[] = [
  {
    id: "sma-crossover",
    name: "SMA crossover",
    description: "In while a fast average is above a slow one.",
    definition: {
      version: STRATEGY_VERSION,
      entry: {
        type: "cross",
        left: sma(20),
        direction: "above",
        right: sma(50),
      },
      exit: {
        type: "cross",
        left: sma(20),
        direction: "below",
        right: sma(50),
      },
      stopLoss: null,
      takeProfit: null,
      sizing: { type: "percent_of_equity", percent: "95" },
    },
  },
  {
    id: "rsi-threshold",
    name: "RSI threshold",
    description: "Buy when it is oversold, sell when it has recovered.",
    definition: {
      version: STRATEGY_VERSION,
      entry: {
        type: "compare",
        left: { type: "rsi", period: 14 },
        operator: "lt",
        right: { type: "constant", value: "30" },
      },
      exit: {
        type: "compare",
        left: { type: "rsi", period: 14 },
        operator: "gt",
        right: { type: "constant", value: "60" },
      },
      stopLoss: { percent: "10" },
      takeProfit: null,
      sizing: { type: "percent_of_equity", percent: "95" },
    },
  },
  {
    id: "breakout",
    name: "Breakout",
    description: "Buy a close above the upper Bollinger band, ride the trend.",
    definition: {
      version: STRATEGY_VERSION,
      entry: {
        type: "cross",
        left: close,
        direction: "above",
        right: {
          type: "bollinger",
          period: 20,
          deviations: "2",
          band: "upper",
        },
      },
      exit: {
        type: "cross",
        left: close,
        direction: "below",
        right: {
          type: "bollinger",
          period: 20,
          deviations: "2",
          band: "middle",
        },
      },
      stopLoss: { percent: "8" },
      takeProfit: null,
      sizing: { type: "percent_of_equity", percent: "95" },
    },
  },
];

/** What a new condition starts as, before its owner changes it. */
export const newCondition = (): StrategyCondition => ({
  type: "compare",
  left: close,
  operator: "gt",
  right: sma(50),
});

/** A series of another kind, keeping the look-back when both have one. */
export function seriesOfType(
  type: StrategySeries["type"],
  from: StrategySeries
): StrategySeries {
  const period = "period" in from ? from.period : type === "rsi" ? 14 : 20;
  switch (type) {
    case "bar":
      return close;
    case "constant":
      return { type, value: "30" };
    case "sma":
    case "ema":
      return { type, period, source: "source" in from ? from.source : "close" };
    case "rsi":
    case "atr":
      return { type, period };
    case "bollinger":
      return { type, period, deviations: "2", band: "upper" };
  }
}

// --- One control for compare and cross --------------------------------------

/** Both kinds of leaf condition as one choice: how left stands to right. */
export const relations = {
  gt: "is above",
  gte: "is at or above",
  lt: "is below",
  lte: "is at or below",
  crossAbove: "crosses above",
  crossBelow: "crosses below",
} as const;
export type Relation = keyof typeof relations;

export type LeafCondition = Extract<
  StrategyCondition,
  { type: "compare" | "cross" }
>;

export function relationOf(condition: LeafCondition): Relation {
  if (condition.type === "compare") return condition.operator;
  return condition.direction === "above" ? "crossAbove" : "crossBelow";
}

export function withRelation(
  { left, right }: LeafCondition,
  relation: Relation
): LeafCondition {
  if (relation === "crossAbove" || relation === "crossBelow") {
    const direction = relation === "crossAbove" ? "above" : "below";
    return { type: "cross", left, direction, right };
  }
  return { type: "compare", left, operator: relation, right };
}

// --- In words ---------------------------------------------------------------

export function describeSeries(series: StrategySeries): string {
  const of = (source: string) =>
    source === "close" ? "" : ` of the ${source}`;
  switch (series.type) {
    case "bar":
      return series.field === "volume" ? "volume" : `the ${series.field}`;
    case "constant":
      return series.value;
    case "sma":
    case "ema":
      return `${series.type.toUpperCase()}(${series.period})${of(series.source)}`;
    case "rsi":
    case "atr":
      return `${series.type.toUpperCase()}(${series.period})`;
    case "bollinger":
      return `the ${series.band} Bollinger band (${series.period}, ${series.deviations})`;
  }
}

/** A condition as a clause; a group inside a group is in parentheses. */
export function describeCondition(
  condition: StrategyCondition,
  nested = false
): string {
  if (condition.type === "all" || condition.type === "any") {
    const text = condition.conditions
      .map((child) => describeCondition(child, true))
      .join(condition.type === "all" ? " and " : " or ");
    return nested ? `(${text})` : text;
  }
  return `${describeSeries(condition.left)} ${relations[relationOf(condition)]} ${describeSeries(condition.right)}`;
}

function describeSizing(sizing: PositionSizing): string {
  return sizing.type === "fixed_notional"
    ? `$${sizing.amount} each time`
    : `${sizing.percent}% of equity`;
}

/** The whole document as labelled sentences, in the order they matter. */
export function describeStrategy(
  definition: StrategyDefinition
): { label: string; text: string }[] {
  const { entry, exit, stopLoss, takeProfit, sizing } = definition;
  return [
    { label: "Buy when", text: describeCondition(entry) },
    {
      label: "Sell when",
      text: exit ? describeCondition(exit) : "no exit rule",
    },
    {
      label: "Stop-loss",
      text: stopLoss
        ? `a close ${stopLoss.percent}% below the entry price`
        : "none",
    },
    {
      label: "Take-profit",
      text: takeProfit
        ? `a close ${takeProfit.percent}% above the entry price`
        : "none",
    },
    { label: "Position size", text: describeSizing(sizing) },
  ];
}

/** Whether a series is in dollars per share, so its level moves with a split. */
const isPriceLevel = (series: StrategySeries) =>
  series.type === "sma" ||
  series.type === "ema" ||
  series.type === "atr" ||
  series.type === "bollinger" ||
  (series.type === "bar" && series.field !== "volume");

/** A price held against a plain number: its level needs a note (ADR 0013). */
export function namesPriceLevel({ left, right }: LeafCondition): boolean {
  return (
    (left.type === "constant" && isPriceLevel(right)) ||
    (right.type === "constant" && isPriceLevel(left))
  );
}

// --- What is wrong with a draft ---------------------------------------------

/**
 * A message per field, by the field's path ("entry.left.period"). The rules
 * are the shared schemas'; only the wording is here, because a pattern's own
 * message ("must match /^(?:0|.../") tells nobody what to type.
 */
export type DraftIssues = ReadonlyMap<string, string>;

const fieldMessages: Record<string, string> = {
  period: "A whole number from 2 to 400",
  value: "Zero or more, up to 6 decimals",
  deviations: "Above 0 and below 10, up to 2 decimals",
  percent: "Above 0, up to 100, with up to 2 decimals",
  amount: "An amount above zero, up to 2 decimals",
};

type Checked = {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
};

/**
 * Walks the tree and checks each leaf against its own schema. Parsing the
 * document whole would answer a bad leaf with one "Invalid input" for the
 * condition around it, since a condition is a union.
 */
export function draftIssues(draft: StrategyDefinition): DraftIssues {
  const issues = new Map<string, string>();
  const collect = (path: string, checked: Checked) => {
    for (const issue of checked.error?.issues ?? []) {
      const field = String(issue.path.at(-1) ?? "");
      issues.set(
        [path, ...issue.path.map(String)].join("."),
        fieldMessages[field] ?? issue.message
      );
    }
  };
  const condition = (path: string, node: StrategyCondition) => {
    if (node.type === "all" || node.type === "any") {
      node.conditions.forEach((child, index) =>
        condition(`${path}.${index}`, child)
      );
      return;
    }
    collect(`${path}.left`, StrategySeriesSchema.safeParse(node.left));
    collect(`${path}.right`, StrategySeriesSchema.safeParse(node.right));
  };

  const { shape } = StrategyDefinitionSchema;
  condition("entry", draft.entry);
  if (draft.exit) condition("exit", draft.exit);
  collect("stopLoss", shape.stopLoss.safeParse(draft.stopLoss));
  collect("takeProfit", shape.takeProfit.safeParse(draft.takeProfit));
  if (issues.has("takeProfit.percent")) {
    issues.set(
      "takeProfit.percent",
      "Above 0, below 10000, with up to 2 decimals"
    );
  }
  collect("sizing", PositionSizingSchema.safeParse(draft.sizing));
  return issues;
}

/** The document can never sell: allowed, and worth saying. */
export const neverSells = (draft: StrategyDefinition) =>
  !draft.exit && !draft.stopLoss && !draft.takeProfit;

/** How many conditions a group may hold (the DSL's limit). */
export const MAX_CONDITIONS = 8;
