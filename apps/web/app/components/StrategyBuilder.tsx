"use client";

import { useMemo, useState, useTransition, type FormEvent } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { StrategyDefinition } from "@astraq/shared";
import {
  Button,
  Card,
  Feedback,
  FormField,
  Input,
  SegmentedControl,
  SegmentedControlItem,
  Switch,
  buttonVariants,
} from "@astraq/ui";
import { saveStrategy } from "@/app/(app)/strategies/actions";
import {
  draftIssues,
  neverSells,
  newCondition,
  strategyTemplates,
} from "@/lib/strategy-rules";
import { ConditionEditor } from "./ConditionEditor";
import { StrategyRules } from "./StrategyRules";

/** A section of the form: a heading, an optional switch, and its controls. */
function Rule({
  title,
  description,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  description: string;
  /** With `onToggle`: whether the rule is in the document at all. */
  enabled?: boolean;
  onToggle?: (enabled: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="m-0 font-display text-lg font-bold tracking-tight text-foreground">
            {title}
          </h2>
          <p className="m-0 text-sm text-secondary">{description}</p>
        </div>
        {onToggle ? (
          <Switch
            aria-label={title}
            checked={enabled}
            onCheckedChange={onToggle}
          />
        ) : null}
      </div>
      {children}
    </section>
  );
}

type StrategyBuilderProps = {
  /** The strategy being edited; none for a new one, which offers templates. */
  strategy?: { id: string; name: string; definition: StrategyDefinition };
};

/**
 * The strategy form (docs/ui-plan.md § Strategies): the DSL document is the
 * state, each node has one control, and the shared schemas say what is
 * wrong with it. The rules in words and the exact JSON follow along.
 */
export function StrategyBuilder({ strategy }: StrategyBuilderProps) {
  const router = useRouter();
  const [name, setName] = useState(
    strategy?.name ?? strategyTemplates[0]!.name
  );
  const [draft, setDraft] = useState<StrategyDefinition>(
    strategy?.definition ?? strategyTemplates[0]!.definition
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const issues = useMemo(() => draftIssues(draft), [draft]);
  const change = (part: Partial<StrategyDefinition>) => {
    // The line under the form was about the draft as it was submitted.
    setError(null);
    setDraft((current) => ({ ...current, ...part }));
  };

  function applyTemplate(id: string) {
    const template = strategyTemplates.find((entry) => entry.id === id);
    if (!template) return;
    // A name the user typed stays; one that came from a template follows it.
    if (!name || strategyTemplates.some((entry) => entry.name === name)) {
      setName(template.name);
    }
    change(template.definition);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (issues.size > 0) {
      setError(
        issues.size === 1
          ? "One field needs fixing first"
          : `${issues.size} fields need fixing first`
      );
      return;
    }
    startTransition(async () => {
      const result = await saveStrategy(strategy?.id ?? null, {
        name,
        definition: draft,
      });
      if (result.ok) {
        router.push(`/strategies/${result.value.id}` as Route);
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <form onSubmit={save} className="grid gap-5" noValidate>
      <Card className="grid gap-5 p-7">
        {strategy ? null : (
          <div className="grid gap-2">
            <p className="m-0 text-sm font-semibold text-foreground">
              Start from a template
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              {strategyTemplates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => applyTemplate(template.id)}
                  className="grid cursor-pointer content-start gap-1 rounded-md border border-border-strong bg-surface-muted p-4 text-left text-sm hover:border-focus-ring/50"
                >
                  <span className="font-semibold text-foreground">
                    {template.name}
                  </span>
                  <span className="text-secondary">{template.description}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <FormField label="Name" className="max-w-md">
          <Input
            value={name}
            onChange={(event) => {
              setError(null);
              setName(event.target.value);
            }}
            maxLength={64}
            autoComplete="off"
            required
          />
        </FormField>
      </Card>

      <Card className="grid gap-7 p-7">
        <Rule
          title="Buy when"
          description="Checked at each close while out of the market. The order fills at the next open."
        >
          <ConditionEditor
            label="Entry rule"
            condition={draft.entry}
            onChange={(entry) => change({ entry })}
            path="entry"
            issues={issues}
          />
        </Rule>

        <Rule
          title="Sell when"
          description="Checked at each close while in a position. Sells all of it."
          enabled={draft.exit !== null}
          onToggle={(on) => change({ exit: on ? newCondition() : null })}
        >
          {draft.exit ? (
            <ConditionEditor
              label="Exit rule"
              condition={draft.exit}
              onChange={(exit) => change({ exit })}
              path="exit"
              issues={issues}
            />
          ) : null}
        </Rule>

        <Rule
          title="Stop-loss"
          description="Sell after a close this far below the entry price. A gap can cost more: the sale is at the next open."
          enabled={draft.stopLoss !== null}
          onToggle={(on) => change({ stopLoss: on ? { percent: "10" } : null })}
        >
          {draft.stopLoss ? (
            <FormField
              label="Loss, %"
              error={issues.get("stopLoss.percent")}
              className="max-w-48"
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                value={draft.stopLoss.percent}
                onChange={(event) =>
                  change({ stopLoss: { percent: event.target.value } })
                }
              />
            </FormField>
          ) : null}
        </Rule>

        <Rule
          title="Take-profit"
          description="Sell after a close this far above the entry price."
          enabled={draft.takeProfit !== null}
          onToggle={(on) =>
            change({ takeProfit: on ? { percent: "25" } : null })
          }
        >
          {draft.takeProfit ? (
            <FormField
              label="Gain, %"
              error={issues.get("takeProfit.percent")}
              className="max-w-48"
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                value={draft.takeProfit.percent}
                onChange={(event) =>
                  change({ takeProfit: { percent: event.target.value } })
                }
              />
            </FormField>
          ) : null}
        </Rule>

        <Rule
          title="Position size"
          description="What each entry buys. Sized at the signal's close, so all of the cash can fall short at a higher open: leave some room."
        >
          <SegmentedControl
            aria-label="Position size"
            value={draft.sizing.type}
            onValueChange={(type) =>
              change({
                sizing:
                  type === "fixed_notional"
                    ? { type, amount: "1000" }
                    : { type: "percent_of_equity", percent: "95" },
              })
            }
            className="w-fit"
          >
            <SegmentedControlItem value="percent_of_equity">
              Share of equity
            </SegmentedControlItem>
            <SegmentedControlItem value="fixed_notional">
              Fixed amount
            </SegmentedControlItem>
          </SegmentedControl>
          {draft.sizing.type === "fixed_notional" ? (
            <FormField
              label="Amount, $"
              error={issues.get("sizing.amount")}
              className="max-w-48"
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                value={draft.sizing.amount}
                onChange={(event) =>
                  change({
                    sizing: {
                      type: "fixed_notional",
                      amount: event.target.value,
                    },
                  })
                }
              />
            </FormField>
          ) : (
            <FormField
              label="Equity, %"
              error={issues.get("sizing.percent")}
              className="max-w-48"
            >
              <Input
                inputMode="decimal"
                autoComplete="off"
                value={draft.sizing.percent}
                onChange={(event) =>
                  change({
                    sizing: {
                      type: "percent_of_equity",
                      percent: event.target.value,
                    },
                  })
                }
              />
            </FormField>
          )}
        </Rule>
      </Card>

      <Card className="grid gap-4 p-7">
        <h2 className="m-0 font-display text-lg font-bold tracking-tight text-foreground">
          In words
        </h2>
        <StrategyRules definition={draft} />
        {neverSells(draft) ? (
          <Feedback
            tone="warning"
            title="This strategy never sells"
            description="It has no exit rule, stop-loss, or take-profit: it buys once and holds to the end."
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={pending}>
            {strategy ? "Save changes" : "Save strategy"}
          </Button>
          <Link
            href={
              (strategy ? `/strategies/${strategy.id}` : "/strategies") as Route
            }
            className={buttonVariants({ variant: "secondary" })}
          >
            Cancel
          </Link>
          {error ? (
            <p role="alert" className="m-0 text-sm text-negative-fg">
              {error}
            </p>
          ) : null}
        </div>
      </Card>
    </form>
  );
}
