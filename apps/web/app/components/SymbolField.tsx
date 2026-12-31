"use client";

import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  FormField,
} from "@astraq/ui";
import type { SymbolSummary } from "@/lib/market-data";
import { useSymbolSuggestions } from "@/lib/use-symbol-suggestions";

/** A ticker field that suggests the loaded symbols by ticker or name. */
export function SymbolField({
  value,
  onChange,
  description,
}: {
  value: string;
  onChange: (ticker: string) => void;
  description?: string;
}) {
  const { latest: suggestions, failed: searchFailed } =
    useSymbolSuggestions(value);
  return (
    <FormField label="Symbol" description={description}>
      <Autocomplete
        items={suggestions}
        value={value}
        onValueChange={onChange}
        itemToStringValue={(symbol: SymbolSummary) => symbol.ticker}
        // The server already filtered, by name too.
        mode="none"
      >
        <AutocompleteInput
          placeholder="NVDA, Apple…"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <AutocompleteContent>
          <AutocompleteEmpty>
            {!value.trim()
              ? "Type a ticker or company name."
              : searchFailed
                ? "Symbol search isn’t answering. An exact ticker still works."
                : "No loaded symbol matches."}
          </AutocompleteEmpty>
          <AutocompleteList>
            {(symbol: SymbolSummary) => (
              <AutocompleteItem key={symbol.ticker} value={symbol}>
                <span className="font-semibold text-foreground">
                  {symbol.ticker}
                </span>
                <span className="ml-2 truncate text-muted">{symbol.name}</span>
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompleteContent>
      </Autocomplete>
    </FormField>
  );
}
