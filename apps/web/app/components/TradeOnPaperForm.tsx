"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Play } from "lucide-react";
import {
  Button,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  useToastManager,
} from "@astraq/ui";
import { startPaperRun } from "@/app/(app)/strategies/actions";
import { formatSession } from "@/lib/orders";
import { SymbolField } from "./SymbolField";

/** Starts a stored strategy on one symbol in one of the paper portfolios. */
export function TradeOnPaperForm({
  strategyId,
  portfolios,
  initialTicker,
}: {
  strategyId: string;
  /** At least one. */
  portfolios: { id: string; name: string }[];
  initialTicker: string;
}) {
  const toast = useToastManager();
  const [portfolioId, setPortfolioId] = useState(portfolios[0]!.id);
  const [ticker, setTicker] = useState(initialTicker);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function start(event: FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await startPaperRun(strategyId, { portfolioId, ticker });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.add({
        title: `Trading ${result.value.ticker} on paper`,
        description: `It decides for the first time after the close on ${formatSession(result.value.startedOn)}.`,
        type: "success",
      });
    });
  }

  return (
    <form onSubmit={start} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SymbolField value={ticker} onChange={setTicker} />
        <FormField label="Portfolio">
          <Select
            items={portfolios.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            value={portfolioId}
            onValueChange={(value) => {
              if (value) setPortfolioId(value);
            }}
          >
            <SelectTrigger />
            <SelectContent>
              {portfolios.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          <Play aria-hidden="true" />
          Start trading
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
