import type { Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StrategyIdParamSchema } from "@astraq/shared";
import { Card } from "@astraq/ui";
import { StrategyBuilder } from "@/app/components/StrategyBuilder";
import { getStrategy } from "@/lib/backtests";

export const metadata = {
  title: "Edit strategy",
};

export default async function EditStrategyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const parsed = StrategyIdParamSchema.safeParse(await params);
  const strategy = parsed.success ? await getStrategy(parsed.data.id) : null;
  if (!strategy) notFound();

  return (
    <main className="grid gap-5">
      <Card className="grid gap-2 p-7">
        <p className="m-0 text-sm text-muted">
          <Link
            href={`/strategies/${strategy.id}` as Route}
            className="underline-offset-4 hover:underline"
          >
            {strategy.name}
          </Link>
        </p>
        <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
          Edit strategy
        </h1>
        <p className="m-0 max-w-2xl leading-7 text-secondary">
          Runs already made keep the rules they ran.
        </p>
      </Card>
      <StrategyBuilder
        strategy={{
          id: strategy.id,
          name: strategy.name,
          definition: strategy.definition,
        }}
      />
    </main>
  );
}
