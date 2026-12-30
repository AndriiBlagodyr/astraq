import type { StrategyDefinition } from "@astraq/shared";
import { describeStrategy } from "@/lib/strategy-rules";

/** A strategy document in words, with the exact JSON one click away. */
export function StrategyRules({
  definition,
}: {
  definition: StrategyDefinition;
}) {
  return (
    <div className="grid gap-4">
      <dl className="m-0 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        {describeStrategy(definition).map(({ label, text }) => (
          <div key={label} className="contents">
            <dt className="font-semibold text-foreground">{label}</dt>
            <dd className="m-0 text-secondary">{text}</dd>
          </div>
        ))}
      </dl>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-muted hover:text-foreground">
          The document (JSON, version {definition.version})
        </summary>
        <pre className="mt-3 mb-0 max-h-96 overflow-auto rounded-md border border-border bg-surface-muted p-4 text-xs">
          {JSON.stringify(definition, null, 2)}
        </pre>
      </details>
    </div>
  );
}
