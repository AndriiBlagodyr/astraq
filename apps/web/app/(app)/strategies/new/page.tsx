import Link from "next/link";
import { Card } from "@astraq/ui";
import { StrategyBuilder } from "@/app/components/StrategyBuilder";

export const metadata = {
  title: "New strategy",
};

export default function NewStrategyPage() {
  return (
    <main className="grid gap-5">
      <Card className="grid gap-2 p-7">
        <p className="m-0 text-sm text-muted">
          <Link
            href="/strategies"
            className="underline-offset-4 hover:underline"
          >
            Strategies
          </Link>
        </p>
        <h1 className="m-0 font-display text-3xl font-bold tracking-tight text-foreground">
          New strategy
        </h1>
        <p className="m-0 max-w-2xl leading-7 text-secondary">
          Long only, one symbol, one position at a time. Everything is decided
          on a daily close and traded at the next open.
        </p>
      </Card>
      <StrategyBuilder />
    </main>
  );
}
