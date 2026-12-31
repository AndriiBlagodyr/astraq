"use client";

import { useState, useTransition, type FormEvent } from "react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { Button, DateRangePicker, FormField, Input } from "@astraq/ui";
import { startBacktest } from "@/app/(app)/strategies/actions";
import type { RunSettings } from "@/lib/backtest-view";
import { SymbolField } from "./SymbolField";

/**
 * Runs a stored strategy over one symbol's history and opens the run. The
 * settings start from the URL, so a finished run can link here to be
 * repeated with something changed; that makes a new run.
 */
export function RunBacktestForm({
  strategyId,
  initial,
  today,
}: {
  strategyId: string;
  initial: RunSettings;
  /** The latest date that can be picked, on the market's calendar. */
  today: string;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const change = (part: Partial<RunSettings>) =>
    setSettings((current) => ({ ...current, ...part }));

  function run(event: FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await startBacktest(strategyId, settings);
      if (result.ok) router.push(`/backtests/${result.value.id}` as Route);
      else setError(result.error);
    });
  }

  const input = (
    key: keyof RunSettings,
    label: string,
    description?: string
  ) => (
    <FormField label={label} description={description}>
      <Input
        inputMode="decimal"
        autoComplete="off"
        value={settings[key]}
        onChange={(event) => change({ [key]: event.target.value })}
      />
    </FormField>
  );

  return (
    <form onSubmit={run} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SymbolField
          value={settings.ticker}
          onChange={(ticker) => change({ ticker })}
          description="One with stored daily bars."
        />
        <DateRangePicker
          label="Dates"
          description="Indicators warm up inside the range."
          value={
            settings.from && settings.to
              ? { start: settings.from, end: settings.to }
              : null
          }
          onChange={(range) =>
            change({ from: range?.start ?? "", to: range?.end ?? "" })
          }
          max={today}
          required
        />
        {input("startingCash", "Starting cash")}
        {input("slippageBps", "Slippage (bps)", "On each fill. 1 bp is 0.01%.")}
        {input("commissionPerOrder", "Commission per order")}
        {input("commissionPerShare", "Commission per share")}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          <Play aria-hidden="true" />
          Run backtest
        </Button>
        {error ? (
          <p role="alert" className="m-0 text-sm text-negative-fg">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
