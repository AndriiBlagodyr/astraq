"use client";

import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { StrategyCondition, StrategySeries } from "@astraq/shared";
import {
  Button,
  IconButton,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@astraq/ui";
import {
  MAX_CONDITIONS,
  namesPriceLevel,
  newCondition,
  relationOf,
  relations,
  seriesOfType,
  withRelation,
  type DraftIssues,
} from "@/lib/strategy-rules";

/** A small select over a value -> label map, named by `label`. */
function Choice<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: Readonly<Record<Value, string>>;
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
}) {
  const items = (Object.keys(options) as Value[]).map((key) => ({
    value: key,
    label: options[key],
  }));
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={["w-auto", className].filter(Boolean).join(" ")}
      />
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A short text input with its error beside it, for a number in a rule. */
function Small({
  label,
  value,
  onChange,
  error,
  numeric = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
  numeric?: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Input
        size="sm"
        aria-label={error ? `${label}. ${error}` : label}
        aria-invalid={error ? true : undefined}
        inputMode={numeric ? "numeric" : "decimal"}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-24 tabular-nums"
      />
      {error ? <span className="text-xs text-negative-fg">{error}</span> : null}
    </span>
  );
}

const seriesTypes: Record<StrategySeries["type"], string> = {
  bar: "Price or volume",
  constant: "Number",
  sma: "SMA",
  ema: "EMA",
  rsi: "RSI",
  atr: "ATR",
  bollinger: "Bollinger band",
};
const barFields = {
  close: "Close",
  open: "Open",
  high: "High",
  low: "Low",
  volume: "Volume",
} as const;
const sources = {
  close: "of close",
  open: "of open",
  high: "of high",
  low: "of low",
} as const;
const bands = { upper: "Upper", middle: "Middle", lower: "Lower" } as const;

/** One side of a condition: what kind of series, and its own settings. */
function SeriesEditor({
  label,
  series,
  onChange,
  path,
  issues,
}: {
  /** "Left side", "Right side": prefixes each control's name. */
  label: string;
  series: StrategySeries;
  onChange: (series: StrategySeries) => void;
  path: string;
  issues: DraftIssues;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Choice
        label={`${label}: series`}
        options={seriesTypes}
        value={series.type}
        onChange={(type) => {
          if (type !== series.type) onChange(seriesOfType(type, series));
        }}
      />
      {series.type === "bar" ? (
        <Choice
          label={`${label}: field`}
          options={barFields}
          value={series.field}
          onChange={(field) => onChange({ ...series, field })}
        />
      ) : null}
      {series.type === "constant" ? (
        <Small
          label={`${label}: number`}
          value={series.value}
          onChange={(value) => onChange({ ...series, value })}
          error={issues.get(`${path}.value`)}
        />
      ) : null}
      {"period" in series ? (
        <Small
          label={`${label}: bars`}
          numeric
          // An empty box is a period of 0, which the DSL refuses.
          value={series.period === 0 ? "" : String(series.period)}
          onChange={(text) =>
            onChange({
              ...series,
              period: Number(text.replace(/[^0-9]/g, "").slice(0, 4)),
            })
          }
          error={issues.get(`${path}.period`)}
        />
      ) : null}
      {series.type === "sma" || series.type === "ema" ? (
        <Choice
          label={`${label}: price`}
          options={sources}
          value={series.source}
          onChange={(source) => onChange({ ...series, source })}
        />
      ) : null}
      {series.type === "bollinger" ? (
        <>
          <Small
            label={`${label}: standard deviations`}
            value={series.deviations}
            onChange={(deviations) => onChange({ ...series, deviations })}
            error={issues.get(`${path}.deviations`)}
          />
          <Choice
            label={`${label}: band`}
            options={bands}
            value={series.band}
            onChange={(band) => onChange({ ...series, band })}
          />
        </>
      ) : null}
    </span>
  );
}

/** Groups inside a group stop here; a deeper document is still shown whole. */
const MAX_DEPTH = 2;

type ConditionEditorProps = {
  /** Names the group for assistive technology, e.g. "Entry rule". */
  label: string;
  condition: StrategyCondition;
  onChange: (condition: StrategyCondition) => void;
  /** Where the condition is in the document, for `issues`. */
  path: string;
  issues: DraftIssues;
  depth?: number;
  /** The remove button, when the condition is one of a group's. */
  remove?: ReactNode;
};

/**
 * A condition of the strategy DSL as controls, one per node: a comparison
 * or a crossing is a line, a group is a box with all / any and its lines.
 * Controlled: it holds no state, the document is the state.
 */
export function ConditionEditor({
  label,
  condition,
  onChange,
  path,
  issues,
  depth = 0,
  remove,
}: ConditionEditorProps) {
  if (condition.type !== "all" && condition.type !== "any") {
    return (
      <div
        role="group"
        aria-label={label}
        className="grid gap-2 rounded-md border border-border p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SeriesEditor
            label="Left side"
            series={condition.left}
            onChange={(left) => onChange({ ...condition, left })}
            path={`${path}.left`}
            issues={issues}
          />
          <Choice
            label="Comparison"
            options={relations}
            value={relationOf(condition)}
            onChange={(relation) => onChange(withRelation(condition, relation))}
          />
          <SeriesEditor
            label="Right side"
            series={condition.right}
            onChange={(right) => onChange({ ...condition, right })}
            path={`${path}.right`}
            issues={issues}
          />
          {remove ? <span className="ml-auto">{remove}</span> : null}
        </div>
        {namesPriceLevel(condition) ? (
          <p className="m-0 text-xs leading-5 text-muted">
            The number is a price in the shares of the backtest&apos;s first
            bar: after a 4-for-1 split, 50 here means 12.50 on the chart.
          </p>
        ) : null}
        {depth === 0 ? (
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange({
                  type: "all",
                  conditions: [condition, newCondition()],
                })
              }
            >
              <Plus aria-hidden="true" />
              Add a condition
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const { conditions } = condition;
  const setConditions = (next: StrategyCondition[]) =>
    // A group needs two: with one left, that one takes the group's place.
    onChange(next.length === 1 ? next[0]! : { ...condition, conditions: next });
  const full = conditions.length >= MAX_CONDITIONS;

  return (
    <div
      role="group"
      aria-label={label}
      className="grid gap-3 rounded-md border border-border-strong p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          size="sm"
          aria-label={`${label}: how many must hold`}
          value={condition.type}
          onValueChange={(type) =>
            onChange({ type: type === "any" ? "any" : "all", conditions })
          }
        >
          <SegmentedControlItem value="all">All of</SegmentedControlItem>
          <SegmentedControlItem value="any">Any of</SegmentedControlItem>
        </SegmentedControl>
        {remove ? <span className="ml-auto">{remove}</span> : null}
      </div>
      {conditions.map((child, index) => {
        const name = `${label}, condition ${index + 1}`;
        return (
          <ConditionEditor
            // Every control under it is controlled, so a position is enough.
            key={index}
            label={name}
            condition={child}
            onChange={(next) =>
              setConditions(conditions.map((c, i) => (i === index ? next : c)))
            }
            path={`${path}.${index}`}
            issues={issues}
            depth={depth + 1}
            remove={
              <IconButton
                label={`Remove ${name.charAt(0).toLowerCase()}${name.slice(1)}`}
                variant="ghost"
                size="sm"
                onClick={() =>
                  setConditions(conditions.filter((_, i) => i !== index))
                }
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            }
          />
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={full}
          onClick={() => setConditions([...conditions, newCondition()])}
        >
          <Plus aria-hidden="true" />
          Add a condition
        </Button>
        {depth < MAX_DEPTH ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={full}
            onClick={() =>
              setConditions([
                ...conditions,
                {
                  type: condition.type === "all" ? "any" : "all",
                  conditions: [newCondition(), newCondition()],
                },
              ])
            }
          >
            <Plus aria-hidden="true" />
            Add a group
          </Button>
        ) : null}
      </div>
    </div>
  );
}
